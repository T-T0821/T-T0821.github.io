// scripts/digest/pending.mjs の日付計算のテスト（固定の日付で確かめる）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recentSundays, recentDays, pendingDates } from '../scripts/digest/pending.mjs'

test('recentSundays: 土曜日なら前の日曜から 3 週分を古い順に', () => {
  assert.deepEqual(recentSundays('2026-12-26'), ['2026-12-06', '2026-12-13', '2026-12-20'])
})

test('recentSundays: 日曜日はその日を含む', () => {
  assert.deepEqual(recentSundays('2026-12-20'), ['2026-12-06', '2026-12-13', '2026-12-20'])
})

test('recentSundays: 月曜日・月またぎ・年またぎ', () => {
  assert.deepEqual(recentSundays('2026-12-21'), ['2026-12-06', '2026-12-13', '2026-12-20'])
  assert.deepEqual(recentSundays('2026-12-01'), ['2026-11-15', '2026-11-22', '2026-11-29'])
  assert.deepEqual(recentSundays('2027-01-04'), ['2026-12-20', '2026-12-27', '2027-01-03'])
})

test('recentSundays: 週数を指定できる', () => {
  assert.deepEqual(recentSundays('2026-12-26', 1), ['2026-12-20'])
})

test('pendingDates（週刊）: 公開済みの日曜を除いて古い順に返す', () => {
  const published = new Set(['2026-12-13'])
  const weekly = { span: 'weekly' }
  assert.deepEqual(pendingDates('2026-12-26', d => published.has(d), weekly), ['2026-12-06', '2026-12-20'])
  assert.deepEqual(pendingDates('2026-12-26', () => true, weekly), [])
  assert.deepEqual(pendingDates('2026-12-26', () => false, weekly), ['2026-12-06', '2026-12-13', '2026-12-20'])
})

test('recentDays: 今日を含む直近 3 日を古い順に（月またぎ・年またぎ）', () => {
  assert.deepEqual(recentDays('2027-01-10', 3, ''), ['2027-01-08', '2027-01-09', '2027-01-10'])
  assert.deepEqual(recentDays('2027-03-01', 3, ''), ['2027-02-27', '2027-02-28', '2027-03-01'])
  assert.deepEqual(recentDays('2027-01-01', 3, ''), ['2026-12-30', '2026-12-31', '2027-01-01'])
})

test('recentDays: 日刊を始めた日より前は出さない', () => {
  assert.deepEqual(recentDays('2027-01-02', 3, '2027-01-01'), ['2027-01-01', '2027-01-02'])
  assert.deepEqual(recentDays('2026-12-31', 3, '2027-01-01'), [])
})

test('pendingDates（日刊・既定）: 公開済みの日を除いて古い順に返す', () => {
  const published = new Set(['2027-01-09'])
  assert.deepEqual(pendingDates('2027-01-10', d => published.has(d)), ['2027-01-08', '2027-01-10'])
  assert.deepEqual(pendingDates('2027-01-10', () => true), [])
  assert.deepEqual(pendingDates('2027-01-01', () => false), ['2027-01-01'])
  assert.deepEqual(pendingDates('2027-01-01', () => false, { since: '2026-12-28' }), ['2026-12-30', '2026-12-31', '2027-01-01'])
})
