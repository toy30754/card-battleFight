import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { createAudio } from '../src/audio.js'
import {
  CARD_CUES,
  MUSIC,
  MUSIC_GAIN,
  RESOLUTION_STEPS,
  SFX,
  SFX_GAIN,
  catalogUrls,
  musicForView,
  musicTrackFor,
  noteClimax,
  resolutionCues,
  resolveCue,
  strikeCue,
  turnStartCues,
  uiCue,
} from '../src/audio-cues.js'
import { beginTurn, createMatch, makeState, resolveExchange } from '../src/engine.js'

const execFileAsync = promisify(execFile)
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function duel({ turn = 2, player = {}, ai = {} } = {}) {
  return makeState({
    turn,
    isRevealed: turn > 1,
    player: {
      heroId: 'H01',
      hp: 10,
      energy: 10,
      hand: ['C01', 'C02', 'C03', 'C04', 'C05'],
      skillReadyTurn: turn,
      ...player,
    },
    ai: {
      heroId: 'H02',
      hp: 10,
      energy: 10,
      hand: ['C01', 'C02', 'C03', 'C04', 'C05'],
      skillReadyTurn: turn,
      ...ai,
    },
  })
}

function act(cardId, skill = false, targetId = null) {
  return { cardId, skill, targetId }
}

function cues(state, playerAction, aiAction) {
  return resolutionCues(resolveExchange(state, playerAction, aiAction))
}

function flat(track) {
  return RESOLUTION_STEPS.flatMap((step) => track[step].map((sound) => `${step}:${sound}`))
}

test('catalog lists M01–M07 and S01–S29 with lowercase filenames', () => {
  for (let n = 1; n <= 7; n += 1) {
    const id = `M0${n}`
    assert.equal(MUSIC[id].id, id)
    assert.match(MUSIC[id].file, /^[a-z0-9_]+$/)
    assert.match(MUSIC[id].mp3, /^\.\/assets\/audio\/music\/[a-z0-9_]+\.mp3$/)
  }
  for (let n = 1; n <= 29; n += 1) {
    const id = `S${String(n).padStart(2, '0')}`
    assert.equal(SFX[id].id, id)
    assert.match(SFX[id].file, /^sfx_[a-z0-9_]+$/)
    assert.match(SFX[id].mp3, /^\.\/assets\/audio\/sfx\/[a-z0-9_]+\.mp3$/)
  }
  assert.equal(Object.keys(SFX).length, 29)
  assert.equal(Object.keys(MUSIC).length, 7)
  for (const id of ['M01', 'M02', 'M03', 'M04']) {
    assert.equal(MUSIC[id].loop, true)
    assert.match(MUSIC[id].ogg, /\.ogg$/)
  }
  for (const id of ['M05', 'M06', 'M07']) assert.equal(MUSIC[id].loop, false)
  assert.deepEqual(CARD_CUES, { C01: 'S14', C02: 'S15', C03: 'S16', C04: 'S17', C05: 'S18' })
})

test('audio files exist and no wav is shipped', () => {
  let total = 0
  for (const rel of catalogUrls()) {
    assert.equal(rel.endsWith('.wav'), false)
    const abs = resolve(root, rel.slice(2))
    assert.equal(existsSync(abs), true, rel)
    total += statSync(abs).size
  }
  const audioRoot = join(root, 'assets', 'audio')
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const abs = join(dir, name)
      if (statSync(abs).isDirectory()) walk(abs)
      else assert.equal(name.toLowerCase().endsWith('.wav'), false, abs)
    }
  }
  walk(audioRoot)
  assert.ok(total > 0)
  console.log(`audio asset bytes ${total}`)
})

test('music stays under sfx and legacy names still resolve', () => {
  assert.ok(MUSIC_GAIN <= SFX_GAIN * 0.6)
  assert.ok(MUSIC_GAIN >= SFX_GAIN * 0.5)
  assert.equal(resolveCue('select'), 'S03')
  assert.equal(resolveCue('confirm'), 'S06')
  assert.equal(resolveCue('hit'), 'S20')
  assert.equal(resolveCue('heal'), 'S24')
  assert.equal(resolveCue('reflect'), 'S29')
  assert.equal(resolveCue('seal'), 'S25')
  assert.equal(resolveCue('reveal'), 'S13')
  assert.equal(resolveCue('victory'), 'M05')
  assert.equal(resolveCue('defeat'), 'M06')
  assert.equal(resolveCue('draw'), 'M07')
  assert.equal(resolveCue('S12'), 'S12')
  assert.equal(resolveCue('M04'), 'M04')
  assert.equal(resolveCue('nope'), null)
  const audioJs = readFileSync(join(root, 'src', 'audio.js'), 'utf8')
  assert.equal(audioJs.includes('localStorage'), false)
  assert.equal(audioJs.includes('sessionStorage'), false)
})

test('ui actions map to S01–S08 and the blind reveal', () => {
  assert.equal(uiCue('pick'), 'S01')
  assert.equal(uiCue('start'), 'S02')
  assert.equal(uiCue('again'), 'S02')
  assert.equal(uiCue('card'), 'S03')
  assert.equal(uiCue('card', { deselect: true }), 'S04')
  assert.equal(uiCue('skill'), 'S05')
  assert.equal(uiCue('seal', { arm: true }), 'S05')
  assert.equal(uiCue('seal'), 'S03')
  assert.equal(uiCue('confirm'), 'S06')
  assert.equal(uiCue('confirm', { rejected: true }), 'S07')
  assert.equal(uiCue('skill', { rejected: true }), 'S07')
  assert.equal(uiCue('error'), 'S07')
  for (const action of ['rules', 'close-rules', 'rules-jump', 'settings', 'close-settings', 'log', 'skip', 'open-seal', 'close-seal', 'hero-info', 'close-skill-info']) {
    assert.equal(uiCue(action), 'S08', action)
  }
  assert.equal(uiCue('reveal'), 'S13')
  assert.equal(uiCue('mute'), null)
  assert.equal(uiCue('reselect'), null)
})

test('music follows select, blind, skill, climax latch, then the ending jingle', () => {
  assert.equal(musicTrackFor({ screen: 'select' }), 'M01')
  assert.equal(musicTrackFor({ screen: 'battle', turn: 1, playerHp: 10, aiHp: 10 }), 'M02')
  assert.equal(musicTrackFor({ screen: 'battle', turn: 2, playerHp: 10, aiHp: 10 }), 'M03')
  assert.equal(musicTrackFor({ screen: 'battle', turn: 1, playerHp: 10, aiHp: 3 }), 'M04')
  assert.equal(musicTrackFor({ screen: 'battle', turn: 5, playerHp: 4, aiHp: 4, climax: true }), 'M04')
  assert.equal(musicTrackFor({ screen: 'battle', outcome: 'victory', playerHp: 10, aiHp: 0 }), 'M05')
  assert.equal(musicTrackFor({ screen: 'battle', outcome: 'defeat', playerHp: 0, aiHp: 6 }), 'M06')
  assert.equal(musicTrackFor({ screen: 'battle', outcome: 'draw', playerHp: 0, aiHp: 0 }), 'M07')

  const low = musicForView({ screen: 'battle', turn: 2, playerHp: 3, aiHp: 10, climax: false, presenting: true })
  assert.equal(low.track, 'M04')
  assert.equal(low.climax, true)
  const healed = musicForView({ screen: 'battle', turn: 4, playerHp: 9, aiHp: 8, climax: low.climax, presenting: true })
  assert.equal(healed.track, 'M04')
  assert.equal(noteClimax(true, 10, 10), true)
  assert.equal(musicForView({ screen: 'select', climax: healed.climax }).track, 'M01')
  assert.equal(musicForView({ screen: 'battle', turn: 1, playerHp: 10, aiHp: 10, climax: false }).track, 'M02')

  const duringKo = musicForView({
    screen: 'battle',
    turn: 1,
    playerHp: 0,
    aiHp: 4,
    outcome: 'victory',
    presenting: true,
    climax: false,
  })
  assert.equal(duringKo.track, 'M04')
  const afterKo = musicForView({
    screen: 'battle',
    turn: 1,
    playerHp: 0,
    aiHp: 4,
    outcome: 'victory',
    presenting: false,
    climax: duringKo.climax,
  })
  assert.equal(afterKo.track, 'M05')
})

test('turn start deals cards, gains energy, and still sounds passive skills', () => {
  const opening = createMatch({ playerHeroId: 'H04', aiHeroId: 'H05', rng: () => 0.3 })
  assert.deepEqual(turnStartCues(opening), ['S09'])

  const turn2 = makeState({
    turn: 2,
    isRevealed: true,
    player: { heroId: 'H01', energy: 4 },
    ai: { heroId: 'H02', energy: 10 },
  })
  beginTurn(turn2, () => 0.4)
  assert.deepEqual(turnStartCues(turn2), ['S09', 'S10'])

  const capped = makeState({
    turn: 2,
    isRevealed: true,
    player: { heroId: 'H01', energy: 10 },
    ai: { heroId: 'H02', energy: 10 },
  })
  beginTurn(capped, () => 0.4)
  assert.match(capped.turnNotice, /被捨棄/)
  assert.deepEqual(turnStartCues(capped), ['S09', 'S11'])

  const chrono = makeState({
    turn: 3,
    isRevealed: true,
    player: { heroId: 'H04', energy: 4 },
    ai: { heroId: 'H01', energy: 4 },
  })
  beginTurn(chrono, () => 0.2)
  assert.deepEqual(turnStartCues(chrono), ['S09', 'S10', 'S27'])

  const thorn = makeState({
    turn: 6,
    isRevealed: true,
    player: { heroId: 'H02', energy: 4 },
    ai: { heroId: 'H05', energy: 4 },
  })
  beginTurn(thorn, () => 0.2)
  assert.deepEqual(turnStartCues(thorn), ['S09', 'S10', 'S28'])

  const both = makeState({
    turn: 9,
    isRevealed: true,
    player: { heroId: 'H04', energy: 4 },
    ai: { heroId: 'H05', energy: 4 },
  })
  beginTurn(both, () => 0.2)
  assert.deepEqual(turnStartCues(both), ['S09', 'S10', 'S27', 'S28'])

  const later = makeState({
    turn: 4,
    isRevealed: true,
    player: { heroId: 'H05', energy: 4 },
    ai: { heroId: 'H04', energy: 4 },
  })
  beginTurn(later, () => 0.2)
  assert.deepEqual(turnStartCues(later), ['S09', 'S10'])
})

test('strike cues separate a whoosh, a light hit, a heavy hit, and a real block', () => {
  assert.equal(strikeCue(0, 0), null)
  assert.equal(strikeCue(3, 0), 'S21')
  assert.equal(strikeCue(1, 1), 'S19')
  assert.equal(strikeCue(3, 2), 'S20')
  assert.equal(strikeCue(4, 4), 'S20')

  const blocked = cues(duel(), act('C02'), act('C03'))
  assert.deepEqual(blocked.show, ['S12', 'S15', 'S16'])
  assert.deepEqual(blocked.damage, ['S21'])
  assert.equal(blocked.damage.includes('S20'), false)
  assert.equal(blocked.pay.includes('S23'), false)

  const heavy = cues(duel(), act('C02'), act('C05'))
  assert.deepEqual(heavy.show, ['S12', 'S15', 'S18'])
  assert.deepEqual(heavy.damage, ['S20'])
  assert.ok(flat(heavy).indexOf('show:S15') < flat(heavy).indexOf('damage:S20'))

  const light = cues(duel(), act('C01'), act('C05'))
  assert.deepEqual(light.damage, ['S19'])

  const trade = cues(duel(), act('C02'), act('C01'))
  assert.deepEqual(trade.damage, ['S19', 'S20'])

  const mirror = cues(duel(), act('C01'), act('C01'))
  assert.deepEqual(mirror.damage, ['S19', 'S19'])

  const bothBlock = cues(duel(), act('C04'), act('C04'))
  assert.deepEqual(bothBlock.damage, ['S21', 'S21'])

  const nobody = cues(duel(), act('C03'), act('C05'))
  assert.deepEqual(nobody.show, ['S12', 'S16', 'S18'])
  assert.deepEqual(nobody.damage, [])
  assert.equal(nobody.damage.includes('S21'), false)
})

test('skills still sound when the card is not the hit, including passive turns', () => {
  const berserk = cues(duel({ player: { heroId: 'H01' } }), act('C01', true), act('C03'))
  const berserkOrder = flat(berserk)
  assert.ok(berserkOrder.includes('show:S14'))
  assert.ok(berserkOrder.includes('pay:S23'))
  assert.ok(berserkOrder.includes('mods:S22'))
  assert.ok(berserkOrder.includes('damage:S21'))
  assert.ok(berserkOrder.indexOf('pay:S23') < berserkOrder.indexOf('mods:S22'))
  assert.ok(berserkOrder.indexOf('mods:S22') < berserkOrder.indexOf('damage:S21'))

  const heal = cues(
    duel({ player: { heroId: 'H02', hp: 6 }, ai: { heroId: 'H01' } }),
    act('C05', true),
    act('C03'),
  )
  assert.ok(heal.show.includes('S18'))
  assert.ok(heal.mods.includes('S24'))
  assert.equal(heal.damage.includes('S21'), false)

  const seal = cues(
    duel({ player: { heroId: 'H03' }, ai: { heroId: 'H01' } }),
    act('C05', true, 'C01'),
    act('C03'),
  )
  assert.ok(seal.reflect.includes('S25'))
  assert.deepEqual(seal.status, [])

  const cancel = cues(
    duel({ player: { heroId: 'H03' }, ai: { heroId: 'H03' } }),
    act('C01', true, 'C02'),
    act('C01', true, 'C02'),
  )
  assert.deepEqual(cancel.reflect, ['S25', 'S25'])
  assert.deepEqual(cancel.status, [])

  const bothSeals = cues(
    duel({ player: { heroId: 'H03' }, ai: { heroId: 'H03' } }),
    act('C01', true, 'C02'),
    act('C01', true, 'C03'),
  )
  assert.deepEqual(bothSeals.reflect, ['S25', 'S25'])
  assert.deepEqual(bothSeals.status, [])

  const aura = cues(
    duel({ turn: 3, player: { heroId: 'H05' }, ai: { heroId: 'H01' } }),
    act('C03'),
    act('C01'),
  )
  assert.deepEqual(aura.reflect, ['S29'])
  assert.equal(JSON.stringify(aura).includes('S28'), false)
  assert.ok(aura.damage.includes('S21'))

  const pierced = cues(
    duel({ turn: 3, player: { heroId: 'H05' }, ai: { heroId: 'H01' } }),
    act('C05'),
    act('C02'),
  )
  assert.deepEqual(pierced.reflect, [])
  assert.deepEqual(pierced.damage, ['S20'])

  const quiet = cues(
    duel({ turn: 3, player: { heroId: 'H05' }, ai: { heroId: 'H01' } }),
    act('C03'),
    act('C05'),
  )
  assert.deepEqual(quiet.reflect, [])
  assert.deepEqual(quiet.damage, [])

  const chrono = cues(
    duel({ turn: 3, player: { heroId: 'H04' }, ai: { heroId: 'H01' } }),
    act('C02'),
    act('C05'),
  )
  assert.equal(JSON.stringify(chrono).includes('S27'), false)
  assert.ok(turnStartCues(duel({ turn: 3, player: { heroId: 'H04' } })).includes('S27'))
})

test('只使用技能播技能聲，該方沒有出牌聲', () => {
  const only = (targetId = null) => ({ cardId: null, skill: true, targetId })
  const cardSounds = ['S14', 'S15', 'S16', 'S17', 'S18']

  const heal = cues(
    duel({ player: { heroId: 'H02', hp: 6, energy: 3 }, ai: { heroId: 'H01' } }),
    only(),
    act('C05'),
  )
  assert.deepEqual(heal.show, ['S12', 'S18'])
  assert.equal(heal.show.some((id) => cardSounds.includes(id) && id !== 'S18'), false)
  assert.deepEqual(heal.mods, ['S24'])
  assert.deepEqual(heal.damage, [])

  const seal = cues(
    duel({ player: { heroId: 'H03', energy: 2 }, ai: { heroId: 'H01' } }),
    only('C01'),
    act('C03'),
  )
  assert.deepEqual(seal.show, ['S12', 'S16'])
  assert.deepEqual(seal.reflect, ['S25'])
  assert.deepEqual(seal.status, [])
  assert.equal(seal.show.includes('S14'), false)

  const both = cues(
    duel({ player: { heroId: 'H02', hp: 6, energy: 3 }, ai: { heroId: 'H03', energy: 2 } }),
    only(),
    only('C02'),
  )
  assert.deepEqual(both.show, [])
  assert.deepEqual(both.mods, ['S24'])
  assert.deepEqual(both.reflect, ['S25'])
  assert.deepEqual(both.status, [])
  assert.deepEqual(both.damage, [])

  const cancel = cues(
    duel({ player: { heroId: 'H03', energy: 2 }, ai: { heroId: 'H03', energy: 2 } }),
    only('C01'),
    only('C01'),
  )
  assert.deepEqual(cancel.show, [])
  assert.deepEqual(cancel.reflect, ['S25', 'S25'])
  assert.deepEqual(cancel.status, [])

  const noReflect = cues(
    duel({ turn: 3, player: { heroId: 'H05' }, ai: { heroId: 'H02', hp: 6, energy: 3 } }),
    act('C03'),
    only(),
  )
  assert.deepEqual(noReflect.show, ['S12', 'S16'])
  assert.deepEqual(noReflect.mods, ['S24'])
  assert.deepEqual(noReflect.reflect, [])
  assert.equal(uiCue('confirm'), 'S06')
})

test('createAudio keeps mute toggle without an AudioContext', () => {
  const audio = createAudio()
  assert.equal(audio.muted, false)
  assert.equal(audio.toggle(), true)
  assert.equal(audio.muted, true)
  assert.equal(audio.toggle(), false)
  assert.doesNotThrow(() => {
    audio.play('S01')
    audio.play('select')
    audio.play('victory')
    audio.playSequence(['S09', 'S10'])
    audio.syncMusic('M02')
    audio.fadeSfx(0.05)
  })
})

test('single-file build embeds the 29 sfx and omits music', async () => {
  const out = '/tmp/card-battle-single.html'
  const { stdout } = await execFileAsync(process.execPath, ['scripts/build-single.js', out], { cwd: root })
  const html = readFileSync(out, 'utf8')
  const embedded = html.match(/data:audio\/mpeg;base64,/g) || []
  assert.equal(embedded.length, 29)
  assert.equal(html.includes('./assets/audio/music/'), false)
  assert.equal(html.includes('./assets/audio/sfx/'), false)
  assert.equal(html.includes('localStorage'), false)
  assert.equal(html.includes('sessionStorage'), false)
  assert.match(html, /開始對戰/)
  assert.ok(html.length < 2_500_000, `single file too large: ${html.length}`)
  assert.match(stdout, /music omitted/)
  console.log(stdout.trim())
})
