/**
 * 离线行为测试（不连宿主）：用假 ctx 驱动 host 半部，验证
 *  · /status 带对话标题与「本端持有」标记；
 *  · 一键释放走 archive(stopActivity) -> unarchive（瞬时释放、最终不归档）；
 *  · 指向不存在的 pid 的释放被拒绝。
 *
 * 运行：node scripts/test-release.mjs
 */
import { apply } from '../lib/index.js'

const calls = []
let route = null
const TITLE = '测试对话标题'

const session = { id: 's1', header: { id: 's1', cwd: 'F:\\study', createdAt: 100 } }

const ctx = {
  webServer: {
    getOrigin: () => 'http://127.0.0.1:59555',
    register: (def) => {
      route = def
      return () => {}
    },
  },
  sessions: { list: () => [session] },
  sessionPersistence: {
    list: async () => [
      { header: { id: 's1', cwd: 'F:\\study', createdAt: 100 }, eventCount: 3, sizeBytes: 2048 },
      { header: { id: 's2', cwd: 'F:\\study', createdAt: 50 }, eventCount: 1, sizeBytes: 512 },
    ],
  },
  workspaceRegistry: {
    archiveSession: async (id, options) => {
      calls.push(['archive', id, options?.stopActivity === true])
    },
    unarchiveSession: async (id) => {
      calls.push(['unarchive', id])
    },
  },
  effect: (fn) => fn(),
  get: (key) => {
    if (key === 'agents') return { get: () => undefined }
    if (key === 'sessionTitle') return { get: () => ({ title: TITLE }) }
    return undefined
  },
  logger: { info: () => {} },
}

apply(ctx)
if (route === null) throw new Error('route not registered')

function fakeRes() {
  return {
    code: 0,
    body: '',
    writeHead(code) {
      this.code = code
      return this
    },
    end(body) {
      this.body = body
    },
  }
}

function fakeGet(url) {
  return { method: 'GET', url, headers: {}, socket: { remoteAddress: '127.0.0.1' } }
}

function fakePost(url, payload) {
  const handlers = new Map()
  const req = {
    method: 'POST',
    url,
    headers: { origin: 'http://127.0.0.1:59555', host: '127.0.0.1:59555' },
    socket: { remoteAddress: '127.0.0.1' },
    on(event, cb) {
      handlers.set(event, cb)
      return this
    },
  }
  setImmediate(() => {
    const data = handlers.get('data')
    const end = handlers.get('end')
    if (data) data(JSON.stringify(payload))
    if (end) end()
  })
  return req
}

async function run() {
  let res = fakeRes()
  await route.handler(fakeGet('/api/dsh-session-holders/status'), res)
  const status = JSON.parse(res.body)
  if (status.ok !== true) throw new Error('status not ok')
  const held = status.sessions.find((row) => row.id === 's1')
  if (!held || held.holders.length === 0 || held.holders[0].isSelf !== true) throw new Error('s1 should be held by self')
  if (held.title !== TITLE) throw new Error(`title missing: ${JSON.stringify(held.title)}`)
  console.log('status ok', { title: held.title, heldCount: status.heldCount, total: status.total })

  // 本端释放必须如实拒绝并给出重启指引（同进程内无法 detach 写锁）。
  res = fakeRes()
  await route.handler(fakePost('/api/dsh-session-holders/release', { sessionId: 's1' }), res)
  const selfRelease = JSON.parse(res.body)
  if (selfRelease.ok !== false || selfRelease.needsRestart !== true || selfRelease.action !== 'restart-required') {
    throw new Error(`self release must be honest: ${res.body}`)
  }
  if (calls.length !== 0) throw new Error(`release must not archive: ${JSON.stringify(calls)}`)
  console.log('self release rejected honestly:', selfRelease.error)

  // 他端 pid 不存在：拒绝，且不误杀。
  res = fakeRes()
  await route.handler(fakePost('/api/dsh-session-holders/release', { sessionId: 's1', pid: 999999 }), res)
  const rejected = JSON.parse(res.body)
  if (rejected.ok !== false) throw new Error(`expected rejection, got ${res.body}`)
  console.log('foreign pid rejected ok:', rejected.error)

  console.log('ALL PASS')
}

await run()