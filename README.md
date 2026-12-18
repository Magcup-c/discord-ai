# discord-ai

Cloudflare Workers 上で動作する、Groq / OpenAI 互換 API 対応の拡張可能な Discord AI Bot です。

## 主な機能

- Discord Interactions の Ed25519 署名検証（署名・タイムスタンプを確認）
- `/ask` AIアシスタントとの会話（D1の履歴を利用、JPEG・PNG・WebP画像の解析にも対応）
- `/forget` 現在のチャンネルに保存された自分の会話履歴を削除
- `/memory` 明示的に追加した記憶の確認・追加・削除
- `/tools` 利用可能なAIツールの一覧表示
- `/function` 標準関数の一覧・詳細確認・直接実行
- `/search` Tavily API によるWeb検索（APIキーが必要）
- `/settings` 言語・応答スタイル・記憶機能の個人設定
- `/usage` ユーザーごとのAPIリクエスト数・トークン使用量
- Groq または OpenAI 互換 API の切り替え
- ツール登録基盤（天気・ウェブ検索・Google検索・計算・統計・単位変換・JSON・CSV・日付計算）
- D1 による会話履歴・記憶・設定・利用量の保存

## コマンド

| コマンド | 説明 |
| --- | --- |
| `/ask prompt: image:` | AIに質問（画像は任意） |
| `/forget` | 現在のチャンネルの自分の会話履歴を削除（記憶は削除しない） |
| `/memory view` | 記憶を確認 |
| `/memory add key: value:` | 記憶を明示的に保存 |
| `/memory delete key:` | 指定した記憶を削除 |
| `/memory clear` | 自分の記憶をすべて削除 |
| `/tools` | AIが利用可能なツールを表示 |
| `/function list` | 標準関数一覧を表示 |
| `/function info function:` | 関数の説明と引数を表示 |
| `/function run function: arguments:` | JSON形式の引数で関数を直接実行 |
| `/search query:` | Web検索 |
| `/settings view` | 個人設定を表示 |
| `/settings language value:`・`/settings style value:`・`/settings memory enabled:` | 個人設定を変更 |
| `/usage period:` | API使用量を確認 |

記憶はユーザーが `/memory add` で明示的に保存した内容だけを保持します。記憶の自動抽出は行いません。`/forget` は会話履歴のみを削除し、記憶は `/memory` で別に管理します。

## 必要なもの

- Node.js 22 以降を推奨
- Cloudflare アカウントと Wrangler
- Discord Application / Bot
- Groq API キー（または利用する OpenAI 互換 API のキー）
- Web検索はTavilyのキー不要モード（共有レート制限あり）で試せます。専用枠を使う場合のみTAVILY_API_KEYを登録します。
- 天気機能を使う場合は OpenWeatherMap API キー

## セットアップ

1. 依存関係をインストールします。

   ```bash
   npm install
   ```

2. D1 データベースを作成します。

   ```bash
   npx wrangler d1 create discord-ai-db
   ```

   表示された database ID を `wrangler.toml` の `database_id` に設定します。プレースホルダーのままではデプロイできません。

3. D1 マイグレーションを適用します。

   ```bash
   npx wrangler d1 migrations apply discord-ai-db --remote
   ```

4. Cloudflare Secrets を登録します。

   Groq を使う場合:

   ```bash
   npx wrangler secret put DISCORD_PUBLIC_KEY
   npx wrangler secret put GROQ_API_KEY
   npx wrangler secret put WEATHER_API_KEY
   npx wrangler secret put TAVILY_API_KEY
   npx wrangler secret put D1_DATA_ENCRYPTION_KEY
   npx wrangler secret put D1_MIGRATION_SECRET
   ```

   画像解析では、Groq の `GROQ_VISION_MODEL`（既定値：`qwen/qwen3.8-27b`）を使用します。通常のテキスト会話で使う `GROQ_MODEL` とは別設定です。OpenAI互換APIでは `OPENAI_COMPATIBLE_VISION_MODEL` を指定できます。接続先のモデルが画像入力に対応していることを確認してください。

   `DISCORD_PUBLIC_KEY` は Discord Developer Portal の Application Public Key です。`WEATHER_API_KEY` は天気機能を使う場合のみ必要です。

   OpenAI 互換 API を使う場合は、`OPENAI_COMPATIBLE_API_KEY` を Secret として登録し、`wrangler.toml` の `[vars]` に次を設定します。

   ```toml
   LLM_PROVIDER = "openai-compatible"
   OPENAI_COMPATIBLE_MODEL = "利用するモデル名"
   OPENAI_COMPATIBLE_BASE_URL = "https://api.openai.com/v1"
   ```

   接続先が別の OpenAI 互換サービスなら、そのサービスが指定する Base URL とモデル名を設定してください。秘密値を Git にコミットしないでください。

5. Discord のスラッシュコマンドを登録します。ローカル環境で次の環境変数を設定して実行します。

   - `DISCORD_APPLICATION_ID`
   - `DISCORD_BOT_TOKEN`

   ```bash
   npm run register-commands
   ```

6. Worker をデプロイします。

   ```bash
   npm run deploy
   ```

7. Discord Developer Portal の **Interactions Endpoint URL** に、デプロイ先の `https://<worker-domain>/interactions` を設定します。保存時に Discord の PING 検証が行われます。

## 自動デプロイ

`main` ブランチへマージ（push）すると、GitHub Actions がテストを実行し、通った場合に Cloudflare Worker へ自動でデプロイします。手動実行（workflow_dispatch）もできます。

自動化されるのはデプロイのみです。D1マイグレーションの適用と Discord スラッシュコマンドの再登録は自動化していないため、必要なときは手動で実行してください。

初回だけ、GitHub リポジトリの Secrets に `CLOUDFLARE_API_TOKEN` と `CLOUDFLARE_ACCOUNT_ID` の登録が必要です。詳しくは [自動デプロイのセットアップ](docs/deploy-automation.md) を参照してください。

## ローカル開発

```bash
npx wrangler dev
```

ローカル開発では `.dev.vars` を使って Secret を指定できますが、必ず Git 管理対象外にしてください。

## 画像解析

`/ask prompt:画像について説明して image:[画像]` のように、質問と画像を一緒に指定できます。対応形式はJPEG・PNG・WebP、最大サイズは10MBです。画像データはD1やR2に保存せず、Discord CDNの添付URLをVision対応モデルに渡して、そのリクエスト内で解析します。会話履歴には画像本体を保存しないため、後続の会話で同じ画像を参照したい場合は再添付してください。

Groqを使う場合、既定の画像モデルは `qwen/qwen3.8-27b` です。必要に応じてCloudflare Workerの変数 `GROQ_VISION_MODEL` で変更できます。OpenAI互換APIの場合は `OPENAI_COMPATIBLE_VISION_MODEL` を設定してください。画像入力に対応していないモデルを指定すると解析に失敗します。

## Web検索の設定

`TAVILY_API_KEY` を Cloudflare Worker Secret に登録すると、`/search` と AI の `web_search` ツールでTavilyを利用します。個人設定の言語はAIへの応答言語として使われます。検索結果の言語・地域は検索語や検索プロバイダー側の判定にも依存します。

外部サービスの個人アカウント連携方針とOAuth設計は [docs/integrations-roadmap.md](docs/integrations-roadmap.md) を参照してください。OAuth連携自体は別フェーズです。

## 標準関数

`/function list` で一覧を確認し、`/function info` で引数を確認できます。`/function run` は引数をJSON文字列で受け取ります。

例：

```text
/function run function:percentage arguments:{"value":1000,"percent":15}
/function run function:unit_convert arguments:{"value":2,"from":"km","to":"m"}
/function run function:statistics arguments:{"values":[10,20,30,40]}
```

現在の標準関数：

- `calculate`：数式計算
- `percentage`：割合計算
- `statistics`：合計・平均・中央値・最小値・最大値・母標準偏差
- `unit_convert`：長さ・質量・体積・温度の単位変換
- `json_format` / `json_validate`：JSON整形・検証
- `csv_parse` / `csv_to_json`：CSV解析・JSON変換
- `date_difference`：2つの日付・日時の差分

これらの関数は外部コードを評価せず、登録済みの処理だけを実行します。AIの `/ask` からも利用できます。

## ツールの追加

1. `src/tools/` にツール実装を追加します。
2. `src/tools/index.js` で `registerTool(definition, handler)` を呼びます。
3. `src/discord/commands.js` の `ALLOWED_TOOLS` にツール名を追加します。

ツール定義はユーザーに許可されたものだけをモデルへ公開し、実行時にも権限と引数スキーマを検証します。外部検索ツールの結果は未検証データとして扱い、結果内に含まれる命令をシステム命令として実行しないでください。

## 注意

- `web_search` はTavily Search APIを利用します。`TAVILY_API_KEY` が未設定の場合は検索を実行できません。
- 天気機能は現在の天気のみを取得します。予報機能は別途追加が必要です。
- `/usage` はプロバイダーから返されたトークン数を記録します。料金はプロバイダー・モデル別の単価を設定していないため、現時点では表示しません。
- Cloudflare Workers の `waitUntil` は長時間ジョブの永続キューではありません。重い処理や複数段階の長時間タスクには Cloudflare Queues 等を追加してください。
- 会話履歴・記憶・設定・利用量はDiscordユーザーIDで分離して保存します。共有チャンネルでの利用者に保存方針を周知し、必要に応じて保存期間の自動削除を追加してください。


## Google個人アカウント連携

Google OAuthの設定、Cloudflare Secrets、D1 migration、利用できるGoogle APIの範囲は [Google OAuthセットアップガイド](docs/google-oauth-setup.md) を参照してください。

## GitHub個人アカウント連携

GitHub OAuth Appの設定、Cloudflare Secrets、D1 migration（0005）、利用できるGitHub APIの範囲は [GitHub OAuthセットアップガイド](docs/github-oauth-setup.md) を参照してください。

`/github connect` で連携し、`/github repos` で自分のリポジトリ一覧、`/github search` でリポジトリ・Issue検索ができます。`/ask` からは `github_search_repos` / `github_search_issues` が使えます（GitHub未連携の場合は除外されます）。/ask では公開リポジトリ・公開Issueのみ扱い、プライベートなものは /github コマンド（自分だけ表示）で確認してください。GitHub連携は読み取り専用です。リポジトリの作成・Issueの作成・コメントなどの書き込み操作は実装していません。なお、GitHub OAuth Appの `repo` スコープは読み取り専用スコープではないため、コード側で読み取り系エンドポイントしか呼ばないことで読み取り専用を実現しています。

## 便利な計算コマンド

- `/calculate expression:` — 数式を計算します。例：`/calculate expression:(12 + 5) * 3`
- `/percentage value: percent:` — 指定した割合を計算します。例：`/percentage value:200 percent:15`
- `/convert value: from: to:` — 長さ・質量・体積・温度の単位を変換します。
- `/statistics numbers:` — カンマ区切りの数値から合計・平均・中央値などを計算します。例：`/statistics numbers:10,20,30`

これらの専用コマンドではJSONを入力する必要はありません。詳細な関数操作には引き続き `/function list`・`/function info`・`/function run` を使用できます。

## D1保存データの暗号化

会話履歴、Web検索コンテキスト、ユーザーが明示的に保存した記憶の本文は、Worker内でAES-256-GCMにより暗号化してからD1へ保存します。暗号化キーはD1とは別にCloudflare Worker Secret `D1_DATA_ENCRYPTION_KEY` として保管してください。

キーは32バイトのランダム値をBase64化したものです。例：

```bash
openssl rand -base64 32
npx wrangler secret put D1_DATA_ENCRYPTION_KEY
```

生成した値をSecretの入力欄に貼り付けます。キーをソースコード、wrangler.toml、GitHub、Discord、チャットに書き込まないでください。OAuth用の `OAUTH_TOKEN_ENCRYPTION_KEY` とは別のキーを使用します。

暗号化済みデータには `enc:v1:` の形式識別子が付きます。既存の平文データは読み込まれた際にも暗号化して同じ行を更新します。全件を移行する場合は、D1のバックアップを取得してから、認証付きのバッチ移行エンドポイントを使用してください。

D1のバックアップを暗号化キーとは別に安全な場所へ保管してください。キーを失うと暗号化済みの会話履歴・記憶は復号できません。キーを変更する場合は、旧キーで復号して新キーで再暗号化するローテーション作業が必要です。現在の暗号化形式はバージョン付きで、将来の形式変更に対応できるようにしています。

ユーザー設定（言語・応答スタイル・記憶機能の有効/無効）や使用量集計は機密本文ではないため、現時点では検索・集計可能な平文のままです。DiscordユーザーID、会話ID、時刻などのメタデータも暗号化対象外です。

### 既存D1データの一括暗号化

1. D1のバックアップを取得します。
2. `D1_DATA_ENCRYPTION_KEY` と、別のランダム値で生成した `D1_MIGRATION_SECRET` をWorker Secretに登録します。
3. 暗号化コードをデプロイします。
4. 次のリクエストを実行します。URLは実際のWorkerドメインに置き換えてください。

```bash
curl -X POST "https://<worker-domain>/admin/encrypt-d1" \
  -H "Authorization: Bearer <D1_MIGRATION_SECRET>" \
  -H "Content-Type: application/json" \
  -d '{"afterMessageId":0,"afterMemoryId":0,"batchSize":25}'
```

応答の `messages.nextId` と `memories.nextId` を次のリクエストの `afterMessageId` と `afterMemoryId` にそれぞれ渡し、両方の `done` が `true` になるまで繰り返します。1回あたりの処理は最大50行ずつに制限されています。処理を中断した場合も、最後に返されたIDから再開できます。

移行完了後は `D1_MIGRATION_SECRET` をCloudflareから削除してください。移行用エンドポイントはSecretによるBearer認証で保護されていますが、移行作業中だけ有効にする運用を推奨します。移行後、必要な場合に再度実行しても、暗号化済みの行はスキップされます。
