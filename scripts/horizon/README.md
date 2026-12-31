# Horizon による収集元の追加

[Thysrael/Horizon](https://github.com/Thysrael/Horizon)（MIT）は、ニュースの収集・採点・要約をまとめて行うツールです。
その Skill を `.claude/skills/horizon/` に入れてあり、週刊ダイジェストでは**収集**の部分を使っています。

## 使い分け

| 工程 | 担当 |
|---|---|
| Hacker News・追加ブログの収集 | Horizon（`horizon:fetch`） |
| 既存の RSS・arXiv・Hugging Face の収集 | `scripts/news/collect.mjs` |
| 選定・日本語の要約 | 定期実行のセッションの Claude（基準は Horizon の採点基準をもとに依頼文へ記載） |

Horizon 自身の採点・要約（`score_items` / `enrich_items` / `run_pipeline`）は AI プロバイダーの API キーが必要なので使っていません。
使いたくなったら `config.json` の `ai` を直し、キーを環境変数で渡します。

## コマンド

- `npm run horizon:setup` … Horizon 本体を `.horizon/` に用意する（`uv` が必要。コミットは `setup.sh` で固定）
- `DIGEST_DATE=<日付> npm run horizon:fetch` … `config.json` の収集元から直近 8 日分を集め、`.digest/<日付>/horizon.json` に書く
- そのあとの `digest:collect` が、分野ごとに最大 25 件をニュース候補へ加える。`horizon.json` が無ければ従来どおり動く

Horizon には認証情報（GitHub や AWS のトークンなど）を渡さず、実行に必要な環境変数だけを渡します。

## 収集元を増やす

`config.json` を編集します。`category` は `aws` / `factory` / `genai` / `engineering` のどれかにします（ほかの値の項目は使われません）。
Hacker News は `engineering` に入れ、タイトルが AI の話題のものは `genai` に回します（`scripts/lib/horizon.mjs`）。
新しいホストは、Claude Code のクラウド環境の「許可するドメイン」にも追加してください。

Reddit（r/PLC・r/aws・r/LocalLLaMA）の設定も入れてありますが、クラウド環境の許可カードから `www.reddit.com` を追加できなかったため、
`enabled` を `false` にしています。Reddit に届く環境で使うときは `true` にします。

## 更新

`setup.sh` の `COMMIT` を変え、同じコミットの `skills/horizon/` と `LICENSE` を `.claude/skills/horizon/` にコピーします。
