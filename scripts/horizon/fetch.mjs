#!/usr/bin/env node
// Horizon で追加の収集元（Hacker News・Reddit・ブログ）を集め、.digest/<DATE>/horizon.json に書き出す。
// このあとの digest:collect が、分野ごとのニュース候補に加える。先に npm run horizon:setup が必要。
// 採点・要約はしないので API キーは使わない（要約はダイジェストと同じく、実行中の Claude が書く）。
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, NOW, SPAN, log, writeWork } from '../lib/common.mjs'
import { toCandidate } from '../lib/horizon.mjs'
import { SPAN_CONFIG } from '../news/fields.mjs'

const HORIZON = path.join(ROOT, '.horizon')
const PYTHON = path.join(HORIZON, '.venv', 'bin', 'python')
const WINDOW_HOURS = SPAN_CONFIG[SPAN].newsHours // scripts/news/collect.mjs と同じ期間

if (!fs.existsSync(PYTHON)) {
  console.error('::error::Horizon がありません。先に npm run horizon:setup を実行してください')
  process.exit(1)
}

// 外部のコードなので、GitHub や AWS などの認証情報は渡さず、動作に必要な変数だけにする
const PASS = /^(PATH|HOME|LANG|LC_.*|TMPDIR|https?_proxy|no_proxy|SSL_CERT_(FILE|DIR)|REQUESTS_CA_BUNDLE)$/i
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => PASS.test(k)))

const hours = Math.ceil((Date.now() - NOW) / 3600_000) + WINDOW_HOURS
const res = spawnSync(
  PYTHON,
  [
    path.join(ROOT, '.claude/skills/horizon/scripts/horizon_ops.py'), 'fetch_items',
    '--horizon-path', HORIZON,
    '--params', JSON.stringify({ hours, config_path: path.join(ROOT, 'scripts/horizon/config.json') }),
  ],
  { cwd: HORIZON, env, encoding: 'utf-8', maxBuffer: 64 * 1024 * 1024, timeout: 10 * 60 * 1000 },
)
let out
try {
  out = JSON.parse(res.stdout)
} catch {
  out = { ok: false, error: { message: (res.error?.message || res.stderr || '出力がありません').slice(-500) } }
}
if (!out.ok) {
  console.error(`::error::Horizon の収集に失敗: ${out.error.message}`)
  process.exit(1)
}

const raw = JSON.parse(fs.readFileSync(out.data.artifact, 'utf-8'))
const items = raw.map(toCandidate).filter(Boolean)
log(`Horizon: ${items.length} 件（状態: ${out.data.fetch_status}）`)
for (const s of out.data.fetch_report.sources) {
  for (const [name, error] of Object.entries(s.failures || {})) log(`Horizon / ${s.source} / ${name}: 取得失敗 (${error})`)
}
writeWork('horizon.json', items)
