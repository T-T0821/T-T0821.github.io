#!/usr/bin/env node
// スターが急増している OSS を Trendshift から収集し（既定は毎朝の日刊号で日次ランキング、
// DIGEST_SPAN=weekly で毎週日曜の週刊号として週間ランキング）、
// 日本語の技術要約を作成して docs/trending/YYYY-MM-DD.md に出力する。
//
// 使い方: node scripts/trending/collect.mjs [--collect]  収集だけして .digest/<DATE>/trending.task.md を書き出す（既定）
//         node scripts/trending/collect.mjs --cli      収集から要約まで（ログイン済みの claude CLI が必要）
//         node scripts/trending/collect.mjs --apply    .digest/<DATE>/trending.summary.md からページを作る
//         node scripts/trending/collect.mjs --render-only
//           保存済みの data/trending/*.json から Markdown だけを作り直す（収集・要約はしない）
// 任意の環境変数:
//   CLAUDE_MODEL      既定 claude-sonnet-5-5
//   TRENDING_LIMIT    要約するリポジトリ数（既定は日刊 5・週刊 15）
//   DIGEST_DATE       出力日付 YYYY-MM-DD（既定は JST の今日）。週刊では指定するとその週のランキングを使う
//                     （日次ランキングは過去の日付を指定できないので、日刊ではいつもその時点のランキングになる）
//   DIGEST_SPAN       号の単位。既定は毎日の号（daily）、weekly で以前の週刊号

import fs from 'node:fs'
import { digestTaxonomy, taxonomyLines } from '../lib/taxonomy.mjs'
import path from 'node:path'
import {
  ROOT, MODEL, DATE, MODE, AUTHOR_MODEL, SPAN, SPAN_TEXT, spanOf, todayJst, log, fetchText, decodeEntities, ask, sanitize, yamlStr,
  readRecentData, writeOutputs, writeWork, readWork,
} from '../lib/common.mjs'

const CATEGORY = 'trending'
const LIMIT = Number(process.env.TRENDING_LIMIT || (SPAN === 'daily' ? 5 : 15))
const SKIP_RECENT_DAYS = 28 // 直近 4 週に紹介済みのものは再要約しない
const TEXT = SPAN_TEXT[SPAN]
const TASK_README_CHARS = 8000 // 要約の依頼ファイルに載せる README の長さ（Claude が読む量を抑える）

// ---------- 収集: Trendshift の日次ランキング（トップページ）か週間ランキング ----------
// ページに埋め込まれたデータ（Next.js の RSC ペイロード）から各リポジトリの情報を取り出す。
// ISO 週番号（Trendshift の週は月曜始まりの ISO 週）
function isoWeek(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`)
  const day = (d.getUTCDay() + 6) % 7 // 月曜 = 0
  d.setUTCDate(d.getUTCDate() - day + 3) // その週の木曜
  const year = d.getUTCFullYear()
  const firstThu = new Date(Date.UTC(year, 0, 4))
  firstThu.setUTCDate(firstThu.getUTCDate() - ((firstThu.getUTCDay() + 6) % 7) + 3)
  return { year, week: 1 + Math.round((d - firstThu) / (7 * 86400 * 1000)) }
}

async function fromTrendshift() {
  // 日刊はトップページの日次ランキング。過去の日付のランキングは読めないので、その時点のものを使う
  // 週刊で過去の号を作るときは、その日（日曜）を含む週のランキングを読む
  const { year, week } = isoWeek(DATE)
  const url =
    SPAN === 'daily'
      ? 'https://trendshift.io/'
      : process.env.DIGEST_DATE
        ? `https://trendshift.io/weekly/${year}/${week}`
        : 'https://trendshift.io/weekly'
  if (SPAN === 'daily' && DATE < todayJst()) log(`${DATE} は過去の日付ですが、日次ランキングは今日のものを使います`)
  log(`Trendshift: ${url}`)
  const html = await fetchText(url)
  const payload = html.replace(/\\"/g, '"').replace(/\\\\/g, '\\')
  const items = []
  const seen = new Set()
  const str = (chunk, key) => {
    const m = chunk.match(new RegExp(`"${key}":("(?:[^"\\\\]|\\\\.)*")`))
    try {
      return m ? JSON.parse(m[1]) : ''
    } catch {
      return ''
    }
  }
  const num = (chunk, key) => {
    const m = chunk.match(new RegExp(`"${key}":(\\d+)`))
    return m ? Number(m[1]) : undefined
  }
  for (const chunk of payload.split('{"id":').slice(1)) {
    if (!/^\d+,"rank":\d+/.test(chunk)) continue
    const fullName = str(chunk, 'full_name')
    if (!fullName || seen.has(fullName.toLowerCase())) continue
    seen.add(fullName.toLowerCase())
    items.push({
      fullName,
      rank: num(chunk, 'rank'),
      trendshiftId: num(chunk, 'repository_id'),
      description: decodeEntities(str(chunk, 'repository_description')),
      language: str(chunk, 'repository_language') || str(chunk, 'language'),
      stars: num(chunk, 'repository_stars'),
      starsGained: num(chunk, 'repository_stars_gained'),
      createdAt: str(chunk, 'repository_created_at'),
    })
  }
  if (!items.length) throw new Error('Trendshift のページからランキングを読み取れませんでした')
  return items.sort((a, b) => a.rank - b.rank)
}

// ---------- 詳細: メタデータ（Trendshift のリポジトリページ）と README ----------
// 以前使っていた OSS Insight の API は提供終了（HTTP 410）。GitHub API は実行環境から使えないため、
// Trendshift のリポジトリページに埋め込まれた構造化データ（JSON-LD）からライセンスとサイトを読む。
const LICENSE_SPDX = {
  'MIT License': 'MIT',
  'Apache License 2.0': 'Apache-2.0',
  'GNU General Public License v3.0': 'GPL-3.0',
  'GNU General Public License v2.0': 'GPL-2.0',
  'GNU Affero General Public License v3.0': 'AGPL-3.0',
  'GNU Lesser General Public License v3.0': 'LGPL-3.0',
  'GNU Lesser General Public License v2.1': 'LGPL-2.1',
  'Mozilla Public License 2.0': 'MPL-2.0',
  'BSD 3-Clause "New" or "Revised" License': 'BSD-3-Clause',
  'BSD 2-Clause "Simplified" License': 'BSD-2-Clause',
  'The Unlicense': 'Unlicense',
  'ISC License': 'ISC',
  'Creative Commons Zero v1.0 Universal': 'CC0-1.0',
  'Eclipse Public License 2.0': 'EPL-2.0',
  'Boost Software License 1.0': 'BSL-1.0',
}

async function enrich(repo) {
  repo.url = `https://github.com/${repo.fullName}`
  if (repo.trendshiftId) {
    try {
      const html = await fetchText(`https://trendshift.io/repositories/${repo.trendshiftId}`)
      const ld = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)?.[1]
      const data = ld ? JSON.parse(ld) : {}
      const license = String(data.license || '')
      if (license && !/other/i.test(license)) repo.license = LICENSE_SPDX[license] || license
      if (data.url && !/github\.com/.test(data.url)) repo.homepage = data.url
      const stars = data.interactionStatistic?.find(s => s.interactionType?.['@type'] === 'LikeAction')?.userInteractionCount
      if (typeof stars === 'number') repo.stars = stars
      repo.description = repo.description || decodeEntities(data.description || '')
    } catch (e) {
      log(`メタデータ取得失敗 ${repo.fullName}: ${e.message}`)
    }
  }
  repo.readme = ''
  for (const name of ['README.md', 'readme.md', 'README.MD', 'README.rst', 'README']) {
    try {
      repo.readme = (await fetchText(`https://raw.githubusercontent.com/${repo.fullName}/HEAD/${name}`)).slice(0, 20000)
      break
    } catch {}
  }
  return repo
}

// 漢字を含むのにかなを含まない文は中国語とみなす（日本語の説明には必ずかなが入る）
const isChinese = s => /[\u4e00-\u9fff]/.test(s) && !/[\u3040-\u30ff]/.test(s)

// ---------- 除外: 成人向けのリポジトリは紹介しない ----------
// 名前と説明は広めの語で、README は誤検知を避けるため強い語だけで判定する
// （画像生成ツールの README には「NSFW フィルター」などが普通に出てくるため）。
const ADULT_STRONG = /hentai|porn|\bxxx\b|\bjav\b|\br-?18\b|成人向け|成人内容|アダルト|18禁|色情|黄色网站|成人网站/i
const ADULT_NAME = new RegExp(`${ADULT_STRONG.source}|nsfw|\\badult\\b|erotic|\\bsex\\b`, 'i')
const isAdultByName = r => ADULT_NAME.test(`${r.fullName} ${r.description || ''}`)
const isAdultByReadme = r => ADULT_STRONG.test((r.readme || '').slice(0, 3000))

// ---------- 要約 ----------
const SYSTEM = `あなたは日本のソフトウェアエンジニア向けに OSS の技術解説を書くテクニカルライターです。
与えられたリポジトリ情報と README だけを根拠に、正確で簡潔な日本語の解説を書きます。
README に書かれていないことは推測で断定せず、不明な点は書かないでください。
誇張した宣伝文句は避け、エンジニアが「自分の仕事に使えるか」を判断できる情報を優先します。
原文が中国語の場合も、中国語の語句（例: 档位・上游・渠道・行情・免費）をそのまま使わず自然な日本語に訳してください。製品名・機能名などの固有名詞は原語のままで構いません。`

function repoInfo(r, readmeChars = Infinity) {
  const readme = r.readme ? r.readme.slice(0, readmeChars) + (r.readme.length > readmeChars ? '\n…(以下省略)' : '') : ''
  return `<repository>
名前: ${r.fullName}
URL: ${r.url}
説明: ${r.description}
主要言語: ${r.language || '不明'}
スター数: ${r.stars ?? '不明'}（${TEXT.range}の増加: ${r.starsGained ?? '不明'}）
ライセンス: ${r.license || '不明'}
</repository>

<readme>
${readme || '(README を取得できませんでした)'}
</readme>`
}

const SUMMARY_FORMAT = `**一言で:** （何をするものかを 1 文で）

**解決する課題:** （2〜3 文）

**技術的なポイント:**
- （アーキテクチャ、使用技術、他ツールとの違いなどを 3〜5 項目）

**使いどころ:** （想定ユースケースを 1〜2 文）

**始め方:** （README にインストール手順があれば最小限のコマンドをコードブロックで。なければこの項目ごと省略）`

function repoPrompt(r) {
  return `次の GitHub リポジトリを解説してください。

${repoInfo(r)}

以下の Markdown 形式だけを出力してください。前置きや結びの文は不要です。

${SUMMARY_FORMAT}`
}

const OVERVIEW_GUIDE =
  '全体の傾向（どんな分野・技術が注目されているか）を日本語で 3〜5 文にまとめてください。' +
  '見出しや箇条書きは使わず、本文の段落だけを出力してください。'

async function summarizeOverview(repos) {
  const list = repos
    .map(r => `- ${r.fullName}: ${r.summary.match(/\*\*一言で:\*\*\s*(.+)/)?.[1] ?? r.description}`)
    .join('\n')
  return ask(
    `${TEXT.period}注目を集めた OSS の一覧です。\n\n${list}\n\n${OVERVIEW_GUIDE}`,
    SYSTEM,
  )
}

// ---------- Markdown 生成 ----------
const fmt = n => (typeof n === 'number' ? n.toLocaleString('en-US') : '-')
const slug = s => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')

const ONE_LINER = /^\*\*一言で:\*\*\s*(.+)$/m

// スマホで読みやすいよう、冒頭に「今日の傾向」（週刊号は「今週の傾向」）と一言付きの一覧を置き、各リポジトリは
// 「見出し → ★・言語・ライセンス → リンク → 一言 → 詳細」の順にそろえる。
function render({ date = DATE, span, model = MODEL, repos, carried = [], overview = '' }) {
  const text = SPAN_TEXT[spanOf({ span })]
  const title = `${text.prefix}トレンド OSS（${date}）`
  const top = repos.slice(0, 3).map(r => r.fullName.split('/')[1]).join('、')
  const description = `${text.range}でスターが急増した OSS ${repos.length} 件を日本語で要約。注目: ${top} ほか`
  const gained = r => (r.starsGained ? `+${fmt(r.starsGained)}` : '')
  const lines = [
    '---',
    `title: ${yamlStr(title)}`,
    `date: ${date}`,
    `category: "${CATEGORY}"`,
    ...taxonomyLines(digestTaxonomy(CATEGORY, { repos })),
    `description: ${yamlStr(description)}`,
    'lang: "日本語"',
    'pageClass: digest-page',
    '---',
    '',
    `# ${title}`,
    '',
  ]
  if (overview) lines.push(`::: info ${text.period}の傾向`, sanitize(overview), ':::', '')

  // 一覧（タップで各リポジトリへ移動）
  lines.push(`**🔥 ${text.period}の ${repos.length} 件**`, '')
  repos.forEach((r, i) => {
    const one = r.summary.match(ONE_LINER)?.[1]
    const star = gained(r) ? `（★${gained(r)}）` : ''
    lines.push(`${i + 1}. [${r.fullName}](#${slug(r.fullName)})${star}${one ? `<br>${sanitize(one)}` : ''}`)
  })
  lines.push('')

  repos.forEach((r, i) => {
    lines.push(`## ${i + 1}. ${r.fullName} {#${slug(r.fullName)}}`, '')
    const meta = [
      `★ ${fmt(r.stars)}${gained(r) ? `（${text.period} ${gained(r)}）` : ''}`,
      r.language ? sanitize(r.language) : null,
      r.license || null,
      `[GitHub ↗](${r.url})`,
      r.homepage ? `[Website ↗](${r.homepage})` : null,
    ].filter(Boolean)
    lines.push(meta.join(' ・ '), '')
    const one = r.summary.match(ONE_LINER)?.[1]
    if (one) lines.push('::: tip 一言で', sanitize(one), ':::', '')
    // 原文の説明は英語・日本語のときだけ引用する。中国語の説明は「一言で」の日本語訳で足りるので載せない
    if (r.description && !isChinese(r.description)) lines.push(`> ${sanitize(r.description)}`, '')
    lines.push('::: v-pre', '', sanitize(r.summary.replace(ONE_LINER, '').trim()), '', ':::', '')
  })

  if (carried.length) {
    lines.push('## 引き続き注目', '', '直近で既に紹介済みのリポジトリです。', '')
    for (const r of carried) {
      const star = gained(r) ? `（★${gained(r)}）` : ''
      lines.push(`- [${r.fullName}](https://github.com/${r.fullName})${star} ・ [${r.coveredOn} の紹介](./${r.coveredOn}#${slug(r.fullName)})`)
    }
    lines.push('')
  }
  lines.push(
    '::: details このページについて',
    `[Trendshift](https://trendshift.io/) の${text.ranking}ランキングから収集し、Claude（\`${model}\`）が README をもとに要約しています。`,
    ':::',
    '',
  )
  return lines.join('\n')
}

// 保存済みの data/trending/<DATE>.json から Markdown だけを作り直す（表示形式を変えたとき用）
function rerender() {
  const file = path.join(ROOT, 'data', CATEGORY, `${DATE}.json`)
  if (!fs.existsSync(file)) return log(`${DATE} のデータがないためスキップ`)
  const data = JSON.parse(fs.readFileSync(file, 'utf-8'))
  fs.writeFileSync(path.join(ROOT, 'docs', CATEGORY, `${DATE}.md`), render({ ...data, carried: (data.carried || []).slice(0, 10) }))
  log(`再描画: docs/${CATEGORY}/${DATE}.md`)
}

// ---------- 要約の依頼（collect）と取り込み（apply） ----------
// 定期実行では claude CLI を使わず、実行中の Claude 自身がこの依頼ファイルを読んで要約を書く。
const TASK_FILE = 'trending.task.md'
const INPUT_FILE = 'trending.input.json'
const SUMMARY_FILE = 'trending.summary.md'

function taskMarkdown(repos) {
  return `# 要約の依頼: ${TEXT.prefix}トレンド OSS（${DATE}）

この依頼を読んだ Claude が要約を書き、\`.digest/${DATE}/${SUMMARY_FILE}\` に保存してください。
書き終えたら \`npm run digest:apply\` でページになります。

## 書き手としての指針

${SYSTEM}

## 出力ファイルの形式

\`.digest/${DATE}/${SUMMARY_FILE}\` を次の形で書きます。見出しの行（\`# overview\` と \`# repo: <名前>\`）はこのとおりに書き、
リポジトリ名は下の一覧の名前をそのまま使います。README が無いなど要約できないリポジトリは、その節ごと省略して構いません。
成人向け（アダルト）のコンテンツを扱うリポジトリが混じっていたら、その節ごと省略してください。

\`\`\`markdown
# overview
（${OVERVIEW_GUIDE}）

# repo: owner/name
${SUMMARY_FORMAT}

# repo: owner/name2
…
\`\`\`

## 解説するリポジトリ（${repos.length} 件）

${repos.map((r, i) => `### ${i + 1}. ${r.fullName}\n\n${repoInfo(r, TASK_README_CHARS)}`).join('\n\n')}
`
}

/** trending.summary.md を { overview, summaries: Map<fullName小文字, markdown> } にする */
function parseSummary(text) {
  const summaries = new Map()
  let overview = ''
  for (const part of text.split(/^# /m).slice(1)) {
    const nl = part.indexOf('\n')
    const head = (nl < 0 ? part : part.slice(0, nl)).trim()
    const body = nl < 0 ? '' : part.slice(nl + 1).trim()
    if (/^overview$/i.test(head)) overview = body
    else if (/^repo:/i.test(head)) summaries.set(head.replace(/^repo:\s*/i, '').trim().toLowerCase(), body)
  }
  return { overview, summaries }
}

function saveOutputs({ repos, carried, overview, model }) {
  const data = {
    date: DATE,
    span: SPAN,
    model,
    overview,
    repos: repos.map(({ readme, ...r }) => r),
    carried: carried.map(({ fullName, starsGained, coveredOn }) => ({ fullName, starsGained, coveredOn })),
  }
  writeOutputs(CATEGORY, render({ ...data, carried: data.carried.slice(0, 10) }), data)
}

function apply() {
  const input = readWork(INPUT_FILE)
  if (!input) return log(`${DATE}: ${INPUT_FILE} がないためスキップ`)
  const text = readWork(SUMMARY_FILE)
  if (!text) throw new Error(`.digest/${DATE}/${SUMMARY_FILE} がありません（要約が書かれていません）`)
  const { overview, summaries } = parseSummary(text)
  const done = []
  for (const r of input.repos) {
    const summary = summaries.get(r.fullName.toLowerCase())
    if (summary && /\*\*一言で:\*\*/.test(summary)) done.push({ ...r, summary })
    else log(`要約なし（スキップ）: ${r.fullName}`)
  }
  const unknown = [...summaries.keys()].filter(k => !input.repos.some(r => r.fullName.toLowerCase() === k))
  if (unknown.length) log(`依頼にないリポジトリの要約を無視: ${unknown.join(', ')}`)
  if (!done.length) throw new Error('取り込める要約が 1 件もありませんでした')
  saveOutputs({ repos: done, carried: input.carried, overview, model: AUTHOR_MODEL })
}

// ---------- メイン ----------
async function main() {
  if (process.argv.includes('--render-only')) return rerender()
  if (MODE === 'apply') return apply()
  log(`トレンド OSS / ${MODE === 'collect' ? '収集のみ' : `モデル: ${MODEL}`}`)
  const candidates = await fromTrendshift()
  log(`Trendshift: ${candidates.length} 件`)

  const covered = new Map()
  for (const { date, data } of readRecentData(path.join(ROOT, 'data', CATEGORY), SKIP_RECENT_DAYS)) {
    for (const r of data.repos || []) {
      const key = r.fullName.toLowerCase()
      if (!covered.has(key) || covered.get(key) < date) covered.set(key, date)
    }
  }

  const fresh = []
  const carried = []
  const excluded = []
  for (const c of candidates) {
    if (isAdultByName(c)) {
      excluded.push(c.fullName)
      continue
    }
    const coveredOn = covered.get(c.fullName.toLowerCase())
    if (coveredOn) carried.push({ ...c, coveredOn })
    else if (fresh.length < LIMIT) {
      // README を読んでから成人向けと分かったものは外し、次の候補で埋める
      await enrich(c)
      if (isAdultByReadme(c)) excluded.push(c.fullName)
      else fresh.push(c)
    }
  }
  if (excluded.length) log(`成人向けのため除外: ${excluded.join(', ')}`)
  log(`要約対象 ${fresh.length} 件 / 紹介済み ${carried.length} 件`)
  if (!fresh.length) return log('新たに要約するリポジトリがありません')

  if (MODE === 'collect') {
    writeWork(INPUT_FILE, { date: DATE, repos: fresh.map(({ readme, ...r }) => r), carried })
    writeWork(TASK_FILE, taskMarkdown(fresh))
    return
  }

  const done = []
  for (const r of fresh) {
    try {
      r.summary = await ask(repoPrompt(r), SYSTEM)
      done.push(r)
      log(`要約完了: ${r.fullName}`)
    } catch (e) {
      log(`要約失敗 ${r.fullName}: ${e.message}`)
    }
  }
  if (!done.length) throw new Error('要約に 1 件も成功しませんでした')

  let overview = ''
  try {
    overview = await summarizeOverview(done)
  } catch (e) {
    log(`全体傾向の生成に失敗: ${e.message}`)
  }
  saveOutputs({ repos: done, carried, overview, model: MODEL })
}

main().catch(e => {
  console.error(`::error::${e.message}`)
  process.exit(1)
})
