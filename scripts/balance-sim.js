/**
 * 無畫面的英雄平衡模擬。
 * 雙方都走 src/ai.js 的 chooseAction（含第 1 回合盲局），結算只呼叫 src/engine.js。
 * 回合上限預設與 scripts/train-ai.js 相同，打滿仍未分勝負記為平手。
 *
 * 執行：npm run sim
 * 或：node scripts/balance-sim.js --games-per-hero 200 --seed 20261215 --json out.json --report out.md
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { chooseAction, getThiefGuessMode, setThiefGuessMode } from '../src/ai.js'
import { CARD_LIST, CARDS, HEROES, HERO_LIST, MAX_ENERGY, MAX_HP } from '../src/data.js'
import {
  applyActions,
  createMatch,
  isPassiveTurn,
  listLegalActions,
  validateAction,
} from '../src/engine.js'
import { TIMER_PRESETS } from '../src/timers.js'
import { BENCH_TURN_CAP, mixSeed, mulberry32 } from './rng.js'

export const DEFAULT_SEED = 20261215
export const DEFAULT_GAMES_PER_HERO = 200
export const SELECTION_SECONDS = 8
export const HP_FLOOR = -12
export const WIN_RATE_BAND = { low: 0.45, high: 0.55 }
export const MATCHUP_BAND = { low: 0.40, high: 0.60 }

const CARD_IDS = CARD_LIST.map((card) => card.id)

export const SELECTION_ASSUMPTION = '每回合選牌以 8 秒估計，而且一回合只計一次（實機只累計玩家選牌的時間，雙方同時選牌不會加倍）。回合數 × 8 秒大於該方案的總時間時，這局會計入「會碰到該總時間」。單回合 15／20／30 秒的超時沒有模擬。血量相同時實機會進驟死、對局還會繼續；這裡只估計會不會碰到總時間。'

export const REPORT_NOTES = [
  '對戰勝率 = 勝 / (勝 + 負)，平手不計入。45%–55% 與 60/40 都用這個定義。剛好落在邊界不算超出。',
  '勝%、平%、負% 的分母是該英雄當觀測方的局數。',
  '每名英雄當觀測方打固定局數，對手從英雄池均勻隨機，允許鏡像。觀測方每局隨機坐在 player 或 ai。',
  '矩陣的列是觀測英雄，欄是對手。列與欄對調是另一批對局，不是同一批的反面。',
  '同一種子下，局序依「英雄在名單中的位置、該英雄的第幾局」混合。把每英雄局數加大，只會在每個英雄後面加局。',
  `回合上限預設 ${BENCH_TURN_CAP}，與 scripts/train-ai.js 相同。打滿仍未分勝負記為平手（上限）。`,
  '技能/回合只計主動技能勾選。時空法師與荊棘守衛的被動另計在被動回合。只技能僅聖騎士與影賊可以。',
  SELECTION_ASSUMPTION,
]

function emptyCards() {
  return Object.fromEntries(CARD_IDS.map((id) => [id, 0]))
}

function emptySeatSide() {
  return { games: 0, wins: 0, losses: 0, draws: 0 }
}

function emptyEndings() {
  return { ko: 0, doubleKo: 0, cap: 0, noLegal: 0, illegal: 0 }
}

function decisiveRate(wins, losses) {
  const n = wins + losses
  return n ? wins / n : null
}

export function selectionThreshold(matchSeconds) {
  return Math.floor(matchSeconds / SELECTION_SECONDS) + 1
}

export function hitsTotalTime(turns, matchSeconds) {
  return turns * SELECTION_SECONDS > matchSeconds
}

/** 回合桶對齊總時間門檻，最後一格是回合上限。桶內每一回合會碰到的方案相同。 */
export function turnBuckets(maxTurns) {
  const points = new Set([1, maxTurns])
  for (const preset of TIMER_PRESETS) {
    const threshold = selectionThreshold(preset.matchSeconds)
    if (threshold > 1 && threshold < maxTurns) points.add(threshold)
  }
  const starts = [...points].sort((a, b) => a - b)
  const buckets = []
  for (let i = 0; i < starts.length; i += 1) {
    const start = starts[i]
    const end = i + 1 < starts.length ? starts[i + 1] - 1 : maxTurns
    if (start > end) continue
    buckets.push({
      start,
      end,
      label: start === end ? String(start) : `${start}–${end}`,
      cap: start === maxTurns && end === maxTurns,
      presetIds: TIMER_PRESETS
        .filter((preset) => start >= selectionThreshold(preset.matchSeconds))
        .map((preset) => preset.id),
    })
  }
  return buckets
}

function percentile(sorted, p) {
  if (!sorted.length) return null
  const rank = Math.ceil((p / 100) * sorted.length)
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1]
}

function pushViolation(game, message) {
  game.violationCount += 1
  if (game.violations.length < 8) game.violations.push(message)
}

function observeFighter(game, fighter, alive) {
  game.hpMin = Math.min(game.hpMin, fighter.hp)
  game.hpMax = Math.max(game.hpMax, fighter.hp)
  game.energyMin = Math.min(game.energyMin, fighter.energy)
  game.energyMax = Math.max(game.energyMax, fighter.energy)
  if (!Number.isInteger(fighter.hp) || fighter.hp > MAX_HP || fighter.hp < HP_FLOOR) {
    pushViolation(game, `hp ${fighter.hp}`)
  }
  if (!Number.isInteger(fighter.energy) || fighter.energy < 0 || fighter.energy > MAX_ENERGY) {
    pushViolation(game, `energy ${fighter.energy}`)
  }
  if (alive && fighter.hp <= 0) pushViolation(game, `alive hp ${fighter.hp}`)
}

function recordAction(cards, skillBox, action) {
  if (action.cardId && cards[action.cardId] !== undefined) cards[action.cardId] += 1
  if (action.skill) skillBox.skill += 1
  if (action.skill && !action.cardId) skillBox.skillOnly += 1
}

/**
 * 一局觀測英雄對隨機對手。種子決定對手、座位、洗牌與兩邊的混合策略。
 */
export function playMatch({ heroA, heroIds, seed, maxTurns }) {
  const rng = mulberry32(seed)
  const heroB = heroIds[Math.floor(rng() * heroIds.length)]
  const seatA = rng() < 0.5 ? 'player' : 'ai'
  const playerHeroId = seatA === 'player' ? heroA : heroB
  const aiHeroId = seatA === 'player' ? heroB : heroA
  const state = createMatch({ playerHeroId, aiHeroId, rng })
  const cards = emptyCards()
  const skillBox = { skill: 0, skillOnly: 0 }
  let passiveTurns = 0
  let turn1Skills = 0
  const game = {
    heroA,
    heroB,
    seatA,
    turns: 0,
    end: 'cap',
    winner: null,
    winnerSeat: null,
    winnerHp: null,
    energyA: null,
    cards,
    skill: 0,
    skillOnly: 0,
    passiveTurns: 0,
    turn1Skills: 0,
    hpMin: Infinity,
    hpMax: -Infinity,
    energyMin: Infinity,
    energyMax: -Infinity,
    violationCount: 0,
    violations: [],
    handMisses: 0,
    illegalActions: 0,
    backstabUses: 0,
    backstabHits: 0,
  }

  while (state.phase !== 'gameover' && game.turns < maxTurns) {
    if (state.player.hand.length !== 4 || state.ai.hand.length !== 4) {
      game.handMisses += 1
      pushViolation(game, `hand ${state.player.hand.length}/${state.ai.hand.length}`)
    }
    const playerLegal = listLegalActions(state, 'player')
    const aiLegal = listLegalActions(state, 'ai')
    if (!playerLegal.length || !aiLegal.length) {
      game.end = 'no-legal'
      break
    }
    const playerAction = chooseAction(state, 'player', rng)
    const aiAction = chooseAction(state, 'ai', rng)
    const playerCheck = validateAction(state, 'player', playerAction)
    const aiCheck = validateAction(state, 'ai', aiAction)
    if (!playerCheck.ok || !aiCheck.ok) {
      game.illegalActions += 1
      pushViolation(game, playerCheck.ok ? aiCheck.message : playerCheck.message)
      game.end = 'illegal'
      break
    }
    if (state.turn === 1 && (playerAction.skill || aiAction.skill)) {
      turn1Skills += 1
      pushViolation(game, 'turn-1 skill')
    }
    const focal = seatA === 'player' ? playerAction : aiAction
    recordAction(cards, skillBox, focal)
    const focalHero = seatA === 'player' ? state.player.heroId : state.ai.heroId
    if (isPassiveTurn(state.turn) && (focalHero === 'H04' || focalHero === 'H05')) passiveTurns += 1

    const { exchange } = applyActions(state, playerAction, aiAction, rng)
    const stab = exchange.events.find((event) => event.type === 'reflect')?.[seatA === 'player' ? 'playerBackstab' : 'aiBackstab']
    if (stab) {
      game.backstabUses += 1
      if (stab.hit) game.backstabHits += 1
    }
    game.turns += 1
    const alive = state.phase !== 'gameover'
    observeFighter(game, state.player, alive)
    observeFighter(game, state.ai, alive)

    if (state.phase === 'gameover') {
      if (state.outcome === 'draw') {
        game.end = 'double-ko'
      } else {
        game.end = 'ko'
        const playerWon = state.outcome === 'victory'
        const aWon = seatA === 'player' ? playerWon : !playerWon
        game.winner = aWon ? 'A' : 'B'
        game.winnerSeat = playerWon ? 'player' : 'ai'
        game.winnerHp = playerWon ? state.player.hp : state.ai.hp
        if (game.winnerHp < 1 || game.winnerHp > MAX_HP) pushViolation(game, `winner hp ${game.winnerHp}`)
      }
      break
    }
  }

  const focalFighter = seatA === 'player' ? state.player : state.ai
  game.energyA = focalFighter.energy
  game.skill = skillBox.skill
  game.skillOnly = skillBox.skillOnly
  game.passiveTurns = passiveTurns
  game.turn1Skills = turn1Skills
  if (!Number.isFinite(game.hpMin)) {
    observeFighter(game, state.player, state.phase !== 'gameover')
    observeFighter(game, state.ai, state.phase !== 'gameover')
  }
  return game
}

function addSeat(bucket, kind) {
  bucket.games += 1
  if (kind === 'win') bucket.wins += 1
  else if (kind === 'loss') bucket.losses += 1
  else bucket.draws += 1
}

function endingKey(end) {
  if (end === 'ko') return 'ko'
  if (end === 'double-ko') return 'doubleKo'
  if (end === 'cap') return 'cap'
  if (end === 'no-legal') return 'noLegal'
  return 'illegal'
}

function finishSeat(bucket) {
  return {
    games: bucket.games,
    wins: bucket.wins,
    losses: bucket.losses,
    draws: bucket.draws,
    decisiveRate: decisiveRate(bucket.wins, bucket.losses),
  }
}

function finishHero(row, turns) {
  const sorted = [...turns].sort((a, b) => a - b)
  const cardPlays = CARD_IDS.reduce((sum, id) => sum + row.cards[id], 0)
  return {
    id: row.id,
    name: row.name,
    role: row.role,
    games: row.games,
    wins: row.wins,
    draws: row.draws,
    losses: row.losses,
    winRate: row.games ? row.wins / row.games : null,
    drawRate: row.games ? row.draws / row.games : null,
    lossRate: row.games ? row.losses / row.games : null,
    decisiveRate: decisiveRate(row.wins, row.losses),
    turnsTotal: row.turnsTotal,
    avgTurns: row.games ? row.turnsTotal / row.games : null,
    medianTurns: percentile(sorted, 50),
    avgWinnerHp: row.winnerHpSamples ? row.winnerHpSum / row.winnerHpSamples : null,
    winnerHpSamples: row.winnerHpSamples,
    avgEnergy: row.games ? row.energySum / row.games : null,
    skill: row.skill,
    skillOnly: row.skillOnly,
    passiveTurns: row.passiveTurns,
    skillPerTurn: row.turnsTotal ? row.skill / row.turnsTotal : null,
    skillOnlyPerTurn: row.turnsTotal ? row.skillOnly / row.turnsTotal : null,
    backstabUses: row.backstabUses || 0,
    backstabHits: row.backstabHits || 0,
    backstabHitRate: row.backstabUses ? row.backstabHits / row.backstabUses : null,
    passivePerTurn: row.turnsTotal ? row.passiveTurns / row.turnsTotal : null,
    cardPlays,
    cards: CARD_IDS.map((id) => ({
      id,
      name: CARDS[id].name,
      count: row.cards[id],
      rate: cardPlays ? row.cards[id] / cardPlays : null,
      perTurn: row.turnsTotal ? row.cards[id] / row.turnsTotal : null,
    })),
    endings: { ...row.endings },
    seat: {
      player: finishSeat(row.seat.player),
      ai: finishSeat(row.seat.ai),
    },
  }
}

export function buildFlags(report) {
  const heroes = []
  for (const hero of report.heroes) {
    const rate = hero.decisiveRate
    if (rate == null) continue
    if (rate < WIN_RATE_BAND.low || rate > WIN_RATE_BAND.high) {
      heroes.push({
        id: hero.id,
        name: hero.name,
        decisiveRate: rate,
        games: hero.games,
        wins: hero.wins,
        losses: hero.losses,
        draws: hero.draws,
      })
    }
  }
  const matchups = []
  const ids = report.matchups.ids
  report.matchups.cells.forEach((row, i) => {
    row.forEach((cell, j) => {
      const rate = cell.decisiveRate
      if (rate == null) return
      if (rate > MATCHUP_BAND.high || rate < MATCHUP_BAND.low) {
        matchups.push({
          row: ids[i],
          column: ids[j],
          decisiveRate: rate,
          games: cell.games,
          wins: cell.wins,
          losses: cell.losses,
          draws: cell.draws,
        })
      }
    })
  })
  return { heroes, matchups }
}

export function resolveHeroes(list) {
  const known = HERO_LIST.map((hero) => hero.id)
  const source = list && list.length ? list : known
  const ids = []
  for (const raw of source) {
    const id = String(raw).trim().toUpperCase()
    if (!HEROES[id]) throw new Error(`未知英雄 ${raw}。可用：${known.join('、')}`)
    if (!ids.includes(id)) ids.push(id)
  }
  if (!ids.length) throw new Error('至少要一名英雄')
  return ids
}

export function simulate({
  seed = DEFAULT_SEED,
  gamesPerHero = DEFAULT_GAMES_PER_HERO,
  maxTurns = BENCH_TURN_CAP,
  heroes = null,
  thiefGuess = 'informed',
} = {}) {
  const previousGuess = getThiefGuessMode()
  setThiefGuessMode(thiefGuess)
  try {
    return simulateInner({ seed, gamesPerHero, maxTurns, heroes, thiefGuess })
  } finally {
    setThiefGuessMode(previousGuess)
  }
}

function simulateInner({ seed, gamesPerHero, maxTurns, heroes, thiefGuess }) {
  const heroIds = resolveHeroes(heroes)
  const rows = new Map()
  const turnsByHero = new Map()
  for (const id of heroIds) {
    const hero = HEROES[id]
    rows.set(id, {
      id,
      name: hero.name,
      role: hero.role,
      games: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      turnsTotal: 0,
      winnerHpSum: 0,
      winnerHpSamples: 0,
      energySum: 0,
      skill: 0,
      skillOnly: 0,
      passiveTurns: 0,
      cards: emptyCards(),
      endings: emptyEndings(),
      seat: { player: emptySeatSide(), ai: emptySeatSide() },
    })
    turnsByHero.set(id, [])
  }
  const matrix = new Map()
  for (const rowId of heroIds) {
    for (const colId of heroIds) {
      matrix.set(`${rowId}>${colId}`, { games: 0, wins: 0, losses: 0, draws: 0 })
    }
  }

  const allTurns = []
  const endings = emptyEndings()
  const bounds = {
    hpMin: Infinity,
    hpMax: -Infinity,
    energyMin: Infinity,
    energyMax: -Infinity,
  }
  let violationCount = 0
  const violations = []
  let turn1Skills = 0
  let handMisses = 0
  let illegalActions = 0
  let playerWins = 0
  let aiWins = 0
  let winnerHpSum = 0
  let winnerHpSamples = 0

  heroIds.forEach((heroA, heroIndex) => {
    const heroSeed = mixSeed(seed, heroIndex)
    for (let n = 0; n < gamesPerHero; n += 1) {
      const game = playMatch({
        heroA,
        heroIds,
        seed: mixSeed(heroSeed, n),
        maxTurns,
      })
      const row = rows.get(heroA)
      const cell = matrix.get(`${heroA}>${game.heroB}`)
      row.games += 1
      cell.games += 1
      row.turnsTotal += game.turns
      turnsByHero.get(heroA).push(game.turns)
      allTurns.push(game.turns)
      row.energySum += game.energyA
      row.skill += game.skill
      row.skillOnly += game.skillOnly
      row.backstabUses = (row.backstabUses || 0) + game.backstabUses
      row.backstabHits = (row.backstabHits || 0) + game.backstabHits
      row.passiveTurns += game.passiveTurns
      for (const id of CARD_IDS) row.cards[id] += game.cards[id]
      const key = endingKey(game.end)
      row.endings[key] += 1
      endings[key] += 1
      turn1Skills += game.turn1Skills
      handMisses += game.handMisses
      illegalActions += game.illegalActions
      violationCount += game.violationCount
      for (const message of game.violations) {
        if (violations.length < 8) violations.push(`${heroA}#${n} ${message}`)
      }
      bounds.hpMin = Math.min(bounds.hpMin, game.hpMin)
      bounds.hpMax = Math.max(bounds.hpMax, game.hpMax)
      bounds.energyMin = Math.min(bounds.energyMin, game.energyMin)
      bounds.energyMax = Math.max(bounds.energyMax, game.energyMax)

      let kind = 'draw'
      if (game.winner === 'A') {
        kind = 'win'
        row.wins += 1
        cell.wins += 1
      } else if (game.winner === 'B') {
        kind = 'loss'
        row.losses += 1
        cell.losses += 1
      } else {
        row.draws += 1
        cell.draws += 1
      }
      addSeat(row.seat[game.seatA], kind)
      if (game.end === 'ko') {
        if (game.winnerSeat === 'player') playerWins += 1
        else aiWins += 1
        row.winnerHpSum += game.winnerHp
        row.winnerHpSamples += 1
        winnerHpSum += game.winnerHp
        winnerHpSamples += 1
      }
    }
  })

  const heroesOut = heroIds.map((id) => finishHero(rows.get(id), turnsByHero.get(id)))
  const cells = heroIds.map((rowId) => heroIds.map((colId) => {
    const cell = matrix.get(`${rowId}>${colId}`)
    return {
      games: cell.games,
      wins: cell.wins,
      losses: cell.losses,
      draws: cell.draws,
      winRate: cell.games ? cell.wins / cell.games : null,
      decisiveRate: decisiveRate(cell.wins, cell.losses),
    }
  }))
  const sortedTurns = [...allTurns].sort((a, b) => a - b)
  const histogram = turnBuckets(maxTurns).map((bucket) => ({
    ...bucket,
    count: 0,
    share: 0,
  }))
  for (const turn of allTurns) {
    const bucket = histogram.find((item) => turn >= item.start && turn <= item.end)
    if (!bucket) {
      violationCount += 1
      if (violations.length < 8) violations.push(`turn ${turn} 落在分布之外`)
      continue
    }
    bucket.count += 1
  }
  for (const bucket of histogram) bucket.share = allTurns.length ? bucket.count / allTurns.length : 0

  const capHits = endings.cap
  const games = heroIds.length * gamesPerHero
  const timeEstimates = TIMER_PRESETS.map((preset) => {
    const threshold = selectionThreshold(preset.matchSeconds)
    const hits = histogram
      .filter((bucket) => bucket.start >= threshold)
      .reduce((sum, bucket) => sum + bucket.count, 0)
    return {
      id: preset.id,
      label: preset.label,
      turnSeconds: preset.turnSeconds,
      matchSeconds: preset.matchSeconds,
      threshold,
      hits,
      games,
      share: games ? hits / games : 0,
    }
  })

  const report = {
    meta: {
      seed,
      gamesPerHero,
      maxTurns,
      heroes: heroIds,
      games,
      selectionSeconds: SELECTION_SECONDS,
      benchTurnCap: BENCH_TURN_CAP,
      ai: 'chooseAction',
      thiefGuess,
    },
    notes: REPORT_NOTES,
    heroes: heroesOut,
    matchups: { ids: heroIds, cells },
    turns: {
      avg: games ? sortedTurns.reduce((sum, turn) => sum + turn, 0) / games : null,
      p50: percentile(sortedTurns, 50),
      p90: percentile(sortedTurns, 90),
      max: sortedTurns.length ? sortedTurns[sortedTurns.length - 1] : null,
      capHits,
      capShare: games ? capHits / games : 0,
      histogram,
    },
    endings,
    summary: {
      avgWinnerHp: winnerHpSamples ? winnerHpSum / winnerHpSamples : null,
      winnerHpSamples,
      drawGames: games - endings.ko,
      drawRate: games ? (games - endings.ko) / games : null,
    },
    seat: {
      decisiveGames: playerWins + aiWins,
      playerWins,
      aiWins,
      playerWinRate: decisiveRate(playerWins, aiWins),
    },
    timeEstimates,
    invariants: {
      ok: violationCount === 0 && handMisses === 0 && illegalActions === 0 && turn1Skills === 0,
      hpMin: Number.isFinite(bounds.hpMin) ? bounds.hpMin : null,
      hpMax: Number.isFinite(bounds.hpMax) ? bounds.hpMax : null,
      energyMin: Number.isFinite(bounds.energyMin) ? bounds.energyMin : null,
      energyMax: Number.isFinite(bounds.energyMax) ? bounds.energyMax : null,
      turn1Skills,
      handMisses,
      illegalActions,
      violationCount,
      violations,
      gamesEnded: games,
    },
  }
  report.flags = buildFlags(report)
  return report
}

function pct(rate, digits = 1) {
  if (rate == null || Number.isNaN(rate)) return '—'
  return `${(rate * 100).toFixed(digits)}%`
}

function num(value, digits = 1) {
  if (value == null || Number.isNaN(value)) return '—'
  return Number(value).toFixed(digits)
}

function formatMatch(seconds) {
  const minutes = Math.floor(seconds / 60)
  const rest = seconds % 60
  return `${minutes}:${String(rest).padStart(2, '0')}`
}

function formatElapsed(ms) {
  if (ms == null) return null
  if (ms < 1000) return `${ms} 毫秒`
  const sec = ms / 1000
  if (sec < 60) return `${sec.toFixed(2)} 秒`
  const minutes = Math.floor(sec / 60)
  const rest = sec - minutes * 60
  return `${minutes} 分 ${rest.toFixed(1)} 秒`
}

function heroName(id) {
  return HEROES[id] ? `${id} ${HEROES[id].name}` : id
}

function presetsTouched(presetIds) {
  if (!presetIds.length) return '都在總時間內'
  return presetIds
    .map((id) => formatMatch(TIMER_PRESETS.find((preset) => preset.id === id).matchSeconds))
    .join('、')
}

function cellAt(report, rowId, colId) {
  const i = report.matchups.ids.indexOf(rowId)
  const j = report.matchups.ids.indexOf(colId)
  if (i < 0 || j < 0) return null
  return report.matchups.cells[i][j]
}

function pointsOutside(rate, low, high) {
  if (rate == null) return null
  if (rate > high) return rate - high
  if (rate < low) return low - rate
  return 0
}

function pairReads(report) {
  const ids = report.matchups.ids
  const confirmed = []
  const oneSided = []
  const mirrors = []
  for (let i = 0; i < ids.length; i += 1) {
    for (let j = i; j < ids.length; j += 1) {
      const a = ids[i]
      const b = ids[j]
      const ab = cellAt(report, a, b)
      const ba = cellAt(report, b, a)
      if (!ab || !ba) continue
      if (a === b) {
        if (ab.decisiveRate != null && (ab.decisiveRate > MATCHUP_BAND.high || ab.decisiveRate < MATCHUP_BAND.low)) {
          mirrors.push({ id: a, cell: ab })
        }
        continue
      }
      const aWins = ab.wins + ba.losses
      const aLosses = ab.losses + ba.wins
      const aBeats = ab.decisiveRate != null && ba.decisiveRate != null
        && ab.decisiveRate > MATCHUP_BAND.high && ba.decisiveRate < MATCHUP_BAND.low
      const bBeats = ab.decisiveRate != null && ba.decisiveRate != null
        && ab.decisiveRate < MATCHUP_BAND.low && ba.decisiveRate > MATCHUP_BAND.high
      if (aBeats || bBeats) {
        const strongIsA = aBeats
        const wins = strongIsA ? aWins : aLosses
        const losses = strongIsA ? aLosses : aWins
        confirmed.push({
          strong: strongIsA ? a : b,
          weak: strongIsA ? b : a,
          wins,
          losses,
          games: ab.games + ba.games,
          rate: decisiveRate(wins, losses),
        })
        continue
      }
      const abFlag = ab.decisiveRate != null && (ab.decisiveRate > MATCHUP_BAND.high || ab.decisiveRate < MATCHUP_BAND.low)
      const baFlag = ba.decisiveRate != null && (ba.decisiveRate > MATCHUP_BAND.high || ba.decisiveRate < MATCHUP_BAND.low)
      if (abFlag || baFlag) oneSided.push({ a, b, ab, ba })
    }
  }
  return { confirmed, oneSided, mirrors }
}

function balanceSentence(report) {
  if (!report.flags.heroes.length) {
    const rates = report.heroes.map((hero) => `${hero.name} ${pct(hero.decisiveRate)}`).join('、')
    return `對戰勝率都在 45%–55%：${rates}。以這個區間來看，沒有英雄整體過強或過弱。`
  }
  const bits = report.flags.heroes.map((hero) => {
    const over = pointsOutside(hero.decisiveRate, WIN_RATE_BAND.low, WIN_RATE_BAND.high)
    const higher = hero.decisiveRate > WIN_RATE_BAND.high
    const edge = higher ? '55%' : '45%'
    const direction = higher ? '高' : '低'
    return `${hero.name} ${pct(hero.decisiveRate)}（${hero.wins} 勝 ${hero.losses} 負 ${hero.draws} 平，比 ${edge} ${direction} ${(over * 100).toFixed(1)} 個百分點）`
  })
  const inside = report.heroes
    .filter((hero) => hero.decisiveRate != null && pointsOutside(hero.decisiveRate, WIN_RATE_BAND.low, WIN_RATE_BAND.high) === 0)
    .map((hero) => `${hero.name} ${pct(hero.decisiveRate)}`)
  const insideText = inside.length ? `區間內的是 ${inside.join('、')}。` : ''
  return `超出 45%–55% 的是 ${bits.join('；')}。${insideText}`
}

function matchupRead(report) {
  const { confirmed, oneSided, mirrors } = pairReads(report)
  const expected = Math.round(report.meta.gamesPerHero / report.meta.heroes.length)
  const parts = [`每一格預期約 ${expected} 局。下面把同一對英雄的兩個方向併在一起看，單格名單在標記那一節。`]
  if (!confirmed.length && !oneSided.length && !mirrors.length) {
    parts.push('沒有對戰組合超出 60/40。')
    return parts.join('')
  }
  if (confirmed.length) {
    const bits = confirmed.map((item) => (
      `${HEROES[item.strong].name} 對 ${HEROES[item.weak].name}：兩個方向合計 ${item.wins} 勝 ${item.losses} 負（${pct(item.rate)}，${item.games} 局）`
    ))
    parts.push(`兩個方向都超過 60/40、而且是同一人占優的有：${bits.join('；')}。`)
  } else {
    parts.push('沒有一對英雄在兩個方向都超過 60/40。')
  }
  if (oneSided.length) {
    const bits = oneSided.map((item) => (
      `${HEROES[item.a].name} 對 ${HEROES[item.b].name} 是 ${pct(item.ab.decisiveRate)}（${item.ab.games} 局），換過來是 ${pct(item.ba.decisiveRate)}（${item.ba.games} 局）`
    ))
    parts.push(`只有單側超過 60/40、另一側沒有一起過線的是：${bits.join('；')}。這種先不要當成定論。`)
  }
  if (mirrors.length) {
    const bits = mirrors.map((item) => (
      `${HEROES[item.id].name} 鏡像 ${pct(item.cell.decisiveRate)}（${item.cell.games} 局，勝 ${item.cell.wins}、負 ${item.cell.losses}、平 ${item.cell.draws}）`
    ))
    parts.push(`鏡像裡超過 60/40 的是 ${bits.join('；')}。兩邊是同一個英雄，這格偏離五成時先看成樣本波動。`)
  }
  return parts.join('')
}

function paceRead(report) {
  const { p50, p90, capHits, capShare } = report.turns
  const timeBits = report.timeEstimates
    .map((item) => `${formatMatch(item.matchSeconds)} ${pct(item.share)}（第 ${item.threshold} 回合起，${item.hits} 局）`)
    .join('、')
  const capped = report.heroes
    .filter((hero) => hero.endings.cap > 0)
    .sort((a, b) => b.endings.cap - a.endings.cap)
    .map((hero) => `${hero.name} ${hero.endings.cap} 局`)
  const capWho = capped.length ? `打滿上限的對局落在 ${capped.join('、')}。` : '這次沒有對局打滿回合上限。'
  const lengthNote = p90 != null && report.timeEstimates.length
    && p90 >= report.timeEstimates[report.timeEstimates.length - 1].threshold
    ? `p90 是 ${p90} 回合，長尾會碰到最長的總時間。`
    : `p90 是 ${p90} 回合。`
  const short = report.timeEstimates[0]
  let medianNote = `中位數 ${p50} 回合。`
  if (short && p50 != null && p50 >= short.threshold) {
    medianNote = `中位數 ${p50} 回合，已經達到 ${formatMatch(short.matchSeconds)} 的第 ${short.threshold} 回合門檻。`
  } else if (short && p50 != null) {
    medianNote = `中位數 ${p50} 回合，仍低於 ${formatMatch(short.matchSeconds)} 的第 ${short.threshold} 回合門檻。`
  }
  const energyNote = report.heroes.length && report.heroes.every((hero) => hero.avgEnergy != null && hero.avgEnergy < 2)
    ? `${report.heroes.length} 名英雄結束時的平均能量都低於 2。`
    : ''
  return `以每回合 8 秒、一回合只計一次來估計，會碰到各總時間的比例是 ${timeBits}。${medianNote}${lengthNote}打滿 ${report.meta.maxTurns} 回合仍未分勝負的有 ${capHits} 局（${pct(capShare)}）。${capWho}擊殺局勝方平均剩下 ${num(report.summary.avgWinnerHp)} 血（${report.summary.winnerHpSamples} 局）。${energyNote}`
}

function cardRead(report) {
  const bits = report.heroes.map((hero) => {
    const top = [...hero.cards].sort((a, b) => b.count - a.count || a.id.localeCompare(b.id))[0]
    if (!top || !top.count) return `${hero.name}沒有打出卡牌`
    return `${hero.name} ${top.name} ${pct(top.rate)}`
  })
  const skillBits = report.heroes.map((hero) => `${hero.name} ${num(hero.skillPerTurn, 3)}`).join('、')
  return `各英雄打出最多的牌是：${bits.join('，')}。占比不含只使用技能的回合。主動技能次數除以回合：${skillBits}。`
}

export function interpret(report) {
  const { p50, p90, max, avg } = report.turns
  const seatGap = report.seat.playerWinRate == null ? null : Math.abs(report.seat.playerWinRate - 0.5)
  const seatSplits = report.heroes
    .filter((hero) => hero.seat.player.decisiveRate != null && hero.seat.ai.decisiveRate != null)
    .map((hero) => ({
      name: hero.name,
      gap: Math.abs(hero.seat.player.decisiveRate - hero.seat.ai.decisiveRate),
    }))
  const wideSeats = seatSplits.filter((item) => item.gap > 0.08)
  const seatSplitText = !seatSplits.length
    ? ''
    : wideSeats.length
      ? `兩席對戰勝率差超過 8 個百分點的是 ${wideSeats.map((item) => `${item.name} ${(item.gap * 100).toFixed(1)} 個百分點`).join('、')}。`
      : '各英雄在玩家席與電腦席的對戰勝率差距都在 8 個百分點以內。'
  const seatLine = report.seat.decisiveGames
    ? `擊殺局裡玩家席勝率 ${pct(report.seat.playerWinRate)}（${report.seat.playerWins}／${report.seat.decisiveGames}）。${seatGap != null && seatGap <= 0.03 ? '與五成的差距在三個百分點以內。' : `與五成相差 ${pct(seatGap)}。`}${seatSplitText}`
    : '這次沒有擊殺局，無法計算座位勝率。'
  return [
    `共 ${report.meta.games} 局，雙方都是出貨版 chooseAction，第 1 回合盲局、主動技能、暗影背刺與被動都走引擎。平均 ${num(avg)} 回合、中位數 ${p50}、p90 ${p90}、最長 ${max}。雙倒平手 ${report.endings.doubleKo} 局（${pct(report.endings.doubleKo / report.meta.games)}），打滿回合上限 ${report.endings.cap} 局（${pct(report.turns.capShare)}）。`,
    balanceSentence(report),
    matchupRead(report),
    paceRead(report),
    seatLine,
    cardRead(report),
    sampleCaveat(report),
  ].join('\n\n')
}

function sampleCaveat(report) {
  const distance = (hero) => pointsOutside(hero.decisiveRate, WIN_RATE_BAND.low, WIN_RATE_BAND.high)
  const far = report.flags.heroes.filter((hero) => distance(hero) >= 0.1)
  const moderate = report.flags.heroes.filter((hero) => distance(hero) >= 0.03 && distance(hero) < 0.1)
  const slight = report.flags.heroes.filter((hero) => distance(hero) < 0.03)
  const parts = ['這些數字是出貨版電腦互打的結果。單格大約只有預期那些局數，靠近門檻的標記要連勝場與局數一起看。']
  if (far.length) {
    parts.push(`${far.map((hero) => `${hero.name}（對戰勝率 ${pct(hero.decisiveRate)}）`).join('、')}離 45%–55% 較遠，這次樣本撐得住強弱結論。`)
  }
  if (moderate.length) {
    parts.push(`${moderate.map((hero) => `${hero.name}離區間 ${pct(distance(hero))}`).join('、')}，整體結論要連對戰表一起看。`)
  }
  if (slight.length) {
    parts.push(`${slight.map((hero) => `${hero.name}只離區間 ${pct(distance(hero))}`).join('、')}。`)
  }
  return parts.join('')
}

function table(headers, rows) {
  const head = `| ${headers.join(' | ')} |`
  const bar = `| ${headers.map(() => '---').join(' | ')} |`
  const body = rows.map((row) => `| ${row.join(' | ')} |`)
  return [head, bar, ...body].join('\n')
}

export function renderMarkdown(report) {
  const lines = []
  const title = report.meta.date ? `# 平衡模擬報告（${report.meta.date}）` : '# 平衡模擬報告'
  lines.push(title, '')
  lines.push('無畫面、無動畫。雙方都呼叫 `src/ai.js` 的 `chooseAction`，結算只走 `src/engine.js`。第 1 回合隱藏對手身分、鎖定主動技能。')
  lines.push('')
  lines.push('## 設定', '')
  lines.push(`- 種子：\`${report.meta.seed}\``)
  lines.push(`- 每名英雄觀測局數：${report.meta.gamesPerHero}（合計 ${report.meta.games} 局）`)
  lines.push(`- 英雄：${report.meta.heroes.map(heroName).join('、')}`)
  lines.push(`- 對手：英雄池均勻隨機，允許鏡像。觀測方隨機坐在 player 或 ai。`)
  lines.push(`- 回合上限：${report.meta.maxTurns}（\`scripts/train-ai.js\` 的截斷是 ${report.meta.benchTurnCap}）`)
  if (report.meta.elapsedMs != null) lines.push(`- 這次耗時：${formatElapsed(report.meta.elapsedMs)}`)
  lines.push('')
  lines.push('## 定義', '')
  for (const note of report.notes) lines.push(`- ${note}`)
  lines.push('')

  lines.push('## 英雄總表', '')
  lines.push('勝平負的順序是勝／平／負。對戰勝率的分母不含平手。技能／回合只計主動勾選。')
  lines.push('')
  lines.push(table(
    ['英雄', '局數', '勝平負', '勝%', '平%', '負%', '對戰勝率', '平均回合', '中位', '勝方血量', '技能/回合', '只技能/回合', '被動/回合', '結束能量'],
    report.heroes.map((hero) => [
      heroName(hero.id),
      String(hero.games),
      `${hero.wins}/${hero.draws}/${hero.losses}`,
      pct(hero.winRate),
      pct(hero.drawRate),
      pct(hero.lossRate),
      pct(hero.decisiveRate),
      num(hero.avgTurns),
      hero.medianTurns == null ? '—' : String(hero.medianTurns),
      num(hero.avgWinnerHp),
      num(hero.skillPerTurn, 3),
      num(hero.skillOnlyPerTurn, 3),
      num(hero.passivePerTurn, 3),
      num(hero.avgEnergy),
    ]),
  ))
  lines.push('')

  lines.push('## 座位', '')
  lines.push(`擊殺局 ${report.seat.decisiveGames} 局。玩家席勝 ${report.seat.playerWins}，電腦席勝 ${report.seat.aiWins}。玩家席勝率 ${pct(report.seat.playerWinRate)}。`)
  lines.push('')
  lines.push(table(
    ['英雄', '玩家席局數', '玩家席對戰勝率', '電腦席局數', '電腦席對戰勝率'],
    report.heroes.map((hero) => [
      heroName(hero.id),
      String(hero.seat.player.games),
      pct(hero.seat.player.decisiveRate),
      String(hero.seat.ai.games),
      pct(hero.seat.ai.decisiveRate),
    ]),
  ))
  lines.push('')

  lines.push('## 對戰矩陣', '')
  lines.push('儲存格是列英雄的對戰勝率，括號是該格的局數。平手不計入勝率，會計入局數。')
  lines.push('')
  lines.push(table(
    ['觀測 \\ 對手', ...report.matchups.ids.map((id) => HEROES[id].name)],
    report.matchups.cells.map((row, i) => [
      heroName(report.matchups.ids[i]),
      ...row.map((cell) => `${pct(cell.decisiveRate)}（${cell.games}）`),
    ]),
  ))
  lines.push('')
  lines.push('同一格的勝／負／平：')
  lines.push('')
  lines.push(table(
    ['觀測 \\ 對手', ...report.matchups.ids.map((id) => HEROES[id].name)],
    report.matchups.cells.map((row, i) => [
      heroName(report.matchups.ids[i]),
      ...row.map((cell) => `${cell.wins}/${cell.losses}/${cell.draws}`),
    ]),
  ))
  lines.push('')

  lines.push('## 回合分布', '')
  lines.push('p50／p90 用最近名次：排序後第 ceil(p% × 局數) 筆。最後一格是回合數剛好等於上限，裡面同時有當回合分出結果的局，以及打滿仍未分勝負的局。')
  lines.push('')
  const atCap = report.turns.histogram.find((bucket) => bucket.cap)
  const endedOnLastTurn = atCap ? atCap.count - report.turns.capHits : 0
  const capLine = atCap
    ? `回合數等於 ${report.meta.maxTurns} 的有 ${atCap.count} 局：${report.turns.capHits} 局打滿仍未分勝負，${endedOnLastTurn} 局在這一回合分出了結果。`
    : `打滿上限 ${report.turns.capHits} 局（${pct(report.turns.capShare)}）。`
  lines.push(`平均 ${num(report.turns.avg)}、p50 ${report.turns.p50}、p90 ${report.turns.p90}、最長 ${report.turns.max}。${capLine}`)
  lines.push('')
  lines.push(table(
    ['回合', '局數', '占比', '8 秒估計會碰到的總時間'],
    report.turns.histogram.map((bucket) => [
      bucket.label,
      String(bucket.count),
      pct(bucket.share),
      presetsTouched(bucket.presetIds),
    ]),
  ))
  lines.push('')

  lines.push('## 總時間估計', '')
  lines.push(SELECTION_ASSUMPTION)
  lines.push('')
  lines.push(table(
    ['方案', '總時間', '門檻', '會碰到的局數', '占比'],
    report.timeEstimates.map((item) => [
      item.label,
      formatMatch(item.matchSeconds),
      `第 ${item.threshold} 回合起`,
      String(item.hits),
      pct(item.share),
    ]),
  ))
  lines.push('')

  lines.push('## 出牌率', '')
  lines.push('百分比是該英雄打出的卡牌占比，不含只使用技能的回合。')
  lines.push('')
  const cardHeaders = ['英雄', ...CARD_IDS.map((id) => `${id} ${CARDS[id].name}`), '出牌數', '只技能']
  lines.push(table(
    cardHeaders,
    report.heroes.map((hero) => [
      heroName(hero.id),
      ...hero.cards.map((card) => `${pct(card.rate)}（${card.count}）`),
      String(hero.cardPlays),
      String(hero.skillOnly),
    ]),
  ))
  lines.push('')

  lines.push('## 結束原因', '')
  lines.push(`全部對局：擊殺 ${report.endings.ko}、雙倒平手 ${report.endings.doubleKo}、回合上限 ${report.endings.cap}、無合法出牌 ${report.endings.noLegal}、非法出牌 ${report.endings.illegal}。`)
  lines.push('')
  lines.push('平手原因是雙倒，以及打滿回合上限仍未分勝負。無合法出牌與非法出牌若不是 0，代表這次模擬遇到引擎沒有正常走完的局面。')
  lines.push('')
  lines.push(table(
    ['英雄', '擊殺', '雙倒', '上限', '無合法', '非法'],
    report.heroes.map((hero) => [
      heroName(hero.id),
      String(hero.endings.ko),
      String(hero.endings.doubleKo),
      String(hero.endings.cap),
      String(hero.endings.noLegal),
      String(hero.endings.illegal),
    ]),
  ))
  lines.push('')

  lines.push('## 標記', '')
  if (!report.flags.heroes.length) lines.push('沒有英雄的對戰勝率落在 45%–55% 之外。')
  else {
    lines.push('超出 45%–55% 的英雄：')
    lines.push('')
    for (const hero of report.flags.heroes) {
      lines.push(`- ${heroName(hero.id)}：對戰勝率 ${pct(hero.decisiveRate)}（${hero.games} 局，勝 ${hero.wins}、負 ${hero.losses}、平 ${hero.draws}）`)
    }
  }
  lines.push('')
  if (!report.flags.matchups.length) lines.push('沒有對戰組合超出 60/40。')
  else {
    lines.push('超出 60/40 的對戰（列英雄的對戰勝率）：')
    lines.push('')
    for (const item of report.flags.matchups) {
      lines.push(`- ${heroName(item.row)} 對 ${heroName(item.column)}：${pct(item.decisiveRate)}（${item.games} 局，勝 ${item.wins}、負 ${item.losses}、平 ${item.draws}）`)
    }
  }
  lines.push('')

  lines.push('## 解讀', '')
  lines.push(interpret(report))
  lines.push('')
  return lines.join('\n')
}

function requireInt(flag, value, min, max) {
  if (value == null || !/^\d+$/.test(value)) throw new Error(`${flag} 需要整數`)
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < min || n > max) {
    throw new Error(`${flag} 需要 ${min} 到 ${max} 的整數`)
  }
  return n
}

function requireValue(flag, value) {
  if (value == null || value.startsWith('--')) throw new Error(`${flag} 需要一個值`)
  return value
}

export function parseArgs(argv) {
  const opts = {
    gamesPerHero: DEFAULT_GAMES_PER_HERO,
    seed: DEFAULT_SEED,
    heroes: null,
    maxTurns: BENCH_TURN_CAP,
    json: null,
    report: null,
    thiefGuess: 'informed',
    help: false,
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--help' || arg === '-h') opts.help = true
    else if (arg === '--games-per-hero') opts.gamesPerHero = requireInt(arg, argv[++i], 1, 1_000_000)
    else if (arg === '--seed') opts.seed = requireInt(arg, argv[++i], 0, 0xffffffff)
    else if (arg === '--max-turns') opts.maxTurns = requireInt(arg, argv[++i], 1, 10_000)
    else if (arg === '--heroes') {
      opts.heroes = requireValue(arg, argv[++i]).split(',').map((id) => id.trim()).filter(Boolean)
    } else if (arg === '--json') opts.json = requireValue(arg, argv[++i])
    else if (arg === '--report') opts.report = requireValue(arg, argv[++i])
    else if (arg === '--thief-guess') {
      opts.thiefGuess = requireValue(arg, argv[++i])
      if (!['informed', 'random'].includes(opts.thiefGuess)) throw new Error('--thief-guess 只接受 informed 或 random')
    }
    else throw new Error(`未知參數：${arg}`)
  }
  if (opts.heroes) opts.heroes = resolveHeroes(opts.heroes)
  return opts
}

export function usage() {
  return [
    '用法：node scripts/balance-sim.js [選項]',
    '',
    '  --games-per-hero <n>   每名英雄當觀測方的局數（預設 200）',
    '  --seed <n>             亂數種子（預設 20261215）',
    '  --heroes <id,id>       英雄池，預設為資料裡的全部英雄',
    '  --thief-guess <mode>   影賊暗影背刺的猜牌方式：informed（預設）或 random',
    '  --max-turns <n>        安全回合上限（預設 48，打滿記為平手）',
    '  --json <path>          把結果寫成 JSON',
    '  --report <path>        把結果寫成 Markdown',
    '  --help                 顯示這段說明',
  ].join('\n')
}

function writeText(file, text) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text.endsWith('\n') ? text : `${text}\n`)
}

export function utcDate(date = new Date()) {
  const y = date.getUTCFullYear()
  const m = String(date.getUTCMonth() + 1).padStart(2, '0')
  const d = String(date.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function main() {
  const opts = parseArgs(process.argv.slice(2))
  if (opts.help) {
    console.log(usage())
    return
  }
  const started = performance.now()
  const report = simulate(opts)
  report.meta.elapsedMs = Math.round(performance.now() - started)
  report.meta.date = utcDate()
  const markdown = renderMarkdown(report)
  console.log(markdown)
  if (opts.json) writeText(opts.json, `${JSON.stringify(report, null, 2)}\n`)
  if (opts.report) writeText(opts.report, markdown)
  if (opts.json || opts.report) {
    const written = [opts.json, opts.report].filter(Boolean).join('、')
    console.error(`已寫入 ${written}`)
  }
}

function isCli() {
  const entry = process.argv[1]
  if (!entry) return false
  return import.meta.url === pathToFileURL(entry).href
}

if (isCli()) {
  try {
    main()
  } catch (error) {
    console.error(error.message || error)
    process.exitCode = 1
  }
}
