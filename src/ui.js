import { CARD_LIST, CARDS, HEROES, HERO_LIST, SEALABLE_IDS } from './data.js'
import {
  adjustedCost,
  applyActions,
  baseExchangeDelta,
  cooldownRemaining,
  createMatch,
  isPassiveTurn,
  passiveCountdown,
  reconcileIntent,
  skillAvailability,
  validateAction,
} from './engine.js'
import { chooseAiAction } from './ai.js'
import { ART, HERO_RIM } from './art.js'
import { clockIcon, skillGlyph, speakerIcon } from './icons.js'
import { createAudio } from './audio.js'
import { readScrollAnchors, writeScrollAnchors } from './scroll-anchor.js'

const FAST = new URLSearchParams(location.search).has('instant')
const STEP_MS = FAST ? 20 : 560
const REVEAL_MS = FAST ? 30 : 1600

const OUTCOME_COPY = {
  victory: { title: '勝利', text: '對手血量歸零。這一局是你的。' },
  defeat: { title: '敗北', text: '你的血量歸零。下一局可以換個讀法。' },
  draw: { title: '平手', text: '雙方同時倒下，這一局沒有勝者。' },
}

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function segments(current, max, kind) {
  const shown = Math.max(0, Math.min(max, Math.round(current)))
  let cells = ''
  for (let i = 0; i < max; i += 1) cells += `<i class="${i < shown ? 'on' : ''}"></i>`
  return `<span class="segs ${kind}${kind === 'hp' && shown <= 3 ? ' low' : ''}">${cells}</span>`
}

function portrait(src, rim, alt) {
  return `<img class="avatar" src="${src}" alt="${esc(alt)}" style="--rim:${rim}" />`
}

function floater(key, floaters) {
  const hit = floaters.find((item) => item.key === key)
  if (!hit) return ''
  const cls = hit.d > 0 ? 'up' : 'down'
  const text = hit.d > 0 ? `+${hit.d}` : String(hit.d)
  return `<span class="floater ${cls}">${text}</span>`
}

function releaseFocus(container) {
  const active = document.activeElement
  if (!active || active === document.body || active === document.documentElement) return
  if (typeof active.blur !== 'function' || !container.contains(active)) return
  active.blur()
}

export function mount(root) {
  const audio = createAudio()
  let screen = 'select'
  let picked = null
  let match = null
  let intent = { cardId: null, skill: false, targetId: null }
  let notice = ''
  let presentation = null
  let rulesOpen = false
  let logOpen = false
  let pickerOpen = false
  let token = 0
  let timer = 0

  root.addEventListener('click', (event) => {
    const node = event.target.closest('[data-action]')
    if (!node || !root.contains(node)) return
    onAction(node.dataset.action, node.dataset)
  })

  function render() {
    // innerHTML 會拆掉節點，捲動位置一併歸零。先記住錨點，重畫後補回仍在畫面上的區塊。
    const anchors = readScrollAnchors(root)
    const pageX = window.scrollX
    const pageY = window.scrollY
    releaseFocus(root)
    syncIntent()
    root.innerHTML = shell(screen === 'select' ? selectHtml() : battleHtml())
    writeScrollAnchors(root, anchors)
    const log = root.querySelector('.log-list')
    if (log) log.scrollTop = log.scrollHeight
    if (window.scrollX !== pageX || window.scrollY !== pageY) window.scrollTo(pageX, pageY)
  }

  function syncIntent() {
    if (!match || presentation || screen !== 'battle') return
    if (intent.cardId && !match.player.hand.includes(intent.cardId)) {
      intent = { cardId: null, skill: false, targetId: null }
    }
    const next = reconcileIntent(match, 'player', intent)
    if (next.skill !== intent.skill || next.targetId !== intent.targetId) {
      intent = { cardId: intent.cardId, skill: next.skill, targetId: next.targetId }
      if (next.notice) notice = next.notice
    }
    if (intent.skill && match.player.heroId === 'H03' && !intent.targetId) notice = '請選擇封印目標'
  }

  function onAction(action, data) {
    if (action === 'mute') {
      audio.toggle()
      render()
      return
    }
    if (action === 'rules') {
      rulesOpen = true
      render()
      return
    }
    if (action === 'close-rules') {
      rulesOpen = false
      render()
      return
    }
    if (action === 'pick') {
      picked = data.hero
      audio.play('select')
      render()
      return
    }
    if (action === 'start') {
      if (!picked) return
      startMatch(picked, HERO_LIST[Math.floor(Math.random() * HERO_LIST.length)].id)
      return
    }
    if (action === 'reselect') {
      stopPresentation()
      screen = 'select'
      match = null
      intent = { cardId: null, skill: false, targetId: null }
      notice = ''
      pickerOpen = false
      render()
      return
    }
    if (action === 'again' && match) {
      startMatch(match.player.heroId, match.ai.heroId)
      return
    }
    if (action === 'log') {
      logOpen = !logOpen
      render()
      return
    }
    if (action === 'card' && canChoose()) {
      intent = { ...intent, cardId: data.card }
      const next = reconcileIntent(match, 'player', intent)
      intent = { cardId: next.cardId, skill: next.skill, targetId: next.targetId }
      notice = next.notice || ''
      audio.play('select')
      render()
      return
    }
    if (action === 'skill' && canChoose()) {
      toggleSkill()
      return
    }
    if (action === 'open-seal' && canChoose()) {
      pickerOpen = true
      render()
      return
    }
    if (action === 'close-seal') {
      pickerOpen = false
      render()
      return
    }
    if (action === 'seal' && canChoose()) {
      intent = { ...intent, skill: true, targetId: data.card }
      const next = reconcileIntent(match, 'player', intent)
      intent = { cardId: intent.cardId, skill: next.skill, targetId: next.targetId }
      notice = next.notice || (intent.skill ? `已指定封印「${CARDS[data.card].name}」` : '')
      pickerOpen = false
      audio.play('select')
      render()
      return
    }
    if (action === 'confirm' && canChoose()) {
      lockIn()
      return
    }
    if (action === 'skip') {
      skipPresentation()
      return
    }
    if (action === 'continue') {
      finishPresentation()
    }
  }

  function canChoose() {
    return screen === 'battle' && match && match.phase === 'action' && !presentation
  }

  function toggleSkill() {
    const hero = HEROES[match.player.heroId]
    const availability = skillAvailability(match, 'player')
    if (availability.state !== 'ready') {
      notice = availability.message
      render()
      return
    }
    if (hero.id === 'H03' && !intent.skill) {
      pickerOpen = true
      render()
      return
    }
    intent = { ...intent, skill: !intent.skill, targetId: intent.skill ? null : intent.targetId }
    const next = reconcileIntent(match, 'player', intent)
    intent = { cardId: intent.cardId, skill: next.skill, targetId: next.targetId }
    notice = next.notice || ''
    audio.play('select')
    render()
  }

  function startMatch(playerHeroId, aiHeroId) {
    stopPresentation()
    match = createMatch({ playerHeroId, aiHeroId, rng: Math.random })
    screen = 'battle'
    intent = { cardId: null, skill: false, targetId: null }
    notice = ''
    pickerOpen = false
    rulesOpen = false
    presentation = null
    render()
  }

  function lockIn() {
    const next = reconcileIntent(match, 'player', intent)
    intent = { cardId: next.cardId, skill: next.skill, targetId: next.targetId }
    if (!intent.cardId) {
      notice = '請選擇一張卡牌'
      render()
      return
    }
    const action = { cardId: intent.cardId, skill: intent.skill, targetId: intent.targetId }
    const check = validateAction(match, 'player', action)
    if (!check.ok) {
      notice = check.message
      render()
      return
    }
    const before = {
      turn: match.turn,
      playerHp: match.player.hp,
      playerEnergy: match.player.energy,
      aiHp: match.ai.hp,
      aiEnergy: match.ai.energy,
    }
    const aiAction = chooseAiAction(match, Math.random)
    const result = applyActions(match, action, aiAction, Math.random)
    audio.play('confirm')
    notice = ''
    pickerOpen = false
    startPresentation(before, result)
  }

  function startPresentation(before, result) {
    const myToken = ++token
    const steps = buildSteps(result.exchange)
    presentation = {
      mode: 'steps',
      index: 0,
      steps,
      revealPending: result.reveal,
      resolvedTurn: before.turn,
      exchange: result.exchange,
      shown: { ...before },
      floaters: [],
    }
    applyStep(0)
    render()
    schedule(myToken, STEP_MS)
  }

  function schedule(myToken, delay) {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (myToken !== token || !presentation) return
      advance(myToken)
    }, delay)
  }

  function advance(myToken) {
    if (!presentation || myToken !== token) return
    if (presentation.mode === 'steps') {
      if (presentation.index < presentation.steps.length - 1) {
        presentation.index += 1
        applyStep(presentation.index)
        render()
        schedule(myToken, STEP_MS)
        return
      }
      if (presentation.revealPending) {
        presentation.mode = 'reveal'
        presentation.floaters = []
        audio.play('reveal')
        render()
        schedule(myToken, REVEAL_MS)
        return
      }
    }
    finishPresentation()
  }

  function applyStep(index, withSound = true) {
    const step = presentation.steps[index]
    const prev = { ...presentation.shown }
    step.apply(presentation.shown)
    presentation.floaters = ['playerHp', 'aiHp', 'playerEnergy', 'aiEnergy']
      .map((key) => ({ key, d: presentation.shown[key] - prev[key] }))
      .filter((item) => item.d !== 0)
    if (withSound && step.sound) audio.play(step.sound)
  }

  function skipPresentation() {
    if (!presentation) return
    clearTimeout(timer)
    if (presentation.mode === 'steps') {
      const last = presentation.steps.length - 1
      for (let i = 0; i <= last; i += 1) applyStep(i, false)
      presentation.index = last
      if (presentation.revealPending) {
        presentation.mode = 'reveal'
        presentation.floaters = []
        audio.play('reveal')
        render()
        schedule(token, REVEAL_MS)
        return
      }
    }
    finishPresentation()
  }

  function finishPresentation() {
    if (!presentation) return
    token += 1
    clearTimeout(timer)
    const ended = match?.phase === 'gameover'
    presentation = null
    intent = { cardId: null, skill: false, targetId: null }
    notice = ended ? '' : (match?.turnNotice || '')
    if (ended) audio.play(match.outcome)
    render()
  }

  function stopPresentation() {
    token += 1
    clearTimeout(timer)
    presentation = null
  }

  function shell(body) {
    const battle = screen === 'battle'
    return `
      <div class="phone">
        <div class="safe-top"></div>
        <header class="nav">
          <button class="icon-btn" type="button" data-action="log" data-testid="log-toggle" aria-label="戰況紀錄" ${battle ? '' : 'disabled'}>${clockIcon()}</button>
          <div class="turn-label" data-testid="turn-label">${battle ? turnLabel() : '選角'}</div>
          <div class="nav-right">
            <button class="icon-btn" type="button" data-action="mute" data-testid="mute" aria-pressed="${audio.muted}" aria-label="${audio.muted ? '開啟音效' : '關閉音效'}">${speakerIcon(audio.muted)}</button>
            <button class="icon-btn" type="button" data-action="rules" data-testid="rules" aria-label="規則">規</button>
          </div>
        </header>
        <main class="phone-body">${body}</main>
        ${rulesOpen ? rulesModal() : ''}
        ${pickerOpen ? sealModal() : ''}
        ${logOpen ? logDrawer() : ''}
      </div>
    `
  }

  function logDrawer() {
    const lines = match ? match.log : []
    return `
      <div class="overlay drawer-overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="log-title">
          <h2 id="log-title">戰況紀錄</h2>
          <div class="log-list">
            ${lines.length ? lines.map((line) => `<p class="log-line">${esc(line)}</p>`).join('') : '<p class="log-line">尚無紀錄。</p>'}
          </div>
          <div class="sheet-actions">
            ${match ? '<button class="solid" type="button" data-action="reselect" data-testid="reselect">重新選角</button>' : ''}
            <button class="gold" type="button" data-action="log">關閉</button>
          </div>
        </div>
      </div>
    `
  }

  function selectHtml() {
    return `
      <div class="select-screen">
        <p class="lede">進場前選定角色。第 1 回合盲局鎖技能，結算後揭曉身分。重新整理即開新局。</p>
        <div class="hero-grid" data-scroll-anchor="heroes">
          ${HERO_LIST.map((hero) => `
            <button class="hero-card rim${picked === hero.id ? ' selected' : ''}" type="button" data-action="pick" data-hero="${hero.id}" data-testid="hero-${hero.id}" aria-pressed="${picked === hero.id}" style="--rim:${HERO_RIM[hero.id]}">
              ${portrait(ART.heroes[hero.id], HERO_RIM[hero.id], hero.name)}
              <div>
                <h2>${esc(hero.name)}</h2>
                <div class="role">${esc(hero.role)}</div>
                <div class="skill-name">${skillGlyph(hero.id)}【${esc(hero.skillName)}】</div>
                <p class="skill-desc">${esc(hero.skillDesc)}</p>
                <div class="cost-label">${esc(hero.costLabel)}</div>
              </div>
            </button>
          `).join('')}
        </div>
        <div class="select-bar">
          <p>${picked ? `已選擇「${esc(HEROES[picked].name)}」` : '請先選擇 1 名角色'}</p>
          <button class="gold" type="button" data-action="start" data-testid="start-match" ${picked ? '' : 'disabled'}>開始對戰</button>
        </div>
      </div>
    `
  }

  function battleHtml() {
    const busy = Boolean(presentation)
    const blindHero = !match.isRevealed || (presentation?.mode === 'steps' && presentation.revealPending)
    const shown = presentation?.shown || {
      playerHp: match.player.hp,
      playerEnergy: match.player.energy,
      aiHp: match.ai.hp,
      aiEnergy: match.ai.energy,
    }
    const floaters = presentation?.floaters || []
    const step = presentation?.mode === 'steps' ? presentation.steps[presentation.index] : null
    const fx = step?.fx || ''
    return `
      <section class="battle${busy ? ' is-busy' : ''}">
        ${opponentPanel(shown, floaters, blindHero)}
        <section class="arena ${fx}" style="background-image:url('${ART.bg}')" aria-live="polite">
          ${arenaSlots(blindHero)}
          <div class="pops">${arenaPops(floaters, step)}</div>
          ${step ? `<p class="banner-kicker">${esc(step.kicker)}</p><p class="banner-title">${esc(step.title)}</p><p class="banner-lines">${step.lines.map(esc).join('<br>')}</p>` : `<p class="banner-lines">${chooseBanner()}</p>`}
          ${match.turnNotice && !busy ? `<p class="passive-note">${esc(match.turnNotice)}</p>` : ''}
        </section>
        ${playerPanel(shown, floaters, busy)}
        ${handHtml(busy)}
      </section>
      ${presentation?.mode === 'reveal' ? revealOverlay() : ''}
      ${!presentation && match.phase === 'gameover' ? resultOverlay() : ''}
    `
  }

  function turnLabel() {
    if (presentation?.mode === 'reveal') return '身分揭露'
    if (presentation?.mode === 'steps') {
      const turn = presentation.resolvedTurn
      return `第 ${turn} 回合 · ${turn === 1 ? '盲局' : '技能戰'}`
    }
    const blind = match.turn === 1 && !match.isRevealed
    return `第 ${match.turn} 回合 · ${blind ? '盲局' : '技能戰'}`
  }

  function chooseBanner() {
    const hero = HEROES[match.player.heroId]
    const bits = []
    if (match.turn === 1) bits.push('盲局：對手身分隱藏，先打出 1 張牌。')
    else bits.push('選 1 張牌，可同時宣告主動技能。')
    if (hero.id === 'H04' && isPassiveTurn(match.turn)) bits.push('時光折躍：本回合費用 -1。')
    if (hero.id === 'H05' && isPassiveTurn(match.turn)) bits.push('荊棘力場：防禦 +1，無傷則反傷。')
    return bits.map(esc).join('<br>')
  }

  function faceCard(action, heroId) {
    const card = CARDS[action.cardId]
    const hero = HEROES[heroId]
    const skill = action.skill ? `<small>【${esc(hero.skillName)}】</small>` : ''
    const target = action.targetId ? `<small>封印「${esc(CARDS[action.targetId].name)}」</small>` : ''
    return `<div class="face"><img src="${ART.cards[card.id]}" alt="" /><b>${esc(card.name)}</b>${skill}${target}</div>`
  }

  function arenaSlots(blindHero) {
    const exchange = presentation?.exchange
    const oppFace = exchange ? faceCard(exchange.aiAction, match.ai.heroId) : ''
    const flipped = exchange ? ' flipped' : ''
    const locked = !exchange ? '<span class="lock-badge">待翻</span>' : ''
    let mine = '<div class="preview empty">尚未選牌</div>'
    if (exchange) mine = faceCard(exchange.playerAction, match.player.heroId)
    else if (intent.cardId) {
      const skill = intent.skill ? `<span class="skill-flag">${skillGlyph(match.player.heroId)}已宣告</span>` : ''
      mine = `<div class="preview">${skill}<img src="${ART.cards[intent.cardId]}" alt="" /><b>${esc(CARDS[intent.cardId].name)}</b></div>`
    }
    return `
      <div class="slot opp">
        <div class="flip${flipped}">
          <div class="flip-inner">
            <img class="back" src="${ART.back}" alt="牌背" />
            <div class="front">${oppFace}</div>
          </div>
        </div>
        ${locked}
      </div>
      <div class="slot mine">${mine}</div>
    `
  }

  function arenaPops(floaters, step) {
    return floaters.map((item) => {
      const heal = item.d > 0
      const reflect = step?.fx === 'thorn' && item.d < 0
      const text = heal ? `+${item.d}` : (reflect ? `反傷 ${item.d}` : String(item.d))
      const side = item.key.startsWith('player') ? 'mine' : 'opp'
      return `<b class="pop ${heal ? 'heal' : 'harm'} ${side}">${text}</b>`
    }).join('')
  }

  function opponentPanel(shown, floaters, blindHero) {
    const hero = HEROES[match.ai.heroId]
    const name = blindHero ? '？？？' : hero.name
    const src = blindHero ? ART.unknown : ART.heroes[hero.id]
    const rim = blindHero ? '#64748B' : HERO_RIM[hero.id]
    return `
      <section class="foe">
        ${portrait(src, rim, name)}
        <div class="who-body">
          <div class="who"><h2 data-testid="opponent-name">${esc(name)}</h2><span class="role">${blindHero ? '未知對手' : esc(hero.role)}</span></div>
          <div class="seg-row"><span>血</span>${segments(shown.aiHp, 10, 'hp')}<b class="num">${Math.max(0, shown.aiHp)}</b>${floater('aiHp', floaters)}</div>
          <div class="seg-row"><span>能</span>${segments(shown.aiEnergy, 10, 'energy')}<b class="num">${shown.aiEnergy}</b>${floater('aiEnergy', floaters)}</div>
          ${blindHero ? '<span class="pill">技能隱藏</span>' : foePill()}
        </div>
      </section>
    `
  }

  function foePill() {
    const hero = HEROES[match.ai.heroId]
    const fighter = match.ai
    const text = hero.triggerType === 'PASSIVE_TURN'
      ? passiveCountdown(match.turn).text
      : (match.turn < 2 ? '第 2 回合解鎖' : (cooldownRemaining(fighter, match.turn) > 0 ? `冷卻 ${cooldownRemaining(fighter, match.turn)}` : '可施放'))
    return `<span class="pill">${skillGlyph(hero.id)}${esc(hero.skillName)} · ${esc(text)}</span>`
  }

  function playerPanel(shown, floaters, busy) {
    const hero = HEROES[match.player.heroId]
    return `
      <section class="you">
        <div class="you-stats">
          ${portrait(ART.heroes[hero.id], HERO_RIM[hero.id], hero.name)}
          <div>
            <h2 data-testid="player-name">${esc(hero.name)}</h2>
            <div class="seg-row"><span>血</span>${segments(shown.playerHp, 10, 'hp')}<b class="num">${Math.max(0, shown.playerHp)}</b>${floater('playerHp', floaters)}</div>
            <div class="seg-row"><span>能</span>${segments(shown.playerEnergy, 10, 'energy')}<b class="num">${shown.playerEnergy}</b>${floater('playerEnergy', floaters)}</div>
            <p class="notice" data-testid="notice">${esc(notice)}</p>
          </div>
        </div>
        <div class="you-actions">
          ${skillControl(busy)}
          ${busy ? '<button class="gold" type="button" data-action="skip" data-testid="skip">略過演出</button>' : (match.phase === 'gameover' ? '' : confirmButton())}
        </div>
      </section>
    `
  }

  function skillControl(busy) {
    const hero = HEROES[match.player.heroId]
    const availability = skillAvailability(match, 'player')
    if (hero.triggerType === 'PASSIVE_TURN') {
      const countdown = passiveCountdown(match.turn)
      return `<div class="skill-toggle passive" data-testid="skill-toggle">${skillGlyph(hero.id)}<span>${esc(hero.skillName)}<small>${esc(countdown.text)}</small></span></div>`
    }
    if (busy && presentation?.mode === 'steps') {
      return `<button class="skill-toggle" type="button" disabled>${skillGlyph(hero.id)}<span>結算中</span></button>`
    }
    const armed = intent.skill
    const locked = availability.state !== 'ready'
    const label = locked ? availability.message : (armed ? `已宣告${hero.id === 'H03' && intent.targetId ? ` · ${CARDS[intent.targetId].name}` : ''}` : hero.skillName)
    return `<button class="skill-toggle${armed ? ' armed' : ''}" type="button" data-action="skill" data-testid="skill-toggle" aria-pressed="${armed}" ${locked ? 'disabled' : ''}>${skillGlyph(hero.id)}<span>${esc(label)}</span></button>`
  }

  function handHtml() {
    const hero = HEROES[match.player.heroId]
    return `<div class="hand">${match.player.hand.map((id) => cardButton(id, hero)).join('')}</div>`
  }

  function cardButton(id, hero) {
    const card = CARDS[id]
    const cost = adjustedCost(hero.id, id, match.turn)
    const affordable = match.player.energy >= cost
    const selected = intent.cardId === id
    const discounted = cost !== card.cost
    let attack = card.attack
    let defense = card.defense
    if (hero.id === 'H01' && intent.skill && selected && card.isAttackCard) attack += 1
    if (hero.id === 'H05' && isPassiveTurn(match.turn)) defense += 1
    const tag = card.id === 'C05' ? '能量 +1' : `攻 ${attack} / 防 ${defense}`
    const ribbon = match.player.lastGuaranteedCardId === id ? '<span class="ribbon">必得</span>' : ''
    return `
      <button class="play-card${selected ? ' selected' : ''}${discounted ? ' discounted' : ''}" type="button" data-action="card" data-card="${id}" data-testid="card-${id}" ${affordable ? '' : 'disabled'}>
        ${ribbon}
        <span class="coin${discounted ? ' deal' : ''}">${cost}${discounted ? `<s>${card.cost}</s>` : ''}</span>
        <img src="${ART.cards[id]}" alt="" />
        <span class="card-name">${esc(card.name)}</span>
        <span class="stats">${tag}</span>
      </button>
    `
  }

  function confirmButton() {
    const hero = HEROES[match.player.heroId]
    const action = { cardId: intent.cardId, skill: intent.skill, targetId: intent.targetId }
    const check = intent.cardId ? validateAction(match, 'player', action) : { ok: false, message: '請選擇一張卡牌' }
    const cardName = intent.cardId ? CARDS[intent.cardId].name : '尚未選牌'
    const skillName = intent.skill ? ` ＋【${hero.skillName}】` : ''
    return `<button class="gold" type="button" data-action="confirm" data-testid="confirm" ${check.ok ? '' : 'disabled'}>確認出牌</button>`
  }

  function revealOverlay() {
    const player = HEROES[match.player.heroId]
    const ai = HEROES[match.ai.heroId]
    const notes = [player, ai]
      .filter((hero) => hero.triggerType === 'PASSIVE_TURN')
      .map((hero) => `${hero.name}【${hero.skillName}】${passiveCountdown(2).text}`)
    return `
      <div class="overlay" data-testid="reveal">
        <div class="reveal-panel" role="dialog" aria-modal="true" aria-labelledby="reveal-title">
          <h2 id="reveal-title">身分揭露</h2>
          <p class="reaction">${esc(player.reaction)}</p>
          <div class="reveal-grid">
            ${revealSide(player, '你')}
            <div class="vs">對</div>
            ${revealSide(ai, '對手')}
          </div>
          <p class="banner-lines">${notes.length ? esc(notes.join(' · ')) : '主動技能已解鎖。'}</p>
          <div class="center-actions">
            <button class="gold" type="button" data-action="continue" data-testid="reveal-continue">進入第 2 回合</button>
          </div>
        </div>
      </div>
    `
  }

  function revealSide(hero, who) {
    return `<div class="reveal-side" style="--rim:${HERO_RIM[hero.id]}">${portrait(ART.heroes[hero.id], HERO_RIM[hero.id], hero.name)}<div class="role">${esc(who)}</div><h3>${esc(hero.name)}</h3><p class="quote">${esc(hero.quote)}</p></div>`
  }

  function resultOverlay() {
    const copy = OUTCOME_COPY[match.outcome]
    const ai = HEROES[match.ai.heroId]
    const hiddenNote = match.turn === 1 && !match.isRevealed ? '這局在盲局中分出勝負，身分於結算後公開。' : ''
    return `
      <div class="overlay" data-testid="result">
        <div class="result-panel" role="dialog" aria-modal="true">
          <h2 class="${esc(match.outcome)}" data-testid="result-title">${esc(copy.title)}</h2>
          <p class="reaction">${esc(copy.text)}</p>
          <div class="reveal-grid">
            ${revealSide(HEROES[match.player.heroId], '你')}
            <div class="vs">對</div>
            ${revealSide(ai, '對手')}
          </div>
          ${hiddenNote ? `<p class="banner-lines">${esc(hiddenNote)}</p>` : ''}
          <div class="center-actions">
            <button class="gold" type="button" data-action="again" data-testid="again">再來一局</button>
            <button class="solid" type="button" data-action="reselect">重新選角</button>
          </div>
        </div>
      </div>
    `
  }

  function sealModal() {
    return `
      <div class="overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="seal-title">
          <h2 id="seal-title">暗影竊取 · 指定封印</h2>
          <p class="rules-copy">選擇 1 張基礎牌（不含發呆）。下一回合對手抽不到該牌，且你必定抽到該牌。</p>
          <div class="seal-grid">
            ${SEALABLE_IDS.map((id) => `
              <button class="seal-card${intent.targetId === id ? ' selected' : ''}" type="button" data-action="seal" data-card="${id}" data-testid="seal-${id}">
                <b>${esc(CARDS[id].name)}</b>
                <img src="${ART.cards[id]}" alt="" />
                <small>${CARDS[id].cost} 能量 · 攻 ${CARDS[id].attack} / 防 ${CARDS[id].defense}</small>
              </button>
            `).join('')}
          </div>
          <div class="sheet-actions">
            <button class="solid" type="button" data-action="close-seal">取消</button>
          </div>
        </div>
      </div>
    `
  }

  function rulesModal() {
    const header = CARD_LIST.map((card) => `<th>${esc(card.name)}</th>`).join('')
    const rows = CARD_LIST.map((player) => {
      const cells = CARD_LIST.map((ai) => {
        const delta = baseExchangeDelta(player.id, ai.id)
        const cls = delta.hp > 0 ? 'good' : delta.hp < 0 ? 'bad' : ''
        const sign = (n) => (n > 0 ? `+${n}` : String(n))
        return `<td class="${cls}">血 ${sign(delta.hp)} / 能 ${sign(delta.energy)}</td>`
      }).join('')
      return `<tr><th>${esc(player.name)}</th>${cells}</tr>`
    }).join('')
    return `
      <div class="overlay">
        <div class="sheet" role="dialog" aria-modal="true" aria-labelledby="rules-title" data-scroll-anchor="rules">
          <h2 id="rules-title">規則速查</h2>
          <div class="rules-copy">
            <p>玩家對電腦，各選 1 名角色。大防禦消耗 1 能量、防禦 3：擋下重擊時能量淨差 +2，對上輕擊則能量持平。初始血量 10、能量 4。每回合打出 1 張牌，第 2 回合起可再宣告 1 次主動技能。</p>
            <details open>
              <summary>對局流程</summary>
              <ol>
                <li>第 1 回合為盲局：隱藏對手身分，主動技能鎖定，回合開始不自然回能。</li>
                <li>雙方鎖定後，依六步優先序同步結算。</li>
                <li>若第 1 回合結束時雙方都還活著，揭露身分，第 2 回合起解鎖技能。</li>
                <li>第 2 回合起，回合開始時能量 +1（不超過 10），並更新冷卻與被動倒數。</li>
                <li>回合結束清空手牌與臨時攻防。雙方血量同時 ≤ 0 為平手。</li>
              </ol>
            </details>
            <details open>
              <summary>六步結算優先序</summary>
              <ol>
                <li>消耗與回能：先套用時空法師減費，再扣卡費與技能消耗，最後結算發呆的 +1 能量。</li>
                <li>戰前回復與數值修正：聖騎士補血（上限 10）；狂戰士 +1 攻與破防 1；荊棘守衛在觸發回合 +1 防。</li>
                <li>有效防禦 = max(0, 防禦 − 對手破防)。實際傷害 = max(0, 對手攻擊 − 有效防禦)。雙方同時扣血。</li>
                <li>荊棘反傷：觸發回合中，對手卡牌攻擊力大於 0，且自己在上一步沒有受到傷害，才造成 1 點穿透傷害。</li>
                <li>登記影賊的下回合封印／必抽，並讓用過的主動技能進入冷卻。</li>
                <li>雙方 ≤ 0 為平手；只有電腦 ≤ 0 為勝利；只有玩家 ≤ 0 為敗北。</li>
              </ol>
            </details>
            <details>
              <summary>五名角色</summary>
              ${HERO_LIST.map((hero) => `<p><b>${esc(hero.name)} · ${esc(hero.skillName)}</b>（${esc(hero.costLabel)}）<br>${esc(hero.skillDesc)}</p>`).join('')}
              <p>冷卻以間隔回合計算。例如 CD 2 在第 2 回合施放後，第 3、4 回合冷卻，第 5 回合才能再使用。狂戰士的技能只能搭配輕擊、重擊、反擊架勢，且目前血量必須大於 1。聖騎士滿血時無法施放。影賊不能封印發呆。</p>
            </details>
            <details open>
              <summary>5×5 基礎對撞損益矩陣</summary>
              <p>玩家視角。正數為玩家賺、負數為玩家虧。能量淨差＝對手消耗 − 玩家消耗；發呆視為消耗 −1。不含角色技能與自然回能。</p>
              <div class="matrix-wrap" data-scroll-anchor="rules-matrix">
                <table>
                  <thead><tr><th>玩家＼電腦</th>${header}</tr></thead>
                  <tbody>${rows}</tbody>
                </table>
              </div>
            </details>
          </div>
          <div class="sheet-actions">
            <button class="gold" type="button" data-action="close-rules">關閉</button>
          </div>
        </div>
      </div>
    `
  }

  function buildSteps(exchange) {
    const byType = Object.fromEntries(exchange.events.map((item) => [item.type, item]))
    const playerCard = CARDS[exchange.playerAction.cardId]
    const aiCard = CARDS[exchange.aiAction.cardId]
    const playerHero = HEROES[match.player.heroId]
    const aiHero = HEROES[match.ai.heroId]
    const steps = [{
      kicker: '出牌',
      title: '翻開卡牌',
      lines: [
        `你打出「${playerCard.name}」${exchange.playerAction.skill ? `，施放【${playerHero.skillName}】` : ''}`,
        `對手打出「${aiCard.name}」${exchange.aiAction.skill ? `，施放【${aiHero.skillName}】` : ''}`,
      ],
      apply() {},
    }]

    const payBits = [describePay('你', byType.pay.player), describePay('對手', byType.pay.ai)]
    steps.push({
      kicker: '順序 ①',
      title: '消耗與回能',
      lines: payBits,
      apply(shown) {
        shown.playerEnergy = byType.pay.player.energy
        shown.aiEnergy = byType.pay.ai.energy
        shown.playerHp = byType.pay.player.hp
        shown.aiHp = byType.pay.ai.hp
      },
    })

    const modLines = []
    if (byType.mods.player.heal) modLines.push(`聖光祝禱：你回復 ${byType.mods.player.heal} 點血量`)
    if (byType.mods.ai.heal) modLines.push(`聖光祝禱：對手回復 ${byType.mods.ai.heal} 點血量`)
    if (byType.mods.player.pierce) modLines.push(`燃血破擊：你的攻擊 ${byType.mods.player.attack}、破防 ${byType.mods.player.pierce}`)
    if (byType.mods.ai.pierce) modLines.push(`燃血破擊：對手的攻擊 ${byType.mods.ai.attack}、破防 ${byType.mods.ai.pierce}`)
    if (playerHero.id === 'H05' && byType.mods.player.defense > playerCard.defense) {
      modLines.push(`荊棘力場：你的防禦 ${byType.mods.player.defense}`)
    }
    if (aiHero.id === 'H05' && byType.mods.ai.defense > aiCard.defense) modLines.push(`荊棘力場：對手的防禦 ${byType.mods.ai.defense}`)
    if (modLines.length) {
      steps.push({
        kicker: '順序 ②',
        title: '戰前回復與修正',
        lines: modLines,
        sound: (byType.mods.player.heal || byType.mods.ai.heal) ? 'heal' : '',
        fx: (byType.mods.player.heal || byType.mods.ai.heal) ? 'vfx-heal' : '',
        apply(shown) {
          shown.playerHp = byType.mods.player.hp
          shown.aiHp = byType.mods.ai.hp
        },
      })
    }

    const damage = byType.damage
    steps.push({
      kicker: '順序 ③',
      title: '攻防結算',
      lines: [
        `你受到 ${damage.toPlayer} 點傷害（有效防禦 ${damage.playerEffectiveDef}）`,
        `對手受到 ${damage.toAi} 點傷害（有效防禦 ${damage.aiEffectiveDef}）`,
      ],
      sound: (damage.toPlayer || damage.toAi) ? 'hit' : '',
      fx: 'vfx-slash',
      apply(shown) {
        shown.playerHp = damage.playerHp
        shown.aiHp = damage.aiHp
      },
    })

    if (byType.reflect.toPlayer || byType.reflect.toAi) {
      const lines = []
      if (byType.reflect.toPlayer) lines.push('你受到 1 點荊棘穿透傷害')
      if (byType.reflect.toAi) lines.push('對手受到 1 點荊棘穿透傷害')
      steps.push({
        kicker: '順序 ④',
        title: '傷害後觸發',
        lines,
        sound: 'reflect',
        fx: 'vfx-thorn',
        apply(shown) {
          shown.playerHp = byType.reflect.playerHp
          shown.aiHp = byType.reflect.aiHp
        },
      })
    }

    const status = byType.status
    if (status.cancelled || status.playerGuarantee || status.aiGuarantee) {
      const lines = []
      if (status.cancelled) lines.push(`雙方都對「${CARDS[exchange.playerAction.targetId].name}」施放暗影竊取，效果互相抵銷`)
      if (status.playerGuarantee) lines.push(`你封印了對手下回合的「${CARDS[status.playerGuarantee].name}」`)
      if (status.aiGuarantee) lines.push(`對手封印了你下回合的「${CARDS[status.aiGuarantee].name}」`)
      steps.push({
        kicker: '順序 ⑤',
        title: '狀態預約',
        lines,
        sound: 'seal',
        apply() {},
      })
    }

    if (byType.outcome.outcome) {
      const title = OUTCOME_COPY[byType.outcome.outcome].title
      steps.push({
        kicker: '順序 ⑥',
        title: title,
        lines: [OUTCOME_COPY[byType.outcome.outcome].text],
        apply() {},
      })
    }
    return steps
  }

  render()
}

function describePay(label, info) {
  const parts = []
  if (info.discounted) parts.push(`卡費 ${info.baseCost}→${info.cardCost}`)
  else if (info.cardCost) parts.push(`卡費 ${info.cardCost}`)
  if (info.skillEnergy) parts.push(`技能能量 ${info.skillEnergy}`)
  if (info.skillHp) parts.push(`技能扣血 ${info.skillHp}`)
  if (info.gained) parts.push(`發呆 +${info.gained}`)
  if (!parts.length) parts.push('沒有消耗')
  return `${label}：${parts.join('、')}，能量 ${info.energy}`
}
