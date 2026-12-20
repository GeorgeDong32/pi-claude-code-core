# Spec: macOS / Linux / 原生 Windows 全平台一致体验改造

- **日期**：2026-12-20
- **目标平台**：macOS（darwin）、Linux（含 WSL2 与 Docker root CI）、原生 Windows（win32）
- **核心目标**：让 `pi-claude-code-core` 在原生 Windows 上具备与 macOS / Linux **完全一致的功能体验与安全边界**（包括 `bg-shell` 后台任务与自动 promote、自修改守卫 [C4]、权限路径匹配、`action-fusion`、`review`、`pnpm run check/test/contracts`），同时顺手消除 Linux Docker root 容器下的测试假设。

## 1. 架构原则与硬不变量

1. **体验对齐，不降级阉割**：Windows 上 `bg-shell` 必须完整支持 `background: true`、超时/`ctrl+shift+b` 自动 promote、`TaskOutput`、`TaskStop`、`TaskList`、孤儿进程清理和 `/tasks` TUI，且保持与 POSIX 版完全一致的日志标记协议（`__CC_BG_EXIT__` / `__CC_BG_GONE__` / `__CC_BG_LIMIT__`）。
2. **安全边界零缺口**：Windows 的反斜杠 `\`、盘符大小写（`c:\` vs `C:\`）、`~\`、`.exe` 后缀、CRLF 换行均不得绕过自修改守卫（`protected-paths`）、CWD 边界（`path-safety`）或 deny/allow 路径规则（`path-permission-match`、`bash-path-check`）。
3. **POSIX 零退化**：macOS 与 Linux 的现有 `sh` 包装器、POSIX 进程组信号 `kill(-pid)` 与性能路径保持不变，不引入额外启动延迟。
4. **可测性**：安全与路径规则必须在 macOS / Linux 上就能通过显式 platform 参数或单元测试覆盖 Windows 场景，且整套 `pnpm run check`、`pnpm run test`、`pnpm run contracts` 在三平台上均能直接运行通过。

## 2. 实施方案（分 3 个独立 Batch）

### Batch 1：跨平台路径原语与安全守卫加固（修复 Windows 高危绕过）

| 项 | 涉及文件 | 具体改动 |
|---|---|---|
| **X1.1** | `lib/rule-text.ts`<br>`extensions/modes/protected-paths.ts` | 1. 修复 `isInsideDir(target, dir, platform = process.platform)`：不再硬编码 `${dir}/`，改为按 `path.sep`（或统一正斜杠后）判定；在 `win32` 下做大小写不敏感比对，并正确处理根路径（如 `C:\`）。<br>2. 修复 `matchProtectedPath()`：单文件比对 `resolvedTarget === entryPath` 在 `win32` 下同样做大小写与分隔符归一化，堵住 `settings.json` / `permission-modes.json` 及 `.pi/agent/rules`、`.pi/rules`、`.claude/rules` 的 Windows 绕过。 |
| **X1.2** | `lib/agent-dir.ts`<br>`lib/agent-paths.ts`<br>`extensions/modes/path-safety.ts`<br>`extensions/modes/path-permission-match.ts` | 1. 统一 `~` 展开逻辑：支持 `~`、`~/` 与 `~\`。<br>2. 修复 `home` 解析：在 `win32` 下若 `process.env.HOME` 为 MSYS2/Git Bash 风格的 POSIX 路径（如 `/c/Users/...`，非 Windows 绝对盘符/UNC 路径），回退 `os.homedir()`；仍保留测试通过 `process.env.HOME = <有效目录>` 沙箱化的能力。<br>3. `lib/agent-paths.ts`：`gitCanonicalRoot` 的 fallback 正则支持 `[/\\]\.git$`；`vaultNotesDir` 比较 `root === resolve(home)` 在 `win32` 下大小写不敏感。 |
| **X1.3** | `extensions/modes/path-safety.ts`<br>`extensions/modes/path-permission-match.ts`<br>`extensions/modes/bash-path-check.ts` | 1. `isOutsideCwd` / `isInsideProject`：在 `win32` 下做大小写不敏感前缀判断，处理盘符根目录已有尾分隔符的情况。<br>2. `pathMatchesRulePattern`：在 `win32` 下归一化分隔符**并**折叠大小写（含 glob 正则加 `"i"` 标志），防止 `.ENV` 或盘符大小写绕过 `Read`/`Edit`/`Write` 规则。<br>3. `commandTargetsOutsideCwd` & `commandReferencesSensitivePath`：补充识别 Windows 盘符绝对路径（`[A-Za-z]:[\\/]`）、`%USERPROFILE%` / `$env:USERPROFILE` / `%TEMP%`、`~\.ssh` 与反斜杠 `.git\`。<br>4. `bash-path-check.ts`：`argv0` 取 basename 同时兼容 `/` 与 `\` 并剥离 `.exe`/`.cmd`/`.bat` 后缀；重定向忽略除 `/dev/null` 外兼容 `NUL`；`stripRemoteHeredocBodies` 兼容 `\r\n`。 |

### Batch 2：`bg-shell` 与子进程管理原生 Windows 完整适配

| 项 | 涉及文件 | 具体改动 |
|---|---|---|
| **X2.1** | `extensions/bg-shell/win32-runner.mjs`（新建）<br>`extensions/bg-shell/launch.ts`<br>`package.json`（确认 `files` 包含） | 在 `process.platform === "win32"` 时，`launch()` 不再调用 POSIX `sh`（`WRAPPER`/`WATCH`），改为通过 `spawn(process.execPath, [runnerPath], { cwd, env, detached: true, windowsHide: true, stdio: ["ignore", fd, fd] })` 启动零依赖 Node 包装器 `win32-runner.mjs`：<br>1. 通过一次性环境变量（如 `CC_CORE_BG_SPEC` JSON，runner 读取后立即 `delete` 不透传给用户命令）传递 `{ command, nonce, piPid, shell, args, commandTransport }`，彻底避免 Windows 命令行转义与长度上限。<br>2. Runner 内部按 Pi 的 `getShellConfig()` 协议（支持 `argv` / `stdin` / `env` 三种 `commandTransport`）拉起目标 shell（`windowsHide: true`，stdout/stderr 继承 log `fd`）。<br>3. Runner 内部每 1s 检测 `piPid` 是否存活（`process.kill(piPid, 0)`）：若父进程 Pi 已退出而子 shell 仍在运行，向日志写入 `\n__CC_BG_GONE__:${nonce}\n`，并用 `taskkill /PID <childPid> /T /F` 杀掉整个子进程树后退出。<br>4. 子 shell 正常退出时，向日志写入 `\n__CC_BG_EXIT__:${nonce}:${code}\n` 并退出（日志协议与 POSIX 版 100% 一致，上层 `registry.ts` / `output.ts` / `notify.ts` / `foreground.ts` / `bg.ts` 零分叉）。 |
| **X2.2** | `extensions/bg-shell/port.ts` | 在 `process.platform === "win32"` 下：<br>- `pidAlive(pid)` 与 `groupAlive(pid)` 使用 `process.kill(pid, 0)`（Windows 支持正 PID 存活探测）。<br>- `signalGroup(pid, signal)` 先检查存活，再调用 `spawnSync("taskkill", ["/PID", String(pid), "/T", ...(signal === "SIGKILL" ? ["/F"] : [])], { windowsHide: true, stdio: "ignore" })` 优雅/强制终止整棵进程树；不存在返回 `false`。<br>- POSIX 分支保持原有 `process.kill(-pid, ...)` 不变。 |
| **X2.3** | `extensions/bg-shell/pipefail.ts`<br>`extensions/bg-shell/launch.ts`<br>`extensions/bg-shell/logs.ts`<br>`lib/settings.ts`<br>`extensions/review/src/run-cmd.ts` | 1. `pipefailArgs(shell, args)`：同时按 `/` 与 `\` 提取 basename 并剥离 `.exe` 后缀（兼容 `C:\Program Files\Git\bin\bash.exe`）。<br>2. `chmodSync` 在 `win32` 下跳过，避免无意义系统调用。<br>3. 在 `lib/settings.ts`（`writeJsonAtomic` 的 `renameSync`）与 `extensions/bg-shell/launch.ts` / `logs.ts`（`renameSync` / `unlinkSync`）中，为 `win32` 偶发 `EPERM`/`EBUSY`/`EACCES` 封装短重试辅助函数（最多重试 3 次，总等待 ≤ 150ms）。<br>4. `extensions/review/src/run-cmd.ts`：`spawn` 增加 `windowsHide: true`；超时终止在 `win32` 下用 `taskkill /PID <pid> /T /F` 清理子进程树。 |

### Batch 3：开发/测试脚本跨平台化 + Linux/Windows 回归单测 + CI 矩阵

| 项 | 涉及文件 | 具体改动 |
|---|---|---|
| **X3.1** | `scripts/check.mjs`<br>`scripts/run-tests.mjs` | 修复 `node_modules/.bin/*` 在原生 Windows 下 `execFileSync` 报 `EINVAL`/`ENOENT` 的问题：统一改为通过 `process.execPath` 直接执行对应包的 JS CLI 入口（或根据 `process.platform === "win32"` 补 `.cmd` + `shell: true`），确保 `pnpm run check`、`pnpm run test`、`pnpm run contracts` 在 Windows cmd / PowerShell / Git Bash 下均可直接运行。 |
| **X3.2** | `extensions/bg-shell/tests/contract.test.ts`<br>`extensions/goal/goal-auditor.ts`（及其他 `\r\n` 敏感解析点） | 1. `contract.test.ts:372`：在 `process.platform === "win32"` 或 `process.getuid?.() === 0`（Docker root 容器）时跳过 `process.kill(1, 0) -> EPERM` 假设，让 Linux root CI 与 Windows 均能跑通。<br>2. 检查并统一 `goal-auditor.ts` 等按 `\n` 切行的核心文本解析点兼容 `\r\n`。 |
| **X3.3** | 新增/补充单测（`test/lib/`、`extensions/modes/`、`extensions/bg-shell/tests/`） | 补齐跨平台回归测试：<br>- Windows 路径/大小写安全单测（`isInsideDir`、`matchProtectedPath`、`isOutsideCwd`、`pathMatchesRulePattern`、`commandTargetsOutsideCwd`、`bash-path-check`、`pipefailArgs`）；<br>- `win32-runner.mjs` 行为单测（在 macOS/Linux 上也能直接用 `node` 驱动验证 `__CC_BG_EXIT__` 正常退出、非零退出码、环境变量清理、`__CC_BG_GONE__` 孤儿清理）；<br>- Windows `renameSync`/`unlinkSync` 短重试单测。 |
| **X3.4** | `.github/workflows/ci.yml`（如尚无则新建，已有则扩展） | 配置 `macos-latest`、`ubuntu-latest`、`windows-latest` 三平台 CI 矩阵，运行 `pnpm run check`、`pnpm run test`、`pnpm run contracts`（如仓库暂不需要 GitHub Actions，可在汇报中注明或仅提交本地验证）。 |

## 3. BDD 验收标准

### Feature 1：Windows 安全边界与路径语义零绕过
- **Scenario 1.1 — 自修改守卫 [C4] 跨平台生效**
  - **Given** `platform === "win32"`，受保护路径为 `C:\Users\Alice\.pi\agent\rules` 与 `C:\Users\Alice\.pi\agent\settings.json`
  - **When** 调用 `isInsideDir("c:\\users\\alice\\.pi\\agent\\rules\\foo.md", "C:\\Users\\Alice\\.pi\\agent\\rules", "win32")` 以及大小写不同的单文件路径匹配
  - **Then** 均返回命中并被拦截，且 `C:\Users\Alice\.pi\agent\rules-other\foo.md` 不误报
- **Scenario 1.2 — 路径权限规则与 CWD 边界大小写一致**
  - **Given** `win32` 下 `cwd = "C:\\Work\\Repo"`，deny 规则 `Read(./.env)`
  - **When** 目标路径为 `c:\work\repo\.ENV` 或 `C:\Work\Repo\src\a.ts`
  - **Then** `c:\work\repo\.ENV` 命中 deny 规则；`c:\work\repo\src\a.ts` 不被误判为 outside CWD
- **Scenario 1.3 — Windows 命令外逃与工具名提取**
  - **Given** bash 命令含 `cat C:\Windows\System32\drivers\etc\hosts`、`echo hi > %USERPROFILE%\.gitconfig`、`C:\Tools\rm.exe .git\config` 或 `echo x > NUL`
  - **Then** 外逃/敏感路径/受保护写检测准确命中前三条，`> NUL` 不误报
- **Scenario 1.4 — `~` 与 MSYS2 `HOME` 兼容**
  - **Given** `win32` 下 `process.env.HOME = "/c/Users/Alice"` 且 `os.homedir() = "C:\\Users\\Alice"`
  - **When** 调用 `coreAgentDir()` 与 `expandUserPath("~\\notes")`
  - **Then** 回退到 `C:\Users\Alice` 并正确展开为 `C:\Users\Alice\notes`

### Feature 2：`bg-shell` 原生 Windows 完整体验
- **Scenario 2.1 — `win32-runner.mjs` 完整协议对齐**
  - **Given** 通过 `win32-runner.mjs` 启动一条输出 stdout/stderr 并以退出码 `7` 结束的命令
  - **When** 命令结束
  - **Then** 日志文件末尾写入 `\n__CC_BG_EXIT__:<nonce>:7\n`，且子进程环境中不存在 `CC_CORE_BG_SPEC`
- **Scenario 2.2 — 父进程退出自动清理孤儿任务**
  - **Given** 通过 `win32-runner.mjs` 启动一条长驻睡眠命令，指定一个可被终止的假 `piPid`
  - **When** 假 `piPid` 退出
  - **Then** runner 在 2 秒内向日志写入 `\n__CC_BG_GONE__:<nonce>\n` 并终止子进程树
- **Scenario 2.3 — `pipefailArgs` 与 `port` 适配**
  - **Given** `shell = "C:\\Program Files\\Git\\bin\\bash.exe"`
  - **When** 调用 `pipefailArgs(shell, ["-c"])`
  - **Then** 返回 `["-o", "pipefail", "-c"]`；`port.ts` 在 `win32` 下通过 `taskkill /T` 终止进程树且不再调用负 PID `process.kill(-pid)`

### Feature 3：三平台开发/测试门禁全绿
- **Scenario 3.1 — 脚本与单测零平台硬假设**
  - **Given** 在 macOS、Linux（含 root 容器）或原生 Windows 上运行 `pnpm run check`、`pnpm run test`、`pnpm run contracts`
  - **Then** 全部 exit 0，无 `.bin` shim `EINVAL`/`ENOENT` 错误，无 root 容器 `pid 1 EPERM` 误报
- **Scenario 3.2 — 本机既有门禁无退化**
  - **Given** 3 个 Batch 全部落地
  - **When** 在当前机器运行完整 `pnpm run check`、`pnpm run test`、`pnpm run contracts`
  - **Then** 全部通过且无新增 warning 或未解释的用例删减
