import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readScrollAnchors, writeScrollAnchors } from '../src/scroll-anchor.js'

function anchor(id, top, left = 0) {
  return {
    scrollTop: top,
    scrollLeft: left,
    getAttribute(name) {
      return name === 'data-scroll-anchor' ? id : null
    },
  }
}

function rootOf(nodes) {
  return {
    querySelectorAll(selector) {
      if (selector !== '[data-scroll-anchor]') return []
      return nodes.filter((node) => node.getAttribute('data-scroll-anchor'))
    },
    querySelector(selector) {
      const match = /^\[data-scroll-anchor="([a-z0-9_-]+)"\]$/i.exec(selector)
      if (!match) return null
      return nodes.find((node) => node.getAttribute('data-scroll-anchor') === match[1]) ?? null
    },
  }
}

test('readScrollAnchors 記錄每個捲動區塊的位移', () => {
  const read = readScrollAnchors(rootOf([
    anchor('heroes', 147, 0),
    anchor('rules', 40, 12),
    anchor('', 9),
    anchor('bad id', 3),
  ]))
  assert.deepEqual(read, [
    { id: 'heroes', top: 147, left: 0 },
    { id: 'rules', top: 40, left: 12 },
  ])
})

test('writeScrollAnchors 把位移補回重畫後的同一區塊', () => {
  const heroes = anchor('heroes', 0, 4)
  const rules = anchor('rules', 0, 0)
  writeScrollAnchors(rootOf([heroes, rules]), [
    { id: 'heroes', top: 147, left: 0 },
    { id: 'rules', top: 80, left: 24 },
  ])
  assert.equal(heroes.scrollTop, 147)
  assert.equal(heroes.scrollLeft, 0)
  assert.equal(rules.scrollTop, 80)
  assert.equal(rules.scrollLeft, 24)
})

test('writeScrollAnchors 略過下一畫面不存在的錨點，新畫面維持預設頂端', () => {
  const battle = anchor('battle', 0, 0)
  writeScrollAnchors(rootOf([battle]), [
    { id: 'heroes', top: 320, left: 8 },
    { id: 'heroes";alert(1)', top: 1, left: 1 },
    { id: 'battle', top: 0, left: 0 },
  ])
  assert.equal(battle.scrollTop, 0)
  assert.equal(battle.scrollLeft, 0)
})
