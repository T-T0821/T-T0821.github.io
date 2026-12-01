// 週刊ダイジェスト（5カテゴリ）から note 用の「まとめ記事」を組み立てる。
// 使い方: node scripts/note/build.mjs 2026-11-29 > out.md
// 本文は各カテゴリの「今週の動向」と見出し上位だけにして、詳細はサイトへリンクする。
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'

const SITE = 'https://t-t0821.github.io'
const CATS = [
  { dir: 'trending', name: 'トレンド OSS' },
  { dir: 'aws', name: 'AWS' },
  { dir: 'factory', name: 'PLC・装置設計' },
  { dir: 'genai', name: '生成AI' },
  { dir: 'engineering', name: '開発手法・エンジニアリング' },
]
const TOP = 3

const date = process.argv[2]
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) {
  console.error('usage: node scripts/note/build.mjs YYYY-MM-DD')
  process.exit(1)
}

const out = [`# 週刊技術ダイジェスト（${date}）`, '']
out.push(
  `今週のトレンド OSS、AWS、PLC・装置設計、生成AI、開発手法の動きを短くまとめました。各項目の詳しい要約と一次情報へのリンクは、サイトの各ページに載せています。`,
  '',
)

for (const c of CATS) {
  const file = join('docs', c.dir, `${date}.md`)
  if (!existsSync(file)) continue
  const src = readFileSync(file, 'utf8')
  const info = src.match(/^::: info[^\n]*\n([\s\S]*?)\n:::/m)?.[1]?.trim() ?? ''
  const heads = [...src.matchAll(/^#{2,3} \d+\. (.+?)(?: \{#[^}]+\})?$/gm)]
    .map((m) => m[1])
    .slice(0, TOP)
  out.push(`## ${c.name}`, '', info, '')
  if (heads.length) {
    out.push('注目トピック:', '')
    for (const h of heads) out.push(`- ${h}`)
    out.push('')
  }
  out.push(`詳しくはこちら: ${SITE}/${c.dir}/${date}`, '')
}

out.push(
  '---',
  '',
  'この記事は、公開情報（GitHub、AWS What\'s New、MONOist、arXiv、InfoQ など）をもとに AI を使って要約・作成しています。内容の正確さは各リンク先の一次情報で確認してください。',
  '',
  `過去の号: ${SITE}/archives`,
)
console.log(out.join('\n'))
