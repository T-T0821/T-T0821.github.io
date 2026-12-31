// 分野別ダイジェストの設定。分野やフィードを増やすときはここを編集する。
// category は docs/<category>/ と data/<category>/ のディレクトリ名になる。
// 新しいホストを追加した場合は、Claude Code のクラウド環境の「許可するドメイン」にも追加すること。

// 号の単位ごとの収集期間と件数。
// 日刊（既定）: 毎朝の号で直近 24 時間のニュースを対象にする。RSS に遅れて載る記事や実行時刻のずれで
//   取りこぼさないよう 6 時間の余裕を持たせ、重複は collect.mjs の再掲防止（28 日）で除く。
//   論文は arXiv の公開が投稿の翌日以降（週末はさらに後）になるため、数日分を見て未紹介のものだけを使う。
// 週刊（DIGEST_SPAN=weekly）: 毎週日曜の号で直近 1 週間（1 日の余裕つき）を対象にする。
export const SPAN_CONFIG = {
  daily: { newsHours: 30, paperDays: 4, hfDays: 3, maxNews: 6, maxPapers: 4, ochiai: 2 },
  weekly: { newsHours: 8 * 24, paperDays: 8, hfDays: 7, maxNews: 12, maxPapers: 8, ochiai: 5 },
}

// arXiv の検索条件。収集期間（SPAN_CONFIG の paperDays）の絞り込みは collect.mjs が付け足す
const arxiv = query => query

export const FIELDS = [
  {
    category: 'aws',
    label: 'AWS',
    focus: 'AWS の新サービス・機能追加・料金や仕様の変更、アーキテクチャのベストプラクティス',
    feeds: [
      { name: "AWS What's New", url: 'https://aws.amazon.com/about-aws/whats-new/recent/feed/' },
      { name: 'AWS News Blog', url: 'https://aws.amazon.com/blogs/aws/feed/' },
      { name: 'AWS Architecture Blog', url: 'https://aws.amazon.com/blogs/architecture/feed/' },
    ],
    papers: [
      {
        name: 'arXiv',
        arxiv: arxiv(
          '(abs:"Amazon Web Services" OR abs:AWS OR abs:serverless OR abs:"cloud-native") AND (cat:cs.DC OR cat:cs.NI OR cat:cs.SE)',
        ),
      },
    ],
  },
  {
    category: 'factory',
    label: 'PLC・装置設計',
    focus: 'PLC・FA（ファクトリーオートメーション）・制御、装置設計、産業用ロボット、IEC 61131-3 / IEC 61499、OPC UA、デジタルツイン、スマート工場',
    feeds: [
      { name: 'MONOist', url: 'https://rss.itmedia.co.jp/rss/2.0/monoist.xml' },
    ],
    papers: [
      {
        name: 'arXiv',
        arxiv: arxiv(
          '(abs:PLC OR abs:"programmable logic controller" OR abs:"IEC 61131" OR abs:"IEC 61499" OR abs:"industrial automation" OR abs:"factory automation" OR abs:"OPC UA" OR abs:"digital twin" OR abs:"industrial control") AND (cat:eess.SY OR cat:cs.RO OR cat:cs.SE OR cat:cs.AI)',
        ),
      },
    ],
  },
  {
    category: 'genai',
    label: '生成AI',
    focus: '生成AI・大規模言語モデル（LLM）・AIエージェントの新モデル、新機能、研究成果、実務での活用',
    feeds: [
      { name: 'OpenAI News', url: 'https://openai.com/news/rss.xml' },
      { name: 'Google AI Blog', url: 'https://blog.google/innovation-and-ai/technology/ai/rss/' },
      { name: 'Hugging Face Blog', url: 'https://huggingface.co/blog/feed.xml' },
    ],
    papers: [{ name: 'Hugging Face Daily Papers', huggingface: true }],
  },
  {
    category: 'engineering',
    label: '開発手法・エンジニアリング',
    focus: 'ソフトウェア開発手法、アーキテクチャ、DevOps・プラットフォームエンジニアリング、テスト、AI を使った開発プロセス、組織とエンジニアリングマネジメントの最新動向',
    feeds: [
      { name: 'InfoQ', url: 'https://feed.infoq.com/' },
      { name: 'Martin Fowler', url: 'https://martinfowler.com/feed.atom' },
      { name: 'Publickey', url: 'https://www.publickey1.jp/atom.xml' },
    ],
    papers: [{ name: 'arXiv', arxiv: arxiv('cat:cs.SE') }],
  },
]
