# 暗黑奇幻卡牌對戰

Dark Fantasy Card Battle

盲局開局的單機回合制策略卡牌。玩家與電腦各選一名角色，第 1 回合隱藏身分、鎖定主動技能，只用五張基礎牌試探；結算後揭曉身分，第 2 回合起才把角色技能加進讀牌。

這是純靜態網站：沒有後端、沒有資料庫、沒有登入，也不會把對局寫進 `localStorage` 或 `sessionStorage`。重新整理瀏覽器就會開始全新的一局。

## 本地試玩

任何靜態檔案伺服器都可以。在專案根目錄執行：

```bash
python3 -m http.server 4173
```

然後打開 `http://127.0.0.1:4173/`。請用伺服器開啟，不要直接用檔案網址點 `index.html`，否則瀏覽器會擋住 ES Module。

## 執行測試

需要 Node.js 20 以上。在專案根目錄：

```bash
npm test
```

或：

```bash
node --test
```

測試涵蓋六步結算順序、五名角色的技能、冷卻、影賊抽牌、音效事件對應，以及企畫書第 8.1 節的邊界情況。測試不會啟動瀏覽器。

## 平衡模擬

不開畫面、不播動畫，直接用 `src/engine.js` 與 `src/ai.js` 讓出貨版電腦對打。盲局、只使用技能、暗影背刺與被動都跟正式對局相同。每名英雄當觀測方打若干局（預設 200），對手從英雄池均勻隨機，可以鏡像；觀測方隨機坐在玩家席或電腦席。打滿 48 回合仍未分勝負記為平手，與 `scripts/train-ai.js` 相同。

```bash
npm run sim
```

常用參數：

```bash
node scripts/balance-sim.js --games-per-hero 200 --seed 20261215 --heroes H01,H02,H03,H04,H05 --max-turns 48 --json reports/out.json --report reports/out.md
```

預設種子是 `20261215`。同一種子下，把每英雄局數加大只會在每個英雄後面加局。模擬沒有真實時鐘；報告另以每回合選牌約 8 秒，估計會碰到哪一種總時間（2:30、3:30、5:00）。`npm test` 只跑每名英雄 10 局，檢查對局有結束、血量與能量在範圍內、加總一致，以及同種子結果相同。完整的 1000 局不在預設測試裡。

## 上傳到 GitHub

1. 到 GitHub 新增一個 repository。可以是公開或私人。建立時不要勾選「Add a README」，以免根目錄和這份專案衝突。
2. 把這個專案的檔案放到 repository **根目錄**。`index.html` 必須在最外層，不能再包一層資料夾。
3. 若你是用這個 zip：解壓縮後，進入解出來的資料夾，確認看得到 `index.html`、`styles.css`、`src/`、`tests/`、`README.md`。
4. 上傳方式擇一：
   - 網頁：在 repository 頁面選 **Add file → Upload files**，把上述檔案全部拖進去，然後 Commit。
   - 指令：

```bash
git init
git add .
git commit -m "新增暗黑奇幻卡牌對戰"
git branch -M main
git remote add origin https://github.com/你的帳號/你的倉庫.git
git push -u origin main
```

## 部署到 Cloudflare Pages

1. 登入 [Cloudflare Dashboard](https://dash.cloudflare.com/)，進入 **Workers & Pages**。
2. 選 **Create** → **Pages** → **Connect to Git**。
3. 授權 GitHub 後，選剛剛建立的 repository。
4. 建置設定請照下面填，不要改成其他框架預設值：

| 欄位 | 填寫 |
| --- | --- |
| Production branch | `main`（或你實際推上去的分支） |
| Framework preset | **None** |
| Build command | **留空** |
| Build output directory | `/` |

5. 環境變數不用填。沒有帳號、沒有 API 金鑰。
6. 按 **Save and Deploy**。完成後會得到 `https://<專案名稱>.pages.dev`。
7. 若之後改了牌面或規則，把變更推上同一個分支，Cloudflare Pages 會自動重新部署。

Build command 留空是為了讓 Cloudflare 直接發布根目錄的靜態檔，不執行安裝或打包。若平台硬要一條指令，可以填 `npm run build`；那個指令只會印出「靜態網站，無需建置」，不會改動檔案。輸出目錄仍然填 `/`。

## 規則摘要

- 五名角色：狂戰士 H01、聖騎士 H02、影賊 H03、時空法師 H04、荊棘守衛 H05。角色 ID 以企畫書 v0.2 的規格表為準。
- 五張基礎牌：輕擊（1）、重擊（3）、大防禦（1，防 3）、反擊架勢（2）、發呆（0，能量 +1）。大防禦擋下重擊時，能量淨差為 +2；對上輕擊則能量持平。每回合各抽 4 張不重複的牌，打出 1 張。聖騎士與影賊也可以不打出卡牌、只使用技能：該方攻 0、防 0，不加能量。狂戰士的技能仍須搭配攻擊牌。
- 初始血量 10、能量 4，上限都是 10。第 1 回合不自然回能；第 2 回合起，回合開始時能量 +1。
- 結算順序固定為：消耗與回能 → 戰前回復與數值修正 → 同步攻防扣血 → 荊棘反傷與暗影背刺 → 冷卻 → 勝負。影賊【暗影背刺】消耗 1 能量、冷卻 2 回合，猜中對手本回合打出的牌（5 選 1，含發呆）時造成 2 點穿透傷害並回復 1 能量。
- 雙方血量同時小於等於 0 為平手。
- CD 2 代表施放後要間隔 2 個完整回合。第 2 回合施放的話，第 3、4 回合冷卻，第 5 回合才能再用。

遊戲內的「規則」按鈕是圖解式玩家指南：畫面、五張基礎牌（每回合抽 4 張）、流程與剋制。結算仍是引擎裡的六步優先序；對局沒有回合上限，雙方同時歸零才算平手。

## 專案結構

```text
index.html          頁面入口
styles.css          版面與牌桌樣式
favicon.svg
src/main.js         啟動介面
src/ui.js           選角、出牌、演出、規則視窗
src/skill-popup.js  對局中點英雄肖像的技能說明
src/engine.js       純規則引擎（可單獨測試）
src/ai.js           盲局與亮牌後的兩段決策
src/data.js         角色、卡牌與損益矩陣
src/icons.js        內嵌 SVG 徽記
src/audio.js        預載音檔，用 AudioContext 播放；載入失敗才退回合成
src/audio-cues.js   事件對應哪一個音效、配樂該切哪一首（不碰瀏覽器）
assets/audio/       音樂 MP3、循環用 OGG、音效 MP3
tests/              node --test 單元測試
scripts/balance-sim.js  無畫面的平衡模擬（npm run sim）
scripts/train-ai.js     自我對弈調參
reports/            平衡模擬報告
```

介面上的卡牌、角色、技能與戰況都是繁體中文。配樂與音效可用右上角的按鈕關閉；關閉狀態只留在這一頁的記憶體裡，重新整理後會回到預設，也不會寫進 `localStorage`。`scripts/build-single.js` 打出來的離線單檔只內嵌音效，不含配樂。

電腦從第 2 回合起會用雙方都看得到的資訊做同時出牌的混合策略：它用和對局相同的六步結算預演每一種攻防，再用後悔值配對逼近均衡。它看不到你的手牌，第 1 回合也看不到你選的角色。平衡選項 A 已把大防禦改為 1 能量。自我對弈腳本在 `scripts/train-ai.js`。英雄平衡模擬在 `scripts/balance-sim.js`，說明見上方「平衡模擬」。
