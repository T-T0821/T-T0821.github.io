#!/usr/bin/env node
// まだ公開されていない技術ダイジェストの号を古い順に 1 行ずつ出力する。
//   日刊（既定）: 直近 LOOKBACK_DAYS 日（今日を含む）のうち、どの分野のページも無い日。
//                 日刊を始めた DAILY_SINCE より前の日は出さない（それまでは週刊号で出している）
//   週刊（DIGEST_SPAN=weekly）: 直近 LOOKBACK_WEEKS 週の日曜のうち、どの分野のページも無い日
// 定期実行が失敗した日があっても、次の実行でまとめて取り戻せるようにするためのもの。
// 使い方: node scripts/digest/pending.mjs   （未公開の号がなければ何も出さず終了コード 3）
// 任意の環境変数:
//   DIGEST_SPAN   号の単位（既定 daily、weekly で週刊）
//   DIGEST_SINCE  日刊の号を出し始める日 YYYY-MM-DD（既定 DAILY_SINCE。過去の日を埋めたいときに早める）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ROOT, SPAN, todayJst } from '../lib/common.mjs'

export const CATEGORIES = ['trending', 'aws', 'factory', 'genai', 'engineering']
export const LOOKBACK_WEEKS = 3
export const LOOKBACK_DAYS = 3
export const DAILY_SINCE = '2027-01-01'

const DAY = 86400 * 1000
const ymd = ms => new Date(ms).toISOString().slice(0, 10)

/** today（YYYY-MM-DD）以前で直近の日曜から遡り、weeks 週分の日曜を古い順に返す */
export function recentSundays(today, weeks = LOOKBACK_WEEKS) {
  const t = new Date(`${today}T00:00:00Z`)
  const lastSunday = new Date(t.getTime() - t.getUTCDay() * DAY)
  const dates = []
  for (let w = weeks - 1; w >= 0; w--) dates.push(ymd(lastSunday.getTime() - w * 7 * DAY))
  return dates
}

/** today を含む直近 days 日のうち since 以降の日を古い順に返す */
export function recentDays(today, days = LOOKBACK_DAYS, since = DAILY_SINCE) {
  const t = new Date(`${today}T00:00:00Z`).getTime()
  const dates = []
  for (let i = days - 1; i >= 0; i--) dates.push(ymd(t - i * DAY))
  return dates.filter(d => !since || d >= since)
}

/** 号の日付のうち isPublished(date) が偽のもの（未公開の号）を古い順に返す */
export function pendingDates(today, isPublished, { span = 'daily', since = DAILY_SINCE } = {}) {
  const dates = span === 'weekly' ? recentSundays(today) : recentDays(today, LOOKBACK_DAYS, since)
  return dates.filter(d => !isPublished(d))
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
  const dates = pendingDates(todayJst(), isPublished, { span: SPAN, since: process.env.DIGEST_SINCE || DAILY_SINCE })
  if (!dates.length) process.exit(3)
  console.log(dates.join('\n'))
}
