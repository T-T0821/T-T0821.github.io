#!/usr/bin/env node
// まだ公開されていない週刊ダイジェストの号（日曜日）を古い順に 1 行ずつ出力する。
// 直近 3 週の日曜のうち、どの分野のページも無い日を「未公開」とみなす。
// 定期実行が失敗した週があっても、次の実行でまとめて取り戻せるようにするためのもの。
// 使い方: node scripts/digest/pending.mjs   （未公開の号がなければ何も出さず終了コード 3）
import fs from 'node:fs'
import path from 'node:path'
import { ROOT, todayJst } from '../lib/common.mjs'

const CATEGORIES = ['trending', 'aws', 'factory', 'genai', 'engineering']
const LOOKBACK_WEEKS = 3

const today = new Date(`${todayJst()}T00:00:00Z`)
const lastSunday = new Date(today.getTime() - today.getUTCDay() * 86400 * 1000)
const dates = []
for (let w = LOOKBACK_WEEKS - 1; w >= 0; w--) {
  const d = new Date(lastSunday.getTime() - w * 7 * 86400 * 1000).toISOString().slice(0, 10)
  const published = CATEGORIES.some(c => fs.existsSync(path.join(ROOT, 'docs', c, `${d}.md`)))
  if (!published) dates.push(d)
}
if (!dates.length) process.exit(3)
console.log(dates.join('\n'))
