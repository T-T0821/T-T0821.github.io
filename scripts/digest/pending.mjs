#!/usr/bin/env node
// まだ公開されていない週刊ダイジェストの号（日曜日）を古い順に 1 行ずつ出力する。
// 直近 3 週の日曜のうち、どの分野のページも無い日を「未公開」とみなす。
// 定期実行が失敗した週があっても、次の実行でまとめて取り戻せるようにするためのもの。
// 使い方: node scripts/digest/pending.mjs   （未公開の号がなければ何も出さず終了コード 3）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, todayJst } from '../lib/common.mjs'

export const CATEGORIES = ['trending', 'aws', 'factory', 'genai', 'engineering']
export const LOOKBACK_WEEKS = 3

/** today（YYYY-MM-DD）以前で直近の日曜から遡り、weeks 週分の日曜を古い順に返す */
export function recentSundays(today, weeks = LOOKBACK_WEEKS) {
  const t = new Date(`${today}T00:00:00Z`)
  const lastSunday = new Date(t.getTime() - t.getUTCDay() * 86400 * 1000)
  const dates = []
  for (let w = weeks - 1; w >= 0; w--) {
    dates.push(new Date(lastSunday.getTime() - w * 7 * 86400 * 1000).toISOString().slice(0, 10))
  }
  return dates
}

/** 直近の日曜のうち isPublished(date) が偽のもの（未公開の号）を古い順に返す */
export function pendingDates(today, isPublished, weeks = LOOKBACK_WEEKS) {
  return recentSundays(today, weeks).filter(d => !isPublished(d))
}

const isPublished = d => CATEGORIES.some(c => fs.existsSync(path.join(ROOT, 'docs', c, `${d}.md`)))

// テストから import したときは実行しない（シンボリックリンク経由でも判定できるよう実パスで比べる）
const isMain = () => {
  try {
    return fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)
  } catch {
    return false
  }
}
if (process.argv[1] && isMain()) {
  const dates = pendingDates(todayJst(), isPublished)
  if (!dates.length) process.exit(3)
  console.log(dates.join('\n'))
}
