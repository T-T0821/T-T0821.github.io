// scripts/digest/pending.mjs の日付計算のテスト（固定の日付で確かめる）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { recentSundays, pendingDates } from '../scripts/digest/pending.mjs'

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

test('pendingDates: 公開済みの日曜を除いて古い順に返す', () => {
  const published = new Set(['2026-12-13'])
  assert.deepEqual(pendingDates('2026-12-26', d => published.has(d)), ['2026-12-06', '2026-12-20'])
  assert.deepEqual(pendingDates('2026-12-26', () => true), [])
  assert.deepEqual(pendingDates('2026-12-26', () => false), ['2026-12-06', '2026-12-13', '2026-12-20'])
})
