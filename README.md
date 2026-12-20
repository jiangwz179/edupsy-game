# 教心群島｜教育心理學考古題遊戲

用國小教檢考古題複習教育心理學的遊戲化網站。

- **群島大廳（3D）**：8 座島是教育心理學的 8 章，島上的建築是理論。答對考古題，建築就會長高；一個理論的題目全部答對，就插上金旗。大廳也有協作線、搜尋與巡島功能。
- **自學道場**：可依章節、理論、題型篩選，有錯題本。問答題可以先自己寫，再對照答題重點。
- **課堂同步戰**（Slido＋Kahoot）：老師投影題目，全班用手機或電腦作答，作答時有色塊按鈕、倒數計時，並先押把握程度。揭曉後看全班分布長條圖，逐選項檢討，再看本題最快答對與小隊金幣榜。

技術：Next.js 15、React Three Fiber、Supabase（Google 登入、Postgres、Realtime），部署在 Vercel。

---

## 第一次設定（約 15 分鐘）

### 1. Supabase 建資料表

1. 到 Supabase 專案的 **SQL Editor**。
2. 貼上 `supabase/schema.sql` 的全部內容並執行。
3. 再貼上 `supabase/seed_keys.sql` 並執行。這是課堂同步戰的答案鍵，學生端讀不到。

兩個檔案都可以重複執行。

### 2. 設定 Google 登入

1. 到 [Google Cloud Console](https://console.cloud.google.com/) → **API 和服務** → **憑證** → **建立憑證** → **OAuth 用戶端 ID**。第一次使用要先設定「OAuth 同意畫面」，類型選「外部」，填應用程式名稱與你的 email 即可。
2. 應用程式類型選 **網頁應用程式**。
3. **已授權的重新導向 URI** 填入：
   `https://yhztothttvbthqtyveqc.supabase.co/auth/v1/callback`
4. 建立後會拿到「用戶端 ID」和「用戶端密鑰」。
5. 回到 Supabase → **Authentication** → **Sign In / Providers** → **Google**，打開開關，貼上用戶端 ID 和密鑰後儲存。
6. Supabase → **Authentication** → **URL Configuration**：
   - **Site URL**：你的 Vercel 網址，例如 `https://edupsy-game.vercel.app`
   - **Redirect URLs** 加入：
     - `https://edupsy-game.vercel.app/**`
     - `https://*-jiangwz179s-projects.vercel.app/**`（Vercel 預覽網址，依你的 Vercel 帳號名稱調整）
     - `http://localhost:3000/**`（本機開發用）

### 3. 部署到 Vercel

1. 到 [vercel.com/new](https://vercel.com/new) 匯入這個 GitHub repo，Framework 會自動偵測為 Next.js，直接按 Deploy。
2. Supabase 的網址與公開金鑰已經寫在 `.env.production`，不用另外設定環境變數。這兩個值本來就會出現在瀏覽器端；**不要**把 service_role 或 secret key 放進 repo。
3. 之後每次推到 GitHub 的 `main` 分支，Vercel 會自動重新部署。

### 4. 上課怎麼用

1. 老師：打開網站 →「老師」→ Google 登入 → 建立班級 → 投影 6 碼班級代碼。
2. 學生：打開網站 →「課堂同步戰」→ Google 登入 → 輸入班級代碼與座號。座號 1–5 號是第 1 隊，6–10 號是第 2 隊，以此類推，最多 8 隊。
3. 老師按「開始第一題」或「照簡報順序出下一題」，學生作答，老師按「揭曉答案與分布」後一起檢討。

---

## 新增考古題

題目放在 `data/exams/`，一份考古題一個 JSON 檔，格式參考 `110-elem-learner.json`：

| 欄位 | 說明 |
|---|---|
| `no` | 題號，例如 `選15`、`問1`、`綜7` |
| `t` | `s` 單選、`m` 多選、`a` 問答或綜合題 |
| `sec` | 單元（1 學習理論、2 認知心理學、3 學習動機與個別差異、4 社會與道德發展、班級經營、5 教育理念與實務） |
| `topic` | 簡報上的短主題，例如「增強時制」 |
| `ch`、`th` | 對應群島的章節與理論，見 `data/chapters.json` |
| `o`、`ans` | 選項 `[選項文字, 解析]` 與正確答案的索引（0 = A） |
| `kw` | 關鍵字 |
| `h`、`k` | 問答題的考點提示與答題重點 |

改完後執行 `npm run bank`，再把產生的 `supabase/seed_keys.sql` 貼到 Supabase SQL Editor 執行一次，課堂同步戰才能用新題目。

## 本機開發

```bash
npm install
npm run dev   # http://localhost:3000
```

## 已知限制

- 自學用的題庫檔包含答案，懂得看網頁原始碼的學生可以查到；課堂同步戰的計分則在伺服器端進行，不受影響。
- Supabase 免費方案閒置一週會暫停專案，開學前記得先登入後台喚醒。
