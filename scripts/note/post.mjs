// 週刊ダイジェストのまとめ記事を、ブラウザ操作（Playwright）で note に投稿する。
// note には公式の投稿 API がないため、人と同じようにエディタを操作する。
//
// 環境変数:
//   NOTE_EMAIL / NOTE_PASSWORD  note のログイン情報（GitHub Secrets）
//   NOTE_MODE                   draft（下書き保存、既定）か publish（公開）
//   NOTE_DATE                   投稿する号の日付。省略時は最新号
//   NOTE_SHOTS                  スクリーンショットの保存先（既定 note-shots）
//
// 使い方: node scripts/note/post.mjs
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { chromium } from 'playwright'
import { buildNote, latestDate } from './build.mjs'

const MODE = process.env.NOTE_MODE === 'publish' ? 'publish' : 'draft'
const DATE = process.env.NOTE_DATE || latestDate()
const SHOTS = process.env.NOTE_SHOTS || 'note-shots'
const POSTED = join('data', 'note', 'posted.json')
const log = (...a) => console.error('[note]', ...a)

const { NOTE_EMAIL, NOTE_PASSWORD } = process.env
if (!NOTE_EMAIL || !NOTE_PASSWORD) {
  log('NOTE_EMAIL / NOTE_PASSWORD が未設定です')
  process.exit(1)
}

const note = buildNote(DATE)
if (!note) {
  log(`${DATE} のダイジェストが見つかりません`)
  process.exit(1)
}

const posted = existsSync(POSTED) ? JSON.parse(readFileSync(POSTED, 'utf8')) : {}
if (MODE === 'publish' && posted[DATE]?.mode === 'publish') {
  log(`${DATE} は公開済みです (${posted[DATE].url})。スキップします`)
  process.exit(0)
}

// ---- Markdown → note エディタに貼り付ける HTML ----
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const inline = (s) => esc(s).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>')
function toHtml(md) {
  const html = []
  let list = null
  for (const line of md.split('\n')) {
    if (/^- /.test(line)) {
      ;(list ??= []).push(`<li>${inline(line.slice(2))}</li>`)
      continue
    }
    if (list) html.push(`<ul>${list.join('')}</ul>`), (list = null)
    if (!line.trim()) continue
    if (/^## /.test(line)) html.push(`<h2>${esc(line.slice(3))}</h2>`)
    else if (/^---$/.test(line)) html.push('<hr>')
    else html.push(`<p>${inline(line)}</p>`)
  }
  if (list) html.push(`<ul>${list.join('')}</ul>`)
  return html.join('')
}

// ---- ブラウザ操作 ----
mkdirSync(SHOTS, { recursive: true })
let step = 0
const browser = await chromium.launch()
const ctx = await browser.newContext({
  locale: 'ja-JP',
  timezoneId: 'Asia/Tokyo',
  viewport: { width: 1280, height: 900 },
})
const page = await ctx.newPage()
// 成果物をダウンロードできない環境でも原因がわかるよう、ページの状態をログに出す
const dump = async (label) => {
  const text = (await page.locator('body').innerText().catch(() => '')).replace(/\s+/g, ' ').slice(0, 1200)
  const fields = await page
    .locator('input, textarea, button, [contenteditable="true"]')
    .evaluateAll((els) =>
      els.slice(0, 40).map((e) =>
        [e.tagName.toLowerCase(), e.type, e.id && '#' + e.id, e.name && 'name=' + e.name, e.placeholder && 'ph=' + e.placeholder, e.tagName === 'BUTTON' ? 'text=' + e.innerText.trim().slice(0, 20) : '', e.getAttribute('aria-label') && 'aria=' + e.getAttribute('aria-label')]
          .filter(Boolean)
          .join(' '),
      ),
    )
    .catch(() => [])
  log(`--- ${label}: ${page.url()} (${await page.title().catch(() => '')})`)
  log('text:', text)
  for (const f of fields) log('  ', f)
}
const shot = async (name) => {
  const file = join(SHOTS, `${String(++step).padStart(2, '0')}-${name}.png`)
  await page.screenshot({ path: file, fullPage: true }).catch(() => {})
  log('screenshot', file)
}
const pause = (ms) => page.waitForTimeout(ms)

try {
  // 1. ログイン
  log('ログイン')
  await page.goto('https://note.com/login', { waitUntil: 'domcontentloaded' })
  await pause(2000)
  await shot('login')
  await dump('login')
  await page.locator('input[type="email"], input#email, input[name="login"]').first().fill(NOTE_EMAIL)
  await page.locator('input[type="password"]').first().fill(NOTE_PASSWORD)
  await page.getByRole('button', { name: 'ログイン', exact: true }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 }).catch(() => {})
  await pause(3000)
  await shot('after-login')
  if (new URL(page.url()).pathname.startsWith('/login')) {
    throw new Error('ログインできませんでした（認証コードやパスワード誤りの可能性。スクリーンショットを確認してください）')
  }

  // 2. 新しいテキスト記事のエディタ
  log('エディタを開く')
  await page.goto('https://note.com/notes/new', { waitUntil: 'domcontentloaded' })
  const title = page.locator('textarea[placeholder*="タイトル"], [placeholder*="記事タイトル"]').first()
  await title.waitFor({ timeout: 60_000 })
  await pause(2000)
  await shot('editor')

  // 3. タイトルと本文
  log('タイトルと本文を入力')
  await title.click()
  await title.fill(note.title)
  const body = page.locator('.ProseMirror[contenteditable="true"]').first()
  await body.click()
  const html = toHtml(note.markdown)
  // ProseMirror に HTML を「貼り付け」させると、見出し・箇条書き・リンクがそのまま変換される
  await body.evaluate(
    (el, { html, text }) => {
      const dt = new DataTransfer()
      dt.setData('text/html', html)
      dt.setData('text/plain', text)
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    },
    { html, text: note.markdown },
  )
  await pause(3000)
  const typed = (await body.innerText()).length
  log(`本文 ${typed} 文字を入力`)
  if (typed < note.markdown.length * 0.5) throw new Error('本文の貼り付けに失敗しました')
  await shot('filled')

  // 4. 下書き保存
  log('下書き保存')
  await page.getByRole('button', { name: /下書き保存/ }).first().click()
  await pause(4000)
  await shot('draft-saved')
  let url = page.url()

  // 5. 公開
  if (MODE === 'publish') {
    log('公開')
    await page.getByRole('button', { name: /公開に進む/ }).first().click()
    await pause(3000)
    await shot('publish-settings')
    await page.getByRole('button', { name: /^投稿する$/ }).first().click()
    await page.waitForURL(/note\.com\/[^/]+\/n\//, { timeout: 60_000 }).catch(() => {})
    await pause(3000)
    await shot('published')
    url = page.url()
  }

  posted[DATE] = { mode: MODE, url, at: new Date().toISOString() }
  mkdirSync(join('data', 'note'), { recursive: true })
  writeFileSync(POSTED, JSON.stringify(posted, null, 2) + '\n')
  log(`完了 (${MODE}): ${url}`)
} catch (e) {
  await shot('error')
  await dump('error')
  log('失敗:', e.message)
  process.exitCode = 1
} finally {
  await browser.close()
}
