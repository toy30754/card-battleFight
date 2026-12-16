/**
 * 把靜態模組收成單一 HTML，雙擊即可離線遊玩。
 * node scripts/build-single.js [輸出路徑]
 */
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] || resolve(root, 'card-battle-single.html')

function stripModule(source) {
  return source
    .replace(/^\s*import\s+[\s\S]*?\sfrom\s+['"][^'"]+['"];?\s*$/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?\s*$/gm, '')
    .replace(/^export\s+(?=function|const|class|let|var|async)/gm, '')
}

const order = ['data.js', 'art.js', 'engine.js', 'timers.js', 'ai.js', 'icons.js', 'audio-cues.js', 'audio.js', 'scroll-anchor.js', 'rules-view.js', 'skill-popup.js', 'ui.js']
let bundled = order.map((name) => stripModule(readFileSync(resolve(root, 'src', name), 'utf8'))).join('\n')
for (const file of readdirSync(resolve(root, 'assets'))) {
  if (!file.endsWith('.webp')) continue
  const bytes = readFileSync(resolve(root, 'assets', file))
  const uri = `data:image/webp;base64,${bytes.toString('base64')}`
  bundled = bundled.split(`./assets/${file}`).join(uri)
}

// 配樂 base64 太大，單檔版把音樂網址清成空字串（播放器會安靜略過）。只內嵌 SFX MP3。
const musicDir = resolve(root, 'assets', 'audio', 'music')
const sfxDir = resolve(root, 'assets', 'audio', 'sfx')
if (readdirSync(musicDir).length) {
  for (const file of readdirSync(musicDir)) {
    bundled = bundled.split(`./assets/audio/music/${file}`).join('')
  }
}
let embeddedSfx = 0
for (const file of readdirSync(sfxDir)) {
  if (!file.endsWith('.mp3')) continue
  const bytes = readFileSync(resolve(sfxDir, file))
  const uri = `data:audio/mpeg;base64,${bytes.toString('base64')}`
  const token = `./assets/audio/sfx/${file}`
  const parts = bundled.split(token)
  embeddedSfx += parts.length - 1
  bundled = parts.join(uri)
}
const css = readFileSync(resolve(root, 'styles.css'), 'utf8')
const favicon = readFileSync(resolve(root, 'favicon.svg'), 'utf8').replace(/\s+/g, ' ').trim()
const faviconHref = `data:image/svg+xml,${encodeURIComponent(favicon)}`

const html = `<!DOCTYPE html>
<html lang="zh-Hant">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <title>暗黑奇幻卡牌對戰</title>
    <meta name="description" content="5分鐘心理博弈・同時出牌・盲局對決。此檔可離線雙擊開啟。" />
    <link rel="icon" href="${faviconHref}" />
    <style>
${css}
    </style>
  </head>
  <body>
    <div id="app"></div>
    <script>
${bundled}
mount(document.querySelector('#app'))
    </script>
  </body>
</html>
`
writeFileSync(out, html)
console.log(`wrote ${out} (${html.length} bytes, ${embeddedSfx} sfx embedded, music omitted)`)
