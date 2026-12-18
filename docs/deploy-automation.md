# 自動デプロイのセットアップ

## 何が自動化されたか

`.github/workflows/deploy.yml` により、次が自動化されています。

- `main` ブランチへマージ（push）されると、GitHub Actions が `npm ci` → `npm test` → `npm run deploy`（`wrangler deploy`）を実行し、Cloudflare Worker へデプロイします。
- テストが失敗した場合はデプロイされません。
- GitHub の Actions タブから手動実行（workflow_dispatch）もできます。
- 同時デプロイを防ぐため、実行は直列化されています（concurrency）。

自動化されるのはデプロイのみです（後述）。

## 最初に1回必要な設定

GitHub リポジトリの **Settings → Secrets and variables → Actions** に、次の2件を Repository secrets として登録してください。

| Secret 名 | 内容 |
| --- | --- |
| `CLOUDFLARE_API_TOKEN` | Cloudflare の API トークン |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare のアカウント ID |

- API トークンは Cloudflare ダッシュボードで作成し、権限は Workers のデプロイに必要な範囲（Workers Scripts の編集など）に絞ってください。不要に強い権限は付けないでください。
- アカウント ID は Cloudflare ダッシュボードで確認できます。
- トークンの値をチャット、コード、ドキュメント、コミット、PR 本文に貼らないでください。登録先は GitHub Secrets のみです。

この2件が未登録の間は、デプロイのステップが失敗します。

## 自動化していないもの

次は手動のままです。必要なときに自分で実行してください。

- **D1マイグレーションの適用**: `npx wrangler d1 migrations apply discord-ai-db --remote`。適用前に必ず D1 のバックアップを取ってください。
- **Discord スラッシュコマンドの再登録**: `npm run register-commands`（`DISCORD_APPLICATION_ID` と `DISCORD_BOT_TOKEN` が必要）。
- **Worker Secrets の登録**: `npx wrangler secret put ...` で個別に登録します。
- **GitHub OAuth App の作成**: [GitHub OAuthセットアップガイド](github-oauth-setup.md) を参照してください。

## 注意

- このワークフローを `main` にマージした直後の最初の実行で、現在の `main` のコード（PR #20 の変更を含む）が本番 Worker にデプロイされます。マージ前に Secrets の登録を済ませておくと、最初の実行から成功します。
- ただし、D1マイグレーション 0005 が未適用で、スラッシュコマンドも未再登録の間は、`/github` コマンドは使えません。デプロイだけでは GitHub 連携は有効になりません。
