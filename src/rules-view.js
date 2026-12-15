/**
 * 規則視窗的圖解。數字全部來自 data.js / engine.js，不另寫一套規則。
 * 血量與能量上限、開局值、卡費攻防、對撞淨差都在渲染時讀取。
 */
import { ART, HERO_RIM } from './art.js'
import { CARD_LIST, CARDS, HERO_LIST, HEROES, MAX_ENERGY, MAX_HP, START_ENERGY, START_HP } from './data.js'
import { baseExchangeDelta } from './engine.js'
import { clockIcon } from './icons.js'
import {
  DEFAULT_PRESET_ID,
  SUDDEN_RESULT_TEXT,
  TIME_UP_RESULT_TEXT,
  TIMER_PRESETS,
  formatClock,
  presetById,
} from './timers.js'

const PLAY = {
  C01: '1 費打 1 血，用來試探或收殘血。',
  C02: '3 費打 3 血，專打沒防的人與發呆。',
  C03: '1 費防 3。拿來擋重擊，還能賺能量。',
  C04: '2 費攻 1 防 1。輕擊打來，你反賺 1 血。',
  C05: '0 費，結算後再 +1 能量。血夠時用來存大招。',
}

const HERO_TIP = {
  H01: '只能搭輕擊、重擊、反擊架勢：攻擊 +1，並忽略 1 防。',
  H02: '結算前回 2 血（上限 10）。滿血時不能放。',
  H03: '猜對手這回合出哪張牌（5 選 1，含發呆）：猜中造成 2 點穿透傷害，回 1 能量。',
  H04: '該回合所有手牌費用 -1，最低降到 0。',
  H05: '該回合防禦 +1；你沒受傷且對方有攻擊，就反彈 1 點。',
}

/** 玩家視角的核心猜拳。淨差由 baseExchangeDelta 現算。 */
const PAIRS = [
  { you: 'C03', them: 'C02', line: '1 費擋下重擊，能量淨賺。' },
  { you: 'C02', them: 'C05', line: '重擊打中發呆，傷害直接進血。' },
  { you: 'C05', them: 'C03', line: '對方空防時發呆，不掉血還存能。' },
  { you: 'C04', them: 'C01', line: '反擊架勢懲罰輕擊，你多賺血。' },
  { you: 'C03', them: 'C01', line: '大防禦對上輕擊，能量不賺。' },
]

const EXAMPLE_MISSING = 'C02'

function rulesEsc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function rulesSign(n) {
  return n > 0 ? `+${n}` : String(n)
}

function rulesBars(filled, max, kind, testid) {
  let cells = ''
  for (let i = 0; i < max; i += 1) cells += `<i class="${i < filled ? 'on' : ''}"></i>`
  return `<span class="segs ${kind}" data-testid="${testid}" data-segments="${max}" data-filled="${filled}">${cells}</span>`
}

function miniCard(card, { missing = false, lifted = false } = {}) {
  const gap = missing ? ' rg-gap' : ''
  const lift = lifted ? ' rg-lift' : ''
  const missingAttr = missing ? ' data-missing="1"' : ''
  return `
    <div class="rg-mini${gap}${lift}" data-card="${card.id}"${missingAttr}>
      <span class="rg-mini-art">
        <img src="${ART.cards[card.id]}" alt="" />
        ${missing ? '<span class="rg-miss">缺</span>' : ''}
      </span>
      <span class="rg-mini-name">${rulesEsc(card.name)}</span>
    </div>
  `
}

function mockHandCard(card, selected) {
  const buff = card.energyGain ? `<span class="rg-buff">+${card.energyGain}</span>` : ''
  return `
    <div class="play-card${selected ? ' selected' : ''}">
      ${buff}
      <span class="coin">${card.cost}</span>
      <img src="${ART.cards[card.id]}" alt="" />
      <span class="card-name">${rulesEsc(card.name)}</span>
      <span class="stats">攻 ${card.attack} / 防 ${card.defense}</span>
    </div>
  `
}

function legendItem(swatch, text) {
  return `<li><span class="rg-swatch ${swatch}" aria-hidden="true"></span><span>${text}</span></li>`
}

function catalogCard(card) {
  const gain = card.energyGain ? `<span class="rg-gain">回能 +${card.energyGain}</span>` : ''
  return `
    <article class="rg-card" data-testid="rules-card-${card.id}" data-cost="${card.cost}" data-attack="${card.attack}" data-defense="${card.defense}" data-gain="${card.energyGain}">
      <img src="${ART.cards[card.id]}" alt="${rulesEsc(card.name)}" />
      <div class="rg-card-body">
        <div class="rg-card-top">
          <b>${rulesEsc(card.name)}</b>
          <span class="coin">${card.cost}</span>
          <span class="rg-atk">攻 ${card.attack}</span>
          <span class="rg-def">防 ${card.defense}</span>
          ${gain}
        </div>
        <p>${rulesEsc(PLAY[card.id] || card.blurb)}</p>
      </div>
    </article>
  `
}

function pairChip(pair) {
  const you = CARDS[pair.you]
  const them = CARDS[pair.them]
  const delta = baseExchangeDelta(you.id, them.id)
  return `
    <article class="rg-pair" data-you="${you.id}" data-them="${them.id}" data-hp="${delta.hp}" data-energy="${delta.energy}">
      <div class="rg-pair-vs">
        <img src="${ART.cards[you.id]}" alt="" />
        <b>${rulesEsc(you.name)}</b>
        <span class="rg-ke">克</span>
        <img src="${ART.cards[them.id]}" alt="" />
        <b>${rulesEsc(them.name)}</b>
        <span class="rg-delta">血 ${rulesSign(delta.hp)} · 能 ${rulesSign(delta.energy)}</span>
      </div>
      <p>${rulesEsc(pair.line)}</p>
    </article>
  `
}

function heroChip(hero) {
  return `
    <article class="rg-hero">
      <img src="${ART.heroes[hero.id]}" alt="" style="--rim:${HERO_RIM[hero.id]}" />
      <div>
        <div class="rg-card-top">
          <b>${rulesEsc(hero.name)}</b>
          <span class="rg-cost">${rulesEsc(hero.costLabel)}</span>
        </div>
        <p>【${rulesEsc(hero.skillName)}】${rulesEsc(HERO_TIP[hero.id] || '')}</p>
      </div>
    </article>
  `
}

function deckRows() {
  const full = CARD_LIST.map((card) => miniCard(card)).join('')
  const dealt = CARD_LIST.map((card) => miniCard(card, { missing: card.id === EXAMPLE_MISSING })).join('')
  return `
    <div class="rg-deck" data-testid="rules-draw-callout" data-deck="${CARD_LIST.length}" data-hand="4">
      <div class="rg-ratio" aria-hidden="true"><b>5</b><span>→</span><b>4</b></div>
      <p class="rg-banner">牌庫共 5 張基礎卡 → 每回合隨機只抽 4 張</p>
      <p class="rg-deck-label">牌庫 ${CARD_LIST.length} 張，每張都在</p>
      <div class="rg-deck-row" aria-hidden="true">${full}</div>
      <div class="rg-next" aria-hidden="true"></div>
      <p class="rg-deck-label">本回合手上只留 4 張</p>
      <div class="rg-deck-row" aria-hidden="true">${dealt}</div>
      <p class="rg-note">灰掉的那張本回合沒抽到（這手示範少了${rulesEsc(CARDS[EXAMPLE_MISSING].name)}）。每回合少的都會換，所以你不會同時拿滿 5 張。</p>
    </div>
  `
}

function timerBoard() {
  const standard = presetById(DEFAULT_PRESET_ID)
  const options = TIMER_PRESETS.map((preset) => {
    const on = preset.id === DEFAULT_PRESET_ID
    return `<div class="preset-option${on ? ' selected' : ''}" data-preset="${preset.id}"><span class="radio" aria-hidden="true"></span><span>${rulesEsc(preset.label)}${on ? '<em>預設</em>' : ''}</span></div>`
  }).join('')
  return `
    <div class="rg-time-board" data-testid="rules-timer-presets">
      <div class="rg-time-clocks" aria-hidden="true">
        <div class="turn-clock">回合 ${formatClock(standard.turnSeconds * 1000)}</div>
        <div class="match-clock">${clockIcon()}<b>${formatClock(standard.matchSeconds * 1000)}</b></div>
        <div class="sudden-banner"><b>驟死</b><span>血量相同</span></div>
      </div>
      <div class="preset-stack">${options}</div>
    </div>
  `
}

export function rulesModalHtml() {
  const mockCards = [CARDS.C01, CARDS.C02, CARDS.C05]
  return `
    <div class="overlay" data-testid="rules-modal">
      <div class="sheet rules-sheet" role="dialog" aria-modal="true" aria-labelledby="rules-title" data-scroll-anchor="rules">
        <div class="rg-sticky">
          <div class="rg-head">
            <h2 id="rules-title">規則</h2>
            <button class="gold rg-close" type="button" data-action="close-rules" data-testid="rules-close">關閉</button>
          </div>
          <nav class="rg-tabs" aria-label="規則章節">
            <button type="button" data-action="rules-jump" data-target="ui">畫面</button>
            <button type="button" data-action="rules-jump" data-target="cards">五張牌</button>
            <button type="button" data-action="rules-jump" data-target="flow">流程</button>
            <button type="button" data-action="rules-jump" data-target="matchup">剋制</button>
            <button type="button" data-action="rules-jump" data-target="time">計時</button>
          </nav>
        </div>
        <div class="rg-body">
          <section class="rg-sec" data-rules-section="ui" data-testid="rules-ui">
            <h3>畫面怎麼看</h3>
            <div class="rg-stage" aria-hidden="true">
              <div class="rg-who">
                <div class="rg-ava">
                  <img src="${ART.unknown}" alt="" />
                  <span class="rg-q">?</span>
                </div>
                <div class="rg-who-bars">
                  <div class="rg-who-name">？？？ <em>盲局</em></div>
                  <div class="seg-row"><span>血</span>${rulesBars(START_HP, MAX_HP, 'hp', 'rules-hp-bar')}<b class="num" data-testid="rules-start-hp">${START_HP}</b></div>
                  <div class="seg-row"><span>能</span>${rulesBars(START_ENERGY, MAX_ENERGY, 'energy', 'rules-energy-bar')}<b class="num" data-testid="rules-start-energy">${START_ENERGY}</b></div>
                </div>
              </div>
              <div class="rg-actions">
                <div class="rg-skill"><span>英雄技能</span><small>第 2 回合解鎖</small></div>
                <div class="rg-confirm">確認出牌</div>
              </div>
              <div class="rg-hand">
                ${mockCards.map((card) => mockHandCard(card, card.id === 'C02')).join('')}
              </div>
            </div>
            <ul class="rg-legend">
              ${legendItem('hp', '紅條血量：10 格，歸 0 就輸。')}
              ${legendItem('en', '藍條能量：出牌與技能消耗；第 1 回合不補，之後每回合 +1。')}
              ${legendItem('q', '盲局 ?：第 1 回合看不到對手角色。')}
              ${legendItem('gold', '手牌金框上浮，再按「確認出牌」。')}
              ${legendItem('skill', '英雄技能鈕：第 2 回合解鎖。')}
              ${legendItem('only', '只使用技能：攻 0、防 0、不加能量。')}
              ${legendItem('buff', '綠色：回復、回能或減費。')}
            </ul>
            <h3 class="rg-sub">五名角色的技能</h3>
            <div class="rg-heroes">
              ${HERO_LIST.map(heroChip).join('')}
            </div>
            <p class="rg-note">主動技能第 2 回合才解鎖。CD 2 若在第 2 回合施放，第 5 回合才能再用。聖騎士與影賊的能量技可以不打出卡牌、只使用技能：該方攻 0、防 0，不加能量。狂戰士仍須搭配攻擊牌。</p>
          </section>

          <section class="rg-sec" data-rules-section="cards" data-testid="rules-cards">
            <h3>五張基礎牌</h3>
            ${deckRows()}
            <div class="rg-catalog">
              ${CARD_LIST.map(catalogCard).join('')}
            </div>
          </section>

          <section class="rg-sec" data-rules-section="flow" data-testid="rules-flow">
            <h3>一局怎麼打</h3>
            <ol class="rg-flow">
              <li class="rg-step">
                <span class="rg-num">1</span>
                <div class="rg-step-body">
                  <div class="rg-step-visual" aria-hidden="true">
                    <span class="rg-q rg-q-lg">?</span>
                    <span class="rg-lock">技能鎖定</span>
                  </div>
                  <b>開局盲局</b>
                  <p>選好角色後，第 1 回合雙方角色先隱藏、技能暫鎖。先盲打一回合試探。活過這回合才揭曉身分。</p>
                </div>
              </li>
              <li class="rg-join" aria-hidden="true"></li>
              <li class="rg-step">
                <span class="rg-num">2</span>
                <div class="rg-step-body">
                  <div class="rg-step-visual" aria-hidden="true">
                    ${miniCard(CARDS.C01)}
                    ${miniCard(CARDS.C03, { lifted: true })}
                    ${miniCard(CARDS.C04)}
                    ${miniCard(CARDS.C05)}
                  </div>
                  <b>每回合抽 4 張、同時暗出</b>
                  <p>從手上 4 張挑 1 張。第 2 回合起可再搭英雄技能；能量夠時也可以只使用技能（攻 0、防 0、不加能量）。雙方同時鎖定，對方出什麼要等翻牌才知道。</p>
                </div>
              </li>
              <li class="rg-join" aria-hidden="true"></li>
              <li class="rg-step">
                <span class="rg-num">3</span>
                <div class="rg-step-body">
                  <b>翻牌結算</b>
                  <ol class="rg-settle">
                    <li><span>1</span><div><b>費用與狀態</b><p>先扣卡費與技能。發呆最後 +1 能量。時空法師在第 3、6、9… 回合費用 -1。</p></div></li>
                    <li><span>2</span><div><b>攻防抵銷</b><p>攻擊先扣掉對方防禦。狂戰士技能可再打穿 1 點。</p></div></li>
                    <li><span>3</span><div><b>扣血／反擊</b><p>沒擋住的同時扣血。荊棘在第 3、6、9… 回合，你沒受傷且對方有攻擊就反彈 1 點。影賊猜中時，也在這一步造成 2 點穿透。</p></div></li>
                  </ol>
                </div>
              </li>
              <li class="rg-join" aria-hidden="true"></li>
              <li class="rg-step">
                <span class="rg-num">4</span>
                <div class="rg-step-body">
                  <div class="rg-end" aria-hidden="true">
                    <span class="rg-end-win">血 0 · 勝</span>
                    <span class="rg-end-draw">同時 0 · 平手</span>
                    <span class="rg-end-next">下回合 +1 能 · 重抽 4 張</span>
                  </div>
                  <b>回合結束與勝負</b>
                  <p>手牌清空，下回合重抽 4 張。第 2 回合起，回合開始能量 +1（上限 ${MAX_ENERGY}）。先把對手血量打到 0 就贏。沒有回合上限；雙方同時歸零才算平手。選牌另有計時，見「計時」。</p>
                </div>
              </li>
            </ol>
          </section>

          <section class="rg-sec" data-rules-section="time" data-testid="rules-time">
            <h3>計時與驟死</h3>
            ${timerBoard()}
            <ul class="rg-legend">
              ${legendItem('gold', '回合鐘在確認鈕旁。歸零就隨機打出一張付得起的牌，已勾的技能會取消。')}
              ${legendItem('en', '總時間在上方。只計算你選牌的時間。')}
              ${legendItem('hp', `${TIME_UP_RESULT_TEXT}。這一手不打。`)}
              ${legendItem('q', `血量一樣就驟死，再打到分出勝負。${SUDDEN_RESULT_TEXT}。`)}
            </ul>
            <p class="rg-note">翻牌結算、第 1 回合揭露身分，以及規則、設定、技能、戰況視窗打開時，兩個計時都暫停。電腦出牌不計時。對局中更改方案，下一局才套用；重新整理後回到預設。</p>
          </section>

          <section class="rg-sec" data-rules-section="matchup" data-testid="rules-matchup">
            <h3>一眼看懂剋制</h3>
            <p class="rg-note">你的牌在左。數字是基礎對撞的血量差與能量差，不含角色技能，也不含每回合自然回能。</p>
            <div class="rg-pairs">
              ${PAIRS.map(pairChip).join('')}
            </div>
          </section>
        </div>
      </div>
    </div>
  `
}
