/**
 * 對局中點英雄肖像時的技能說明。純字串，方便測試盲局不洩漏身分。
 */
import { ART, HERO_RIM } from './art.js'
import { cooldownRemaining, passiveCountdown } from './engine.js'
import { skillGlyph } from './icons.js'

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]))
}

function chip(text, kind, testid) {
  return `<span class="skill-pop-chip ${kind}" data-testid="${testid}">${esc(text)}</span>`
}

export function skillPopupHtml({ blind = false, hero = null, fighter = null, turn = 1, who = '' } = {}) {
  if (blind) {
    return `
      <div class="overlay" data-action="close-skill-info" data-testid="skill-popup">
        <div class="sheet skill-pop" role="dialog" aria-modal="true" aria-labelledby="skill-pop-title" data-action="skill-pop-hold" data-testid="skill-popup-dialog" tabindex="-1">
          <img class="avatar" src="${ART.unknown}" alt="" />
          <h2 id="skill-pop-title" data-testid="skill-popup-title">身分未揭曉</h2>
          <p data-testid="skill-popup-blind">第 1 回合結束後，才會揭露對手的身分與技能。</p>
          <div class="sheet-actions">
            <button class="gold" type="button" data-action="close-skill-info" data-testid="skill-popup-close">關閉</button>
          </div>
        </div>
      </div>
    `
  }

  const passive = hero.triggerType === 'PASSIVE_TURN'
  const locked = !passive && turn < 2
  const remaining = locked || !fighter ? 0 : cooldownRemaining(fighter, turn)
  const countdown = passive ? passiveCountdown(turn) : null
  let costText = '無消耗'
  let costKind = 'is-gold'
  if (hero.energyCost > 0) {
    costText = `${hero.energyCost} 能量`
    costKind = 'is-energy'
  } else if (hero.hpCost > 0) {
    costText = `扣 ${hero.hpCost} 血`
    costKind = 'is-hp'
  }
  const cdText = passive ? `每 ${hero.passiveEvery} 回合` : (hero.cooldown > 0 ? `冷卻 ${hero.cooldown} 回合` : '無冷卻')
  let remainText = '本回合可施放'
  let remainKind = 'is-ready'
  if (passive) {
    remainText = countdown.text
    remainKind = countdown.active ? 'is-ready' : 'is-gold'
  } else if (locked) {
    remainText = '尚未解鎖'
    remainKind = 'is-gold'
  } else if (remaining > 0) {
    remainText = `尚餘 ${remaining} 回合`
    remainKind = 'is-gold'
  }
  let unlockText = passive ? '被動技能，自動發動' : (locked ? '尚未解鎖（第 2 回合）' : '已解鎖')
  let unlockKind = locked ? 'is-gold' : 'is-ready'
  if (!passive && !locked && hero.id === 'H02' && fighter && fighter.hp >= fighter.maxHp) {
    unlockText = '已解鎖，血量已滿'
    unlockKind = 'is-hp'
  } else if (!passive && !locked && hero.hpCost > 0 && fighter && fighter.hp <= hero.hpCost) {
    unlockText = '已解鎖，血量不足'
    unlockKind = 'is-hp'
  } else if (!passive && !locked && remaining > 0) {
    unlockText = '已解鎖，冷卻中'
    unlockKind = 'is-gold'
  }
  const kindText = passive ? '被動' : '主動'
  const rim = HERO_RIM[hero.id] || '#64748B'

  return `
    <div class="overlay" data-action="close-skill-info" data-testid="skill-popup">
      <div class="sheet skill-pop" role="dialog" aria-modal="true" aria-labelledby="skill-pop-title" data-action="skill-pop-hold" data-testid="skill-popup-dialog" tabindex="-1">
        <div class="skill-pop-head">
          <img class="avatar" src="${ART.heroes[hero.id]}" alt="" style="--rim:${rim}" />
          <div>
            <p class="skill-pop-kicker">${esc(who)} · <span data-testid="skill-popup-kind">${kindText}</span></p>
            <h2 id="skill-pop-title" data-testid="skill-popup-title">${esc(hero.name)}</h2>
            <div class="skill-name">${skillGlyph(hero.id)}<span data-testid="skill-popup-skill">${esc(hero.skillName)}</span></div>
          </div>
        </div>
        <div class="skill-pop-meta">
          ${chip(costText, costKind, 'skill-popup-cost')}
          ${chip(cdText, 'is-gold', 'skill-popup-cd')}
          ${chip(remainText, remainKind, 'skill-popup-remaining')}
          ${chip(unlockText, unlockKind, 'skill-popup-unlock')}
        </div>
        <p data-testid="skill-popup-desc">${esc(hero.skillDesc)}</p>
        <div class="sheet-actions">
          <button class="gold" type="button" data-action="close-skill-info" data-testid="skill-popup-close">關閉</button>
        </div>
      </div>
    </div>
  `
}
