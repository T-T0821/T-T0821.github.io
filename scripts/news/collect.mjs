#!/usr/bin/env node
// 分野別（AWS / PLC・装置設計 / 生成AI / 開発手法）の最新ニュースと論文を収集し、
// Claude で重要なものを選んで日本語で要約し、docs/<category>/YYYY-MM-DD.md に出力する。
//
// 使い方: node scripts/news/collect.mjs [--collect] [category ...]   （category 省略時は全分野）
//           収集だけして .digest/<DATE>/<category>.task.md（要約の依頼）を書き出す（既定）
//         node scripts/news/collect.mjs --cli [category ...]
//           収集から要約まで（ログイン済みの claude CLI が必要）
//         node scripts/news/collect.mjs --apply [category ...]
//           .digest/<DATE>/<category>.summary.json（Claude が書いた要約）からページを作る
//         node scripts/news/collect.mjs --render-only [category ...]
//           保存済みの data/*.json から Markdown だけを作り直す（収集・要約はしない）
// 任意の環境変数:
//   CLAUDE_MODEL   既定 claude-sonnet-5-5
//   DIGEST_DATE    出力日付 YYYY-MM-DD（既定は JST の今日）
//   DIGEST_SPAN    号の単位。既定は毎日の号（daily）、weekly で以前の週刊号
//   OCHIAI_PER_FIELD  分野ごとに落合フォーマットで詳しくまとめる論文数（既定は日刊 2・週刊 5、0 で無効）

import fs from 'node:fs'
import { digestTaxonomy, taxonomyLines } from '../lib/taxonomy.mjs'
import path from 'node:path'
import {
  ROOT, MODEL, DATE, NOW, MODE, AUTHOR_MODEL, SPAN, SPAN_TEXT, spanOf, log, safe, fetchText, fetchJson, parseFeed, toPlain, ask, extractJson,
  sanitize, yamlStr, readRecentData, writeOutputs, writeWork, readWork,
} from '../lib/common.mjs'
import {
  summarizeOchiai, renderOchiai, normalizeOchiai, OCHIAI_SYSTEM, OCHIAI_GUIDE, OCHIAI_JSON,
} from '../lib/ochiai.mjs'
import { mergeCandidates } from '../lib/horizon.mjs'
import { FIELDS, SPAN_CONFIG } from './fields.mjs'

const CONF = SPAN_CONFIG[SPAN]
const NEWS_WINDOW_HOURS = CONF.newsHours // これより古いニュースは対象外
const PAPER_WINDOW_DAYS = CONF.paperDays
const HF_DAYS = CONF.hfDays // Hugging Face Daily Papers を遡る日数
const DEDUPE_DAYS = 28 // この期間に紹介した URL は再掲しない
const MAX_NEWS_CANDIDATES = 120
const MAX_PAPER_CANDIDATES = 80
const MAX_NEWS = CONF.maxNews // 1 号あたりに載せるニュースの最大数
const MAX_PAPERS = CONF.maxPapers // 1 号あたりに載せる論文の最大数
// 重要度の高い順に並んだ論文のうち、先頭から何件を落合フォーマットでまとめるか。
// 1 件ごとに本文を読ませるため、Max プランの使用量を見ながら調整する
const OCHIAI_PER_FIELD = Number(process.env.OCHIAI_PER_FIELD ?? CONF.ochiai)
const TEXT = SPAN_TEXT[SPAN]

// DIGEST_DATE で過去の号を作るときは、その日の 9:00 JST を基準に遡る（それより新しいものも除く）
const within = (date, ms) => date && !Number.isNaN(date.getTime()) && NOW - date.getTime() <= ms && date.getTime() <= NOW

async function collectNews(field) {
  const lists = await Promise.all(
    field.feeds.map(feed =>
      safe(`${field.label} / ${feed.name}`, async () =>
        parseFeed(await fetchText(feed.url))
          .filter(i => i.title && i.url && within(i.date, NEWS_WINDOW_HOURS * 3600 * 1000))
          .map(i => ({ ...i, source: feed.name })),
      ),
    ),
  )
  return lists.flat().sort((a, b) => b.date - a.date)
}

// npm run horizon:fetch を先に実行してあれば、その候補（Hacker News・Reddit・ブログ）も使う。無ければ何もしない
function horizonNews(field) {
  return (readWork('horizon.json') || [])
    .filter(x => x.category === field.category)
    .map(x => ({ ...x, date: new Date(x.date) }))
    .filter(x => within(x.date, NEWS_WINDOW_HOURS * 3600 * 1000))
}

// 検索条件に提出日の範囲を付けて、収集期間の論文だけを新しい順に取る
function arxivUrl(query) {
  const stamp = ms => new Date(ms).toISOString().slice(0, 16).replace(/[-T:]/g, '')
  const range = `submittedDate:[${stamp(NOW - PAPER_WINDOW_DAYS * 86400 * 1000)} TO ${stamp(NOW)}]`
  return (
    `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(`(${query}) AND ${range}`)}` +
    '&sortBy=submittedDate&sortOrder=descending&max_results=100'
  )
}

async function fromArxiv(source) {
  return parseFeed(await fetchText(arxivUrl(source.arxiv))).map(p => ({
    ...p,
    url: p.url.replace(/v\d+$/, '').replace('http://', 'https://'),
    authors: p.authors.slice(0, 4),
  }))
}

async function fromHuggingFace() {
  // 直近 HF_DAYS 日分の Daily Papers を日付ごとに取得してまとめる
  const days = Array.from({ length: HF_DAYS }, (_, i) =>
    new Date(new Date(DATE).getTime() - i * 86400 * 1000).toISOString().slice(0, 10),
  )
  const lists = await Promise.all(
    days.map(d => fetchJson(`https://huggingface.co/api/daily_papers?date=${d}`).catch(() => [])),
  )
  const seen = new Set()
  const list = lists.flat().filter(x => x.paper?.id && !seen.has(x.paper.id) && seen.add(x.paper.id))
  return list
    .map(x => ({
      title: toPlain(x.paper?.title || x.title, 300),
      url: `https://arxiv.org/abs/${x.paper?.id}`,
      date: new Date(x.publishedAt || x.paper?.publishedAt),
      summary: toPlain(x.paper?.summary || x.summary, 800),
      upvotes: Number(x.paper?.upvotes || 0),
      authors: (x.paper?.authors || []).slice(0, 4).map(a => a.name),
    }))
    .sort((a, b) => b.upvotes - a.upvotes)
}

async function collectPapers(field) {
  const lists = await Promise.all(
    field.papers.map(src =>
      safe(`${field.label} / ${src.name}`, async () => {
        const items = src.huggingface ? await fromHuggingFace() : await fromArxiv(src)
        return items
          .filter(p => p.title && p.url && within(p.date, PAPER_WINDOW_DAYS * 86400 * 1000))
          .map(p => ({ ...p, source: src.name }))
      }),
    ),
  )
  return lists.flat()
}

const SYSTEM = `あなたは日本のエンジニア向けに技術ニュースと論文を紹介する編集者です。
与えられた候補の情報（タイトルと概要）だけを根拠に、正確で簡潔な日本語で書きます。
候補に書かれていないことを推測で断定しないでください。宣伝的な表現は避けます。
成人向け（アダルト）の内容を扱う候補は選ばないでください。
原文が中国語の場合も、中国語の語句（例: 档位・上游・渠道・行情・免費）をそのまま使わず自然な日本語に訳してください。製品名・機能名などの固有名詞は原語のままで構いません。
出力は指定された JSON だけにしてください。`

function buildPrompt(field, news, papers) {
  const line = (prefix, i, x) =>
    `[${prefix}${i}] ${x.title}\n出典: ${x.source} / ${x.date.toISOString().slice(0, 10)}` +
    (x.authors?.length ? ` / 著者: ${x.authors.join(', ')}` : '') +
    (x.upvotes ? ` / 注目度: ${x.upvotes}` : '') +
    (x.score ? ` / コミュニティのスコア: ${x.score}` : '') +
    `\n概要: ${x.summary || '(なし)'}` +
    (x.comments?.length ? `\n読者のコメント: ${x.comments.join(' ／ ')}` : '')
  return `分野「${field.label}」の${TEXT.period}（${TEXT.range}）のダイジェストを作ります。この分野の関心事: ${field.focus}

<news>
${news.map((x, i) => line('n', i, x)).join('\n\n') || '(候補なし)'}
</news>

<papers>
${papers.map((x, i) => line('p', i, x)).join('\n\n') || '(候補なし)'}
</papers>

手順:
1. news から、この分野のエンジニアにとって重要度の高いものを最大 ${MAX_NEWS} 件選ぶ（分野に関係の薄いものは選ばない）。
2. papers から、この分野に関係があり実務・研究で注目すべきものを最大 ${MAX_PAPERS} 件選ぶ（関係の薄いものしかなければ 0 件でよい）。
3. 選んだものを重要度の高い順に並べ、それぞれ日本語で要約する。
4. ${TEXT.period}全体の動向を 2〜4 文でまとめる。

選ぶときの基準（Horizon の採点基準をもとにしたもの）:
- 技術的な深さ、新しさ、影響の大きさ、出典の信頼性、具体的な裏付けで判断する。大きな発表や深い技術解説を優先し、小さな定例更新や宣伝中心のものは下げる。
- コミュニティのスコアや人気は技術的な重要さとは別に扱い、誇張された見出しは評価しない。
- 同じ出来事を扱う候補が複数あれば、最も一次情報に近い 1 件だけを選ぶ。
- 「読者のコメント」は個人の意見。使うときは事実と区別し、「〜という指摘がある」のように書く。概要がなくタイトルとコメントだけでは内容が分からない候補は選ばない。

次の JSON だけを出力してください（コードブロックは不要）:
{
  "overview": "${TEXT.period}の動向（2〜4文）",
  "news": [
    { "id": "n0", "title_ja": "日本語タイトル", "summary": "何が発表・変更されたか（2〜3文）", "impact": "エンジニアへの影響・使いどころ（1文）" }
  ],
  "papers": [
    { "id": "p0", "title_ja": "日本語タイトル", "summary": "何を提案し、どんな結果か（2〜3文）", "why": "注目する理由（1文）" }
  ]
}`
}

/** Claude が返した JSON の id（n0, p3 …）を候補に結びつける */
function pickResult(json, news, papers) {
  const pick = (list, prefix, src) =>
    (Array.isArray(list) ? list : [])
      .map(x => ({ ...x, item: src[Number(String(x.id).replace(prefix, ''))] }))
      .filter(x => x.item && x.summary)
  return {
    overview: String(json.overview || ''),
    news: pick(json.news, 'n', news),
    papers: pick(json.papers, 'p', papers),
  }
}

async function summarize(field, news, papers) {
  const prompt = buildPrompt(field, news, papers)
  let lastErr
  for (let attempt = 1; attempt <= 2; attempt++) {
    try {
      return pickResult(extractJson(await ask(prompt, SYSTEM)), news, papers)
    } catch (e) {
      lastErr = e
      log(`${field.label}: 要約の解析に失敗（${attempt} 回目）: ${e.message}`)
    }
  }
  throw lastErr
}

// 保存・描画用に 1 件分の情報をまとめる（data/*.json にもこの形で保存し、--render-only で再描画できる）
function toItem(x, noteKey) {
  return {
    title: x.title_ja || x.item.title,
    original: x.item.title,
    url: x.item.url,
    source: x.item.source,
    date: x.item.date && !Number.isNaN(x.item.date.getTime()) ? x.item.date.toISOString().slice(0, 10) : '',
    authors: x.item.authors || [],
    summary: x.summary,
    [noteKey]: x[noteKey] || '',
    ...(x.ochiai ? { ochiai: x.ochiai } : {}),
  }
}

// ---------- Markdown 生成 ----------
// スマホで読みやすいよう、冒頭に「今日の動向」（週刊号は「今週の動向」）と見出し一覧を置き、各項目は
// 「見出し → 出典・日付・原文リンク → 要約 → 影響（注目点）」の順にそろえる。
function render(field, data) {
  const news = data.news || []
  const papers = data.papers || []
  const text = SPAN_TEXT[spanOf(data)]
  const title = `${text.prefix}${field.label}（${data.date}）`
  const heads = news.slice(0, 2).map(n => n.title).join('／')
  const description = `${field.label}の最新ニュース ${news.length} 件と論文 ${papers.length} 件を日本語で要約。${heads ? heads + ' など' : ''}`
  const lines = [
    '---',
    `title: ${yamlStr(title)}`,
    `date: ${data.date}`,
    `category: "${field.category}"`,
    ...taxonomyLines(digestTaxonomy(field.category, data)),
    `description: ${yamlStr(description)}`,
    'lang: "日本語"',
    'pageClass: digest-page',
    '---',
    '',
    `# ${title}`,
    '',
  ]
  if (data.overview) lines.push(`::: info ${text.period}の動向`, sanitize(data.overview), ':::', '')

  // 見出し一覧（タップで各項目へ移動）
  const toc = (label, list, prefix) => {
    if (!list.length) return
    lines.push(`**${label}（${list.length} 件）**`, '')
    list.forEach((x, i) => lines.push(`${i + 1}. [${sanitize(x.title)}](#${prefix}-${i + 1})${x.ochiai ? ' 📝' : ''}`))
    lines.push('')
  }
  toc('📰 ニュース', news, 'news')
  toc('📄 論文', papers, 'paper')
  if (papers.some(p => p.ochiai)) lines.push('<small>📝 は落合フォーマットで詳しくまとめた論文です。</small>', '')

  if (news.length) {
    lines.push('## 📰 ニュース', '')
    news.forEach((n, i) => {
      lines.push(`### ${i + 1}. ${sanitize(n.title)} {#news-${i + 1}}`, '')
      lines.push([sanitize(n.source), n.date, `[原文を読む ↗](${n.url})`].filter(Boolean).join(' ・ '), '')
      lines.push(sanitize(n.summary), '')
      if (n.impact) lines.push('::: tip 💡 影響・使いどころ', sanitize(n.impact), ':::', '')
    })
  }
  if (papers.length) {
    lines.push('## 📄 論文', '')
    papers.forEach((p, i) => {
      lines.push(`### ${i + 1}. ${sanitize(p.title)} {#paper-${i + 1}}`, '')
      const authors = p.authors?.length ? `${sanitize(p.authors.join(', '))}${p.authors.length >= 4 ? ' ほか' : ''}` : ''
      lines.push([sanitize(p.source), authors, `[論文を読む ↗](${p.url})`].filter(Boolean).join(' ・ '), '')
      if (p.original && p.original !== p.title) lines.push(`<small>原題: ${sanitize(p.original)}</small>`, '')
      lines.push(sanitize(p.summary), '')
      if (p.why) lines.push('::: tip 🔍 注目ポイント', sanitize(p.why), ':::', '')
      lines.push(...renderOchiai(p.ochiai))
    })
  }
  // Horizon 経由の収集元は、実際に記事を載せたものだけを挙げる
  const sources = new Set([...field.feeds.map(f => f.name), ...news.map(n => n.source), ...field.papers.map(p => p.name)])
  lines.push(
    '::: details このページについて',
    `${[...sources].filter(Boolean).map(sanitize).join('・')} から自動収集し、Claude（\`${data.model || MODEL}\`）が要約しています。詳細は各リンク先の一次情報を確認してください。`,
    ':::',
    '',
  )
  return lines.join('\n')
}

async function collectCandidates(field) {
  const seen = new Set()
  for (const { data } of readRecentData(path.join(ROOT, 'data', field.category), DEDUPE_DAYS)) {
    for (const x of [...(data.news || []), ...(data.papers || [])]) seen.add(x.url)
  }
  const feeds = (await collectNews(field)).filter(x => !seen.has(x.url)).slice(0, MAX_NEWS_CANDIDATES)
  const news = mergeCandidates(feeds, horizonNews(field).filter(x => !seen.has(x.url)))
  if (news.length > feeds.length) log(`${field.label} / Horizon: ${news.length - feeds.length} 件を追加`)
  const papers = (await collectPapers(field)).filter(x => !seen.has(x.url)).slice(0, MAX_PAPER_CANDIDATES)
  log(`${field.label}: 候補 ニュース ${news.length} 件 / 論文 ${papers.length} 件`)
  return { news, papers }
}

function saveField(field, result, model) {
  const data = {
    date: DATE,
    span: SPAN,
    model,
    overview: result.overview,
    news: result.news.map(x => toItem(x, 'impact')),
    papers: result.papers.map(x => toItem(x, 'why')),
  }
  writeOutputs(field.category, render(field, data), data)
}

async function runField(field) {
  const { news, papers } = await collectCandidates(field)
  if (!news.length && !papers.length) return log(`${field.label}: 新しい候補がないためスキップ`)

  if (MODE === 'collect') {
    writeWork(`${field.category}.input.json`, { date: DATE, category: field.category, news, papers })
    writeWork(`${field.category}.task.md`, taskMarkdown(field, news, papers))
    return
  }

  const result = await summarize(field, news, papers)
  if (!result.news.length && !result.papers.length) return log(`${field.label}: 選ばれた項目がないためスキップ`)

  // 特に注目度の高い論文は本文を読んで落合フォーマットでまとめる
  for (const p of result.papers.slice(0, OCHIAI_PER_FIELD)) {
    try {
      p.ochiai = await summarizeOchiai({
        title: p.item.title,
        url: p.item.url,
        authors: p.item.authors,
        abstract: p.item.summary,
      })
      log(`${field.label}: 落合フォーマット作成: ${p.item.title}（${p.ochiai.basis === 'fulltext' ? '本文' : 'アブストラクト'}）`)
    } catch (e) {
      log(`${field.label}: 落合フォーマット失敗: ${p.item.title}: ${e.message}`)
    }
  }
  saveField(field, result, MODEL)
}

// ---------- 要約の依頼（collect）と取り込み（apply） ----------
// 定期実行では claude CLI を使わず、実行中の Claude 自身がこの依頼ファイルを読んで要約を書く。
function taskMarkdown(field, news, papers) {
  const summaryFile = `.digest/${DATE}/${field.category}.summary.json`
  return `# 要約の依頼: ${TEXT.prefix}${field.label}（${DATE}）

この依頼を読んだ Claude が要約を書き、\`${summaryFile}\` に保存してください。
書き終えたら \`npm run digest:apply\` でページになります。

## 書き手としての指針

${SYSTEM}

## 依頼

${buildPrompt(field, news, papers)}

## 落合フォーマット（選んだ論文のうち上位 ${OCHIAI_PER_FIELD} 件）

上の JSON の papers のうち、先頭（重要度の高い順）から最大 ${OCHIAI_PER_FIELD} 件には \`ochiai\` を加えてください。
論文の本文は \`npm run digest:paper -- <arXiv の URL>\` で取得できます（標準出力に本文テキストが出ます。
何も出なければ本文は取得できないので、アブストラクトだけを根拠にして \`basis\` を \`"abstract"\` にします）。
本文を根拠にした場合は \`basis\` を \`"fulltext"\` にします。

<ochiai_guidelines>
${OCHIAI_SYSTEM}

${OCHIAI_GUIDE}
</ochiai_guidelines>

papers の 1 件はこの形になります:

\`\`\`json
{ "id": "p0", "title_ja": "…", "summary": "…", "why": "…",
  "ochiai": { "basis": "fulltext", ${OCHIAI_JSON.replace(/^\{\s*/, '').replace(/\s*\}$/, '').replace(/\n\s*/g, ' ')} } }
\`\`\`

保存するファイルは JSON として正しい形にしてください（\`node -e "JSON.parse(require('fs').readFileSync('${summaryFile}','utf8'))"\` で確認できます）。
`
}

function applyField(field) {
  const input = readWork(`${field.category}.input.json`)
  if (!input) return log(`${field.label}: ${DATE} の候補データがないためスキップ`)
  const json = readWork(`${field.category}.summary.json`)
  if (!json) throw new Error(`.digest/${DATE}/${field.category}.summary.json がありません（要約が書かれていません）`)
  const revive = list => list.map(x => ({ ...x, date: x.date ? new Date(x.date) : null }))
  const result = pickResult(json, revive(input.news), revive(input.papers))
  if (!result.news.length && !result.papers.length) return log(`${field.label}: 選ばれた項目がないためスキップ`)
  for (const p of result.papers) {
    if (!p.ochiai) continue
    try {
      p.ochiai = normalizeOchiai(p.ochiai, p.ochiai.basis)
    } catch (e) {
      log(`${field.label}: 落合フォーマットを無視: ${p.item.title}: ${e.message}`)
      delete p.ochiai
    }
  }
  saveField(field, result, AUTHOR_MODEL)
}

// 保存済みの data/<category>/<DATE>.json から Markdown だけを作り直す（表示形式を変えたとき用）
function rerenderField(field) {
  const file = path.join(ROOT, 'data', field.category, `${DATE}.json`)
  if (!fs.existsSync(file)) return log(`${field.label}: ${DATE} のデータがないためスキップ`)
  const data = JSON.parse(fs.readFileSync(file, 'utf-8'))
  fs.writeFileSync(path.join(ROOT, 'docs', field.category, `${DATE}.md`), render(field, data))
  log(`再描画: docs/${field.category}/${DATE}.md`)
}

async function main() {
  const args = process.argv.slice(2)
  const only = args.filter(a => !a.startsWith('--'))
  const targets = only.length ? FIELDS.filter(f => only.includes(f.category)) : FIELDS
  if (args.includes('--render-only')) return targets.forEach(rerenderField)
  log(`分野別ダイジェスト / ${MODE === 'cli' ? `モデル: ${MODEL}` : MODE} / 対象: ${targets.map(f => f.category).join(', ')}`)
  let failed = 0
  for (const field of targets) {
    try {
      if (MODE === 'apply') applyField(field)
      else await runField(field)
    } catch (e) {
      failed++
      log(`${field.label}: 失敗: ${e.message}`)
    }
  }
  if (failed === targets.length) throw new Error('すべての分野で失敗しました')
}

main().catch(e => {
  console.error(`::error::${e.message}`)
  process.exit(1)
})
