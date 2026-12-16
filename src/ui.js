import { CARDS, GUESS_IDS, HEROES, HERO_LIST } from './data.js'
import {
  adjustedCost,
  allowsSkillOnly,
  applyActions,
  beginTurn,
  cooldownRemaining,
  createMatch,
  isPassiveTurn,
  makeState,
  passiveCountdown,
  pickOpponentId,
  reconcileIntent,
  resolveExchange,
  skillAvailability,
  validateAction,
} from './engine.js'
import { chooseAiAction } from './ai.js'
import { ART, HERO_RIM } from './art.js'
import { clockIcon, gearIcon, skillGlyph, speakerIcon } from './icons.js'
import {
  DEFAULT_PRESET_ID,
  SUDDEN_DRAW_TEXT,
  SUDDEN_RESULT_TEXT,
  TIME_UP_RESULT_TEXT,
  TIMER_PRESETS,
  beginSuddenDeath,
  createClock,
  formatClock,
  matchUrgent,
  presetById,
  resetTurnClock,
  selectionPaused,
  settingsTimingNote,
  suddenDeathStep,
  tickClock,
  timeUpDecision,
  timeoutAction,
  turnUrgent,
} from './timers.js'
import { createAudio } from './audio.js'
import { musicForView, resolutionCues, turnStartCues, uiCue } from './audio-cues.js'
import { readScrollAnchors, writeScrollAnchors } from './scroll-anchor.js'
import { rulesModalHtml } from './rules-view.js'
import { skillPopupHtml } from './skill-popup.js'

const QUERY = new URLSearchParams(location.search)
const FAST = QUERY.has('instant')
const STEP_MS = FAST ? 20 : 560
const REVEAL_MS = FAST ? 30 : 1600
const TIE_HARNESS = QUERY.get('tie') === '1'
const DEMO = ['hit', 'miss', 'ai-hit'].includes(QUERY.get('demo')) ? QUERY.get('demo') : ''

function parseClockQuery(value) {
  if (!value) return null
  const [turn, total] = String(value).split(',').map((part) => Number(part))
  if (!Number.isFinite(turn) || !Number.isFinite(total) || turn <= 0 || total <= 0) return null
  return { turnSeconds: turn, matchSeconds: total }
}

// ?clock=回合秒,總秒 與 ?tie=1 只用來把計時縮短以便驗證，不會出現在畫面上。
const CLOCK_OVERRIDE = parseClockQuery(QUERY.get('clock'))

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

function portraitButton(side, src, rim, alt, label, open) {
  const testid = side === 'ai' ? 'opponent-portrait' : 'player-portrait'
  return `<button class="portrait-btn" type="button" data-action="hero-info" data-side="${side}" data-testid="${testid}" aria-haspopup="dialog" aria-expanded="${open ? 'true' : 'false'}" aria-label="${esc(label)}">${portrait(src, rim, alt)}<span class="info-badge" aria-hidden="true">ⓘ</span></button>`
}

function floater(key, floaters, step) {
  const hit = floaters.find((item) => item.key === key)
  if (!hit) return ''
  const cls = hit.d > 0 ? 'up' : 'down'
  const side = key.startsWith('player') ? 'player' : 'ai'
  const stabHp = hit.d < 0 && key.endsWith('Hp') && step?.stabOn?.[side]
  const stabEn = hit.d > 0 && key.endsWith('Energy') && step?.stabGain?.[side]
  let text = hit.d > 0 ? `+${hit.d}` : String(hit.d)
  if (stabHp) text = `穿透 ${hit.d}`
  else if (hit.d < 0 && key.endsWith('Hp') && step?.thornOn?.[side]) text = `反傷 ${hit.d}`
  else if (stabEn) text = `能量 +${hit.d}`
  const tag = stabHp ? ' data-testid="pierce-pop"' : (stabEn ? ' data-testid="energy-pop"' : '')
  return `<span class="floater ${cls}${stabHp || stabEn ? ' stab' : ''}"${tag}>${text}</span>`
}

function releaseFocus(container) {
  const active = document.activeElement
  if (!active || active === document.body || active === document.documentElement) return
  if (typeof active.blur !== 'function' || !container.contains(active)) return
  active.blur()
}

// iOS Safari's layout viewport stays at the large (toolbars-hidden) height,
// so 100vh/100dvh can leave the hand under the bottom toolbar. Pin the shell
// to the visual viewport and compact the battle column when that height
// cannot hold the fixed panels plus a 220px arena.
function bindVisualViewport() {
  const root = document.documentElement
  const apply = () => {
    const vv = window.visualViewport
    const height = Math.round(vv?.height || window.innerHeight || 0)
    const offset = Math.round(vv?.offsetTop || 0)
    if (height > 0) root.style.setProperty('--vvh', `${height}px`)
    root.style.setProperty('--vvoff', `${offset}px`)
    const sat = Number.parseFloat(getComputedStyle(root).getPropertyValue('--sat')) || 0
    const sab = Number.parseFloat(getComputedStyle(root).getPropertyValue('--sab')) || 0
    const budget = height - sab - Math.max(0, sat - 8)
    root.classList.toggle('is-short', height > 0 && budget <= 720)
    root.classList.toggle('is-tiny', height > 0 && budget <= 600)
  }
  apply()
  window.visualViewport?.addEventListener('resize', apply)
  window.visualViewport?.addEventListener('scroll', apply)
  window.addEventListener('resize', apply)
  window.addEventListener('orientationchange', apply)
}

export function mount(root) {
  bindVisualViewport()
  const audio = createAudio()
  let screen = 'select'
  let picked = null
  let match = null
  let intent = { cardId: null, skill: false, targetId: null }
  let notice = ''
  let presentation = null
  let rulesOpen = false
  let rulesJump = ''
  let settingsOpen = false
  let logOpen = false
  let pickerOpen = false
  let guessDraft = null
  let skillInfo = null
  let climax = false
  let token = 0
  let timer = 0
  let chosenPresetId = DEFAULT_PRESET_ID
  let activePresetId = null
  let clock = null
  let endReason = null
  let clockLoop = 0
  let clockStamp = 0

  function playCue(action, detail, opts) {
    const id = uiCue(action, detail)
    if (id) audio.play(id, opts)
  }

  function followMusic(view) {
    const next = musicForView({ climax, ...view })
    climax = next.climax
    audio.syncMusic(next.track)
  }

  root.addEventListener('click', (event) => {
    const node = event.target.closest('[data-action]')
    if (!node || !root.contains(node)) return
    onAction(node.dataset.action, node.dataset)
  })

  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && pickerOpen) {
      event.preventDefault()
      pickerOpen = false
      playCue('close-seal')
      render()
      return
    }
    if (event.key === 'Escape' && skillInfo) {
      event.preventDefault()
      skillInfo = null
      playCue('close-skill-info')
      render()
      return
    }
    if (event.key === 'Escape' && settingsOpen) {
      event.preventDefault()
      settingsOpen = false
      playCue('close-settings')
      render()
      return
    }
    if (!skillInfo || event.key !== 'Tab') return
    const dialog = root.querySelector('[data-testid="skill-popup-dialog"]')
    if (!dialog) return
    const focusables = [...dialog.querySelectorAll('button, [href], [tabindex]:not([tabindex="-1"])')]
      .filter((el) => !el.disabled)
    if (!focusables.length) return
    const first = focusables[0]
    const last = focusables[focusables.length - 1]
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault()
      last.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault()
      first.focus()
    }
  })

  function render() {
    // innerHTML 會拆掉節點，捲動位置一併歸零。先記住錨點，重畫後補回仍在畫面上的區塊。
    const anchors = readScrollAnchors(root)
    const pageX = window.scrollX
    const pageY = window.scrollY
    const jump = rulesJump
    rulesJump = ''
    releaseFocus(root)
    syncIntent()
    root.innerHTML = shell(screen === 'select' ? selectHtml() : battleHtml())
    writeScrollAnchors(root, anchors)
    if (jump) scrollRulesTo(jump)
    const log = root.querySelector('.log-list')
    if (log) log.scrollTop = log.scrollHeight
    if (window.scrollX !== pageX || window.scrollY !== pageY) window.scrollTo(pageX, pageY)
  }

  function scrollRulesTo(id) {
    if (!/^[a-z0-9_-]+$/i.test(id)) return
    const sheet = root.querySelector('[data-scroll-anchor="rules"]')
    const target = sheet?.querySelector(`[data-rules-section="${id}"]`)
    if (!sheet || !target) return
    const sticky = sheet.querySelector('.rg-sticky')
    const stick = sticky ? sticky.offsetHeight : 0
    const top = target.getBoundingClientRect().top - sheet.getBoundingClientRect().top + sheet.scrollTop - stick - 6
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    sheet.scrollTo({ top: Math.max(0, top), behavior: reduce ? 'auto' : 'smooth' })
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
    if (intent.skill && match.player.heroId === 'H03' && !intent.targetId) notice = '請選擇要猜的牌'
  }

  function onAction(action, data) {
    if (action === 'mute') {
      audio.toggle()
      render()
      return
    }
    if (action === 'rules') {
      rulesOpen = true
      settingsOpen = false
      skillInfo = null
      playCue('rules')
      render()
      return
    }
    if (action === 'settings') {
      settingsOpen = !settingsOpen
      if (settingsOpen) {
        rulesOpen = false
        logOpen = false
        skillInfo = null
      }
      playCue(settingsOpen ? 'settings' : 'close-settings')
      render()
      return
    }
    if (action === 'close-settings') {
      settingsOpen = false
      playCue('close-settings')
      render()
      return
    }
    if (action === 'preset') {
      if (TIMER_PRESETS.some((item) => item.id === data.preset)) chosenPresetId = data.preset
      render()
      return
    }
    if (action === 'hero-info' && screen === 'battle' && match) {
      const side = data.side === 'player' ? 'player' : 'ai'
      skillInfo = skillInfo?.side === side ? null : { side }
      playCue(skillInfo ? 'hero-info' : 'close-skill-info')
      render()
      root.querySelector('[data-testid="skill-popup-close"]')?.focus()
      return
    }
    if (action === 'close-skill-info') {
      skillInfo = null
      playCue('close-skill-info')
      render()
      return
    }
    if (action === 'skill-pop-hold') return
    if (action === 'close-rules') {
      rulesOpen = false
      rulesJump = ''
      playCue('close-rules')
      render()
      return
    }
    if (action === 'rules-jump') {
      const id = data.target || ''
      if (/^[a-z0-9_-]+$/i.test(id)) rulesJump = id
      playCue('rules-jump')
      render()
      return
    }
    if (action === 'pick') {
      picked = data.hero
      followMusic({ screen: 'select' })
      playCue('pick')
      render()
      return
    }
    if (action === 'start') {
      if (!picked) {
        playCue('error')
        return
      }
      startMatch(picked, pickOpponentId(Math.random))
      return
    }
    if (action === 'reselect') {
      stopPresentation()
      climax = false
      screen = 'select'
      match = null
      clock = null
      activePresetId = null
      endReason = null
      intent = { cardId: null, skill: false, targetId: null }
      notice = ''
      pickerOpen = false
      skillInfo = null
      logOpen = false
      followMusic({ screen: 'select', climax: false })
      render()
      return
    }
    if (action === 'again' && match) {
      startMatch(match.player.heroId, pickOpponentId(Math.random, { excludeId: match.ai.heroId }))
      return
    }
    if (action === 'log') {
      logOpen = !logOpen
      if (logOpen) settingsOpen = false
      playCue('log')
      render()
      return
    }
    if (action === 'card' && canChoose()) {
      const deselect = intent.cardId === data.card
      const beforeSkill = intent.skill
      intent = { ...intent, cardId: deselect ? null : data.card }
      const next = reconcileIntent(match, 'player', intent)
      intent = { cardId: next.cardId, skill: next.skill, targetId: next.targetId }
      notice = next.notice || ''
      playCue('card', { deselect })
      if (beforeSkill && !next.skill && next.notice) playCue('error', {}, { delay: 0.1 })
      render()
      return
    }
    if (action === 'skill' && canChoose()) {
      toggleSkill()
      return
    }
    if (action === 'open-seal' && canChoose()) {
      guessDraft = intent.targetId
      pickerOpen = true
      playCue('open-seal')
      render()
      root.querySelector('[data-testid="guess-picker"]')?.focus()
      return
    }
    if (action === 'close-seal') {
      pickerOpen = false
      playCue('close-seal')
      render()
      return
    }
    if (action === 'guess' && canChoose()) {
      if (!GUESS_IDS.includes(data.card)) return
      guessDraft = data.card
      render()
      return
    }
    if (action === 'guess-confirm' && canChoose()) {
      if (!GUESS_IDS.includes(guessDraft)) {
        notice = '請選擇要猜的牌'
        render()
        return
      }
      const arming = !intent.skill
      intent = { ...intent, skill: true, targetId: guessDraft }
      const next = reconcileIntent(match, 'player', intent)
      intent = { cardId: intent.cardId, skill: next.skill, targetId: next.targetId }
      notice = next.notice || (intent.skill ? `已預測「${CARDS[guessDraft].name}」` : '')
      pickerOpen = false
      playCue(next.skill ? 'seal' : 'error', next.skill ? { arm: arming } : {})
      render()
      return
    }
    if (action === 'confirm' && canChoose()) {
      lockIn()
      return
    }
    if (action === 'skip') {
      audio.fadeSfx(0.09)
      playCue('skip')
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
      playCue('skill', { rejected: true })
      render()
      return
    }
    if (hero.id === 'H03' && !intent.skill) {
      guessDraft = intent.targetId
      pickerOpen = true
      playCue('open-seal')
      render()
      root.querySelector('[data-testid="guess-picker"]')?.focus()
      return
    }
    const turningOn = !intent.skill
    intent = { ...intent, skill: !intent.skill, targetId: intent.skill ? null : intent.targetId }
    const next = reconcileIntent(match, 'player', intent)
    intent = { cardId: intent.cardId, skill: next.skill, targetId: next.targetId }
    notice = next.notice || ''
    if (turningOn && !next.skill) playCue('skill', { rejected: true })
    else playCue('skill', {}, { rate: next.skill ? 1 : 0.86 })
    render()
  }

  function armMatchClock() {
    const preset = presetById(chosenPresetId)
    activePresetId = preset.id
    clock = createClock(preset)
    if (CLOCK_OVERRIDE) {
      const turnLimitMs = CLOCK_OVERRIDE.turnSeconds * 1000
      const matchLimitMs = CLOCK_OVERRIDE.matchSeconds * 1000
      clock = {
        ...clock,
        turnLimitMs,
        matchLimitMs,
        turnRemainingMs: turnLimitMs,
        matchRemainingMs: matchLimitMs,
      }
    }
    endReason = null
  }

  function clockModalOpen() {
    return rulesOpen || settingsOpen || logOpen || pickerOpen || Boolean(skillInfo)
  }

  function pumpClock(elapsed) {
    if (!clock || screen !== 'battle' || !match) return
    const paused = selectionPaused({
      phase: match.phase,
      presenting: Boolean(presentation),
      modalOpen: clockModalOpen(),
    })
    if (paused) return
    const prevTurn = clock.turnRemainingMs
    const prevMatch = clock.matchRemainingMs
    const result = tickClock(clock, elapsed)
    clock = result.clock
    if (result.matchExpired) {
      onMatchTimeUp()
      return
    }
    if (result.turnExpired) {
      onTurnTimeUp()
      return
    }
    const turnWarn = prevTurn > 5000 && clock.turnRemainingMs <= 5000
    const matchWarn = prevMatch > 30000 && clock.matchRemainingMs <= 30000 && !clock.suddenDeath
    if (turnWarn || matchWarn) playCue('error')
    paintClocks()
  }

  function paintClocks() {
    if (!clock) return
    const turnEl = root.querySelector('[data-testid="turn-clock"]')
    if (turnEl) {
      const label = formatClock(clock.turnRemainingMs)
      const urgent = turnUrgent(clock.turnRemainingMs)
      if (turnEl.dataset.value !== label || turnEl.classList.contains('urgent') !== urgent) {
        turnEl.dataset.value = label
        turnEl.textContent = `回合 ${label}`
        turnEl.classList.toggle('urgent', urgent)
        turnEl.setAttribute('aria-label', `本回合剩餘 ${label}`)
      }
    }
    const matchEl = root.querySelector('[data-testid="match-clock"]')
    if (!matchEl) return
    const sudden = Boolean(clock.suddenDeath)
    const label = sudden ? '驟死' : formatClock(clock.matchRemainingMs)
    const urgent = !sudden && matchUrgent(clock.matchRemainingMs)
    const value = `${label}:${urgent ? 1 : 0}`
    if (matchEl.dataset.value === value) return
    matchEl.dataset.value = value
    matchEl.classList.toggle('urgent', urgent)
    matchEl.classList.toggle('sudden', sudden)
    const text = matchEl.querySelector('b')
    if (text) text.textContent = label
    matchEl.setAttribute('aria-label', sudden ? '驟死' : `總時間剩餘 ${label}`)
  }

  function startClockLoop() {
    if (clockLoop) return
    clockStamp = performance.now()
    clockLoop = setInterval(() => {
      const now = performance.now()
      const elapsed = now - clockStamp
      clockStamp = now
      pumpClock(elapsed)
    }, 100)
  }

  function startMatch(playerHeroId, aiHeroId) {
    stopPresentation()
    climax = false
    match = createMatch({ playerHeroId, aiHeroId, rng: Math.random })
    screen = 'battle'
    intent = { cardId: null, skill: false, targetId: null }
    notice = ''
    pickerOpen = false
    rulesOpen = false
    settingsOpen = false
    skillInfo = null
    presentation = null
    armMatchClock()
    followMusic({
      screen: 'battle',
      turn: match.turn,
      playerHp: match.player.hp,
      aiHp: match.ai.hp,
      climax: false,
    })
    playCue('start')
    audio.playSequence(turnStartCues(match), { delay: 0.26 })
    render()
  }

  function lockIn({ auto = false } = {}) {
    const next = reconcileIntent(match, 'player', intent)
    intent = { cardId: next.cardId, skill: next.skill, targetId: next.targetId }
    const action = { cardId: intent.cardId || null, skill: Boolean(intent.skill), targetId: intent.targetId }
    if (!action.cardId && !action.skill) {
      notice = '請選擇一張卡牌'
      playCue('confirm', { rejected: true })
      render()
      return
    }
    const check = validateAction(match, 'player', action)
    if (!check.ok) {
      notice = check.message
      playCue(auto ? 'error' : 'confirm', { rejected: true })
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
    const aiAction = scriptedOpponent(action) || chooseAiAction(match, Math.random)
    let advance = true
    if (clock?.suddenDeath) {
      const preview = resolveExchange(match, action, aiAction)
      const step = suddenDeathStep(preview.player.hp, preview.ai.hp)
      if (!step.continue && !preview.outcome) advance = false
    }
    const result = applyActions(match, action, aiAction, Math.random, { advance })
    if (!advance) {
      match.phase = 'gameover'
      match.outcome = suddenDeathStep(match.player.hp, match.ai.hp).outcome
      match.turnNotice = ''
      endReason = 'sudden'
    } else if (clock?.suddenDeath && match.phase === 'gameover') {
      endReason = 'sudden'
    }
    playCue(auto ? 'error' : 'confirm')
    notice = ''
    pickerOpen = false
    startPresentation(before, result)
  }

  function onTurnTimeUp() {
    if (!canChoose()) return
    const action = timeoutAction(match, 'player', Math.random)
    if (!action) {
      notice = '時間到，沒有可自動打出的牌'
      render()
      return
    }
    intent = { cardId: action.cardId, skill: false, targetId: null }
    match.log.push(`時間到，自動打出「${CARDS[action.cardId].name}」，未發動技能。`)
    lockIn({ auto: true })
  }

  function onMatchTimeUp() {
    const decision = timeUpDecision(match.player.hp, match.ai.hp)
    if (decision.suddenDeath) {
      enterSuddenDeath()
      return
    }
    match.log.push(`時間到。你 ${match.player.hp} 血，對手 ${match.ai.hp} 血。${TIME_UP_RESULT_TEXT}。`)
    conclude(decision.outcome, 'time')
  }

  function enterSuddenDeath() {
    const hp = match.player.hp
    match.log.push(`時間到，雙方皆為 ${hp} 血，本回合不打，進入驟死。`)
    if (!match.isRevealed) {
      match.isRevealed = true
      match.log.push('驟死前揭露雙方身分。')
    }
    match.player.hand = []
    match.ai.hand = []
    match.turn += 1
    beginTurn(match, Math.random)
    clock = beginSuddenDeath(clock)
    intent = { cardId: null, skill: false, targetId: null }
    notice = '驟死加賽'
    pickerOpen = false
    skillInfo = null
    audio.playSequence(turnStartCues(match))
    render()
  }

  function conclude(outcome, reason) {
    match.phase = 'gameover'
    match.outcome = outcome
    match.turnNotice = ''
    endReason = reason
    intent = { cardId: null, skill: false, targetId: null }
    notice = ''
    pickerOpen = false
    skillInfo = null
    followMusic({
      screen: 'battle',
      turn: match.turn,
      playerHp: match.player.hp,
      aiHp: match.ai.hp,
      presenting: false,
      outcome,
    })
    render()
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
    schedule(myToken, dwellFor(0))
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
        schedule(myToken, dwellFor(presentation.index))
        return
      }
      if (presentation.revealPending) {
        presentation.mode = 'reveal'
        presentation.floaters = []
        playCue('reveal')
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
    if (!withSound) return
    if (step.sounds?.length) audio.playSequence(step.sounds, { delay: step.soundLead || 0 })
    followMusic({
      screen: 'battle',
      turn: presentation.resolvedTurn,
      playerHp: presentation.shown.playerHp,
      aiHp: presentation.shown.aiHp,
      presenting: true,
      outcome: match?.outcome || null,
    })
  }

  function skipPresentation() {
    if (!presentation) return
    clearTimeout(timer)
    if (presentation.mode === 'steps') {
      const last = presentation.steps.length - 1
      for (let i = 0; i <= last; i += 1) applyStep(i, false)
      presentation.index = last
      followMusic({
        screen: 'battle',
        turn: presentation.resolvedTurn,
        playerHp: presentation.shown.playerHp,
        aiHp: presentation.shown.aiHp,
        presenting: true,
        outcome: match?.outcome || null,
      })
      if (presentation.revealPending) {
        presentation.mode = 'reveal'
        presentation.floaters = []
        playCue('reveal')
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
    presentation = null
    intent = { cardId: null, skill: false, targetId: null }
    if (match && clock?.suddenDeath && match.phase !== 'gameover') {
      const step = suddenDeathStep(match.player.hp, match.ai.hp)
      if (!step.continue) {
        match.phase = 'gameover'
        match.outcome = step.outcome
        match.turnNotice = ''
        endReason = 'sudden'
        notice = ''
      } else {
        clock = resetTurnClock(clock)
        notice = '血量仍相同，驟死繼續。'
        match.log.push('驟死未分勝負，繼續加賽。')
      }
    } else if (match?.phase === 'gameover' && clock?.suddenDeath) {
      endReason = 'sudden'
      notice = ''
    } else if (match?.phase === 'action' && clock) {
      clock = resetTurnClock(clock)
      notice = match.turnNotice || ''
    } else {
      notice = ''
    }
    const ended = match?.phase === 'gameover'
    if (match) {
      if (!ended) audio.playSequence(turnStartCues(match))
      followMusic({
        screen: 'battle',
        turn: match.turn,
        playerHp: match.player.hp,
        aiHp: match.ai.hp,
        presenting: false,
        outcome: ended ? match.outcome : null,
      })
    }
    render()
  }

  function dwellFor(index) {
    return presentation?.steps[index]?.dwell || STEP_MS
  }

  function scriptedOpponent(playerAction) {
    if (!DEMO) return null
    if (DEMO === 'ai-hit') {
      const played = playerAction?.cardId || 'C03'
      if (!match.ai.hand.includes('C01')) match.ai.hand = [...match.ai.hand, 'C01']
      return { cardId: 'C01', skill: true, targetId: played }
    }
    const guess = playerAction?.targetId
    const cardId = DEMO === 'hit'
      ? (GUESS_IDS.includes(guess) ? guess : 'C03')
      : (GUESS_IDS.find((id) => id !== guess) || 'C01')
    if (!match.ai.hand.includes(cardId)) match.ai.hand = [...match.ai.hand, cardId]
    return { cardId, skill: false, targetId: null }
  }

  function stopPresentation() {
    token += 1
    clearTimeout(timer)
    presentation = null
  }

  function opponentIsBlind() {
    return !match.isRevealed || (presentation?.mode === 'steps' && presentation.revealPending)
  }

  function shownTurn() {
    if (presentation?.mode === 'steps') return presentation.resolvedTurn
    return match.turn
  }

  function skillPopup() {
    if (!skillInfo || !match || screen !== 'battle') return ''
    if (skillInfo.side === 'ai' && opponentIsBlind()) return skillPopupHtml({ blind: true })
    const side = skillInfo.side === 'player' ? 'player' : 'ai'
    return skillPopupHtml({
      hero: HEROES[match[side].heroId],
      fighter: match[side],
      turn: shownTurn(),
      who: side === 'player' ? '你' : '對手',
    })
  }

  function shell(body) {
    const battle = screen === 'battle'
    return `
      <div class="phone">
        <div class="safe-top"></div>
        <header class="nav">
          <button class="icon-btn" type="button" data-action="settings" data-testid="settings-toggle" aria-label="設定" aria-expanded="${settingsOpen ? 'true' : 'false'}">${gearIcon()}</button>
          <div class="nav-center">
            <div class="turn-label" data-testid="turn-label">${battle ? turnLabel() : '選角'}</div>
            ${battle && clock ? matchClockHtml() : ''}
          </div>
          <div class="nav-right">
            <button class="icon-btn" type="button" data-action="mute" data-testid="mute" aria-pressed="${audio.muted}" aria-label="${audio.muted ? '開啟音效' : '關閉音效'}">${speakerIcon(audio.muted)}</button>
            <button class="icon-btn rules-btn" type="button" data-action="rules" data-testid="rules" aria-label="規則">規則</button>
          </div>
        </header>
        <main class="phone-body">${body}</main>
        ${rulesOpen ? rulesModalHtml() : ''}
        ${settingsOpen ? settingsModal() : ''}
        ${pickerOpen ? sealModal() : ''}
        ${logOpen ? logDrawer() : ''}
        ${skillPopup()}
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
        <div class="game-title">
          <h1>暗黑奇幻卡牌對戰</h1>
          <p>Dark Fantasy Card Battle</p>
        </div>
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
    const blindHero = opponentIsBlind()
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
      <section class="battle${busy ? ' is-busy' : ''}${clock?.suddenDeath ? ' is-sudden' : ''}">
        ${opponentPanel(shown, floaters, blindHero, step)}
        ${clock?.suddenDeath && match.phase !== 'gameover' ? suddenBanner() : ''}
        <section class="arena ${fx}" style="background-image:url('${ART.bg}')" aria-live="polite">
          ${arenaSlots(blindHero)}
          <div class="pops${step?.stabOn || step?.stabGain || step?.thornOn ? ' stab' : ''}">${arenaPops(floaters, step)}</div>
          ${step?.html || ''}
          ${step ? `<p class="banner-kicker">${esc(step.kicker)}</p><p class="banner-title">${esc(step.title)}</p><p class="banner-lines">${step.lines.map(esc).join('<br>')}</p>` : `<p class="banner-lines">${chooseBanner()}</p>`}
          ${match.turnNotice && !busy ? `<p class="passive-note">${esc(match.turnNotice)}</p>` : ''}
        </section>
        ${playerPanel(shown, floaters, busy, step)}
        ${handHtml(busy)}
      </section>
      ${presentation?.mode === 'reveal' ? revealOverlay() : ''}
      ${!presentation && match.phase === 'gameover' ? resultOverlay() : ''}
    `
  }

  function matchClockHtml() {
    const sudden = Boolean(clock.suddenDeath)
    const label = sudden ? '驟死' : formatClock(clock.matchRemainingMs)
    const urgent = !sudden && matchUrgent(clock.matchRemainingMs)
    return `<div class="match-clock${urgent ? ' urgent' : ''}${sudden ? ' sudden' : ''}" data-testid="match-clock" data-value="${label}:${urgent ? 1 : 0}" aria-label="${sudden ? '驟死' : `總時間剩餘 ${label}`}">${clockIcon()}<b>${label}</b></div>`
  }

  function turnClockHtml() {
    if (!clock || match.phase !== 'action' || presentation) return ''
    const label = formatClock(clock.turnRemainingMs)
    const urgent = turnUrgent(clock.turnRemainingMs)
    return `<div class="turn-clock${urgent ? ' urgent' : ''}" data-testid="turn-clock" data-value="${label}" aria-live="polite" aria-label="本回合剩餘 ${label}">回合 ${label}</div>`
  }

  function suddenBanner() {
    return `<div class="sudden-banner" data-testid="sudden-banner" role="status"><b>驟死</b><span>血量相同，打到分出勝負</span></div>`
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
    else if (intent.skill && !intent.cardId && allowsSkillOnly(hero)) bits.push(`只使用【${hero.skillName}】：本回合攻 0、防 0，不加能量。`)
    else bits.push('選 1 張牌，可同時宣告主動技能；能量技也可以只使用技能。')
    if (hero.id === 'H04' && isPassiveTurn(match.turn)) bits.push('時光折躍：本回合費用 -1。')
    if (hero.id === 'H05' && isPassiveTurn(match.turn)) bits.push('荊棘力場：防禦 +1，無傷則反傷。')
    return bits.map(esc).join('<br>')
  }

  function faceCard(action, heroId) {
    const hero = HEROES[heroId]
    if (!action.cardId && action.skill) {
      const target = action.targetId ? `<small>預測「${esc(CARDS[action.targetId].name)}」</small>` : ''
      return `<div class="face skill-only" data-testid="skill-only-face"><b>只使用技能</b><small>【${esc(hero.skillName)}】</small><small>攻 0 / 防 0</small><small>不加能量</small>${target}</div>`
    }
    const card = CARDS[action.cardId]
    const skill = action.skill ? `<small>【${esc(hero.skillName)}】</small>` : ''
    const target = action.targetId ? `<small>預測「${esc(CARDS[action.targetId].name)}」</small>` : ''
    return `<div class="face"><img src="${ART.cards[card.id]}" alt="" /><b>${esc(card.name)}</b>${skill}${target}</div>`
  }

  function arenaSlots(blindHero) {
    const exchange = presentation?.exchange
    const oppFace = exchange ? faceCard(exchange.aiAction, match.ai.heroId) : ''
    const flipped = exchange ? ' flipped' : ''
    const locked = !exchange ? '<span class="lock-badge">待翻</span>' : ''
    let mine = '<div class="preview empty">尚未選牌</div>'
    if (exchange) mine = faceCard(exchange.playerAction, match.player.heroId)
    else if (intent.skill && !intent.cardId && allowsSkillOnly(HEROES[match.player.heroId])) {
      const hero = HEROES[match.player.heroId]
      const target = intent.targetId ? `<small>預測「${esc(CARDS[intent.targetId].name)}」</small>` : ''
      mine = `<div class="preview skill-only" data-testid="skill-only-preview"><span class="skill-flag">${skillGlyph(hero.id)}只使用技能</span><b>【${esc(hero.skillName)}】</b><small>攻 0 / 防 0</small><small>不加能量</small>${target}</div>`
    } else if (intent.cardId) {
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
    const shown = floaters.filter((item) => {
      const who = item.key.startsWith('player') ? 'player' : 'ai'
      if (item.key.endsWith('Hp') && step?.stabOn?.[who]) return false
      if (item.key.endsWith('Energy') && step?.stabGain?.[who]) return false
      return true
    })
    return shown.map((item) => {
      const heal = item.d > 0
      const who = item.key.startsWith('player') ? 'player' : 'ai'
      const side = who === 'player' ? 'mine' : 'opp'
      const pierce = !heal && item.key.endsWith('Hp') && step?.stabOn?.[who]
      const thorn = !heal && item.key.endsWith('Hp') && step?.thornOn?.[who]
      const refund = heal && item.key.endsWith('Energy') && step?.stabGain?.[who]
      let text = heal ? `+${item.d}` : String(item.d)
      if (pierce) text = `穿透 ${item.d}`
      else if (thorn) text = `反傷 ${item.d}`
      else if (refund) text = `能量 +${item.d}`
      const kind = pierce ? 'pierce' : (heal ? 'heal' : 'harm')
      const pill = pierce || refund ? ' pill' : ''
      return `<b class="pop ${kind} ${side}${pill}" ${pierce ? 'data-testid="pierce-pop"' : ''}${refund ? 'data-testid="energy-pop"' : ''}>${text}</b>`
    }).join('')
  }

  function opponentPanel(shown, floaters, blindHero, step) {
    const hero = HEROES[match.ai.heroId]
    const name = blindHero ? '？？？' : hero.name
    const src = blindHero ? ART.unknown : ART.heroes[hero.id]
    const rim = blindHero ? '#64748B' : HERO_RIM[hero.id]
    return `
      <section class="foe">
        ${portraitButton('ai', src, rim, name, blindHero ? '未知對手，查看說明' : `${name}，查看技能`, skillInfo?.side === 'ai')}
        <div class="who-body">
          <div class="who"><h2 data-testid="opponent-name">${esc(name)}</h2><span class="role">${blindHero ? '未知對手' : esc(hero.role)}</span></div>
          <div class="seg-row"><span>血</span>${segments(shown.aiHp, 10, 'hp')}<b class="num">${Math.max(0, shown.aiHp)}</b>${floater('aiHp', floaters, step)}</div>
          <div class="seg-row"><span>能</span>${segments(shown.aiEnergy, 10, 'energy')}<b class="num">${shown.aiEnergy}</b>${floater('aiEnergy', floaters, step)}</div>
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

  function playerPanel(shown, floaters, busy, step) {
    const hero = HEROES[match.player.heroId]
    return `
      <section class="you">
        <div class="you-stats">
          ${portraitButton('player', ART.heroes[hero.id], HERO_RIM[hero.id], hero.name, `${hero.name}，查看技能`, skillInfo?.side === 'player')}
          <div>
            <h2 data-testid="player-name">${esc(hero.name)}</h2>
            <div class="seg-row"><span>血</span>${segments(shown.playerHp, 10, 'hp')}<b class="num" data-testid="player-hp">${Math.max(0, shown.playerHp)}</b>${floater('playerHp', floaters, step)}</div>
            <div class="seg-row"><span>能</span>${segments(shown.playerEnergy, 10, 'energy')}<b class="num" data-testid="player-energy">${shown.playerEnergy}</b>${floater('playerEnergy', floaters, step)}</div>
            <p class="notice" data-testid="notice">${esc(notice)}</p>
          </div>
        </div>
        <div class="you-actions">
          ${skillControl(busy)}
          ${busy ? '<button class="gold" type="button" data-action="skip" data-testid="skip">略過演出</button>' : (match.phase === 'gameover' ? '' : `${turnClockHtml()}${confirmButton()}`)}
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
    const predicted = hero.id === 'H03' && intent.targetId ? CARDS[intent.targetId].name : ''
    const armedLabel = hero.id === 'H03' ? `已預測${predicted ? ` · ${predicted}` : ''}` : '已宣告'
    const label = locked ? availability.message : (armed ? armedLabel : hero.skillName)
    const detail = !locked && !armed ? hero.costLabel : ''
    const tip = `${hero.skillName}：${hero.skillDesc}（${hero.costLabel}）`
    return `<button class="skill-toggle${armed ? ' armed' : ''}" type="button" data-action="skill" data-testid="skill-toggle" aria-pressed="${armed}" title="${esc(tip)}" aria-label="${esc(tip)}" ${locked ? 'disabled' : ''}>${skillGlyph(hero.id)}<span>${esc(label)}${detail ? `<small>${esc(detail)}</small>` : ''}</span></button>`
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
    const skillOnly = Boolean(intent.skill && !intent.cardId && allowsSkillOnly(hero))
    const action = { cardId: intent.cardId || null, skill: Boolean(intent.skill), targetId: intent.targetId }
    const check = skillOnly || intent.cardId
      ? validateAction(match, 'player', action)
      : { ok: false, message: '請選擇一張卡牌' }
    const label = skillOnly ? '只使用技能' : '確認出牌'
    return `<button class="gold" type="button" data-action="confirm" data-testid="confirm" ${check.ok ? '' : 'disabled'}>${label}</button>`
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

  function resultLead() {
    if (endReason === 'time') return TIME_UP_RESULT_TEXT
    if (endReason === 'sudden') return match.outcome === 'draw' ? SUDDEN_DRAW_TEXT : SUDDEN_RESULT_TEXT
    return OUTCOME_COPY[match.outcome].text
  }

  function resultExtra() {
    const hpLine = `你 ${Math.max(0, match.player.hp)} 血 · 對手 ${Math.max(0, match.ai.hp)} 血`
    if (endReason === 'time') return hpLine
    if (endReason === 'sudden') {
      const ko = match.player.hp <= 0 || match.ai.hp <= 0
      return ko ? OUTCOME_COPY[match.outcome].text : hpLine
    }
    return ''
  }

  function resultOverlay() {
    const copy = OUTCOME_COPY[match.outcome]
    const ai = HEROES[match.ai.heroId]
    const hiddenNote = match.turn === 1 && !match.isRevealed ? '這局在盲局中分出勝負，身分於結算後公開。' : ''
    const extra = resultExtra()
    return `
      <div class="overlay" data-testid="result">
        <div class="result-panel" role="dialog" aria-modal="true">
          <h2 class="${esc(match.outcome)}" data-testid="result-title">${esc(copy.title)}</h2>
          <p class="reaction"${endReason ? ' data-testid="result-reason"' : ''}>${esc(resultLead())}</p>
          ${extra ? `<p class="banner-lines">${esc(extra)}</p>` : ''}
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

  function settingsModal() {
    const inMatch = screen === 'battle' && Boolean(match)
    const active = presetById(activePresetId || chosenPresetId)
    const note = settingsTimingNote({
      inMatch,
      chosenId: chosenPresetId,
      activeId: activePresetId,
      activeLabel: active.label,
    })
    const options = TIMER_PRESETS.map((preset) => {
      const on = preset.id === chosenPresetId
      return `<button class="preset-option${on ? ' selected' : ''}" type="button" role="radio" aria-checked="${on}" data-action="preset" data-preset="${preset.id}" data-testid="preset-${preset.id}"><span class="radio" aria-hidden="true"></span><span>${esc(preset.label)}${preset.id === DEFAULT_PRESET_ID ? '<em>預設</em>' : ''}</span></button>`
    }).join('')
    return `
      <div class="overlay" data-testid="settings-modal">
        <div class="sheet settings-sheet" role="dialog" aria-modal="true" aria-labelledby="settings-title">
          <h2 id="settings-title">設定</h2>
          <div class="preset-stack" role="radiogroup" aria-label="對局計時">${options}</div>
          <p class="settings-note" data-testid="settings-note">${esc(note)}</p>
          <button class="solid settings-mute" type="button" data-action="mute" data-testid="settings-mute" aria-pressed="${audio.muted}">${audio.muted ? '音效：關' : '音效：開'}</button>
          <div class="sheet-actions">
            ${inMatch ? '<button class="solid" type="button" data-action="log" data-testid="log-toggle">戰況紀錄</button>' : ''}
            <button class="gold" type="button" data-action="close-settings" data-testid="settings-close">關閉</button>
          </div>
        </div>
      </div>
    `
  }

  function sealModal() {
    const hero = HEROES.H03
    return `
      <div class="overlay" data-testid="guess-overlay">
        <div class="sheet guess-sheet" role="dialog" aria-modal="true" aria-labelledby="seal-title" data-testid="guess-picker" tabindex="-1">
          <h2 id="seal-title">暗影背刺</h2>
          <p class="rules-copy">猜對手這回合出的牌。${esc(hero.costLabel)}</p>
          <div class="guess-grid">
            ${GUESS_IDS.map((id) => `
              <button class="guess-card${guessDraft === id ? ' selected' : ''}" type="button" data-action="guess" data-card="${id}" data-testid="guess-${id}" aria-pressed="${guessDraft === id}">
                <img src="${ART.cards[id]}" alt="" />
                <b>${esc(CARDS[id].name)}</b>
              </button>
            `).join('')}
          </div>
          <div class="sheet-actions guess-actions">
            <button class="solid" type="button" data-action="close-seal" data-testid="guess-cancel">取消</button>
            <button class="gold" type="button" data-action="guess-confirm" data-testid="guess-confirm" ${guessDraft ? '' : 'disabled'}>確認</button>
          </div>
        </div>
      </div>
    `
  }

  function actionLine(who, action, hero) {
    if (!action.cardId && action.skill) {
      const target = action.targetId ? `，預測「${CARDS[action.targetId].name}」` : ''
      return `${who}只使用【${hero.skillName}】${target}（攻 0、防 0，不加能量）`
    }
    const card = CARDS[action.cardId]
    const skill = action.skill ? `，施放【${hero.skillName}】` : ''
    return `${who}打出「${card.name}」${skill}`
  }

  function buildSteps(exchange) {
    const cues = resolutionCues(exchange)
    const byType = Object.fromEntries(exchange.events.map((item) => [item.type, item]))
    const playerCard = exchange.playerAction.cardId ? CARDS[exchange.playerAction.cardId] : null
    const aiCard = exchange.aiAction.cardId ? CARDS[exchange.aiAction.cardId] : null
    const playerHero = HEROES[match.player.heroId]
    const aiHero = HEROES[match.ai.heroId]
    const steps = [{
      kicker: exchange.playerAction.skillOnly || exchange.aiAction.skillOnly ? '技能' : '出牌',
      title: exchange.playerAction.skillOnly || exchange.aiAction.skillOnly ? '只使用技能' : '翻開卡牌',
      lines: [
        actionLine('你', exchange.playerAction, playerHero),
        actionLine('對手', exchange.aiAction, aiHero),
      ],
      sounds: cues.show,
      soundLead: 0.18,
      apply() {},
    }]

    const payBits = [describePay('你', byType.pay.player), describePay('對手', byType.pay.ai)]
    steps.push({
      kicker: '順序 ①',
      title: '消耗與回能',
      lines: payBits,
      sounds: cues.pay,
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
    const playerDefBase = playerCard ? playerCard.defense : 0
    const aiDefBase = aiCard ? aiCard.defense : 0
    if (playerHero.id === 'H05' && byType.mods.player.defense > playerDefBase) {
      modLines.push(`荊棘力場：你的防禦 ${byType.mods.player.defense}`)
    }
    if (aiHero.id === 'H05' && byType.mods.ai.defense > aiDefBase) modLines.push(`荊棘力場：對手的防禦 ${byType.mods.ai.defense}`)
    if (modLines.length || cues.mods.length) {
      steps.push({
        kicker: '順序 ②',
        title: '戰前回復與修正',
        lines: modLines,
        sounds: cues.mods,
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
      sounds: cues.damage,
      fx: 'vfx-slash',
      apply(shown) {
        shown.playerHp = damage.playerHp
        shown.aiHp = damage.aiHp
      },
    })

    const reflect = byType.reflect
    const stabs = [reflect.playerBackstab, reflect.aiBackstab].filter(Boolean)
    if (reflect.toPlayer || reflect.toAi || stabs.length) {
      const lines = []
      if (reflect.toPlayer) lines.push('你受到 1 點荊棘穿透傷害')
      if (reflect.toAi) lines.push('對手受到 1 點荊棘穿透傷害')
      const anyHit = stabs.some((info) => info.hit)
      steps.push({
        kicker: '順序 ④',
        title: anyHit ? '暗影背刺' : (stabs.length ? '沒有刺中' : '傷害後觸發'),
        lines,
        html: backstabBoard(reflect, exchange),
        sounds: cues.reflect,
        fx: anyHit ? 'vfx-backstab' : (stabs.length ? 'vfx-backstab-miss' : 'vfx-thorn'),
        dwell: stabs.length ? (DEMO ? 20000 : 1400) : STEP_MS,
        stabOn: {
          player: Boolean(reflect.aiBackstab?.hit),
          ai: Boolean(reflect.playerBackstab?.hit),
        },
        stabGain: {
          player: (reflect.playerBackstab?.gained || 0) > 0,
          ai: (reflect.aiBackstab?.gained || 0) > 0,
        },
        thornOn: {
          player: reflect.toPlayer > 0,
          ai: reflect.toAi > 0,
        },
        apply(shown) {
          shown.playerHp = reflect.playerHp
          shown.aiHp = reflect.aiHp
          if (reflect.playerBackstab?.gained) shown.playerEnergy += reflect.playerBackstab.gained
          if (reflect.aiBackstab?.gained) shown.aiEnergy += reflect.aiBackstab.gained
        },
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

  const fixtures = {
    paladin: { heroId: 'H02', hp: 7, energy: 3, ai: 'H01' },
    thief: { heroId: 'H03', hp: 8, energy: 1, ai: 'H02' },
  }
  const fixture = fixtures[DEMO ? 'thief' : (new URLSearchParams(location.search).get('fixture') || '')]
  if (fixture) {
    match = makeState({
      turn: 2,
      isRevealed: true,
      player: {
        heroId: fixture.heroId,
        hp: fixture.hp,
        energy: fixture.energy,
        hand: ['C01', 'C02', 'C03', 'C04'],
        skillReadyTurn: 2,
      },
      ai: {
        heroId: fixture.ai,
        hp: 8,
        energy: 4,
        hand: ['C01', 'C03', 'C04', 'C05'],
        skillReadyTurn: 2,
      },
      log: ['第 2 回合。能量恰好只夠技能時，可以只使用技能。'],
    })
    screen = 'battle'
    if (DEMO) {
      match.player.energy = 6
      match.player.hand = ['C01', 'C02', 'C03', 'C05']
      match.ai.energy = 6
      match.ai.hand = ['C01', 'C02', 'C03', 'C05']
      match.ai.hp = 10
      match.log = ['第 2 回合。可以施放暗影背刺。']
      if (DEMO === 'ai-hit') {
        match.player.heroId = 'H02'
        match.ai.heroId = 'H03'
      }
    }
    if (TIE_HARNESS) match.ai.hp = match.player.hp
    armMatchClock()
  }

  startClockLoop()
  render()
}

function stabFigure(cardId, caption) {
  if (!cardId || !CARDS[cardId]) {
    return `<figure class="stab-fig"><span class="stab-empty">未出牌</span><figcaption>${esc(caption)}</figcaption></figure>`
  }
  const card = CARDS[cardId]
  return `<figure class="stab-fig"><img src="${ART.cards[card.id]}" alt="${esc(card.name)}" /><figcaption>${esc(caption)} ${esc(card.name)}</figcaption></figure>`
}

function backstabBoard(reflect, exchange) {
  const parts = []
  let anyHit = false
  const add = (who, info, actualId, testid) => {
    if (!info) return
    if (info.hit) anyHit = true
    const mark = info.hit ? '命中' : '落空'
    parts.push(`
      <div class="stab-pair ${info.hit ? 'is-hit' : 'is-miss'}" data-testid="${testid}">
        <span class="stab-who">${esc(who)}</span>
        ${stabFigure(info.guess, '預測')}
        <b class="stab-mark ${info.hit ? 'hit' : 'miss'}">${mark}</b>
        ${stabFigure(actualId, actualId ? '實際' : '未出牌')}
      </div>
    `)
  }
  add('你', reflect.playerBackstab, exchange.aiAction.cardId, 'backstab-player')
  add('對手', reflect.aiBackstab, exchange.playerAction.cardId, 'backstab-ai')
  if (!parts.length) return ''
  return `<div class="stab-board" data-testid="backstab-reveal" data-result="${anyHit ? 'hit' : 'miss'}">${parts.join('')}</div>`
}

function describePay(label, info) {
  const parts = []
  if (info.skillOnly) parts.push('只使用技能')
  if (info.discounted) parts.push(`卡費 ${info.baseCost}→${info.cardCost}`)
  else if (info.cardCost) parts.push(`卡費 ${info.cardCost}`)
  if (info.skillEnergy) parts.push(`技能能量 ${info.skillEnergy}`)
  if (info.skillHp) parts.push(`技能扣血 ${info.skillHp}`)
  if (info.gained) parts.push(`發呆 +${info.gained}`)
  if (info.skillOnly && !info.gained) parts.push('不加能量')
  if (!parts.length) parts.push('沒有消耗')
  return `${label}：${parts.join('、')}，能量 ${info.energy}`
}
