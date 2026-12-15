function svg(body) {
  return `<svg viewBox="0 0 64 64" aria-hidden="true" focusable="false">${body}</svg>`
}

const EMBLEMS = {
  H01: svg(`
    <circle cx="32" cy="32" r="29" fill="#3c1416" stroke="#e36a55" stroke-width="2"/>
    <path d="M16 46 30 16l4 2L20 48z" fill="#f0d7b4"/>
    <path d="M48 46 34 16l-4 2 14 30z" fill="#d94b3d"/>
    <path d="M32 12c3 5 4 9 0 13-4-4-3-8 0-13z" fill="#ffb15a"/>
    <circle cx="32" cy="34" r="3" fill="#2a0d0e"/>
  `),
  H02: svg(`
    <circle cx="32" cy="32" r="29" fill="#3a3018" stroke="#e6c98a" stroke-width="2"/>
    <path d="M32 12 46 20v14c0 10-6 16-14 20-8-4-14-10-14-20V20z" fill="#f3e2b4" stroke="#8c6a32" stroke-width="1.5"/>
    <path d="M32 20v22M24 28h16" stroke="#c4473a" stroke-width="2.4" stroke-linecap="round"/>
    <circle cx="32" cy="18" r="2" fill="#e6c98a"/>
  `),
  H03: svg(`
    <circle cx="32" cy="32" r="29" fill="#1b1730" stroke="#8d7ae6" stroke-width="2"/>
    <path d="M18 30c2-8 8-12 14-12s12 4 14 12c-4 2-8 3-14 3s-10-1-14-3z" fill="#2a2348"/>
    <path d="M20 32c3 8 8 12 12 12s9-4 12-12" fill="none" stroke="#c4b6ff" stroke-width="2"/>
    <path d="M40 18 48 42" stroke="#d7ccff" stroke-width="2" stroke-linecap="round"/>
    <path d="M46 16l4 4-6 2z" fill="#efe9ff"/>
    <circle cx="26" cy="30" r="1.6" fill="#efe9ff"/>
    <circle cx="34" cy="30" r="1.6" fill="#efe9ff"/>
  `),
  H04: svg(`
    <circle cx="32" cy="32" r="29" fill="#102832" stroke="#7fd3e6" stroke-width="2"/>
    <path d="M22 16h20l-8 14h8L24 50l6-14h-8z" fill="#d7f6ff" stroke="#1a6274" stroke-width="1.2" stroke-linejoin="round"/>
    <path d="M32 8v4M32 52v4M14 32h4M46 32h4" stroke="#9be4f2" stroke-width="1.6" stroke-linecap="round"/>
  `),
  H05: svg(`
    <circle cx="32" cy="32" r="29" fill="#143024" stroke="#6dce93" stroke-width="2"/>
    <path d="M32 14 42 22v12c0 8-4 13-10 16-6-3-10-8-10-16V22z" fill="#d9f5e4" stroke="#1d6b42" stroke-width="1.4"/>
    <path d="M32 18 18 28M32 18 46 28M22 40 12 46M42 40 52 46M32 46 32 56" stroke="#1f8a52" stroke-width="2" stroke-linecap="round"/>
    <circle cx="32" cy="30" r="3" fill="#1f8a52"/>
  `),
}

const CARD_ICONS = {
  C01: svg(`
    <path d="M14 46 42 16" stroke="#8c2f24" stroke-width="4" stroke-linecap="round"/>
    <path d="M34 14h12v12" fill="none" stroke="#8c2f24" stroke-width="3" stroke-linejoin="round"/>
  `),
  C02: svg(`
    <path d="M18 46 46 18" stroke="#6e221c" stroke-width="6" stroke-linecap="round"/>
    <path d="M14 50 22 42M42 18l8-8" stroke="#6e221c" stroke-width="3" stroke-linecap="round"/>
    <path d="M40 28c6 2 10 8 8 12" fill="none" stroke="#b4532a" stroke-width="2"/>
  `),
  C03: svg(`
    <path d="M32 10 50 18v16c0 12-8 18-18 22C22 52 14 46 14 34V18z" fill="#245c78" stroke="#16384a" stroke-width="2"/>
    <path d="M32 20v18M26 29h12" stroke="#f4e2b8" stroke-width="2.4" stroke-linecap="round"/>
  `),
  C04: svg(`
    <path d="M18 46 40 18" stroke="#7a3b16" stroke-width="3.5" stroke-linecap="round"/>
    <path d="M36 14h10v10" fill="none" stroke="#7a3b16" stroke-width="3"/>
    <path d="M34 36 46 30v12c0 6-5 9-12 11-4-2-8-5-8-10v-7z" fill="#2f6d86"/>
  `),
  C05: svg(`
    <circle cx="32" cy="36" r="12" fill="none" stroke="#5c5346" stroke-width="2.5"/>
    <path d="M32 30v7l5 3" stroke="#5c5346" stroke-width="2.4" stroke-linecap="round"/>
    <path d="M22 16c2 3 2 5 0 8M32 12c2 3 2 5 0 8M42 16c2 3 2 5 0 8" fill="none" stroke="#8a8172" stroke-width="2" stroke-linecap="round"/>
  `),
}

export function heroEmblem(id) {
  return EMBLEMS[id] || unknownMark()
}

export function cardIcon(id) {
  return CARD_ICONS[id] || ''
}

export function unknownMark() {
  return svg(`
    <circle cx="32" cy="32" r="29" fill="#1a1e24" stroke="#8d8678" stroke-width="2"/>
    <path d="M24 24c1-6 6-9 12-8 6 1 9 5 8 10-1 4-4 6-8 7v4" fill="none" stroke="#d9d0c0" stroke-width="3" stroke-linecap="round"/>
    <circle cx="36" cy="46" r="2.2" fill="#d9d0c0"/>
  `)
}

export function cardBack() {
  return svg(`
    <rect x="10" y="8" width="44" height="48" rx="6" fill="#1b2744" stroke="#d4b483" stroke-width="2"/>
    <rect x="16" y="14" width="32" height="36" rx="3" fill="none" stroke="#8ea0c8" stroke-width="1.3"/>
    <path d="M32 24l7 7-7 7-7-7z" fill="#e4c88a"/>
    <path d="M22 22h4M38 22h4M22 42h4M38 42h4" stroke="#8ea0c8" stroke-width="1.4" stroke-linecap="round"/>
  `)
}

export function skillGlyph(id) {
  const mark = {
    H01: '<path d="M32 10c8 10 10 16 4 24-4 6-8 8-8 14 0-8-6-12-10-18 6-2 8-8 6-14 4 4 6 4 8-6z" fill="currentColor"/>',
    H02: '<path d="M32 12v40M20 24h24" stroke="currentColor" stroke-width="4" stroke-linecap="round"/>',
    H03: '<path d="M18 40c6-14 10-18 14-18s8 4 14 18" fill="none" stroke="currentColor" stroke-width="3"/><path d="M22 28l-6-8M32 24V14M42 28l6-8" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>',
    H04: '<path d="M22 16h20l-8 14h8L24 50l6-14h-8z" fill="currentColor"/>',
    H05: '<path d="M32 14l8 8v10c0 8-4 12-8 16-4-4-8-8-8-16V22z" fill="none" stroke="currentColor" stroke-width="3"/><path d="M32 18v28M20 30l-6 6M44 30l6 6" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>',
  }
  return `<svg class="glyph" viewBox="0 0 64 64" aria-hidden="true">${mark[id] || ''}</svg>`
}

export function clockIcon() {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="13" r="7" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 10v4l2.5 1.5M16 5l2 2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>`
}

export function gearIcon() {
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3" fill="none" stroke="currentColor" stroke-width="1.7"/><path fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`
}

export function speakerIcon(muted) {
  const wave = muted
    ? '<path d="M40 24 52 40M52 24 40 40" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/>'
    : '<path d="M40 26c3 2 3 10 0 12M46 22c5 4 5 16 0 20" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/>'
  return svg(`
    <path d="M14 26h8l10-8v28l-10-8h-8z" fill="currentColor"/>
    ${wave}
  `)
}
