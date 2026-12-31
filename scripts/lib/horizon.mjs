// Horizon（.claude/skills/horizon）が集めた項目を、分野別ダイジェストのニュース候補の形にそろえる
import { toPlain } from './common.mjs'

// Hacker News は 1 つの分野しか設定できないので、生成AI の話題はタイトルで見分けて genai に回す
const GENAI_TITLE = /\b(AI|LLMs?|GPT[-\w.]*|Claude|Gemini|OpenAI|Anthropic|DeepSeek|Qwen|Llama|Mistral|agents?|agentic|diffusion|transformers?)\b/i

const SUMMARY_CHARS = 800
const COMMENT_CHARS = 240
const MAX_COMMENTS = 3

/** Horizon の raw_items.json の 1 件を候補にする（使えないものは null） */
export function toCandidate(item) {
  const meta = item.metadata || {}
  if (!item.title || !item.url || !meta.category) return null
  const hn = item.source_type === 'hackernews'
  const category = hn && GENAI_TITLE.test(item.title) ? 'genai' : meta.category
  const source = hn ? 'Hacker News' : item.source_type === 'reddit' ? `Reddit r/${meta.subreddit}` : meta.feed_name || item.source_type
  const comments = (item.comments || [])
    .slice(0, MAX_COMMENTS)
    .map(c => toPlain(c.text, COMMENT_CHARS))
    .filter(Boolean)
  return {
    category,
    title: toPlain(item.title, 200),
    url: item.url,
    date: item.published_at,
    summary: toPlain(item.content, SUMMARY_CHARS),
    source,
    ...(meta.score ? { score: meta.score } : {}),
    ...(comments.length ? { comments } : {}),
    ...(meta.discussion_url && meta.discussion_url !== item.url ? { discussion: meta.discussion_url } : {}),
  }
}

/** 既存の候補に無い URL だけを足す（Horizon の分は件数を絞り、既存の収集元を押し出さない） */
export function mergeCandidates(news, extra, max = 25) {
  const key = u => String(u).replace(/^http:/, 'https:').replace(/[?#].*$/, '').replace(/\/$/, '')
  const seen = new Set(news.map(x => key(x.url)))
  const added = extra
    .filter(x => !seen.has(key(x.url)) && seen.add(key(x.url)))
    .sort((a, b) => (b.score || 0) - (a.score || 0) || b.date - a.date)
    .slice(0, max)
  return [...news, ...added]
}
