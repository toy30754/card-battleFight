import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ART } from '../src/art.js'
import { HERO_LIST, HEROES } from '../src/data.js'
import { makeFighter } from '../src/engine.js'
import { skillPopupHtml } from '../src/skill-popup.js'

test('盲局點對手肖像只顯示身分未揭曉，不洩漏角色或技能', () => {
  const html = skillPopupHtml({
    blind: true,
    hero: HEROES.H02,
    fighter: makeFighter('H02', { hp: 6, energy: 3 }),
    turn: 1,
    who: '對手',
  })
  assert.match(html, /data-testid="skill-popup"/)
  assert.match(html, /role="dialog"/)
  assert.match(html, /aria-modal="true"/)
  assert.match(html, /data-testid="skill-popup-title">身分未揭曉</)
  assert.match(html, /data-testid="skill-popup-blind"/)
  assert.match(html, /data-testid="skill-popup-close"/)
  assert.equal(html.includes(ART.heroes.H02), false)
  assert.ok(html.includes(ART.unknown))
  for (const hero of HERO_LIST) {
    assert.equal(html.includes(hero.name), false, hero.name)
    assert.equal(html.includes(hero.skillName), false, hero.skillName)
    assert.equal(html.includes(hero.skillDesc.slice(0, 10)), false, hero.id)
  }
  assert.equal(html.includes('localStorage') || html.includes('sessionStorage'), false)
})

test('已揭露時，自己與對手的技能彈窗都列出費用、冷卻、剩餘冷卻與解鎖', () => {
  for (const hero of HERO_LIST) {
    const html = skillPopupHtml({
      hero,
      fighter: makeFighter(hero.id, { hp: 6, energy: 4, skillReadyTurn: 2 }),
      turn: 2,
      who: hero.id === 'H02' ? '你' : '對手',
    })
    assert.ok(html.includes(hero.name), hero.name)
    assert.ok(html.includes(hero.skillName), hero.skillName)
    assert.ok(html.includes(ART.heroes[hero.id]), hero.id)
    assert.match(html, /data-testid="skill-popup-kind"/)
    assert.match(html, /data-testid="skill-popup-cost"/)
    assert.match(html, /data-testid="skill-popup-cd"/)
    assert.match(html, /data-testid="skill-popup-remaining"/)
    assert.match(html, /data-testid="skill-popup-unlock"/)
    assert.ok(html.includes(hero.skillDesc.slice(0, 12)), hero.skillDesc)
    assert.match(html, /role="button"|type="button"/)
    if (hero.triggerType === 'PASSIVE_TURN') {
      assert.match(html, /被動/)
      assert.match(html, /被動技能，自動發動/)
    } else {
      assert.match(html, /主動/)
      assert.match(html, /已解鎖/)
      assert.match(html, /本回合可施放/)
    }
  }

  const locked = skillPopupHtml({
    hero: HEROES.H02,
    fighter: makeFighter('H02', { hp: 6, energy: 3 }),
    turn: 1,
    who: '你',
  })
  assert.match(locked, /聖騎士/)
  assert.match(locked, /聖光祝禱/)
  assert.match(locked, /3 能量/)
  assert.match(locked, /冷卻 3 回合/)
  assert.match(locked, /尚未解鎖（第 2 回合）/)
  assert.equal(locked.includes('身分未揭曉'), false)

  const cooling = skillPopupHtml({
    hero: HEROES.H03,
    fighter: makeFighter('H03', { hp: 8, energy: 2, skillReadyTurn: 6 }),
    turn: 3,
    who: '對手',
  })
  assert.match(cooling, /影賊/)
  assert.match(cooling, /暗影背刺/)
  assert.match(cooling, /1 能量/)
  assert.match(cooling, /冷卻 2 回合/)
  assert.match(cooling, /穿透/)
  assert.match(cooling, /尚餘 3 回合/)
  assert.match(cooling, /已解鎖，冷卻中/)

  const berserker = skillPopupHtml({
    hero: HEROES.H01,
    fighter: makeFighter('H01', { hp: 8, energy: 4 }),
    turn: 2,
    who: '你',
  })
  assert.match(berserker, /扣 1 血/)
  assert.match(berserker, /冷卻 2 回合/)
})
