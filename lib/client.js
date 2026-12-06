/**
 * dsh-session-holders · 多端 PID 会话持有面板（Client 半部）
 *
 * 自渲染 client bundle：不写死颜色，只用 DSH theme token；
 * 结构 = 一个 Settings 页（完整表格）+ 输入框上方一条紧凑提示。
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-holders',
  factory: function (require) {
    var module = { exports: {} }
    var exports = module.exports
    var React = require('react')
    var h = React.createElement
    var API = '/api/dsh-session-holders'

    var S = {
      wrap: { display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 880 },
      card: {
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-3)',
        borderRadius: 10,
        padding: '10px 12px',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
      h2: { fontSize: 13, fontWeight: 600, color: 'var(--dsw-alias-label-primary)', margin: 0 },
      note: { fontSize: 12, color: 'var(--dsw-alias-label-secondary)', opacity: 0.9, margin: 0, lineHeight: 1.6 },
      table: { width: '100%', borderCollapse: 'collapse', fontSize: 12 },
      th: {
        textAlign: 'left',
        color: 'var(--dsw-alias-label-tertiary)',
        fontWeight: 500,
        padding: '4px 6px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        whiteSpace: 'nowrap',
      },
      td: {
        padding: '5px 6px',
        borderBottom: '1px solid var(--dsw-alias-border-l1)',
        color: 'var(--dsw-alias-label-primary)',
        verticalAlign: 'top',
        overflowWrap: 'anywhere',
      },
      btn: {
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-primary)',
        border: '1px solid var(--dsw-alias-border-l1)',
        borderRadius: 8,
        padding: '3px 9px',
        fontSize: 12,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      btnDanger: {
        background: 'rgba(217, 72, 72, 0.12)',
        color: 'var(--dsw-alias-label-primary)',
        border: '1px solid rgba(217, 72, 72, 0.4)',
        borderRadius: 8,
        padding: '3px 9px',
        fontSize: 12,
        cursor: 'pointer',
        whiteSpace: 'nowrap',
      },
      chip: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 7px',
        borderRadius: 999,
        fontSize: 11,
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'var(--dsw-alias-bg-layer-2)',
        color: 'var(--dsw-alias-label-secondary)',
      },
      chipSelf: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: 4,
        padding: '1px 7px',
        borderRadius: 999,
        fontSize: 11,
        border: '1px solid rgba(77, 166, 255, 0.4)',
        background: 'rgba(77, 166, 255, 0.12)',
        color: 'var(--dsw-alias-label-primary)',
      },
      mono: { fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace', fontSize: 11 },
      row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
    }

    function fmtTime(ts) {
      if (ts === null || ts === undefined || Number.isNaN(Number(ts))) return '—'
      var date = new Date(Number(ts))
      if (Number.isNaN(date.getTime())) return '—'
      var pad = function (n) {
        return n < 10 ? '0' + n : String(n)
      }
      return (
        pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' +
        pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds())
      )
    }

    function shortId(id) {
      var text = String(id || '')
      return text.length > 18 ? text.slice(0, 8) + '…' + text.slice(-6) : text
    }

    function loadStatus(sessionId, onlyHeld) {
      var query = []
      if (sessionId) query.push('sessionId=' + encodeURIComponent(sessionId))
      if (onlyHeld) query.push('heldOnly=1')
      return fetch(API + '/status' + (query.length > 0 ? '?' + query.join('&') : ''), {
        headers: { 'Cache-Control': 'no-store' },
      }).then(function (response) {
        return response.json()
      })
    }

    function useStatus(sessionId, onlyHeld, enabled) {
      var state = React.useState({ data: null, error: null })
      var data = state[0]
      var set = state[1]

      React.useEffect(
        function () {
          if (!enabled) return undefined
          var cancelled = false
          var tick = function () {
            loadStatus(sessionId, onlyHeld)
              .then(function (next) {
                if (!cancelled) set({ data: next, error: next && next.ok === false ? next.error : null })
              })
              .catch(function (error) {
                if (!cancelled) set({ data: null, error: String((error && error.message) || error) })
              })
          }
          tick()
          var timer = setInterval(tick, 4000)
          return function () {
            cancelled = true
            clearInterval(timer)
          }
        },
        [sessionId, onlyHeld, enabled],
      )

      return data
    }

    function doRelease(sessionId, pid, isSelf, refresh) {
      if (isSelf) {
        if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
          if (!window.confirm('释放本端对话需要结束 DSH 进程（宿主限制：同进程内无法单独释放写锁）。\n\nDSH 会退出，需要你重新启动它。继续？')) return
          if (!window.confirm('再次确认：当前对话会中断。确定结束本端进程？')) return
        }
        fetch(API + '/release', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId: sessionId, pid: pid, restartSelf: true }),
        })
          .then(function (response) { return response.json() })
          .then(function (result) {
            if (result && result.ok === false) window.alert('释放失败：' + result.error)
          })
          .catch(function (error) { window.alert('请求失败：' + String((error && error.message) || error)) })
        return
      }
      var message = '结束 PID ' + pid + ' 的进程？\n\n该端所有进行中的对话都会中断，锁随进程退出释放（这是真正的一键释放）。'
      if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(message)) return
      fetch(API + '/release', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sessionId: sessionId, pid: pid }),
      })
        .then(function (response) {
          return response.json()
        })
        .then(function (result) {
          if (result && result.ok === false) window.alert('操作失败：' + result.error)
          if (typeof refresh === 'function') refresh()
        })
        .catch(function (error) {
          window.alert('请求失败：' + String((error && error.message) || error))
        })
    }

    function EndpointTable(props) {
      var endpoints = props.endpoints || []
      return h(
        'table',
        { style: S.table },
        h('thead', null, h('tr', null,
          h('th', { style: S.th }, 'PID'),
          h('th', { style: S.th }, '模式 / profile'),
          h('th', { style: S.th }, '端口'),
          h('th', { style: S.th }, '启动'),
          h('th', { style: S.th }, '心跳'),
          h('th', { style: S.th }, '持有会话'),
          h('th', { style: S.th }, '操作'),
        )),
        h('tbody', null, endpoints.map(function (endpoint) {
          var isSelf = endpoint.isSelf === true
          var count = (endpoint.sessions || []).length
          return h('tr', { key: String(endpoint.pid) + ':' + String(endpoint.startedAt) },
            h('td', { style: S.td }, h('span', { style: S.mono }, String(endpoint.pid)),
              isSelf ? h('span', { style: Object.assign({}, S.chipSelf, { marginLeft: 6 }), }, '本端') : null,
              endpoint.alive === false ? h('span', { style: Object.assign({}, S.chip, { marginLeft: 6, color: 'var(--dsw-alias-state-error-primary)' }) }, '已退出') : null),
            h('td', { style: S.td }, endpoint.profile ? String(endpoint.profile) : '—'),
            h('td', { style: S.td }, endpoint.port ? String(endpoint.port) : '—'),
            h('td', { style: S.td }, fmtTime(endpoint.startedAt)),
            h('td', { style: S.td }, endpoint.alive === false ? '—' : fmtTime(endpoint.heartbeatAt)),
            h('td', { style: S.td }, String(count)),
            h('td', { style: S.td }, isSelf
              ? h('span', { style: S.note }, '本端')
              : h('button', {
                  style: S.btnDanger,
                  disabled: props.allowTerminate === false || endpoint.alive === false,
                  onClick: function () { props.onTerminate(endpoint.pid) },
                  title: '结束该端进程，释放它持有的全部锁',
                }, '结束进程')),
          )
        })),
      )
    }

    function SessionTable(props) {
      var sessions = props.sessions || []
      if (sessions.length === 0) {
        return h('p', { style: S.note }, props.onlyHeld ? '当前没有被任何端持有的会话。' : '没有读到会话记录。')
      }
      return h(
        'table',
        { style: S.table },
        h('thead', null, h('tr', null,
          h('th', { style: S.th }, '对话名'),
          h('th', { style: S.th }, '工作目录'),
          h('th', { style: S.th }, '创建'),
          h('th', { style: S.th }, '事件 / 大小'),
          h('th', { style: S.th }, '持有端'),
          h('th', { style: S.th }, '操作'),
        )),
        h('tbody', null, sessions.map(function (session) {
          var holders = session.holders || []
          var selfHolder = holders.filter(function (holder) { return holder.isSelf === true })[0]
          var others = holders.filter(function (holder) { return holder.isSelf !== true })
          return h('tr', { key: session.id },
            h('td', { style: S.td },
              h('div', { style: { fontWeight: 600, color: 'var(--dsw-alias-label-primary)' } },
                session.title ? String(session.title) : '（未命名对话）'),
              h('div', { style: Object.assign({}, S.mono, { color: 'var(--dsw-alias-label-tertiary)', marginTop: 2 }) }, shortId(session.id)),
              session.held ? h('span', { style: Object.assign({}, S.chipSelf, { marginTop: 4, marginLeft: 0 }) }, '持有中') : null),
            h('td', { style: S.td }, session.cwd ? String(session.cwd) : '—'),
            h('td', { style: S.td }, fmtTime(session.createdAt)),
            h('td', { style: S.td }, String(session.eventCount === null || session.eventCount === undefined ? '—' : session.eventCount)
              + ' / ' + (session.sizeBytes ? Math.round(Number(session.sizeBytes) / 1024) + 'K' : '—')),
            h('td', { style: S.td }, holders.length === 0
              ? h('span', { style: S.note }, '未持有')
              : h('span', { style: S.row }, holders.map(function (holder) {
                  return h('span', {
                    key: String(holder.pid) + ':' + String(holder.isSelf),
                    style: holder.isSelf ? S.chipSelf : S.chip,
                  }, (holder.isSelf ? '本端 ' : '') + 'PID ' + String(holder.pid) + (holder.port ? ' · :' + String(holder.port) : ''))
                }))),
            h('td', { style: S.td },
              h('span', { style: S.row },
                selfHolder || props.selfHeldIds && props.selfHeldIds[session.id]
                  ? h('button', {
                      style: S.btnDanger,
                      onClick: function () { props.onRelease(session.id, props.selfPid, true) },
                      title: '结束本端进程以释放写锁（DSH 会退出，需重新启动）',
                    }, '重启释放')
                  : h('button', {
                      style: Object.assign({}, S.btn, { opacity: 0.45, cursor: 'not-allowed' }),
                      disabled: true,
                      title: '本端未持有该对话',
                    }, '释放'),
                others.map(function (holder) {
                  return h('button', {
                    key: String(holder.pid) + ':btn',
                    style: S.btnDanger,
                    disabled: props.allowTerminate === false,
                    onClick: function () { props.onRelease(session.id, holder.pid, false) },
                    title: '结束持有该对话的端进程',
                  }, '结束 PID ' + String(holder.pid))
                }))),
          )
        })),
      )
    }

    function UnregisteredCard(props) {
      var processes = props.processes
      return h('div', { style: S.card },
        h('div', { style: S.row },
          h('span', { style: S.h2 }, '未登记的端'),
          h('span', { style: S.note }, '只有装了本插件的端会登记；下面是扫描到的其它 DSH 进程'),
          h('button', {
            style: Object.assign({}, S.btn, { marginLeft: 'auto' }),
            disabled: props.loading,
            onClick: props.onScan,
          }, props.loading ? '扫描中…' : '扫描本机进程')),
        props.error ? h('p', { style: Object.assign({}, S.note, { color: 'var(--dsw-alias-state-error-primary)' }) }, '✗ ' + String(props.error)) : null,
        processes === null
          ? h('p', { style: S.note }, '点「扫描本机进程」列出手动结束的候选（持有关系未知）。')
          : processes.length === 0
            ? h('p', { style: S.note }, '没有发现未登记的 DSH 进程。')
            : h('table', { style: S.table },
                h('thead', null, h('tr', null,
                  h('th', { style: S.th }, 'PID'),
                  h('th', { style: S.th }, '进程'),
                  h('th', { style: S.th }, 'profile'),
                  h('th', { style: S.th }, '命令行'),
                  h('th', { style: S.th }, '操作'),
                )),
                h('tbody', null, processes.map(function (item) {
                  return h('tr', { key: String(item.pid) },
                    h('td', { style: S.td }, h('span', { style: S.mono }, String(item.pid))),
                    h('td', { style: S.td }, String(item.name || '—')),
                    h('td', { style: S.td }, String(item.profile || '—')),
                    h('td', { style: S.td }, h('span', { style: Object.assign({}, S.mono, { opacity: 0.8 }) }, String(item.command || '—'))),
                    h('td', { style: S.td }, h('button', {
                      style: S.btnDanger,
                      disabled: props.allowTerminate === false,
                      onClick: function () { props.onTerminate(item.pid) },
                    }, '结束进程')),
                  )
                })),
              ),
      )
    }

    var heldCache = { ids: {}, at: 0, pending: null, selfPid: null }

    function loadHeld() {
      var now = Date.now()
      if (now - heldCache.at < 8000) return Promise.resolve(heldCache.ids)
      if (heldCache.pending !== null) return heldCache.pending
      heldCache.pending = fetch(API + '/status?heldOnly=1&limit=300')
        .then(function (response) { return response.json() })
        .then(function (data) {
          var ids = {}
          var rows = data && Array.isArray(data.sessions) ? data.sessions : []
          rows.forEach(function (session) {
            var holders = session.holders || []
            var selfHere = holders.some(function (holder) { return holder.isSelf === true })
            if (selfHere) ids[session.id] = true
          })
          heldCache.ids = ids
          heldCache.selfPid = data && data.self ? data.self.pid : null
          heldCache.at = Date.now()
          heldCache.pending = null
          return ids
        })
        .catch(function () {
          heldCache.pending = null
          heldCache.at = Date.now()
          return {}
        })
      return heldCache.pending
    }

    /** 侧栏每个对话行的「释放」按钮：只在本端持有该对话时出现。 */
    function RowRelease(props) {
      var tick = React.useState(0)
      var bump = tick[1]
      React.useEffect(
        function () {
          var alive = true
          loadHeld().then(function () {
            if (alive) bump(function (value) { return value + 1 })
          })
          return function () { alive = false }
        },
        [props.sessionId],
      )
      if (heldCache.ids[props.sessionId] !== true) return null
      return h('button', {
        style: {
          background: 'transparent',
          border: 0,
          padding: '0 4px',
          cursor: 'pointer',
          fontSize: 13,
          lineHeight: '18px',
          color: 'var(--dsw-alias-label-secondary)',
        },
        title: '结束本端进程以释放「' + String(props.displayTitle || shortId(props.sessionId)) + '」的写锁（DSH 需重启）',
        onClick: function (event) {
          if (event && typeof event.stopPropagation === 'function') event.stopPropagation()
          if (typeof window !== 'undefined' && typeof window.confirm === 'function') {
            if (!window.confirm('释放本端对该对话的持有需要结束 DSH 进程（宿主限制）。\n\n继续会退出 DSH，需你重新启动。')) return
            if (!window.confirm('再次确认：结束本端进程？')) return
          }
          fetch(API + '/release', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sessionId: props.sessionId, restartSelf: true }),
          })
            .then(function (response) { return response.json() })
            .then(function (result) {
              if (result && result.ok === false) window.alert('释放失败：' + result.error)
            })
            .catch(function (error) { window.alert('请求失败：' + String((error && error.message) || error)) })
        },
      }, '🔓')
    }

    function AboutCard(props) {
      var state = React.useState({ loading: false, result: null })
      var update = state[0]
      var setUpdate = state[1]
      var repoUrl = props.repoUrl || null

      var check = function () {
        setUpdate({ loading: true, result: null })
        fetch(API + '/update')
          .then(function (response) { return response.json() })
          .then(function (result) { setUpdate({ loading: false, result: result }) })
          .catch(function (error) { setUpdate({ loading: false, result: { ok: false, error: String((error && error.message) || error) } }) })
      }

      var banner = null
      if (update.result) {
        if (update.result.ok === false) {
          banner = h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } },
            '检查失败：' + String(update.result.error || '未知错误'))
        } else if (update.result.hasUpdate) {
          banner = h('span', { style: { fontSize: 11, color: '#4da6ff' } },
            '有新版本 v' + String(update.result.latest) + '（当前 v' + String(update.result.current) + '）')
        } else {
          banner = h('span', { style: { fontSize: 11, color: 'var(--dsw-alias-label-tertiary)' } },
            '已是最新（v' + String(update.result.current) + '）')
        }
      }

      return h('div', { style: Object.assign({}, S.card, { gap: 6 }) },
        h('div', { style: S.row },
          h('span', { style: S.h2 }, 'dsh-session-holders'),
          h('span', { style: S.note }, 'v' + String(props.version || '—')),
          h('span', { style: S.note }, '作者：最中幻想 · 微信 andyloveanny')),
        h('div', { style: S.row },
          h('button', {
            style: Object.assign({}, S.btn, { background: 'rgba(77,166,255,0.12)', border: '1px solid rgba(77,166,255,0.4)' }),
            disabled: repoUrl === null,
            onClick: function () { if (repoUrl) window.open(repoUrl, '_blank', 'noopener') },
            title: repoUrl ? '打开仓库并点 Star 支持作者' : '仓库地址未知',
          }, '⭐ 去 GitHub 给个 Star'),
          h('button', {
            style: S.btn,
            disabled: update.loading || repoUrl === null,
            onClick: check,
            title: '对比 GitHub 最新 release / tag 与本地版本',
          }, update.loading ? '检查中…' : '检查更新'),
          repoUrl ? h('a', {
            style: Object.assign({}, S.note, { color: 'var(--dsw-alias-label-secondary)' }),
            href: repoUrl,
            target: '_blank',
            rel: 'noopener noreferrer',
          }, repoUrl) : null,
          banner),
        h('p', { style: S.note }, '更新方式：下载新版本后替换插件目录，重启 DSH 即可（本面板不自动安装依赖）。'),
      )
    }

    function Panel() {
      var flag = React.useState(false)
      var onlyHeld = flag[0]
      var setOnlyHeld = flag[1]
      var status = useStatus(null, onlyHeld, true)
      var refreshKey = React.useState(0)
      var setRefreshKey = refreshKey[1]
      var refresh = React.useCallback(function () {
        setRefreshKey(function (value) { return value + 1 })
      }, [])

      var scanState = React.useState({ loading: false, processes: null, error: null })
      var scan = scanState[0]
      var setScan = scanState[1]
      var runScan = React.useCallback(function () {
        setScan(function (prev) { return Object.assign({}, prev, { loading: true }) })
        fetch(API + '/scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })
          .then(function (response) { return response.json() })
          .then(function (result) {
            setScan({
              loading: false,
              processes: Array.isArray(result.processes) ? result.processes : [],
              error: result.ok === false ? String(result.error || '扫描失败') : null,
            })
          })
          .catch(function (error) {
            setScan({ loading: false, processes: [], error: String((error && error.message) || error) })
          })
      }, [])

      var data = status.data
      var self = data && data.self ? data.self : null
      var endpoints = data && Array.isArray(data.endpoints) ? data.endpoints : []
      var sessions = data && Array.isArray(data.sessions) ? data.sessions : []
      var allowTerminate = data && data.allowTerminate !== false
      var selfEndpoint = endpoints.filter(function (endpoint) { return endpoint.isSelf === true })[0]
      var selfHeldIds = {}
      if (selfEndpoint && Array.isArray(selfEndpoint.sessions)) {
        selfEndpoint.sessions.forEach(function (item) { if (item && item.id) selfHeldIds[item.id] = true })
      }

      return h('div', { style: S.wrap, 'data-session-holders-panel': true },
        h(AboutCard, { version: data ? data.version : null, repoUrl: data ? data.repoUrl : null }),
        h('p', { style: S.h2 }, '多端 PID · 会话持有'),
        h('p', { style: S.note },
          '列出本机正在运行、且装了这个插件的 DSH 进程（端），以及每个端当前持有的对话。',
          '「释放」= 归档本端会话并在 agent 卸载后释放写锁；「结束 PID」= 结束那个端的进程，锁随进程退出释放。'),
        self
          ? h('p', { style: Object.assign({}, S.note, { margin: 0 }) },
              '本端：PID ' + String(self.pid) + ' · profile ' + String(self.profile || '—') +
              ' · 端口 ' + String(self.port || '—') + ' · 心跳 ' + fmtTime(self.heartbeatAt))
          : null,
        status.error ? h('p', { style: Object.assign({}, S.note, { color: 'var(--dsw-alias-state-error-primary)' }) }, '✗ ' + String(status.error)) : null,
        h('div', { style: S.card },
          h('div', { style: S.row },
            h('span', { style: S.h2 }, '端（进程）'),
            h('span', { style: S.note }, endpoints.length + ' 个'),
            h('button', { style: Object.assign({}, S.btn, { marginLeft: 'auto' }), onClick: refresh }, '刷新')),
          h(EndpointTable, {
            endpoints: endpoints,
            allowTerminate: allowTerminate,
            onTerminate: function (pid) {
              var endpoint = endpoints.filter(function (item) { return item.pid === pid })[0]
              var target = endpoint && endpoint.sessions && endpoint.sessions[0]
              if (target) doRelease(target.id, pid, false, refresh)
              else window.alert('该端没有登记中的会话；直接结束进程请在任务管理器处理。')
            },
          })),
        h('div', { style: S.card },
          h('div', { style: S.row },
            h('span', { style: S.h2 }, '对话（会话）'),
            h('span', { style: S.note }, data ? String(data.heldCount) + ' 个被持有 / 共 ' + String(data.total) + ' 个' : '加载中…'),
            h('label', { style: Object.assign({}, S.note, { marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }) },
              h('input', {
                type: 'checkbox',
                checked: onlyHeld,
                onChange: function (event) { setOnlyHeld(event.target.checked) },
              }),
              '只看被持有')),
          h(SessionTable, {
            sessions: sessions,
            onlyHeld: onlyHeld,
            allowTerminate: allowTerminate,
            selfPid: self ? self.pid : null,
            selfHeldIds: selfHeldIds,
            onRelease: function (sessionId, pid, isSelf) { doRelease(sessionId, pid, isSelf, refresh) },
          })),
        h(UnregisteredCard, {
          processes: scan.processes,
          loading: scan.loading,
          error: scan.error,
          allowTerminate: allowTerminate,
          onScan: runScan,
          onTerminate: function (pid) {
            var message = '结束 PID ' + pid + ' 的进程？\n\n该端所有进行中的对话都会中断，锁随进程退出释放。'
            if (typeof window !== 'undefined' && typeof window.confirm === 'function' && !window.confirm(message)) return
            fetch(API + '/release', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ sessionId: '__unregistered__', pid: pid }),
            })
              .then(function (response) { return response.json() })
              .then(function (result) {
                if (result && result.ok === false) window.alert('操作失败：' + result.error)
                runScan()
              })
              .catch(function (error) { window.alert('请求失败：' + String((error && error.message) || error)) })
          },
        }),
        h('p', { style: S.note },
          '限制：只有加载了本插件的端会登记；未装插件的 DSH 进程即使持有会话也不会出现在上表。',
          '登记目录：$DSH_HOME/dsh-session-holders/endpoints/。'),
      )
    }

    function Dock(props) {
      var sessionId = (props && (props.sessionId || (props.session && props.session.id))) || null
      var status = useStatus(sessionId, false, Boolean(sessionId))
      var data = status.data
      if (!sessionId || !data || data.ok === false) return null
      var rows = Array.isArray(data.sessions) ? data.sessions : []
      var session = null
      for (var index = 0; index < rows.length; index += 1) {
        if (rows[index].id === sessionId) { session = rows[index]; break }
      }
      if (session === null || !session.held) return null
      var holders = session.holders || []
      var others = holders.filter(function (holder) { return !holder.isSelf })
      return h('div', { style: Object.assign({}, S.row, { padding: '2px 0', fontSize: 11 }) },
        h('span', { style: others.length > 0 ? S.chipSelf : S.chip, 'data-session-holders-dock': true },
          '持有端：' + holders.map(function (holder) {
            return (holder.isSelf ? '本端' : 'PID ' + String(holder.pid)) + (holder.port ? '(:' + String(holder.port) + ')' : '')
          }).join(' · ')),
        others.length > 0
          ? h('span', { style: S.note }, '同一对话被多个端持有，编辑可能互相覆盖')
          : null)
    }

    function apply(ctx) {
      var slots = ctx.get('slots')
      if (!slots) return
      slots.inject('settings.section', function () {
        return slots.register(
          { name: 'settings.section', id: 'session-holders', order: 46, label: '多端 PID' },
          function () { return h(Panel) },
        )
      })
      slots.inject('conversation.input.dock', function () {
        return slots.register(
          { name: 'conversation.input.dock', id: 'session-holders-dock', order: 32, label: '会话持有端' },
          function (props) { return h(Dock, props) },
        )
      })
      slots.inject('sidebar.workspaces.session.row.action', function () {
        return slots.register(
          { name: 'sidebar.workspaces.session.row.action', id: 'session-holders-release', order: 150, label: '释放' },
          function (props) { return h(RowRelease, props) },
        )
      })
    }

    exports.name = 'dsh-session-holders'
    exports.apply = apply
    exports.inject = ['slots']
    return module.exports
  },
})