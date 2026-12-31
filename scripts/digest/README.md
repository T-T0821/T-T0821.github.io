# 週刊技術ダイジェスト（docs/trending, docs/aws, docs/factory, docs/genai, docs/engineering）

毎週日曜に、トレンド OSS と 4 分野（AWS / PLC・装置設計 / 生成AI / 開発手法）のニュース・論文を集めて、
日本語で要約したページを公開します。

## 2 つの進め方

| 進め方 | コマンド | 要約を書くのは |
|---|---|---|
| 定期実行（標準） | `digest:collect` → Claude が要約を書く → `digest:apply` | 定期実行のセッションの Claude 自身 |
| 手元で一括 | `npm run digest:cli` | ログイン済みの `claude` CLI |

定期実行の環境では `claude` CLI にログインしていないため（2026-12-06 号と 12-13 号はこれで公開できなかった）、
定期実行は収集と描画だけをスクリプトに任せ、要約はセッションの Claude が依頼ファイルを読んで書きます。

スクリプトはフラグなしで実行すると collect（収集と依頼ファイルの書き出しだけ）になり、`claude` CLI は使いません
（会議まとめの `conf:ochiai` と同じ）。CLI で要約まで行うのは `--cli` を付けたとき（`npm run digest:cli`、
分野ごとなら `digest:trending:cli` / `digest:news:cli`）だけです。`--cli` で CLI が見つからないかログインしていないときは、
1 件ずつ失敗を続けずに、collect / apply の手順を案内して終了します。

## コマンド

- `npm run digest:pending` … 未公開の号（直近 3 週の日曜のうち、どの分野のページも無い日）を古い順に出す。無ければ終了コード 3
- `DIGEST_DATE=<日付> npm run digest:collect` … その号の候補を集めて `.digest/<日付>/` に書き出す
  - `<分野>.task.md` … 要約の依頼（書き方の指針・候補・出力形式）。**これを読んで要約を書く**
  - `<分野>.input.json` … 候補データ（apply が使う。編集しない）
- `npm run digest:paper -- <arXiv の URL>` … 論文の本文テキストを出す（落合フォーマット用）
- `DIGEST_DATE=<日付> DIGEST_AUTHOR_MODEL=<要約したモデル ID> npm run digest:apply` … 要約からページを作る
  - トレンド OSS は `.digest/<日付>/trending.summary.md`、分野別は `.digest/<日付>/<分野>.summary.json` を読む
  - 要約ファイルが無い分野は失敗としてログに出し、ほかの分野は出力する

`.digest/` は作業用で、コミットしません（`.gitignore` 済み）。

## 定期実行の手順

1. `npm ci`
2. `npm run digest:pending` で未公開の号を確かめる。終了コード 3 なら何もせず終了。
3. 出てきた日付ごとに、**古い順に 1 号ずつ**次を行う（前の号を出してから次の号を集めると、紹介済みの重複を避けられる）。
   1. `npm run horizon:setup && DIGEST_DATE=<日付> npm run horizon:fetch`（Hacker News・Reddit・ブログの候補を追加する。
      失敗しても号は作れるので、ログの内容を控えて次へ進む。詳しくは `scripts/horizon/README.md`）
   2. `DIGEST_DATE=<日付> npm run digest:collect`。ログの「取得失敗」を控える。
   3. `.digest/<日付>/` にある `*.task.md` ごとに要約を書く。1 ファイルずつサブエージェントに任せてよい（並列可）。
      サブエージェントには「`.digest/<日付>/<分野>.task.md` を読み、指示どおりに要約ファイルを書く」とだけ伝えればよい。
      - 依頼ファイルにある情報（と `digest:paper` で取った論文本文）だけを根拠にする。記憶や推測で補わない。
      - 候補の外から記事を足したり、データを作ったりしない。
   4. `DIGEST_DATE=<日付> DIGEST_AUTHOR_MODEL=<自分のモデル ID> npm run digest:apply`
4. `npm run docs:build` が通ることを確かめる。
5. `git add docs data` してコミット・push する（号ごとに `docs: <日付> の週刊技術ダイジェストを追加`）。

## 過去の号を作るときの注意

`DIGEST_DATE` を過去の日付にすると、その日の 9:00 JST から遡って 8 日間を対象にします。
Trendshift はその週（月曜始まり）のランキング、arXiv と Hugging Face は日付で絞り込むので過去分も取れますが、
RSS フィードは新しい記事しか載っていないため、数週間前の号はニュースが少なくなることがあります。
