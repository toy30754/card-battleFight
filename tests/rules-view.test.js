import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { ART } from '../src/art.js'
import { CARD_LIST, CARDS, HERO_LIST, MAX_ENERGY, MAX_HP, START_ENERGY, START_HP } from '../src/data.js'
import { baseExchangeDelta } from '../src/engine.js'
import { rulesModalHtml } from '../src/rules-view.js'

test('規則圖解使用開局血量、能量與 10 格血條／能量條', () => {
  assert.equal(START_HP, 10)
  assert.equal(START_ENERGY, 4)
  assert.equal(MAX_HP, 10)
  assert.equal(MAX_ENERGY, 10)
  const html = rulesModalHtml()
  assert.match(html, /data-testid="rules-start-hp">10</)
  assert.match(html, /data-testid="rules-start-energy">4</)
  assert.match(html, /data-testid="rules-hp-bar"[^>]*data-segments="10"[^>]*data-filled="10"/)
  assert.match(html, /data-testid="rules-energy-bar"[^>]*data-segments="10"[^>]*data-filled="4"/)
  assert.match(html, /data-scroll-anchor="rules"/)
  assert.equal(html.includes('localStorage') || html.includes('sessionStorage'), false)
})

test('規則圖解標明牌庫 5 張、每回合只抽 4 張，並用真實卡圖', () => {
  const html = rulesModalHtml()
  assert.match(html, /牌庫共 5 張基礎卡 → 每回合隨機只抽 4 張/)
  assert.match(html, /data-testid="rules-draw-callout"[^>]*data-deck="5"[^>]*data-hand="4"/)
  assert.equal((html.match(/data-missing="1"/g) || []).length, 1)
  assert.match(html, /這手示範少了重擊/)
  for (const card of CARD_LIST) {
    const tag = `data-testid="rules-card-${card.id}" data-cost="${card.cost}" data-attack="${card.attack}" data-defense="${card.defense}" data-gain="${card.energyGain}"`
    assert.ok(html.includes(tag), tag)
    assert.ok(html.includes(ART.cards[card.id]), ART.cards[card.id])
    assert.ok(html.includes(card.name))
  }
  const guard = CARDS.C03
  assert.equal(guard.cost, 1)
  assert.equal(guard.attack, 0)
  assert.equal(guard.defense, 3)
})

test('規則圖解含畫面標註、結算流程，以及沒有回合上限的平手規則', () => {
  const html = rulesModalHtml()
  for (const line of [
    '紅條血量：10 格，歸 0 就輸。',
    '藍條能量：出牌與技能消耗；第 1 回合不補，之後每回合 +1。',
    '盲局 ?：第 1 回合看不到對手角色。',
    '手牌金框上浮，再按「確認出牌」。',
    '英雄技能鈕：第 2 回合解鎖。',
    '只使用技能：攻 0、防 0、不加能量。',
    '聖騎士與影賊的能量技可以不打出卡牌、只使用技能：該方攻 0、防 0，不加能量。',
    '開局盲局',
    '每回合抽 4 張、同時暗出',
    '費用與狀態',
    '攻防抵銷',
    '扣血／反擊',
    '沒有回合上限；雙方同時歸零才算平手。',
    '先把對手血量打到 0 就贏。',
  ]) {
    assert.ok(html.includes(line), line)
  }
  for (const hero of HERO_LIST) {
    assert.ok(html.includes(hero.name), hero.name)
    assert.ok(html.includes(hero.skillName), hero.skillName)
    assert.ok(html.includes(hero.costLabel), hero.costLabel)
  }
  assert.match(html, /暗影背刺/)
  assert.match(html, /1 能量 · CD 2/)
  assert.match(html, /猜中造成 2 點穿透傷害/)
  assert.match(html, /data-rules-section="ui"/)
  assert.match(html, /data-rules-section="cards"/)
  assert.match(html, /data-rules-section="flow"/)
  assert.match(html, /data-rules-section="matchup"/)
})

test('剋制條的血量差與能量差跟規則引擎一致', () => {
  const html = rulesModalHtml()
  const pairs = [
    ['C03', 'C02'],
    ['C02', 'C05'],
    ['C05', 'C03'],
    ['C04', 'C01'],
    ['C03', 'C01'],
  ]
  for (const [you, them] of pairs) {
    const delta = baseExchangeDelta(you, them)
    const tag = `data-you="${you}" data-them="${them}" data-hp="${delta.hp}" data-energy="${delta.energy}"`
    assert.ok(html.includes(tag), tag)
    assert.ok(html.includes(`血 ${delta.hp > 0 ? `+${delta.hp}` : delta.hp} · 能 ${delta.energy > 0 ? `+${delta.energy}` : delta.energy}`))
  }
  assert.deepEqual(baseExchangeDelta('C03', 'C02'), { hp: 0, energy: 2 })
  assert.deepEqual(baseExchangeDelta('C04', 'C01'), { hp: 1, energy: -1 })
  assert.deepEqual(baseExchangeDelta('C02', 'C05'), { hp: 3, energy: -4 })
})

test('規則視窗腳本不碰儲存，捲動錨點仍掛在規則面板上', () => {
  const source = readFileSync(new URL('../src/rules-view.js', import.meta.url), 'utf8')
  assert.equal(source.includes('localStorage'), false)
  assert.equal(source.includes('sessionStorage'), false)
  assert.match(source, /data-scroll-anchor="rules"/)
})
