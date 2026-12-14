/**
 * 閉環自我對弈：新電腦對舊版基準、四種強啟發機器人，並做座標上升調參。
 * 執行：node scripts/train-ai.js
 */
import { CARDS, HEROES } from '../src/data.js'
import { chooseAction, setWeights, WEIGHTS } from '../src/ai.js'
import { applyActions, createMatch, listLegalActions } from '../src/engine.js'
import { chooseBaseline } from './baseline-ai.js'

const HEROES_IDS = ['H01', 'H02', 'H03', 'H04', 'H05']

function mulberry32(seed) {
  let a = seed >>> 0
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pick(actions, rng, scoreFn) {
  let best = null
  for (let i = 0; i < actions.length; i += 1) {
    const score = scoreFn(actions[i]) + rng() * 0.01
    if (!best || score > best.score) best = { action: actions[i], score }
  }
  return best.action
}

function aggressive(state, side, rng) {
  const actions = listLegalActions(state, side)
  return pick(actions, rng, (action) => {
    if (!action.cardId) return action.skill ? 8 : 0
    const card = CARDS[action.cardId]
    let score = card.attack * 12 - card.cost
    if (action.cardId === 'C02') score += 7
    if (action.skill) score += 9
    if (action.cardId === 'C05') score -= 6
    return score
  })
}

function defensive(state, side, rng) {
  const actions = listLegalActions(state, side)
  const hero = HEROES[state[side].heroId]
  return pick(actions, rng, (action) => {
    if (!action.cardId) return action.skill && hero.id === 'H02' && state[side].hp <= 6 ? 22 : 3
    const card = CARDS[action.cardId]
    let score = card.defense * 11 - card.attack * 2
    if (action.cardId === 'C03') score += 6
    if (action.cardId === 'C04') score += 5
    if (action.skill && hero.id === 'H02') score += 8
    if (action.skill && hero.id === 'H05') score += 2
    return score
  })
}

function tempo(state, side, rng) {
  const energy = state[side].energy
  const actions = listLegalActions(state, side)
  return pick(actions, rng, (action) => {
    if (!action.cardId) return 4
    if (energy < 6 && action.cardId === 'C05') return 24
    if (energy >= 3 && action.cardId === 'C02') return 20 + (action.skill ? 4 : 0)
    if (action.cardId === 'C01') return 9
    if (action.cardId === 'C04') return 7
    return 2
  })
}

function randomLegal(state, side, rng) {
  const actions = listLegalActions(state, side)
  return actions[Math.floor(rng() * actions.length)]
}

function playGame(pHero, aHero, pChoose, aChoose, seed) {
  const rng = mulberry32(seed)
  const state = createMatch({ playerHeroId: pHero, aiHeroId: aHero, rng })
  let guard = 0
  while (state.phase !== 'gameover' && guard < 48) {
    guard += 1
    const playerAction = pChoose(state, 'player', rng)
    const aiAction = aChoose(state, 'ai', rng)
    applyActions(state, playerAction, aiAction, rng)
  }
  return state.outcome || 'draw'
}

function bench(label, challenger, opponent, gamesPerPair, seedBase) {
  const totals = { win: 0, loss: 0, draw: 0, games: 0 }
  let seed = seedBase
  for (const seat of ['ai', 'player']) {
    for (const mine of HEROES_IDS) {
      for (const theirs of HEROES_IDS) {
        for (let n = 0; n < gamesPerPair; n += 1) {
          seed += 1
          const outcome = seat === 'ai'
            ? playGame(theirs, mine, opponent, challenger, seed)
            : playGame(mine, theirs, challenger, opponent, seed)
          totals.games += 1
          if (seat === 'ai') {
            if (outcome === 'defeat') totals.win += 1
            else if (outcome === 'victory') totals.loss += 1
            else totals.draw += 1
          } else if (outcome === 'victory') totals.win += 1
          else if (outcome === 'defeat') totals.loss += 1
          else totals.draw += 1
        }
      }
    }
  }
  const rate = (totals.win / totals.games) * 100
  const loss = (totals.loss / totals.games) * 100
  const draw = (totals.draw / totals.games) * 100
  console.log(`${label}: 勝 ${rate.toFixed(1)}%  負 ${loss.toFixed(1)}%  平 ${draw.toFixed(1)}%  （${totals.games} 局）`)
  return { ...totals, rate }
}

function scoreVector(gamesPerPair, seedBase) {
  const parts = [
    bench('  vs 舊版', chooseAction, chooseBaseline, gamesPerPair, seedBase),
    bench('  vs 爆發', chooseAction, aggressive, gamesPerPair, seedBase + 10000),
    bench('  vs 反打', chooseAction, defensive, gamesPerPair, seedBase + 20000),
    bench('  vs 蓄能', chooseAction, tempo, gamesPerPair, seedBase + 30000),
  ]
  const games = parts.reduce((sum, part) => sum + part.games, 0)
  const wins = parts.reduce((sum, part) => sum + part.win, 0)
  return { rate: (wins / games) * 100, parts }
}

const tune = process.argv.includes('--tune')
console.log('基準權重自我對弈（雙邊換邊，25 組對陣）')
const before = scoreVector(2, 1000)
console.log(`綜合勝率 ${before.rate.toFixed(1)}%`)

if (tune) {
  const keys = ['hp', 'energy', 'nextLethal', 'threat', 'sealGuard', 'sealHeavy', 'antiBurst', 'adapt', 'chronoHeavy', 'thornGuard', 'thornIdle', 'vsZerker']
  let best = { ...WEIGHTS }
  let bestRate = before.rate
  for (let pass = 0; pass < 2; pass += 1) {
    for (const key of keys) {
      for (const factor of [0.85, 1.18]) {
        const candidate = { ...best, [key]: Math.round(best[key] * factor * 100) / 100 }
        setWeights(candidate)
        const scored = scoreVector(1, 5000 + pass * 100 + keys.indexOf(key) * 10)
        console.log(`嘗試 ${key}×${factor} → ${scored.rate.toFixed(1)}%`)
        if (scored.rate > bestRate + 0.4) {
          best = candidate
          bestRate = scored.rate
          console.log(`  採用 ${key}=${candidate[key]}`)
        }
      }
    }
  }
  setWeights(best)
  console.log('調參後權重', JSON.stringify(best))
  console.log('調參後複測')
  const after = scoreVector(2, 9000)
  console.log(`調參後綜合勝率 ${after.rate.toFixed(1)}%`)
}

console.log('對隨機合法出牌')
bench('  vs 隨機', chooseAction, randomLegal, 2, 12000)
