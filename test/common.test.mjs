// scripts/lib/common.mjs の純粋な関数のテスト（ネットワーク・claude CLI は使わない）
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { sanitize, extractJson, parseFeed, decodeEntities, toPlain } from '../scripts/lib/common.mjs'

test('sanitize: コード以外の < と { をエスケープする', () => {
  assert.equal(sanitize('a < b {{ x }}'), 'a &lt; b &#123;&#123; x }}')
  assert.equal(sanitize('添字 _{j≠i}'), '添字 _&#123;j≠i}')
})

test('sanitize: インラインコードとコードブロックはそのまま残す', () => {
  assert.equal(sanitize('x `a<b{c}` y<'), 'x `a<b{c}` y&lt;')
  const block = '前<\n```js\nif (a < b) { f() }\n```\n後{'
  assert.equal(sanitize(block), '前&lt;\n```js\nif (a < b) { f() }\n```\n後&#123;')
})

test('sanitize: <br> は空白にする', () => {
  assert.equal(sanitize('1行目<br>2行目<br/>3行目<BR />'), '1行目 2行目 3行目 ')
})

test('sanitize: null / undefined は空文字', () => {
  assert.equal(sanitize(null), '')
  assert.equal(sanitize(undefined), '')
})

test('extractJson: そのままの JSON', () => {
  assert.deepEqual(extractJson('{"a":1,"b":[2]}'), { a: 1, b: [2] })
})

test('extractJson: コードブロックと前後の文章を除く', () => {
  const text = '結果です:\n```json\n{ "what": "x", "next": [] }\n```\n以上'
  assert.deepEqual(extractJson(text), { what: 'x', next: [] })
  assert.deepEqual(extractJson('前置き {"a": {"b": 1}} 後書き'), { a: { b: 1 } })
})

test('extractJson: JSON が無ければ例外', () => {
  assert.throws(() => extractJson('JSON はありません'), /JSON が見つかりません/)
  assert.throws(() => extractJson('} {'), /JSON が見つかりません/)
})

test('decodeEntities / toPlain', () => {
  assert.equal(decodeEntities('&lt;a&gt; &amp;amp; &#39;x&#39; &#12354;'), "<a> &amp; 'x' あ")
  assert.equal(decodeEntities('<![CDATA[<b>本文</b>]]>'), '<b>本文</b>')
  assert.equal(toPlain('<p>Hello <b>world</b></p>\n\n  次'), 'Hello world 次')
  assert.equal(toPlain('abcdef', 3), 'abc…')
})

test('parseFeed: RSS 2.0', () => {
  const xml = `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Feed</title>
<item>
  <title><![CDATA[New <b>release</b> &amp; more]]></title>
  <link>https://example.com/a?x=1&amp;y=2</link>
  <pubDate>Sun, 20 Dec 2026 09:00:00 GMT</pubDate>
  <description>&lt;p&gt;First &amp;amp; second&lt;/p&gt;</description>
</item>
<item>
  <title>No date</title>
  <link>https://example.com/b</link>
</item>
</channel></rss>`
  const items = parseFeed(xml)
  assert.equal(items.length, 2)
  assert.equal(items[0].title, 'New release & more')
  assert.equal(items[0].url, 'https://example.com/a?x=1&y=2')
  assert.equal(items[0].date.toISOString(), '2026-12-20T09:00:00.000Z')
  assert.equal(items[0].summary, 'First & second')
  assert.deepEqual(items[0].authors, [])
  assert.equal(items[1].date, null)
  assert.equal(items[1].summary, '')
})

test('parseFeed: Atom（link は href、著者は author/name）', () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom">
<entry>
  <title type="html">Paper title</title>
  <link rel="alternate" type="text/html" href="https://arxiv.org/abs/2612.00001"/>
  <published>2026-12-18T12:00:00Z</published>
  <updated>2026-12-19T00:00:00Z</updated>
  <summary>An abstract.</summary>
  <author><name>Alice</name></author>
  <author>
    <name>Bob</name>
  </author>
</entry>
</feed>`
  const [e] = parseFeed(xml)
  assert.equal(e.title, 'Paper title')
  assert.equal(e.url, 'https://arxiv.org/abs/2612.00001')
  assert.equal(e.date.toISOString(), '2026-12-18T12:00:00.000Z')
  assert.equal(e.summary, 'An abstract.')
  assert.deepEqual(e.authors, ['Alice', 'Bob'])
})

test('parseFeed: 項目が無ければ空配列', () => {
  assert.deepEqual(parseFeed('<rss><channel></channel></rss>'), [])
  assert.deepEqual(parseFeed(''), [])
})
