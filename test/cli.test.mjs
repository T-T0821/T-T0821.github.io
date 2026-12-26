// 要約の進め方（MODE）の既定と、claude CLI が使えないときの ask() の振る舞いのテスト。
// 本物の claude CLI は呼ばず、PATH に置いた偽の claude で確かめる。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const COMMON = pathToFileURL(path.join(path.dirname(fileURLToPath(import.meta.url)), '../scripts/lib/common.mjs')).href

function run(code, { args = [], bin } = {}) {
  const env = { ...process.env }
  if (bin) env.PATH = bin
  return spawnSync(process.execPath, ['--input-type=module', '-e', code, '--', ...args], { env, encoding: 'utf-8' })
}

function fakeBin(script) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-claude-'))
  if (script) {
    fs.writeFileSync(path.join(dir, 'claude'), `#!/bin/sh\n${script}\n`)
    fs.chmodSync(path.join(dir, 'claude'), 0o755)
  }
  return dir
}

const printMode = `import { MODE } from '${COMMON}'; console.log(MODE)`

test('MODE: フラグなしは collect、--cli で cli', () => {
  assert.equal(run(printMode).stdout.trim(), 'collect')
  assert.equal(run(printMode, { args: ['--collect'] }).stdout.trim(), 'collect')
  assert.equal(run(printMode, { args: ['--apply'] }).stdout.trim(), 'apply')
  assert.equal(run(printMode, { args: ['--cli'] }).stdout.trim(), 'cli')
  assert.equal(run(printMode, { args: ['--cli', 'aws'] }).stdout.trim(), 'cli')
})

const callAsk = `import { ask } from '${COMMON}'
ask('hi').then(t => console.log('resolved:' + t), e => console.log('rejected:' + e.message))`

test('ask: claude CLI が無ければ案内を出して終了コード 1', { skip: process.platform === 'win32' }, () => {
  const r = run(callAsk, { bin: fakeBin() })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /claude CLI が見つかりません/)
  assert.match(r.stderr, /collect/)
  assert.doesNotMatch(r.stdout, /resolved|rejected/)
})

test('ask: 未ログインなら案内を出して終了コード 1', { skip: process.platform === 'win32' }, () => {
  const r = run(callAsk, { bin: fakeBin('echo "Not logged in · Please run /login"\nexit 1') })
  assert.equal(r.status, 1)
  assert.match(r.stderr, /ログインしていません/)
})

test('ask: ほかの失敗は reject（呼び出し側で 1 件ごとに扱う）', { skip: process.platform === 'win32' }, () => {
  const r = run(callAsk, { bin: fakeBin('echo boom >&2\nexit 2') })
  assert.equal(r.status, 0)
  assert.match(r.stdout, /rejected:claude CLI 失敗 \(exit 2\): boom/)
})

test('ask: 成功すれば標準出力を返す', { skip: process.platform === 'win32' }, () => {
  const r = run(callAsk, { bin: fakeBin('echo "要約です"') })
  assert.equal(r.status, 0)
  assert.equal(r.stdout.trim(), 'resolved:要約です')
})
