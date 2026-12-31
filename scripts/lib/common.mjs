// 収集スクリプト共通のユーティリティ
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const MODEL = process.env.CLAUDE_MODEL || 'claude-sonnet-5-5'
const UA = 'Mozilla/5.0 (compatible; daily-tech-digest; +https://t-t0821.github.io/)'

export function todayJst() {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10)
}
export const DATE = process.env.DIGEST_DATE || todayJst()

/**
 * 収集期間の基準時刻。DIGEST_DATE を指定したとき（過去の号を作るとき）は、その日の 9:00 JST
 * （定期実行の時刻）を「今」とみなす。指定がなければ現在時刻。
 */
export const NOW = process.env.DIGEST_DATE ? new Date(`${DATE}T00:00:00Z`).getTime() : Date.now()

/**
 * 号の単位。既定は毎日の号（daily）。DIGEST_SPAN=weekly のときだけ、以前の毎週日曜の週刊号として集める。
 * ページの URL（docs/<分野>/<日付>.md）はどちらも同じ形で、data/*.json の span に単位を残す
 * （span の無い過去のデータは週刊号として描画する）。
 */
export const SPAN = process.env.DIGEST_SPAN === 'weekly' ? 'weekly' : 'daily'

/** 号の単位ごとの表記。ページのタイトルや見出しに使う */
export const SPAN_TEXT = {
  daily: { prefix: '日刊', period: '今日', range: '直近 24 時間', ranking: '日次' },
  weekly: { prefix: '週刊', period: '今週', range: '直近 1 週間', ranking: '週間' },
}
/** data/*.json に保存された号の単位（span の無い過去のデータは週刊号） */
export const spanOf = data => (data?.span === 'daily' ? 'daily' : 'weekly')

/**
 * 要約の進め方。フラグなしは collect（会議まとめの conf:ochiai と同じ）。
 *   collect … 収集だけして .digest/<DATE>/ に要約の依頼（*.task.md）と候補データを書き出す（既定、--collect）
 *   apply   … .digest/<DATE>/ の候補データと、Claude が書いた要約（*.summary.*）からページを作る（--apply）
 *   cli     … ログイン済みの claude CLI で要約まで行う（--cli。手元で `npm run digest:cli` するとき）
 * collect → （定期実行の Claude が要約を書く）→ apply の流れなら claude CLI のログインは不要。
 */
export const MODE = process.argv.includes('--collect')
  ? 'collect'
  : process.argv.includes('--apply')
    ? 'apply'
    : process.argv.includes('--cli')
      ? 'cli'
      : 'collect'
export const WORK_DIR = path.join(ROOT, '.digest', DATE)
export const workPath = name => path.join(WORK_DIR, name)

export function writeWork(name, content) {
  fs.mkdirSync(WORK_DIR, { recursive: true })
  fs.writeFileSync(workPath(name), typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n')
  log(`作業ファイル: .digest/${DATE}/${name}`)
}

export function readWork(name) {
  const file = workPath(name)
  if (!fs.existsSync(file)) return null
  const text = fs.readFileSync(file, 'utf-8')
  return name.endsWith('.json') ? JSON.parse(text) : text
}

/** 要約を書いた Claude のモデル名（apply のとき）。未指定なら MODEL */
export const AUTHOR_MODEL = process.env.DIGEST_AUTHOR_MODEL || MODEL

export const log = (...a) => console.error('[digest]', ...a)

export async function fetchText(url, headers = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': UA, ...headers },
    signal: AbortSignal.timeout(30_000),
  })
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`)
  return res.text()
}

export async function fetchJson(url) {
  return JSON.parse(await fetchText(url, { Accept: 'application/json' }))
}

/** 失敗してもログだけ出して空配列を返す */
export async function safe(name, fn) {
  try {
    const items = await fn()
    log(`${name}: ${items.length} 件`)
    return items
  } catch (e) {
    log(`${name}: 取得失敗 (${e.message})`)
    return []
  }
}

export function decodeEntities(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&amp;/g, '&')
}

/** HTML タグを除いた 1 行のテキストにする */
export function toPlain(s, max = 500) {
  const t = decodeEntities(decodeEntities(s)).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > max ? t.slice(0, max) + '…' : t
}

/** RSS 2.0 / Atom を {title, url, date, summary} の配列にする */
export function parseFeed(xml) {
  const pick = (block, tag) => block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`))?.[1] ?? ''
  const blocks = xml.match(/<item[\s>][\s\S]*?<\/item>/g) || xml.match(/<entry[\s>][\s\S]*?<\/entry>/g) || []
  return blocks.map(b => {
    const link =
      decodeEntities(pick(b, 'link')).trim() ||
      b.match(/<link[^>]*rel="alternate"[^>]*href="([^"]+)"/)?.[1] ||
      b.match(/<link[^>]*href="([^"]+)"/)?.[1] ||
      ''
    const date = pick(b, 'pubDate') || pick(b, 'published') || pick(b, 'updated') || pick(b, 'dc:date')
    return {
      title: toPlain(pick(b, 'title'), 200),
      url: decodeEntities(link).trim(),
      date: date ? new Date(decodeEntities(date).trim()) : null,
      summary: toPlain(pick(b, 'description') || pick(b, 'summary') || pick(b, 'content'), 500),
      authors: [...b.matchAll(/<author>\s*<name>([^<]+)<\/name>/g)].map(m => decodeEntities(m[1]).trim()),
    }
  })
}

// claude CLI が未ログインのときの出力（例: "Not logged in · Please run /login" / "Invalid API key · Please run /login"）
const NOT_SIGNED_IN = /please run \/login|not logged in|invalid api key|oauth token (has )?expired/i

/**
 * claude CLI が使えないときは、1 件ずつ失敗を記録して続けても意味がないので、理由と代わりの手順を出して終了する。
 * （呼び出し側は要約ごとに例外を握りつぶしてログに出すだけなので、reject ではなくここで止める）
 */
function exitCliUnavailable(reason) {
  console.error(
    `::error::${reason}。--cli（npm run *:cli）での要約にはログイン済みの claude CLI が必要です。` +
      'CLI なしで進めるときは collect（フラグなし / --collect）→ Claude が要約を書く → --apply の流れを使ってください' +
      '（scripts/digest/README.md・scripts/conferences/README.md）',
  )
  process.exit(1)
}

/** Claude Code CLI で 1 回だけ応答させる（ツールは無効）。ログイン済みの claude CLI が必要（--cli のときだけ呼ばれる） */
export function ask(prompt, system) {
  return new Promise((resolve, reject) => {
    const args = ['-p', '--model', MODEL, '--output-format', 'text', '--tools', '', '--no-session-persistence']
    if (system) args.push('--system-prompt', system)
    const child = spawn('claude', args, { cwd: os.tmpdir(), env: process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    let out = ''
    let err = ''
    const timer = setTimeout(() => child.kill('SIGTERM'), 10 * 60 * 1000)
    child.stdout.on('data', d => (out += d))
    child.stderr.on('data', d => (err += d))
    // CLI がプロンプトを読む前に終了したときの EPIPE などで落ちないようにする（結果は close で判定する）
    child.stdin.on('error', () => {})
    child.on('error', e => {
      clearTimeout(timer)
      if (e.code === 'ENOENT') exitCliUnavailable('claude CLI が見つかりません')
      reject(e)
    })
    child.on('close', code => {
      clearTimeout(timer)
      const text = out.trim()
      // 終了コード 0 でエラー文だけが返った場合に要約として使わないよう、短い応答もあわせて見る
      if ((code !== 0 || text.length < 300) && NOT_SIGNED_IN.test(`${out}\n${err}`)) {
        exitCliUnavailable('claude CLI にログインしていません')
      }
      if (code !== 0 || !text) reject(new Error(`claude CLI 失敗 (exit ${code}): ${(err.trim() || text).slice(0, 500)}`))
      else resolve(text)
    })
    child.stdin.end(prompt)
  })
}

/** 応答から JSON オブジェクトを取り出す */
export function extractJson(text) {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/)
  const body = fenced ? fenced[1] : text
  const start = body.indexOf('{')
  const end = body.lastIndexOf('}')
  if (start < 0 || end < start) throw new Error('JSON が見つかりません')
  return JSON.parse(body.slice(start, end + 1))
}

/**
 * VitePress は Markdown を Vue テンプレートとしてコンパイルするため、
 * コード以外の部分の `<` と `{` をエスケープしてビルド失敗を防ぐ。
 * （`{` は Vue の `{{` に加え、`_{j≠i}` のような数式が markdown-it-attrs の属性と解釈されるのも防ぐ）
 */
export function sanitize(text) {
  return String(text || '')
    .split(/(```[\s\S]*?```|`[^`\n]*`)/g)
    .map((part, i) => (i % 2 ? part : part.replace(/<\/?br\s*\/?>/gi, ' ').replace(/</g, '&lt;').replace(/\{/g, '&#123;')))
    .join('')
}

export const yamlStr = s => JSON.stringify(String(s))

/** data/<dir>/YYYY-MM-DD.json のうち、今日より前で days 日以内のものを読む */
export function readRecentData(dir, days) {
  const result = []
  if (!fs.existsSync(dir)) return result
  const limit = new Date(DATE).getTime() - days * 86400 * 1000
  for (const f of fs.readdirSync(dir)) {
    const m = f.match(/^(\d{4}-\d{2}-\d{2})\.json$/)
    if (!m || m[1] >= DATE || new Date(m[1]).getTime() < limit) continue
    result.push({ date: m[1], data: JSON.parse(fs.readFileSync(path.join(dir, f), 'utf-8')) })
  }
  return result
}

export function writeOutputs(category, markdown, data) {
  const docsDir = path.join(ROOT, 'docs', category)
  const dataDir = path.join(ROOT, 'data', category)
  fs.mkdirSync(docsDir, { recursive: true })
  fs.mkdirSync(dataDir, { recursive: true })
  fs.writeFileSync(path.join(docsDir, `${DATE}.md`), markdown)
  fs.writeFileSync(path.join(dataDir, `${DATE}.json`), JSON.stringify(data, null, 2) + '\n')
  log(`出力: docs/${category}/${DATE}.md`)
}
