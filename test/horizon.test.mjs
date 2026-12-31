// Horizon の収集結果をニュース候補にそろえる処理のテスト
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { toCandidate, mergeCandidates } from '../scripts/lib/horizon.mjs'
import { FIELDS } from '../scripts/news/fields.mjs'

const hn = (title, extra = {}) => ({
  source_type: 'hackernews', title, url: 'https://example.com/a', published_at: '2026-12-30T00:00:00Z', content: null,
  comments: [{ text: 'a' }, { text: 'b' }, { text: 'c' }, { text: 'd' }],
  metadata: { category: 'engineering', score: 200, discussion_url: 'https://news.ycombinator.com/item?id=1' },
  ...extra,
})

test('toCandidate: Hacker News は AI の話題だけ genai に回す', () => {
  assert.equal(toCandidate(hn('Postgres 19 released')).category, 'engineering')
  assert.equal(toCandidate(hn('A new LLM for code')).category, 'genai')
  assert.equal(toCandidate(hn('How to maintain email')).category, 'engineering')
})

test('toCandidate: 出典・スコア・コメント（3 件まで）を引き継ぐ', () => {
  const c = toCandidate(hn('Postgres 19 released'))
  assert.equal(c.source, 'Hacker News')
  assert.equal(c.score, 200)
  assert.deepEqual(c.comments, ['a', 'b', 'c'])
  const r = toCandidate({ source_type: 'reddit', title: 't', url: 'https://e.com', metadata: { subreddit: 'PLC', category: 'factory' } })
  assert.equal(r.source, 'Reddit r/PLC')
})

test('toCandidate: 分野が無い項目は使わない', () => {
  assert.equal(toCandidate({ ...hn('x'), metadata: {} }), null)
})

test('mergeCandidates: 同じ URL は足さず、件数を絞る', () => {
  const news = [{ url: 'https://example.com/a/?utm=1' }]
  const extra = [{ url: 'http://example.com/a', score: 9 }, { url: 'https://example.com/b', score: 1 }, { url: 'https://example.com/c', score: 5 }]
  assert.deepEqual(mergeCandidates(news, extra, 1).map(x => x.url), ['https://example.com/a/?utm=1', 'https://example.com/c'])
})

test('mergeCandidates: 収集元ごとに順番に取り、スコアの無い収集元も残す', () => {
  const x = (source, id, score) => ({ source, url: `https://e.com/${id}`, score, date: new Date(0) })
  const extra = [x('HN', 1, 100), x('HN', 2, 300), x('HN', 3, 200), x('Lobsters', 4)]
  assert.deepEqual(mergeCandidates([], extra, 3).map(v => v.url.slice(-1)), ['2', '4', '3'])
})

test('config.json: 分野名はダイジェストの分野と一致する', () => {
  const { sources } = JSON.parse(fs.readFileSync(new URL('../scripts/horizon/config.json', import.meta.url), 'utf-8'))
  const known = new Set(FIELDS.map(f => f.category))
  for (const s of [sources.hackernews, ...sources.reddit.subreddits, ...sources.rss]) assert.ok(known.has(s.category), JSON.stringify(s))
})
