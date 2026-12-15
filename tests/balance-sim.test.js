import assert from 'node:assert/strict'
import { test } from 'node:test'
import { HERO_LIST, MAX_ENERGY, MAX_HP } from '../src/data.js'
import { TIMER_PRESETS } from '../src/timers.js'
import {
  HP_FLOOR,
  WIN_RATE_BAND,
  buildFlags,
  hitsTotalTime,
  parseArgs,
  renderMarkdown,
  selectionThreshold,
  simulate,
  turnBuckets,
} from '../scripts/balance-sim.js'
import { BENCH_TURN_CAP, mulberry32 } from '../scripts/rng.js'

const HERO_IDS = HERO_LIST.map((hero) => hero.id)

test('回合上限與總時間門檻沿用對局規則', () => {
  assert.equal(BENCH_TURN_CAP, 48)
  assert.deepEqual(TIMER_PRESETS.map((preset) => preset.matchSeconds), [150, 210, 300])
  assert.equal(selectionThreshold(150), 19)
  assert.equal(selectionThreshold(210), 27)
  assert.equal(selectionThreshold(300), 38)
  assert.equal(hitsTotalTime(18, 150), false)
  assert.equal(hitsTotalTime(19, 150), true)
  assert.equal(hitsTotalTime(26, 210), false)
  assert.equal(hitsTotalTime(27, 210), true)
  assert.equal(hitsTotalTime(37, 300), false)
  assert.equal(hitsTotalTime(38, 300), true)
  assert.deepEqual(turnBuckets(48).map((bucket) => [bucket.start, bucket.end]), [
    [1, 18],
    [19, 26],
    [27, 37],
    [38, 47],
    [48, 48],
  ])
})

test('45–55 與 60/40 的標記不含剛好落在邊界的樣本', () => {
  const flags = buildFlags({
    heroes: [
      { id: 'H01', name: '狂戰士', decisiveRate: 0.56, games: 200, wins: 112, losses: 88, draws: 0 },
      { id: 'H02', name: '聖騎士', decisiveRate: WIN_RATE_BAND.low, games: 200, wins: 90, losses: 110, draws: 0 },
      { id: 'H03', name: '影賊', decisiveRate: null, games: 0, wins: 0, losses: 0, draws: 0 },
    ],
    matchups: {
      ids: ['H01', 'H02'],
      cells: [
        [
          { games: 10, wins: 6, losses: 4, draws: 0, decisiveRate: 0.6 },
          { games: 10, wins: 7, losses: 3, draws: 0, decisiveRate: 0.7 },
        ],
        [
          { games: 10, wins: 4, losses: 6, draws: 0, decisiveRate: 0.4 },
          { games: 8, wins: 3, losses: 3, draws: 2, decisiveRate: 0.5 },
        ],
      ],
    },
  })
  assert.deepEqual(flags.heroes.map((hero) => hero.id), ['H01'])
  assert.equal(flags.matchups.length, 1)
  assert.equal(flags.matchups[0].row, 'H01')
  assert.equal(flags.matchups[0].column, 'H02')
})

test('參數預設、覆寫與未知英雄', () => {
  const defaults = parseArgs([])
  assert.equal(defaults.seed, 20261215)
  assert.equal(defaults.gamesPerHero, 200)
  assert.equal(defaults.maxTurns, 48)
  assert.equal(defaults.heroes, null)
  assert.equal(defaults.thiefGuess, 'informed')
  assert.throws(() => parseArgs(['--thief-guess', 'peek']))
  const custom = parseArgs([
    '--games-per-hero', '10',
    '--seed', '7',
    '--heroes', 'h01,H03',
    '--max-turns', '30',
    '--json', 'a.json',
    '--report', 'b.md',
  ])
  assert.equal(custom.gamesPerHero, 10)
  assert.equal(custom.seed, 7)
  assert.deepEqual(custom.heroes, ['H01', 'H03'])
  assert.equal(custom.maxTurns, 30)
  assert.equal(custom.json, 'a.json')
  assert.equal(custom.report, 'b.md')
  assert.throws(() => parseArgs(['--heroes', 'H99']))
  assert.throws(() => parseArgs(['--nope']))
})

test('種子亂數可重現，不同種子序列不同', () => {
  const left = Array.from({ length: 4 }, mulberry32(1))
  const right = Array.from({ length: 4 }, mulberry32(1))
  const other = Array.from({ length: 4 }, mulberry32(2))
  assert.deepEqual(left, right)
  assert.notDeepEqual(left, other)
})

test('每英雄 10 局守住不變量，且同種子結果相同', () => {
  const options = { gamesPerHero: 10, seed: 20261215, maxTurns: 48, heroes: HERO_IDS }
  const report = simulate(options)
  const again = simulate(options)
  assert.deepEqual(report, again)
  assert.notDeepEqual(report, simulate({ ...options, seed: 20261216 }))

  assert.equal(report.meta.games, HERO_IDS.length * 10)
  assert.equal(report.invariants.ok, true)
  assert.deepEqual(report.invariants.violations, [])
  assert.equal(report.invariants.turn1Skills, 0)
  assert.equal(report.invariants.illegalActions, 0)
  assert.equal(report.invariants.handMisses, 0)
  assert.equal(report.invariants.gamesEnded, report.meta.games)
  assert.ok(report.invariants.energyMin >= 0)
  assert.ok(report.invariants.energyMax <= MAX_ENERGY)
  assert.ok(report.invariants.hpMax <= MAX_HP)
  assert.ok(report.invariants.hpMin >= HP_FLOOR)

  const endingSum = report.endings.ko
    + report.endings.doubleKo
    + report.endings.cap
    + report.endings.noLegal
    + report.endings.illegal
  assert.equal(endingSum, report.meta.games)
  assert.equal(report.endings.noLegal, 0)
  assert.equal(report.endings.illegal, 0)
  assert.equal(report.seat.playerWins + report.seat.aiWins, report.endings.ko)
  assert.equal(report.summary.drawGames, report.meta.games - report.endings.ko)

  const histSum = report.turns.histogram.reduce((sum, bucket) => sum + bucket.count, 0)
  assert.equal(histSum, report.meta.games)
  assert.ok(report.turns.p50 >= 1 && report.turns.p50 <= 48)
  assert.ok(report.turns.p90 >= report.turns.p50)
  assert.ok(report.turns.max >= report.turns.p90)
  assert.equal(report.turns.capHits, report.endings.cap)
  const atCap = report.turns.histogram.find((bucket) => bucket.cap)
  assert.ok(atCap)
  assert.ok(atCap.count >= report.endings.cap)
  assert.equal(atCap.start, 48)
  assert.equal(atCap.end, 48)

  for (const estimate of report.timeEstimates) {
    const fromHist = report.turns.histogram
      .filter((bucket) => bucket.start >= estimate.threshold)
      .reduce((sum, bucket) => sum + bucket.count, 0)
    assert.equal(estimate.hits, fromHist)
    assert.equal(estimate.threshold, selectionThreshold(estimate.matchSeconds))
    assert.equal(estimate.share, estimate.hits / report.meta.games)
  }

  let mirrorGames = 0
  let seated = 0
  for (const hero of report.heroes) {
    assert.equal(hero.games, 10)
    assert.equal(hero.wins + hero.draws + hero.losses, hero.games)
    assert.equal(
      hero.endings.ko + hero.endings.doubleKo + hero.endings.cap + hero.endings.noLegal + hero.endings.illegal,
      hero.games,
    )
    assert.equal(hero.wins + hero.losses, hero.endings.ko)
    assert.equal(hero.winnerHpSamples, hero.endings.ko)
    assert.equal(hero.seat.player.games + hero.seat.ai.games, hero.games)
    assert.ok(hero.skillOnly <= hero.skill)
    assert.ok(hero.skill <= hero.turnsTotal)
    assert.equal(hero.avgTurns, hero.turnsTotal / hero.games)
    assert.equal(hero.skillPerTurn, hero.skill / hero.turnsTotal)
    if (hero.winnerHpSamples) {
      assert.ok(hero.avgWinnerHp >= 1 && hero.avgWinnerHp <= MAX_HP)
    }
    const cardSum = hero.cards.reduce((sum, card) => sum + card.count, 0)
    assert.equal(cardSum, hero.cardPlays)
    const rateSum = hero.cards.reduce((sum, card) => sum + (card.rate || 0), 0)
    if (hero.cardPlays) assert.ok(Math.abs(rateSum - 1) < 1e-9)
    const row = report.matchups.cells[report.matchups.ids.indexOf(hero.id)]
    assert.equal(row.reduce((sum, cell) => sum + cell.games, 0), hero.games)
    assert.equal(row.reduce((sum, cell) => sum + cell.wins, 0), hero.wins)
    assert.equal(row.reduce((sum, cell) => sum + cell.losses, 0), hero.losses)
    assert.equal(row.reduce((sum, cell) => sum + cell.draws, 0), hero.draws)
    mirrorGames += row[report.matchups.ids.indexOf(hero.id)].games
    seated += hero.seat.player.games
  }
  assert.ok(mirrorGames > 0)
  assert.ok(seated > 0)
  assert.ok(seated < report.meta.games)
  assert.equal(
    report.heroes.reduce((sum, hero) => sum + hero.wins + hero.losses, 0),
    report.endings.ko,
  )
  assert.equal(
    report.summary.winnerHpSamples,
    report.heroes.reduce((sum, hero) => sum + hero.winnerHpSamples, 0),
  )

  const markdown = renderMarkdown(report)
  for (const id of HERO_IDS) assert.match(markdown, new RegExp(id))
  assert.match(markdown, /8 秒/)
  assert.match(markdown, /45%–55%/)
})
