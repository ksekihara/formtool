# GitHub 連携・Vercel / Cloudflare 公開手順

本プロジェクトは **Vercel（Node.js Serverless + PostgreSQL / Turso）** と **Cloudflare Workers + D1** の両方で `/admin`・`/s/:slug`・`/api/*` が動作するように構成されています。

---

## 0. GitHub リポジトリへプッシュする（ローカル / AI Studio エクスポート後）

AI Studio の実行環境自体には Git リモートや認証情報が無いため、GitHub 連携（Export to GitHub）またはダウンロードしたプロジェクトフォルダから以下を実行してプッシュしてください。

```bash
git init
git add .
git commit -m "Deploy KikuForm with Vercel, /admin SPA routing, and admin user management"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```

※ 以後の更新時は `git add . && git commit -m "Update" && git push` を実行するだけで、連携先の Vercel / Cloudflare が自動デプロイされます。

---

## 1. Vercel へデプロイする場合（推奨・Node.js バックエンド対応）

`vercel.json` により `/api/*` は `/api/index.ts`（Express API サーバーレス関数）へ、`/admin`・`/admin/*`・`/s/*` は `/index.html`（SPA）へルーティングされます。

### 1-1. 永続データベースの接続（Vercel では必須）
Vercel のサーバーレス関数は実行ごとにファイルシステムがリセットされるため、以下のいずれかの永続 DB を Vercel の **Environment Variables** に設定してください（未設定時は一時領域 `/tmp` にフォールバックし、警告バナーが表示されます）。

- **PostgreSQL（Vercel Postgres / Neon / Supabase）を使う場合**
  - Vercel Storage 等で Postgres を作成し、`POSTGRES_URL`（または `DATABASE_URL`）を環境変数に設定します。
  - 初回アクセス時に `surveys` / `responses` / `admin_config` / `admin_users` テーブルが自動作成されます。
- **Turso（libSQL / SQLite 互換クラウド DB）を使う場合**
  - `TURSO_DATABASE_URL` と `TURSO_AUTH_TOKEN` を環境変数に設定します。

### 1-2. Vercel の環境変数設定（Settings → Environment Variables）
| 変数名 | 内容 |
| --- | --- |
| `POSTGRES_URL` または `TURSO_DATABASE_URL` | 永続データベース接続文字列 |
| `TURSO_AUTH_TOKEN` | Turso 利用時のみ必須 |
| `SESSION_SECRET` | 署名・SMTP 暗号化キー（`openssl rand -hex 32` で生成） |
| `ADMIN_PASSCODE` | 初期オーナー（`sekihara@sekihara-k.jp`）の初期パスワード |
| `SMTP_ENCRYPTION_KEY` | 任意（未設定時は `SESSION_SECRET` を利用） |

### 1-3. ビルド設定 & デプロイ
- Framework Preset: `Vite`（または自動検出）
- Build Command: `npm run build`
- Output Directory: `dist`
- GitHub リポジトリを Vercel にインポートすると、`main` へのプッシュごとに `/admin` と `/api/*` を含めて自動デプロイされます。

---

## 2. Cloudflare Workers + D1 へデプロイする場合

### 2-1. Cloudflare D1 データベースの作成と設定
```bash
npx wrangler login
npx wrangler d1 create kikuform-db
```
出力された `database_id` を `wrangler.toml` の `database_id = "..."` に設定します。

### 2-2. 本番シークレットの登録（Cloudflare Workers）
```bash
npx wrangler secret put ADMIN_PASSCODE
npx wrangler secret put SESSION_SECRET
```
※ `SESSION_SECRET` は `openssl rand -hex 32` 等で生成したランダム文字列を指定してください。

### 2-3. GitHub Actions 用シークレット登録 & 自動デプロイ
GitHub リポジトリの **Settings → Secrets and variables → Actions** に以下を登録して `main` へプッシュすると、`.github/workflows/deploy.yml` が D1 マイグレーションと Cloudflare Workers 公開を自動実行します。
- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`

---

## 3. 公開後のログインと確認 URL
- 管理画面（直接URLアクセス）: `https://<your-domain>/admin`
  - 初期オーナーメールアドレス: `sekihara@sekihara-k.jp`
  - パスワード: `ADMIN_PASSCODE` に設定したパスワード（未設定時は `/admin` の初期設定画面で設定可能）
  - ログイン後、右上の **「ユーザー管理」** ボタンから管理者アカウントの追加・権限変更・パスワード変更・停止が行えます。
- 回答者向けパーマリンク: `https://<your-domain>/s/<slug>`
