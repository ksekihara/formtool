# GitHub リポジトリ連携・Cloudflare 公開手順

## 1. Cloudflare D1 データベースの作成と設定
```bash
npx wrangler login
npx wrangler d1 create kikuform-db
```
出力された `database_id` を `wrangler.toml` の `database_id = "..."` に設定します。

## 2. 本番シークレットの登録（Cloudflare Workers）
```bash
npx wrangler secret put ADMIN_PASSCODE
npx wrangler secret put SESSION_SECRET
```
※ `SESSION_SECRET` は `openssl rand -hex 32` 等で生成したランダム文字列を指定してください。

## 3. GitHub リポジトリ作成とシークレット登録
1. GitHub 上で新しいリポジトリを作成します。
2. GitHub リポジトリの **Settings → Secrets and variables → Actions** に以下を登録します：
   - `CLOUDFLARE_API_TOKEN`（Cloudflare Workers + D1 の編集権限を持つ API トークン）
   - `CLOUDFLARE_ACCOUNT_ID`（Cloudflare アカウント ID）

## 4. GitHub へプッシュして自動デプロイ（公開）
```bash
git init
git add .
git commit -m "Initial KikuForm survey app"
git branch -M main
git remote add origin https://github.com/<your-username>/<your-repo>.git
git push -u origin main
```
`main` ブランチへプッシュすると `.github/workflows/deploy.yml` が自動実行され、型チェック・ビルド・D1 マイグレーション・Cloudflare Workers への公開まで完了します。

## 5. 公開後の確認URL
- 回答者向けパーマリンク: `https://<your-worker>.workers.dev/s/<slug>`
- 管理コンソール（直接URLアクセス）: `https://<your-worker>.workers.dev/admin`
