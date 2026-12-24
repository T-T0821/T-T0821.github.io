// 会議まとめの注目論文（featured）のうち、落合フォーマットが未作成のものを作る。
// 共通モジュール scripts/lib/ochiai.mjs（プロンプト・書き方・整形）を使う。API キーは不要。
//
// 定期実行の環境では claude CLI にログインしていないため、週刊ダイジェストと同じく
// 「collect → 実行中の Claude が要約を書く → apply」の流れを標準にする。
//
//   node scripts/conferences/ochiai.mjs [会議 ...]            … collect（既定）: 未作成分の依頼ファイルを
//                                                              .digest/conferences/ に書き出す
//   node scripts/conferences/ochiai.mjs --apply [会議 ...]    … Claude が書いた *.summary.json を data/ に取り込む
//   node scripts/conferences/ochiai.mjs --cli [会議 ...]      … ログイン済みの claude CLI で一括作成（手元用）
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, fetchText, log, toPlain, ask, extractJson } from '../lib/common.mjs'
import {
  summarizeOchiai, normalizeOchiai, arxivId, fetchArxivText, OCHIAI_SYSTEM, OCHIAI_GUIDE, OCHIAI_JSON,
} from '../lib/ochiai.mjs'

const DATA = path.join(ROOT, 'data', 'conferences')
const WORK = path.join(ROOT, '.digest', 'conferences')
const rel = p => path.relative(ROOT, p)

const args = process.argv.slice(2)
const MODE = args.includes('--apply') ? 'apply' : args.includes('--cli') ? 'cli' : 'collect'
const only = args.filter(a => !a.startsWith('--'))

async function fetchAbstract(url) {
  const id = arxivId(url)
  if (!id) return ''
  try {
    const xml = await fetchText(`https://export.arxiv.org/api/query?id_list=${id}`)
    return toPlain(xml.match(/<entry>[\s\S]*?<summary>([\s\S]*?)<\/summary>/)?.[1] || '', 3000)
  } catch (e) {
    log(`  要旨の取得に失敗: ${e.message}`)
    return ''
  }
}

const sleep = ms => new Promise(r => setTimeout(r, ms))

// arXiv の HTML 版は連続アクセスで 429 になることがあるので、間を空けて数回試す
async function fetchFullText(url) {
  for (let i = 0; i < 3; i++) {
    const text = await fetchArxivText(url)
    if (text) return text
    await sleep(15_000 * (i + 1))
  }
  return ''
}

const INTRO_GUIDE = `- titleJa: 原題の自然な日本語訳（固有のモデル名・手法名は原語のまま残す）
- why: 2〜3文。何をした研究で、なぜ注目されるか。論文の情報にないことは書かない`

// 日本語の題（titleJa）と注目される理由（why）がない論文は、落合フォーマットの内容から作る（cli のとき）
async function fillIntro(p, conf, year) {
  if (p.titleJa && p.why) return
  const o = p.ochiai
  const prompt = `次の論文について、日本語の題と「注目される理由」を書いてください。
<paper>
会議: ${conf} ${year}
原題: ${p.title}
${p.award ? `受賞: ${p.award}` : `選ばれた理由: ${p.selection || ''}`}
どんなもの: ${o.what}
新しさ: ${o.novelty}
検証: ${o.validation}
</paper>
${INTRO_GUIDE}
JSON だけを出力: {"titleJa": "...", "why": "..."}`
  const json = extractJson(await ask(prompt, '論文の内容を日本語で正確に紹介する編集者です。与えられた情報だけを根拠にし、JSON だけを出力します。'))
  applyIntro(p, json)
}

function applyIntro(p, json) {
  if (!p.titleJa && json?.titleJa) p.titleJa = String(json.titleJa).trim()
  if (!p.why && json?.why) p.why = String(json.why).trim()
}

/** 落合フォーマットが未作成の注目論文を列挙する */
function* missingPapers(meta) {
  for (const [conf, c] of Object.entries(meta.conferences)) {
    if (only.length && !only.includes(conf)) continue
    const dir = path.join(DATA, conf)
    if (!fs.existsSync(dir)) continue
    for (const f of fs.readdirSync(dir).filter(f => /^\d{4}\.json$/.test(f)).sort()) {
      const file = path.join(dir, f)
      const e = JSON.parse(fs.readFileSync(file, 'utf-8'))
      for (const [i, p] of (e.featured || []).entries()) {
        if (p.ochiai || !arxivId(p.url)) continue
        // 依頼ファイルの名前。arXiv ID を含めるので、featured の並びが変わっても取り違えない
        const key = `${conf}-${e.year}-${arxivId(p.url)}`
        yield { conf, c, file, e, i, p, key }
      }
    }
  }
}

// ---------- collect: 依頼ファイルを書き出す ----------
function taskMarkdown({ c, e, p, key }, abstract, hasFullText) {
  const summaryFile = `.digest/conferences/${key}.summary.json`
  const fullTextFile = `.digest/conferences/${key}.fulltext.txt`
  return `# 要約の依頼: ${c.name} ${e.year} の注目論文（落合フォーマット）

この依頼を読んだ Claude が要約を書き、\`${summaryFile}\` に保存してください。
すべて書き終えたら \`npm run conf:ochiai:apply\` で data/conferences に取り込まれます。

## 書き手としての指針

${OCHIAI_SYSTEM}

## 論文

<paper>
会議: ${c.name} ${e.year}
タイトル: ${p.title}
${p.award ? `受賞: ${p.award}` : `選ばれた理由: ${p.selection || ''}`}
著者: ${(p.authors || []).join(', ') || '不明'}
URL: ${p.url}
アブストラクト: ${abstract || '(取得できませんでした)'}
</paper>

## 本文

${hasFullText
    ? `本文テキストは \`${fullTextFile}\` にあります。これを読んで書き、\`basis\` を \`"fulltext"\` にしてください。`
    : `本文は取得できませんでした。\`npm run digest:paper -- ${p.url}\` をもう一度試し、何か出ればそれを根拠に \`basis\` を \`"fulltext"\` にします。何も出なければアブストラクトだけを根拠にして \`basis\` を \`"abstract"\` にします。`}

本文とアブストラクトにないことは書かないでください（記憶や推測で補わない）。

## 書くもの

${OCHIAI_GUIDE}

あわせて、ページの一覧に出す次の 2 項目も書いてください。
${INTRO_GUIDE}

次の JSON を \`${summaryFile}\` に保存してください（コードブロックは不要）:

\`\`\`json
{
  "titleJa": "...",
  "why": "...",
  "ochiai": { "basis": "fulltext", ${OCHIAI_JSON.replace(/^\{\s*/, '').replace(/\s*\}$/, '').replace(/\n\s*/g, ' ')} }
}
\`\`\`

JSON として正しいかは \`node -e "JSON.parse(require('fs').readFileSync('${summaryFile}','utf8'))"\` で確認できます。
`
}

async function collect(meta) {
  fs.mkdirSync(WORK, { recursive: true })
  let n = 0
  for (const item of missingPapers(meta)) {
    const { c, e, p, key } = item
    const summary = path.join(WORK, `${key}.summary.json`)
    if (fs.existsSync(summary)) {
      log(`${c.name} ${e.year}: 要約が書かれています（apply 待ち）: ${p.title}`)
      continue
    }
    log(`${c.name} ${e.year}: ${p.title}`)
    const abstract = await fetchAbstract(p.url)
    const fullText = await fetchFullText(p.url)
    if (fullText) fs.writeFileSync(path.join(WORK, `${key}.fulltext.txt`), fullText + '\n')
    else log('  本文を取得できませんでした（アブストラクトのみ）')
    fs.writeFileSync(path.join(WORK, `${key}.task.md`), taskMarkdown(item, abstract, Boolean(fullText)))
    log(`  依頼ファイル: ${rel(path.join(WORK, `${key}.task.md`))}`)
    n++
  }
  if (n) log(`落合フォーマット: ${n} 本の依頼ファイルを書き出しました。各 *.task.md を読んで *.summary.json を書き、npm run conf:ochiai:apply を実行してください`)
  else log('落合フォーマット: 新しく依頼する論文はありません')
}

// ---------- apply: Claude が書いた要約を取り込む ----------
function apply(meta) {
  let made = 0
  let failed = 0
  const touched = new Map()
  for (const { c, file, e, p, key } of missingPapers(meta)) {
    const summary = path.join(WORK, `${key}.summary.json`)
    if (!fs.existsSync(summary)) {
      failed++
      log(`${c.name} ${e.year}: 失敗: ${rel(summary)} がありません（要約が書かれていません）: ${p.title}`)
      continue
    }
    try {
      const json = JSON.parse(fs.readFileSync(summary, 'utf-8'))
      const o = json.ochiai || json
      p.ochiai = normalizeOchiai(o, o.basis)
      applyIntro(p, json)
      // 同じファイルの論文をまとめて書くため、読み込んだオブジェクトを使い回す
      if (!touched.has(file)) touched.set(file, e)
      made++
      log(`${c.name} ${e.year}: 取り込み: ${p.title}`)
    } catch (err) {
      failed++
      log(`${c.name} ${e.year}: 失敗: ${p.title}: ${err.message}`)
    }
  }
  for (const [file, e] of touched) fs.writeFileSync(file, JSON.stringify(e, null, 2) + '\n')
  log(`落合フォーマット: ${made} 本取り込み、${failed} 本失敗`)
}

// ---------- cli: ログイン済みの claude CLI で一括作成（手元用） ----------
async function cli(meta) {
  let made = 0
  let failed = 0
  for (const { c, file, e, p } of missingPapers(meta)) {
    log(`${c.name} ${e.year}: ${p.title}`)
    try {
      const abstract = await fetchAbstract(p.url)
      const fullText = await fetchFullText(p.url)
      p.ochiai = await summarizeOchiai({ title: p.title, url: p.url, authors: p.authors, abstract, fullText })
      await fillIntro(p, c.name, e.year)
      // 1本ごとに保存して、途中で止まっても作成済みの分は残す
      fs.writeFileSync(file, JSON.stringify(e, null, 2) + '\n')
      made++
    } catch (err) {
      failed++
      log(`  失敗: ${err.message}`)
    }
  }
  log(`落合フォーマット: ${made} 本作成、${failed} 本失敗`)
}

async function main() {
  const meta = JSON.parse(fs.readFileSync(path.join(DATA, 'meta.json'), 'utf-8'))
  log(`落合フォーマット / ${MODE}${only.length ? ` / 対象: ${only.join(', ')}` : ''}`)
  if (MODE === 'apply') apply(meta)
  else if (MODE === 'cli') await cli(meta)
  else await collect(meta)
}

main().catch(e => {
  console.error(`::error::${e.message}`)
  process.exit(1)
})
