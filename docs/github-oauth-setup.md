# GitHub OAuth連携（個人アカウント・読み取り専用）

## このPRの範囲

このPRでは、DiscordユーザーごとのGitHub OAuth 2.0連携、暗号化トークン保存、切断、GitHubリポジトリ・Issueの読み取り検索を実装します。書き込み操作（リポジトリ作成、Issue作成・コメント、プルリクエスト操作など）は実装しません。

## GitHub OAuth Appの作成手順

1. GitHubにサインインし、右上のプロフィールアイコン → **Settings** を開きます。
2. 左メニューの **Developer settings** → **OAuth Apps** → **New OAuth App** を開きます。
3. 以下を入力します。
   - **Application name**: 任意の表示名（例：discord-ai）
   - **Homepage URL**: Workerのドメイン、またはBotの説明ページのURL
   - **Authorization callback URL**: `https://<worker-domain>/oauth/github/callback`（完全一致で登録します）
4. **Register application** を押し、表示される **Client ID** を控えます。
5. **Generate a new client secret** で **Client Secret** を発行し、控えます（再表示はできません）。

GitHubのOAuthリダイレクトURIは登録値と完全一致が必要です。サーバー側WebアプリのOAuthではstate検証とPKCE verifier、トークンの安全な保管が必要です。公式ガイド: https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps

## Cloudflare Worker Secrets

以下を設定します。

```bash
npx wrangler secret put GITHUB_CLIENT_ID
npx wrangler secret put GITHUB_CLIENT_SECRET
npx wrangler secret put GITHUB_REDIRECT_URI
npx wrangler secret put OAUTH_TOKEN_ENCRYPTION_KEY
```

`OAUTH_TOKEN_ENCRYPTION_KEY` はGoogle連携と共通の既存キーです。暗号鍵は32バイトのランダム値をBase64化したものです。Node.jsで生成する場合:

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

`GITHUB_REDIRECT_URI` はGitHub OAuth Appに登録したコールバックURLと同じ値にします。暗号鍵を紛失すると保存済みトークンを復号できなくなるため、秘密管理基盤で安全にバックアップしてください。

## D1 Migration

0005では、SQLiteのCHECK制約は `ALTER TABLE` で変更できないため、`oauth_connections` と `oauth_states` を作り直してデータをコピーし、providerのCHECKに `'github'` を追加します。別テーブルを作る方式ではなく、Googleと共通の単一テーブル設計を維持する方を選びました。適用前に必ずD1のバックアップを取得してください。

```bash
npx wrangler d1 migrations apply discord-ai-db --remote
```

ローカル開発では `--local` を利用します。

## Discordコマンド

- `/connect provider:github` または `/github connect`: 個人GitHubアカウントの認可URLをエフェメラル応答で表示します。
- `/connections`: 自分の連携状態だけを表示します。GitHubはメールアドレスが非公開の場合があるため、その場合はGitHubユーザーIDを表示します。
- `/disconnect provider:github` または `/github disconnect`: 自分のGitHubトークンをD1から削除します。
- `/github status`: 接続有無とGitHubユーザー名を表示します（トークンは表示しません）。
- `/github repos`: 自分のリポジトリ一覧（名前とURL、最大10件）を表示します。
- `/github search kind:repo|issue query:`: リポジトリまたはIssueを検索します。

認可URLは10分で失効し、一度しか使用できません。OAuth stateはハッシュ化して保存し、PKCE verifierとトークンはAES-GCMで暗号化します。接続レコードの検索・更新・削除は必ずDiscord user IDで絞り込みます。

## スコープの注意点

要求するスコープは `repo` と `read:user` です。

GitHub OAuth Appのclassicスコープには「リポジトリ読み取り専用」のスコープがありません。`repo` は読み取りと書き込みの両方を含むスコープです。そのため、このBotではスコープだけに頼らず、コード側で読み取り系エンドポイント（リポジトリ検索、Issue検索、自分のリポジトリ一覧、ユーザー情報取得）しか呼ばず、書き込み操作を実装しないことで読み取り専用を実現しています。書き込みが必要になった場合は、スコープと操作ごとの確認ステップを別途設計してから追加してください。

GitHubは通常refresh tokenを返さないため、返されない場合は保存したaccess tokenをそのまま使い、期限なしとして扱います（`expires_at` はNULL）。`expires_in` / `refresh_token` が返される場合はそれらを保存し、期限切れが近づいたら自動で更新します。更新できない期限切れ（refresh tokenがない場合など）は再接続が必要です。トークンが無効になった場合は再接続してください。

切断時にGitHub側の認可を取り消す汎用的なrevocationエンドポイントはこのフローにはないため、`/github disconnect` はD1からトークンを削除するだけです。GitHub側の認可も取り消したい場合は、GitHubの **Settings > Applications > Authorized OAuth Apps** から取り消してください。

## AIツール

`github_search_repos` と `github_search_issues` は、ユーザーが明示的に「GitHubのリポジトリ/Issueを検索して」と依頼した場合にだけ使います。ウェブ検索には使いません。GitHub未連携の場合は `/ask` のツール一覧から除外されます。/ask では公開リポジトリ・公開Issueのみ扱い、プライベートなものは /github コマンド（自分だけ表示）で確認してください。

検索結果はAIモデルに渡るため、ユーザーがGitHubから許可した情報がAIプロバイダーに送信される点をアプリのプライバシー説明に明記してください。

## 運用上の注意

- トークン、認可コード、state、PKCE verifier、client secretをログに出さないでください。
- 本番公開前にプライバシーポリシー、利用規約、データ削除手順を整備してください。
- このPRだけでは連携は完了しません。GitHub OAuth Appの作成とWorker Secretの登録、D1マイグレーション0005の適用、スラッシュコマンドの再登録（`npm run register-commands`）が別途必要です。
