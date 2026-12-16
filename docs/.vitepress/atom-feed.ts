import type { Plugin } from 'vite'
import type { SiteConfig } from 'vitepress'
import { Feed } from 'feed'
import { xml2js } from 'xml-js'
import fs from 'node:fs'
import path from 'node:path'

// vitepress-plugin-rss は RSS 2.0（feed.rss）しか書き出さない。
// RSS を書き終えたあとにその内容を読み、同じ記事を Atom 1.0 でも書き出す。
// （プラグインの Feed はクラスのフィールドで rss2 を持つため外から差し替えられず、
//   書き出し済みの RSS を読み直すのがいちばん素直）

interface Options {
  siteUrl: string
  rssFile: string
  atomFile: string
}

type Node = { _text?: string; _cdata?: string; _attributes?: Record<string, string> }

const text = (n?: Node | Node[]): string => {
  const v = Array.isArray(n) ? n[0] : n
  return v?._cdata ?? v?._text ?? ''
}

const list = <T>(v: T | T[] | undefined): T[] => (v === undefined ? [] : Array.isArray(v) ? v : [v])

export function rssToAtom(xml: string, { siteUrl, rssFile, atomFile }: Options): string {
  const channel = (xml2js(xml, { compact: true }) as any).rss.channel
  const lastBuild = text(channel.lastBuildDate)
  const feed = new Feed({
    title: text(channel.title),
    description: text(channel.description),
    id: text(channel.link),
    link: text(channel.link),
    language: text(channel.language),
    copyright: text(channel.copyright),
    updated: lastBuild ? new Date(lastBuild) : new Date(),
    feedLinks: { rss: `${siteUrl}/${rssFile}`, atom: `${siteUrl}/${atomFile}` },
  })
  for (const item of list<any>(channel.item)) {
    const link = text(item.link)
    feed.addItem({
      title: text(item.title),
      id: text(item.guid) || link,
      link,
      description: text(item.description),
      content: text(item['content:encoded']) || undefined,
      date: new Date(text(item.pubDate)),
    })
  }
  return feed.atom1()
}

// RSS プラグインは VitePress の buildEnd を包んで RSS を書く。その包み込みは
// RSS プラグインの configResolved の非同期処理の後半で行われるので、こちらは
// それが済んだ後の buildStart でさらに包み、RSS の後に Atom を書く
export function AtomFeed(options: Options): Plugin {
  let vp: SiteConfig | undefined
  let wrapped = false
  return {
    name: 'atom-feed',
    apply: 'build',
    configResolved(config) {
      vp ??= (config as any).vitepress
    },
    buildStart() {
      if (!vp || wrapped) return
      wrapped = true
      const prev = vp.buildEnd
      vp.buildEnd = async siteConfig => {
        await prev?.(siteConfig)
        const rss = path.join(siteConfig.outDir, options.rssFile)
        const atom = path.join(siteConfig.outDir, options.atomFile)
        fs.writeFileSync(atom, rssToAtom(fs.readFileSync(rss, 'utf-8'), options), 'utf-8')
        console.log('🎉 Atom generated', options.atomFile)
      }
    },
  }
}
