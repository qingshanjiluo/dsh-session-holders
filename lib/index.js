/**
 * dsh-session-holders · 多端 PID 会话持有面板（Host 半部）
 *
 * 目标：让「哪个 DSH 进程（PID）持有着哪个对话（Session）」变成可观测量，
 * 并提供释放入口。
 *
 * 运行时事实（dsh 0.2.2-rc.5）：
 *  · 会话写所有权是跨进程内核锁：POSIX flock / Windows 命名信号量
 *    `Local\dsh-session-lock-<sha256(realpath.toLowerCase())>`；
 *    内核对象不携带持有者 PID，所以 PID 归属只能由各端自己登记。
 *  · 本插件在每个加载它的 Host 里跑心跳，把「本进程 PID + 本进程活着的会话」
 *    写进 $DSH_HOME/dsh-session-holders/endpoints/<pid>-<uuid>.json。
 *  · 未装本插件的端不登记，面板显示为空，见 README 的「限制」。
 *
 * 释放语义：
 *  · 本端持有 → workspaceRegistry.archiveSession(stopActivity) 归档该会话
 *    （agent 卸载后写句柄关闭，锁释放；归档可在侧栏恢复）。
 *  · 其他端持有 → 结束该进程（Windows taskkill /T /F），内核锁随之释放。
 */

import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { request as httpsRequest } from 'node:https'

export const name = 'dsh-session-holders'

/** 严格注入：只声明真正用到的服务，避免 entry 永久 pending。 */
export const inject = ['webServer', 'sessions', 'sessionPersistence', 'workspaceRegistry']

const HOME = process.env.DSH_HOME || path.join(process.env.USERPROFILE || process.env.HOME || '.', '.dsh')
const ROOT = path.join(HOME, 'dsh-session-holders')
const ENDPOINTS = path.join(ROOT, 'endpoints')
const ROUTE = '/api/dsh-session-holders'
const HEARTBEAT_MS = 3000
const STALE_MS = 15000
const MAX_BODY = 65536
const MAX_LIMIT = 300
const COLLECT_CAP = 1000
const ALLOW_TERMINATE = process.env.DSH_SESSION_HOLDERS_ALLOW_TERMINATE !== '0'

/** 插件自身版本与仓库（用于「检查更新」与 Star 邀请）。 */
const PACKAGE = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const REPO = (() => {
  const url = typeof PACKAGE.repository === 'string' ? PACKAGE.repository : PACKAGE.repository?.url
  const hit = typeof url === 'string' ? /github\.com[/:]([^/]+)\/([^/.]+)/.exec(url) : null
  return hit === null ? null : `${hit[1]}/${hit[2]}`
})()

/** 数字段比较（1.2.10 > 1.2.9），非数字段按字符串比。 */
function compareVersion(left, right) {
  const a = String(left).replace(/^v/, '').split(/[.-]/)
  const b = String(right).replace(/^v/, '').split(/[.-]/)
  const len = Math.max(a.length, b.length)
  for (let index = 0; index < len; index += 1) {
    const x = a[index] ?? '0'
    const y = b[index] ?? '0'
    const nx = Number.parseInt(x, 10)
    const ny = Number.parseInt(y, 10)
    if (Number.isFinite(nx) && Number.isFinite(ny)) {
      if (nx !== ny) return nx > ny ? 1 : -1
      continue
    }
    if (x !== y) return x > y ? 1 : -1
  }
  return 0
}

/** 直连 HTTPS JSON（不走宿主全局 fetch 的代理 dispatcher，避免 SOCKS 不可用）。 */
function httpsGetJson(url, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const req = httpsRequest(
      url,
      {
        headers: {
          'User-Agent': 'dsh-session-holders',
          Accept: 'application/vnd.github+json',
          'Accept-Encoding': 'identity',
        },
      },
      (response) => {
        const chunks = []
        response.on('data', (chunk) => chunks.push(chunk))
        response.on('end', () => {
          const body = Buffer.concat(chunks).toString('utf8')
          if (response.statusCode !== 200) {
            reject(Object.assign(new Error(`HTTP ${response.statusCode}`), { status: response.statusCode }))
            return
          }
          try {
            resolve(JSON.parse(body))
          } catch (error) {
            reject(error)
          }
        })
        response.on('error', reject)
      },
    )
    req.setTimeout(timeoutMs, () => req.destroy(new Error(`timeout after ${timeoutMs}ms`)))
    req.on('error', reject)
    req.end()
  })
}

/** 查询 GitHub 最新版本（release → tag 回退），失败也返回仓库地址。 */
async function checkUpdate() {
  const current = String(PACKAGE.version ?? '0.0.0')
  const repoUrl = REPO === null ? null : `https://github.com/${REPO}`
  if (REPO === null) return { ok: false, current, repo: null, url: null, error: 'package.json 未配置 repository' }

  try {
    const data = await httpsGetJson(`https://api.github.com/repos/${REPO}/releases/latest`)
    const latest = String(data.tag_name ?? '').replace(/^v/, '')
    return {
      ok: true,
      current,
      latest: latest === '' ? null : latest,
      hasUpdate: latest !== '' && compareVersion(latest, current) > 0,
      repo: REPO,
      url: typeof data.html_url === 'string' ? data.html_url : repoUrl,
      checkedAt: Date.now(),
      source: 'release',
    }
  } catch (releaseError) {
    try {
      const list = await httpsGetJson(`https://api.github.com/repos/${REPO}/tags?per_page=1`)
      const name = Array.isArray(list) && list.length > 0 ? String(list[0].name ?? '') : ''
      const latest = name.replace(/^v/, '')
      return {
        ok: true,
        current,
        latest: latest === '' ? null : latest,
        hasUpdate: latest !== '' && compareVersion(latest, current) > 0,
        repo: REPO,
        url: repoUrl,
        checkedAt: Date.now(),
        source: 'tag',
      }
    } catch (tagError) {
      return {
        ok: false,
        current,
        repo: REPO,
        url: repoUrl,
        error: `GitHub API 不可达：${String(tagError?.message ?? tagError)}（release: ${String(releaseError?.message ?? releaseError)}）`,
      }
    }
  }
}

/** 从 argv 推断当前 profile（`--profile x` 或 `...\profiles\x\...`）。 */
function detectProfile() {
  const argv = process.argv.slice(1)
  const flag = argv.indexOf('--profile')
  if (flag >= 0 && argv[flag + 1] !== undefined) return argv[flag + 1]
  for (const arg of argv) {
    const hit = /[\\/]profiles[\\/]([^\\/]+)/.exec(arg)
    if (hit !== null) return hit[1]
  }
  return null
}

/** PID 是否存活；EPERM 表示存在但无查询权限，按存活处理。 */
function isAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error !== null && typeof error === 'object' && error.code === 'EPERM'
  }
}

/** 读取登记目录；损坏/半写的文件直接跳过。 */
function readEndpoints(dir) {
  const out = []
  let names = []
  try {
    names = readdirSync(dir)
  } catch {
    return out
  }
  for (const file of names) {
    if (!file.endsWith('.json')) continue
    try {
      const entry = JSON.parse(readFileSync(path.join(dir, file), 'utf8'))
      if (entry !== null && typeof entry === 'object' && Number.isInteger(entry.pid)) out.push(entry)
    } catch {
      /* 跳过损坏登记 */
    }
  }
  return out
}

/** 结束一个进程：Windows 走 taskkill，其它平台先 SIGTERM。 */
function terminate(pid) {
  return new Promise((resolve, reject) => {
    if (process.platform === 'win32') {
      execFile('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, (error) => {
        if (error) reject(error)
        else resolve()
      })
      return
    }
    try {
      process.kill(pid, 'SIGTERM')
      resolve()
    } catch (error) {
      reject(error)
    }
  })
}

/** 扫描本机可能存在的 DSH 进程（仅用于提示「未登记端」，不参与持有判定）。 */
function scanProcesses() {
  return new Promise((resolve) => {
    const finish = (value) => resolve(value)
    try {
      if (process.platform === 'win32') {
        const script =
          "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -ne $null -and $_.CommandLine -notmatch 'Get-CimInstance|--type=|runner\\.js' -and ($_.CommandLine -match 'apps[\\\\/]cli[\\\\/]lib[\\\\/]bin\\.js|dsh-launcher|dsh-desktop-host') } | Select-Object ProcessId,Name,CommandLine,ParentProcessId | ConvertTo-Json -Compress"
        execFile(
          'powershell',
          ['-NoProfile', '-NonInteractive', '-Command', script],
          { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 },
          (error, stdout) => {
            if (error) {
              finish({ ok: false, error: `扫描失败：${String(error.message ?? error)}`, processes: [] })
              return
            }
            let parsed = []
            try {
              const value = JSON.parse(stdout)
              parsed = Array.isArray(value) ? value : [value]
            } catch {
              parsed = []
            }
            finish({ ok: true, processes: parsed })
          },
        )
        return
      }
      execFile('ps', ['-eo', 'pid=,comm=,args='], { timeout: 8000 }, (error, stdout) => {
        if (error) {
          finish({ ok: false, error: `扫描失败：${String(error.message ?? error)}`, processes: [] })
          return
        }
        const processes = []
        for (const line of String(stdout).split('\n')) {
          if (!/dsh/i.test(line)) continue
          const match = /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(line)
          if (match === null) continue
          processes.push({ ProcessId: Number(match[1]), Name: match[2], CommandLine: match[3] })
        }
        finish({ ok: true, processes })
      })
    } catch (error) {
      finish({ ok: false, error: String(error?.message ?? error), processes: [] })
    }
  })
}

/** 从命令行推断 profile 名。 */
function guessProfile(command) {
  if (typeof command !== 'string') return null
  const flag = /--profile\s+([^\s"']+)/.exec(command)
  if (flag !== null) return flag[1]
  const pathHit = /[\\/]profiles[\\/]([^\\/\s"']+)/.exec(command)
  return pathHit === null ? null : pathHit[1]
}

/** 给可能挂起的会话操作加超时，避免 HTTP 请求永远不回。 */
function withTimeout(promise, ms, label) {
  let timer
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} 超时（${ms}ms）`)), ms)
    if (typeof timer.unref === 'function') timer.unref()
  })
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer))
}

function json(res, status, data) {
  const body = JSON.stringify(data)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  })
  res.end(body)
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => {
      data += chunk
      if (data.length > MAX_BODY) {
        reject(new Error('body too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

/** 会话全集：持久化快照 + 本端 live 会话（未物化的也要能看见）。 */
async function collectSessions(ctx) {
  const map = new Map()
  let live = []
  try {
    live = ctx.sessions.list()
  } catch {
    live = []
  }
  const liveById = new Map()
  for (const session of live) liveById.set(String(session.id), session)

  const sessionTitle = ctx.get('sessionTitle')
  const titleOf = (session) => {
    if (session === undefined || sessionTitle === undefined) return null
    try {
      const snapshot = sessionTitle.get(session)
      return typeof snapshot?.title === 'string' && snapshot.title.length > 0 ? snapshot.title : null
    } catch {
      return null
    }
  }

  try {
    const snapshots = await ctx.sessionPersistence.list()
    for (const snapshot of snapshots) {
      const id = String(snapshot.header.id)
      map.set(id, {
        id,
        title: titleOf(liveById.get(id)),
        cwd: snapshot.header.cwd ?? null,
        createdAt: snapshot.header.createdAt ?? null,
        eventCount: Number.isInteger(snapshot.eventCount) ? snapshot.eventCount : null,
        sizeBytes: Number.isInteger(snapshot.sizeBytes) ? snapshot.sizeBytes : null,
      })
    }
  } catch {
    /* 列表不可用时退化为只列本端 live 会话 */
  }
  for (const session of live) {
    const id = String(session.id)
    const existing = map.get(id)
    const brief = {
      title: titleOf(session),
      cwd: session.header?.cwd ?? null,
      createdAt: session.header?.createdAt ?? null,
    }
    if (existing === undefined) map.set(id, { id, eventCount: null, sizeBytes: null, ...brief })
    else map.set(id, { ...existing, ...brief })
  }
  return [...map.values()]
    .sort((a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0))
    .slice(0, COLLECT_CAP)
}

export function apply(ctx) {
  const instance = randomUUID()
  const startedAt = Date.now()
  const profile = detectProfile()

  try {
    mkdirSync(ENDPOINTS, { recursive: true })
  } catch {
    /* 目录不可写：面板退化为只读 */
  }

  const info = {
    pid: process.pid,
    instance,
    startedAt,
    profile,
    origin: null,
    port: null,
    home: HOME,
    platform: process.platform,
  }
  try {
    const origin = typeof ctx.webServer?.getOrigin === 'function' ? ctx.webServer.getOrigin() : null
    if (typeof origin === 'string' && origin.length > 0) {
      info.origin = origin
      try {
        info.port = Number(new URL(origin).port) || null
      } catch {
        /* origin 非标准 URL 时忽略端口 */
      }
    }
  } catch {
    /* getOrigin 缺失时忽略 */
  }

  const selfPath = path.join(ENDPOINTS, `${process.pid}-${instance}.json`)

  const snapshotSelf = () => {
    let sessions = []
    try {
      sessions = ctx.sessions.list().map((session) => ({
        id: String(session.id),
        cwd: session.header?.cwd ?? null,
        createdAt: session.header?.createdAt ?? null,
      }))
    } catch {
      sessions = []
    }
    return {
      ...info,
      heartbeatAt: Date.now(),
      argv: process.argv.join(' ').slice(0, 400),
      sessions,
    }
  }

  const beat = () => {
    try {
      writeFileSync(selfPath, JSON.stringify(snapshotSelf()))
    } catch {
      /* 心跳失败不影响已登记状态 */
    }
  }

  const purge = () => {
    let files = []
    try {
      files = readdirSync(ENDPOINTS)
    } catch {
      return
    }
    const now = Date.now()
    for (const file of files) {
      if (!file.endsWith('.json')) continue
      const full = path.join(ENDPOINTS, file)
      if (full === selfPath) continue
      let entry = null
      try {
        entry = JSON.parse(readFileSync(full, 'utf8'))
      } catch {
        entry = null
      }
      const stale =
        entry === null ||
        !Number.isInteger(entry.pid) ||
        !isAlive(entry.pid) ||
        now - Number(entry.heartbeatAt ?? 0) > STALE_MS * 4
      if (stale) {
        try {
          rmSync(full, { force: true })
        } catch {
          /* 并发删除失败忽略 */
        }
      }
    }
  }

  beat()
  const interval = setInterval(() => {
    beat()
    purge()
  }, HEARTBEAT_MS)
  if (typeof interval.unref === 'function') interval.unref()

  ctx.effect(
    () => () => {
      clearInterval(interval)
      try {
        rmSync(selfPath, { force: true })
      } catch {
        /* 退出清理失败忽略 */
      }
    },
    'dsh-session-holders: heartbeat',
  )

  /** 组装面板数据。 */
  const buildStatus = async (sessionId, onlyHeld, limit) => {
    const now = Date.now()
    const selfSnap = snapshotSelf()

    const endpoints = readEndpoints(ENDPOINTS).map((entry) => ({
      pid: entry.pid,
      profile: entry.profile ?? null,
      port: entry.port ?? null,
      origin: entry.origin ?? null,
      startedAt: entry.startedAt ?? null,
      heartbeatAt: entry.heartbeatAt ?? null,
      ageMs: entry.heartbeatAt ? now - Number(entry.heartbeatAt) : null,
      alive: isAlive(entry.pid),
      isSelf: entry.pid === process.pid && entry.instance === instance,
      sessions: Array.isArray(entry.sessions) ? entry.sessions : [],
    }))

    const selfEntry = endpoints.find((endpoint) => endpoint.isSelf)
    if (selfEntry !== undefined) {
      selfEntry.sessions = selfSnap.sessions
      selfEntry.heartbeatAt = selfSnap.heartbeatAt
      selfEntry.ageMs = 0
      selfEntry.alive = true
    } else {
      endpoints.push({
        pid: selfSnap.pid,
        profile: selfSnap.profile,
        port: selfSnap.port,
        origin: selfSnap.origin,
        startedAt: selfSnap.startedAt,
        heartbeatAt: selfSnap.heartbeatAt,
        ageMs: 0,
        alive: true,
        isSelf: true,
        sessions: selfSnap.sessions,
      })
    }

    const holders = new Map()
    for (const endpoint of endpoints) {
      if (!endpoint.alive) continue
      for (const session of endpoint.sessions) {
        if (session === null || typeof session !== 'object' || typeof session.id !== 'string') continue
        if (!holders.has(session.id)) holders.set(session.id, [])
        holders.get(session.id).push({
          pid: endpoint.pid,
          profile: endpoint.profile,
          port: endpoint.port,
          isSelf: endpoint.isSelf,
          heartbeatAt: endpoint.heartbeatAt,
        })
      }
    }

    const all = await collectSessions(ctx)
    const rows = []
    for (const session of all) {
      const hs = holders.get(session.id) ?? []
      if (onlyHeld && hs.length === 0) continue
      if (sessionId !== null && sessionId !== '' && session.id !== sessionId) continue
      rows.push({ ...session, holders: hs, held: hs.length > 0 })
    }
    if (sessionId !== null && sessionId !== '' && !rows.some((row) => row.id === sessionId)) {
      const live = selfSnap.sessions.find((session) => session.id === sessionId)
      if (live !== undefined) {
        rows.push({
          ...live,
          eventCount: null,
          sizeBytes: null,
          holders: holders.get(sessionId) ?? [],
          held: holders.has(sessionId),
        })
      }
    }

    return {
      ok: true,
      now,
      allowTerminate: ALLOW_TERMINATE,
      self: {
        pid: selfSnap.pid,
        instance,
        profile,
        port: info.port,
        origin: info.origin,
        startedAt,
        heartbeatAt: selfSnap.heartbeatAt,
      },
      endpoints,
      sessions: rows.slice(0, Math.min(MAX_LIMIT, Math.max(1, limit))),
      heldCount: rows.filter((row) => row.held).length,
      total: all.length,
    }
  }

  const release = async (payload) => {
    const sessionId = String(payload?.sessionId ?? '')
    const pid = payload?.pid === undefined || payload?.pid === null ? process.pid : Number(payload.pid)
    if (sessionId === '') return { ok: false, error: 'sessionId required' }
    if (!Number.isInteger(pid)) return { ok: false, error: 'pid required' }

    if (pid === process.pid) {
      let live = false
      try {
        live = ctx.sessions.list().some((session) => String(session.id) === sessionId)
      } catch {
        live = false
      }
      if (!live) return { ok: false, error: '本端未持有该对话（刷新后重试）' }
      // 实测（0.2.2-rc.5）：归档不释放写句柄，agent 在进程内继续持有该会话的锁。
      // 同进程内没有公开的 detach 接口，唯一的真释放是本端进程退出。
      if (payload?.restartSelf === true) {
        setTimeout(() => {
          terminate(process.pid).catch(() => {
            try {
              process.exit(0)
            } catch {
              /* ignore */
            }
          })
        }, 300)
        return { ok: true, action: 'restarting', sessionId, pid }
      }
      return {
        ok: false,
        needsRestart: true,
        action: 'restart-required',
        error: '同进程内无法单独释放已打开对话的写锁（agent 持有）；用「重启释放」结束本端进程，或结束其它占用端。',
      }
    }

    if (!ALLOW_TERMINATE) return { ok: false, error: '结束其他端已被 DSH_SESSION_HOLDERS_ALLOW_TERMINATE=0 禁用' }
    if (!isAlive(pid)) return { ok: false, error: '目标进程已退出' }
    try {
      await terminate(pid)
      return { ok: true, action: 'terminated', pid }
    } catch (error) {
      return { ok: false, error: `结束进程失败：${String(error?.message ?? error)}` }
    }
  }

  const dispose = ctx.webServer.register({
    kind: 'prefix',
    path: ROUTE,
    handler: async (req, res) => {
      try {
        const url = new URL(req.url ?? '/', 'http://127.0.0.1')
        const route = url.pathname.slice(ROUTE.length)

        if (req.method === 'GET' && (route === '/status' || route === '/ping')) {
          const sessionId = url.searchParams.get('sessionId')
          const onlyHeld = url.searchParams.get('heldOnly') === '1'
          const limit = Number(url.searchParams.get('limit') ?? '80') || 80
          const status = await buildStatus(sessionId, onlyHeld, limit)
          json(res, 200, { ...status, version: PACKAGE.version, repo: REPO, repoUrl: REPO === null ? null : `https://github.com/${REPO}` })
          return
        }

        if (req.method === 'GET' && route === '/update') {
          json(res, 200, await checkUpdate())
          return
        }

        if (req.method === 'GET' && route === '/debug/agent') {
          const sessionId = url.searchParams.get('sessionId') ?? ''
          const agents = ctx.get('agents')
          const agent = agents === undefined ? undefined : agents.get(sessionId)
          if (agent === undefined) {
            json(res, 200, { ok: false, error: 'no live agent', sessionId })
            return
          }
          const own = Reflect.ownKeys(agent).map(String)
          let protoKeys = []
          try {
            const proto = Object.getPrototypeOf(agent)
            protoKeys = proto === null ? [] : Reflect.ownKeys(proto).map(String)
          } catch {
            protoKeys = []
          }
          let ctxKeys = []
          let ctxDispose = 'none'
          try {
            if (agent.ctx !== undefined && agent.ctx !== null) {
              ctxKeys = Reflect.ownKeys(agent.ctx).map(String).slice(0, 100)
              ctxDispose = typeof agent.ctx.dispose
            }
          } catch {
            /* ignore */
          }
          json(res, 200, {
            ok: true,
            sessionId,
            own,
            protoKeys,
            ctxKeys,
            hasDispose: typeof agent.dispose,
            hasStop: typeof agent.stop,
            hasCtx: agent.ctx !== undefined,
            ctxDispose,
          })
          return
        }

        if (req.method === 'POST' && route === '/scan') {
          const registered = new Set(readEndpoints(ENDPOINTS).map((entry) => entry.pid))
          const result = await scanProcesses()
          const processes = (result.processes ?? [])
            .filter((item) => {
              const pid = Number(item.ProcessId)
              return Number.isInteger(pid) && pid !== process.pid && !registered.has(pid)
            })
            .map((item) => ({
              pid: Number(item.ProcessId),
              parentPid: Number.isInteger(Number(item.ParentProcessId)) ? Number(item.ParentProcessId) : null,
              name: typeof item.Name === 'string' ? item.Name : null,
              profile: guessProfile(item.CommandLine),
              command: typeof item.CommandLine === 'string' ? item.CommandLine.slice(0, 300) : null,
            }))
          json(res, 200, { ok: result.ok, error: result.error ?? null, processes })
          return
        }

        if (req.method === 'POST' && route === '/release') {
          const origin = req.headers.origin
          if (typeof origin === 'string' && info.origin !== null) {
            let sameHost = false
            try {
              sameHost = new URL(origin).host === new URL(info.origin).host
            } catch {
              sameHost = false
            }
            if (!sameHost) {
              json(res, 403, { ok: false, error: 'cross-origin release is refused' })
              return
            }
          }
          let payload = null
          try {
            payload = JSON.parse(await readBody(req))
          } catch {
            payload = null
          }
          json(res, 200, await release(payload))
          return
        }

        json(res, 404, { ok: false, error: `unknown route: ${route}` })
      } catch (error) {
        json(res, 500, { ok: false, error: String(error?.message ?? error) })
      }
    },
  })

  ctx.effect(() => dispose, 'dsh-session-holders: routes')

  if (typeof ctx.logger?.info === 'function') {
    ctx.logger.info(`[session-holders] ready pid=${process.pid} profile=${String(profile)} port=${String(info.port)}`)
  }
}