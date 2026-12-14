#!/usr/bin/env node
// arXiv 論文の本文テキストを標準出力に出す（落合フォーマットを書くときに読む）。
// 使い方: node scripts/digest/paper.mjs https://arxiv.org/abs/2612.01234
// HTML 版がない論文は何も出力しない（そのときはアブストラクトだけを根拠にする）。
import { fetchArxivText } from '../lib/ochiai.mjs'

const target = process.argv[2]
if (!target) {
  console.error('usage: node scripts/digest/paper.mjs <arXiv の URL または ID>')
  process.exit(1)
}
const text = await fetchArxivText(target)
if (text) console.log(text)
