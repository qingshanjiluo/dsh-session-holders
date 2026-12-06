# dsh-session-holders

给 DeepSeek Harness 的多端（多进程）会话持有面板：**哪个 PID 持有着哪个对话**，以及一键**释放**。

> **作者**：最中幻想 · 微信 **andyloveanny**
> **仓库**：https://github.com/qingshanjiluo/dsh-session-holders
>
> 如果这个插件帮你定位过「写锁被谁占着」，去仓库点个 ⭐ Star 支持一下作者。
> 面板顶部也有「⭐ 去 GitHub 给个 Star」和「检查更新」两个按钮，不用离开 GUI。

## 安装后两分钟上手

1. 打开 **设置 → 多端 PID**；
2. 「端（进程）」表里看哪些 DSH 进程在跑、各持有哪些对话；
3. 「对话（会话）」表里点 **结束 PID n** 释放他端占用（真释放）；本端只能 **重启释放**；
4. 侧栏每个被本端持有的对话行，hover 会出现 🔓。

## 为什么没有「Star 数 / 自动更新」

插件只在面板里做两件事：给出仓库入口（Star 邀请）和对比 GitHub 最新 release/tag 与本地版本（检查更新）。
它**不会**自动下载或安装依赖——更新仍是你替换目录 + 重启 DSH。

## 它解决什么

DSH 的会话写所有权是跨进程内核锁（POSIX `flock` / Windows 命名信号量），
锁本身不记录持有者 PID。同一个对话被桌面端、Web 端、IM 网关同时打开时，
你只能看到「写入被拒」，看不到「是谁占着」。

本插件在每个加载它的 Host 里跑心跳登记：

- 本进程 PID、profile、端口、启动时间、心跳；
- 本进程当前活着的会话（`ctx.sessions.list()`）。

面板把登记结果和 `sessionPersistence.list()` 的会话全集合并成两张表：
**端（进程）** 与 **对话（会话）**，每行带释放入口。

## 界面

- **设置 → 多端 PID**：完整面板（端列表 + 对话表 + 刷新 + 只看被持有 + 扫描未登记端）。
- **侧栏每个对话行**：hover 的 🔓，只在本端持有时出现。
- **输入框上方**：当前对话被多个端持有时显示紧凑提示。

## 释放语义

先说结论（0.2.2-rc.5 实测）：

- 会话写锁由 **agent 生命周期**持有，进程内**没有公开的 detach 接口**；
- 归档（含 `stopActivity`）**不会释放**写锁——归档后立即、以及 2 秒后 `open(id,'write')` 仍然 `SessionAlreadyOwned`；反归档后同样；
- 因此同进程内「只释放、不重启」做不到。真正能释放锁的只有：**该端进程退出**，或 GUI 自己丢弃该会话。

实测数据（插件自建测试会话，真实 Host）：

```
lockBusyAfterResume:      true
lockBusyAfterArchive:     true   (立即)
lockBusyAfterArchive+2s:  true   (延时 2 秒)
lockBusyAfterUnarchive:   true
```

| 持有者 | 按钮 | 实际动作 |
|---|---|---|
| 其他端 | 结束 PID n | 结束那个 DSH 进程（Windows `taskkill /T /F`），内核锁随进程退出释放。**这是真·一键释放。** |
| 本端（当前进程） | 重启释放 | 二次确认后结束本端进程（DSH 退出，需你重新启动）。这是本端唯一的真释放路径。 |

设置环境变量 `DSH_SESSION_HOLDERS_ALLOW_TERMINATE=0` 可禁用「结束其他端」。

## 对话名与按钮位置

- **设置 → 多端 PID**：端列表 + 对话表。对话名列显示 `sessionTitle` 折叠出的标题（无标题时显示「（未命名对话）」+ 短 id）；**每一行都有释放按钮**（未持有时置灰）。
- **侧栏每个对话行**：hover 出现 🔓（只在本端持有时显示），点它等于上面的「重启释放」。
- **输入框上方**：当前对话被多个端持有时显示一行提示。

## 安装

从 GitHub 装（推荐）：

```powershell
git clone https://github.com/qingshanjiluo/dsh-session-holders.git F:\study\dsh-session-holders
powershell -ExecutionPolicy Bypass -File F:\study\dsh-session-holders\scripts\install.ps1 -Profile desktop
```

`install.ps1` 会做三件事：在 profile 的 `node_modules` 建 junction、往
`package.json` 写 `link:` 依赖、往 `cordis.patch.yml` 追加挂载行（已有则跳过）。
装完重启该 profile 的 DSH，刷新页面。

手动装（等价）：

```powershell
# 1) 放进 profile 依赖（示例：desktop profile）
cd $env:USERPROFILE\.dsh\profiles\desktop
pnpm add "link:F:/study/dsh-session-holders"

# 2) 在 cordis.patch.yml 末尾追加挂载行
# - insert:
#     - id: session-holders
#       name: 'dsh-session-holders'

# 3) 重启 DSH（或让 patchReload 热加载），刷新页面
```

卸载：删掉 `cordis.patch.yml` 里的 `session-holders` 插入行，
`pnpm remove dsh-session-holders`，再删 junction。

## 兼容性

- 实测基线：dsh `0.2.2-rc.5`（Windows，desktop profile，Electron 宿主）。
- 只用公开能力：`webServer.register`、`sessions.list`、`sessionPersistence.list`、
  `workspaceRegistry.archiveSession`、`slots.inject/register`。
- 未测：POSIX 平台的结束进程路径、远端（非回环）访问场景。

## 限制

- **只有加载了本插件的端会登记**。未装插件的 DSH 进程即使持有会话，
  也不会出现在端列表里；对应会话会显示为「未持有」。
- 登记目录：`$DSH_HOME/dsh-session-holders/endpoints/<pid>-<uuid>.json`，
  心跳 3s，15s 无心跳视为过期并由其它端清理。
- 「结束 PID」对目标端是强杀，不做优雅排空。

## 插件管理

- profile 依赖名：`dsh-session-holders`
- 卸载：`pnpm remove dsh-session-holders` 并删掉 patch 里的 `session-holders` 行。