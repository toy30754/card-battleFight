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

const order = ['data.js', 'art.js', 'engine.js', 'ai.js', 'icons.js', 'audio.js', 'scroll-anchor.js', 'rules-view.js', 'skill-popup.js', 'ui.js']
let bundled = order.map((name) => stripModule(readFileSync(resolve(root, 'src', name), 'utf8'))).join('\n')
for (const file of readdirSync(resolve(root, 'assets'))) {
  if (!file.endsWith('.webp')) continue
  const bytes = readFileSync(resolve(root, 'assets', file))
  const uri = `data:image/webp;base64,${bytes.toString('base64')}`
  bundled = bundled.split(`./assets/${file}`).join(uri)
}
const css = readFileSync(resolve(root, 'styles.css'), 'utf8')
const favicon = readFileSync(resolve(root, 'favicon.svg'), 'utf8').replace(/\s+/g, ' ').trim()
const faviconHref = `data:image/svg+xml,${encodeURIComponent(favicon)}`

const html = `<!DOCTYPE html>
<html lang="zh-Hant">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>單機回合制卡牌對戰</title>
    <meta name="description" content="盲局開局的單機回合制卡牌對戰。此檔可離線雙擊開啟。" />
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
console.log(`wrote ${out} (${html.length} bytes)`)
