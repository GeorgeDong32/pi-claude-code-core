# modes — 权限模式

> 中文版。English: [../en/modes.md](../en/modes.md)

**目录**:`extensions/modes/`(~40 个文件,最大模块)
**来源**:自 `@georgedong32/permission-modes` 2.8.0 迁移(P1)

## 做什么

为 pi 提供 Claude-Code 风格的权限模式,Shift+Tab 循环切换:

| 模式 | 行为 |
|---|---|
| `ask` | 编辑、越出 cwd 访问、变更型 bash 一律人工审批 |
| `plan` | 只读;只允许写 `plan.md` |
| `auto` | 分层自动批准 + 可选内置分类器 + 风险黑名单 |
| `bypass` | CC 对齐的自动批准:显式 deny 规则、显式 ask 规则、CC 全集敏感路径检查(edit/write)、bash 写目标检查仍会弹窗 —— 其余全部静默放行;少量安全提醒 |

**codemode(pi 1.0)**:`plan` 模式直接拒绝 `codemode` 本体——它会执行其他工具。codemode 脚本发起的嵌套工具调用走完整 agent tool pipeline(`tool_call` 门、权限检查),上述模式规则对它们逐工具生效;codemode 不是权限旁路。`bypass` 模式下 codemode 父级循环断路器(D1b)完全豁免(2026-11-02,BREAKING):脚本可以合法地重复同参数调用(轮询、重试)而不再触发 20 次断路;同批字节相同 follower(D1)仍然拦截。

### bypass 判定顺序(CC 对齐,2026-11-02 —— BREAKING;W1–W5 修订 2026-11-07)

重排为对齐 Claude Code `permissions.ts` 的 1a/1d → 1f/1g → 2a。此前 bypass 是第一个分支,连 deny 规则的调用也直接批准:

| 步骤 | 检查 | 结果 |
|---|---|---|
| 1 | `evaluateToolPermission` → deny | 拦截(`Denied by permission rule [...]`)—— bypass 不豁免(CC 1a/1d) |
| 1b | bash 路径目标 deny 扩展(W4) | 拦截 —— Read/Edit deny 规则覆盖 bash 路径类命令(读类参数对 `Read(...)` 规则、写/建类参数与重定向目标对 `Edit(...)` 规则),所有模式、bypass 不豁免;pattern/变量/ssh 参数 fail-open 不触发 |
| 2a | bypass + 显式 ask 规则 | 弹窗 —— bypass 不豁免(CC 1f)。W1:family 合成的默认 ask(MCP 首见工具、web-gov 非预批域名)不是显式 ask 规则,自动放行;有管辖的显式 ask 规则时仍弹 |
| 2b | bypass + 敏感路径(edit/write 目标) | 弹窗 —— bypass 不豁免(CC 1g —— 仅 edit 类工具)。W2:路径集合扩为 CC `DANGEROUS_FILES/DIRECTORIES` 全集(大小写不敏感、`.claude/worktrees` 结构例外、symlink 双检)∪ pi 额外(`.env*`、密钥文件、`.ssh/`、`.gnupg/`) |
| 2b′ | bypass + bash 写目标(W3) | 弹窗 —— 重定向目标与写命令参数位(tee/cp/mv/rm/install/touch/mkdir/rmdir/sed -i)命中敏感路径;分词+结构化判定(非正则),引号字面量脱引号参与(P0-2/3),变量/通配不透明,fail-open;复合命令仅在其余段全部只读时触发(CC 近似);mv/cp 全位置参数(P1-2;BH-R3 flag 感知:无害 flag 剥离、`-t` 目录本身受检、未识别 flag 升级弹窗);sed 按 CC 完整提取器(`-i后缀`/`--in-place[=s]`/组合短 flag,文件=脚本之后全部,`-f` 脚本文件校验、`-e` 跳过)(P1-3) |
| 2b″ | bypass + 保护路径写入(P1-4) | 弹窗 —— bash 写入 [C4] 保护集(permission-modes.json / rules 目录 / settings.json);非 bypass 模式镜像在第 3.5 步;弹窗而非硬拦(启发式检测留人工出口) |
| 2c | bypass 其余一切 | 静默放行(+ cwd 外写跟踪) |

步骤 3+(verdict allow/ask、auto 阶梯、ask 分发)不变 —— 对其余三个模式重排是 no-op(W4 例外,它对所有模式生效)。新增第 3.5 步(P1-4):bash 写入保护 pi 路径在所有非 bypass 模式弹窗,位于 plan 硬限制**之后**——plan 拒绝不降级为弹窗。

**W5 开关** —— 环境变量 `PI_CORE_BASH_PATH_CHECKS` 或 `~/.pi/agent/permission-modes.json` 的 `bashPathChecks` 键:`all`(默认)|`safety`(W3 写目标弹窗 + P0-1 allow 收紧 + P1-4 保护路径弹窗——后两者所有模式生效)|`deny`(仅 W4)|`off`(回到 2026-11-07 之前行为)。env 优先;改配置免 `/reload` 即生效(env 仅对新进程生效)。W1/W2 不受开关控制。

**复核修复(2026-11-08)** —— 同开关下的新增门:P0-1——allow 规则不再匹配带命令替换(`$()`、反引号、`${}`、进程替换等)的命令(除 CC 安全 heredoc 形态——`git commit -m "$(cat <<'EOF'…EOF)"` 仍放行),也不再匹配重定向目标命中敏感路径的命令——这些命令落回各模式默认询问逻辑(双机 11251 条历史 bash 回放实测:新增询问 0)。P1-1——融合(`then_run`)命令与主 bash 命令同套 W3/W4/P1-4 检查。P2——deny/ask 匹配剥离 CC 五安全包装器(timeout/time/nice/stdbuf/nohup 含裸 `nice` 与 `-N` 形态)并展开 `$()`/反引号子命令。**Batch A 加固(2027-01-02,spec `spec-batch-ab-perf-and-modes-security.md` v2)**封掉评审发现的绕过(`extensions/modes/batch-a-hardening.test.ts`,DEVIATIONS #173–#177):① `stripOutputRedirections` 改为单趟 quote-aware 扫描器——`'…'`/`"…"` 内的类重定向文本原样保留,引号外的 `>`/`>>`/`N>`/`&>`/`&>>` 连同目标剥离(带引号目标整段、`N>&M` 整体),目标在空白或 `; & | ) \` ( { }` 处终止,绝不再吞掉 `$(…)` 的闭合 `)`:`echo $(rm -rf / >/dev/null)` 现在命中 `Bash(rm:*)`;exact 规则同时尝试原串(对齐 CC `bashPermissions.ts:795-799`),prefix/wildcard 只用剥离后的串。② 子命令提取改为递归(深度 ≤ 16):只有单引号不透明,双引号内的 `$(…)` 与反引号仍然执行,含 `<(…)`/`>(…)` 与嵌套。③ deny/ask 侧另外剥离成对 `(...)`/`{ …; }`、前导 `! `、控制流关键字 `then|do|else|if|while|until`、word 0 的前导 `\`(`\rm` → `rm`)与 `command `/`builtin `——`(rm -rf /)`、`if true; then rm -rf /; fi`、`\rm -rf /`、`command rm -rf /` 都被判 deny(超出 CC,#173)。④ allow 侧 env 剥离改用 CC 严格值语法 AND `SAFE_ENV_VARS` 白名单,只按 env → wrapper 单向(`nohup NODE_ENV=prod ls` 与 `time NODE_ENV=prod ls` 不再放行;deny 侧保留宽正则,#174)。⑤ `hasNestedShellExecution` 不再被 `\'` 骗住,`tokenizeSegment`/`maskQuotedSpans` 统一三段式引号规则(`"` 仅未转义时闭合、`'` 总是闭合、引号外仅未转义时进入)——`echo "a\"" > ~/.pi/agent/settings.json` 与 `'a'\''b'` 写法不再藏住受保护或 deny 的写目标。⑥ `matchWildcardPattern` 改为位图 DP 匹配器(无回溯、热路径零 `new RegExp`):`Bash(* * * * * * end)` 对 84 字符未命中输入从 ~218 ms 降到 < 1 ms,语义不变。⑦ `sed -n` 带任意 `w` 命令或原地 flag(`-i`/`--in-place`/`-ni`)不再安全;`find -ok/-okdir/-fprint*/-fprintf/-fls` 进破坏性模式;`Bash(**)`、`Bash(***)` 与 `timeout`/`nohup`/`nice`/`time`/`stdbuf` allow 规则判危险(#173);首尾空白的规则按 trim 后使用并警告一次。`matchShellRule` 删掉死参数 `allowCompound`,allow 规则的复合命令防线仍是「只看单段命令」。

**跨平台路径（2026-12-20）**——所有路径原语都接受可选的 `platform`（默认 `process.platform`）并按该平台的路径规则运算，Windows 规则因此能在 macOS / Linux 上单测。`lib/path-compare.ts#isInsideDir` / `samePath` 统一成正斜杠比较、win32 下折叠大小写（盘符根目录包含整个盘，`C:drive-relative` 不算）；`matchProtectedPath`（[C4]）、`isOutsideCwd` / `isInsideProject` / `isSensitivePath` / `isCcSafetyPath` 与 `pathMatchesRulePattern`（glob 规则加 `i` 标志）都跟着走。`~\` 只在 win32 展开；`lib/agent-dir.ts#userHome` 在 win32 下忽略 MSYS2 / Git Bash 形态的 `HOME`（`/c/Users/x`），回退 `os.homedir()`。仅 win32 下，`commandTargetsOutsideCwd` 额外识别盘符路径（词边界上的 `C:\x`，不碰 `https://` 与时间）、`%USERPROFILE%` / `%TEMP%` / `$env:USERPROFILE`，`commandReferencesSensitivePath` 额外识别 `.git\`、`~\.ssh` 与同类变量。bash 分析器对 `argv[0]` 按两种分隔符取 basename 并剥掉 `.exe` / `.cmd` / `.bat`（`C:\Tools\rm.exe` 即 `rm`，仅在剥了后缀时转小写），把 `NUL` 当 `/dev/null`，heredoc 结束符比较时去掉尾部 `\r`，远端 heredoc 的命令名改从保留引号的原前缀里取，`"C:\Program Files\…\ssh.exe"` 仍识别为 `ssh`。POSIX 行为不变，只是多了后缀 / 空设备这两类只增检查的细节。

**路径规则 glob 语义(BH-S1,2026-11-14)** —— `Read/Edit/Write(路径)` 规则中,单个 `*` 是段内通配(`./.env.*` 匹配 `./.env.local`,不匹配 `./a/.env.local`);`**` 保持跨段语义;其余正则元字符一律按字面匹配。此修复让此前永远无法命中的单星规则(如常见的 `Read(./.env.*)` deny)在 deny、ask、allow 三类规则及 W4 bash 复用路径上全部生效。**Batch A(2026-01-02,A7)**:相对模式仍锚定在 `<cwd>`(与 CC gitignore 的「任意深度」不同——`Read(.env)` 只 deny cwd 根的 `.env`;要任意深度写 `Read(**/.env)`,DEVIATIONS #176),`/**/` 现在匹配 0 层目录(`/cwd/**/.env` 命中 `/cwd/.env`),`**` 跨换行,连续星号合并,编译结果按 platform 缓存,并且目标会经 `realpathNearestExisting` 再比对一次——符号链接路径能命中按真实位置写的规则,每次 tool call 只解析一次(超出 CC,#173)。

**回放加固(BH-R3/R6/R7/E4,2026-11-14)** —— 回放测试发现的鲁棒性修复:

- **BH-R3 —— mv/cp 参数位感知 flag。** 此前 `cp -R src dst` / `mv -f a ~/.ssh/x` 会把 FLAG 当路径读。无害短 flag(GNU 的 `r/R/f/i/n/v/a/p/u/b/T/l/H/L/P/d/Z/x/s` 与 macOS/BSD 的 `c/X/N/h`:clone、不拷 xattr、不保留属主、不跟随符号链接)以及 GNU 长选项(`symbolic-link`、`no-dereference`、`one-file-system`、`remove-destination` 等)。`--parents` 故意不进无害集:每个源都会写到目标目录之下(`cp --parents rules/x.md ~/.pi/agent/` 落进受保护的 rules 目录),在能推导出实际目标之前一律升级为询问;动态的 `-t` / `--target-directory` 取值(`$DEST`)按「`mv/cp target directory "$DEST" is not a literal path`」升级,不冒充未识别 flag。W3(2b′)、P1-4(2b″)与 deny 扫描三条路径统一渲染上面的 unverifiable 提示,flag 不再产生 `bash writes sensitive path "-z"` 这种文案与长形态一律剥离;带值 flag(`-S`/`--suffix`)消费其值;`-t DIR` / `--target-directory[=DIR]` 使目录本身成为受检目标;未识别的 flag 在所有模式升级为 "mv/cp flag 形态" 弹窗(`bash write targets unverifiable: unrecognized mv/cp flag "X" — approve, or rewrite with explicit paths`)——deny 规则仍然优先,保护路径命中又优先于 flag 弹窗。无害 flag 调用(`mv -v a.ts b.ts`)不再弹窗——修正此前 flag 盲视的 P1-2 行为。另外,喂给远端 shell 的 heredoc 体(`ssh host <<'EOF' … EOF`)在 W3/W4 扫描前被掩蔽——其体不是本地路径上下文(分隔符从原始行解析,`<<'EOF'` 支持;`<<<` 不受影响;未闭合 heredoc 保守保留)。
- **BH-R6 —— auto 模式规则按 shell 段匹配。** `matchAutoRules` 把 `allow`/`soft_deny` bullet 对每个 `&&`/`;`/`|` 段匹配,而非整条命令:soft_deny 任意段命中即拦,fast-allow 要求每段全部命中、拒绝命令替换(`$()`、反引号、`${}`、`<(`、`>(`)、空命令绝不 fast-allow。单段命令与旧整命令匹配器行为完全一致(测试钉住 parity)。
- **BH-R7 —— 畸形配置与故障管路降级,绝不崩溃。** `sanitizePermissionModesConfig` 把规则列表过滤为纯字符串、删除非对象 `autoMode`/`permissions` 块并一次性告警;adjudicator check 抛错时以可读原因拒绝(`permission check failed: …`)而非炸掉 tool_call;setMode 被拒绝时经总线发布 `Mode switch failed: …` 通知;bus listener 以 per-listener try/catch 分发,单个 listener 爆炸不再中止整批发布。
- **BH-E4 —— setMode 副作用按代际门控。** 快速连打模式(plan→auto→bypass 在途)只应用最新请求的副作用:profile 模型/effort 应用、`plan.md` 创建、持久化与总线发布。途经 plan 不停留则不留 `plan.md`;profile 模型已激活时不重复走宿主(无冗余 `setModel` 抖动)。

- **评审修复(2026-12-06)—— 三处边界纠正。** ① [C4] 自修改守卫(`protected-writes.ts`)只拦 `write`/`edit`(read/grep/find/ls 放行),并在匹配前解析目标路径(`~`、cwd 相对、`..`、以及尚不存在文件的上层符号链接目录),write 工具接受的各种拼写不再绕过。② auto 模式的 edit/write 分支与 bypass 一样对 Claude-Code 危险路径表(`pathCcSafety`:`.mcp.json`、`.claude.json`、`.vscode`、`.idea`、`.ssh`、`.gnupg`、`.gitconfig`、shell rc 文件,大小写不敏感)弹窗,`isCcSafetyPath` 会解析尚不存在文件的上层符号链接(cwd 内指向 `.git/hooks` 的链接不再漏过)。③ mcp-gov broker 镜像读取的 bypass 指示器跟随会话模式(从持久化 entry 恢复或子代理继承),而不只看 `--permission-mode` flag——`--continue` 恢复的 bypass 会话不再在下一次 `/mode` 之前拒绝 MCP 调用。

**plan 模式只读放行(E1,2026-11-15)** —— 旧模式表误拦的三类只读写法,以及所有 bash 路径检查的 cd 跟踪对侧:

- 精确重定向到 `/dev/null` 不是写:`N>/dev/null`、`N>>/dev/null`、`&>/dev/null`、`>>/dev/null`、裸 `>/dev/null` 不再触发破坏性重定向规则。近似形仍然拦截(`>/dev/nullx`、`>/dev/null/foo`),第二个真实重定向仍使整条命令不安全(`2>/dev/null >out`)。
- `git -C <字面路径>` 只是切换仓库位置——SAFE 只读匹配在剥离这些 flag 后的视图上运行(`git -C sub log` 放行)。非字面路径(`git -C $x log`)、小写配置形态(`git -c k=v log`)、非只读子命令(`git -C sub push`)仍拦截。
- `&&` 链中的字面 `cd <目录>` 段是只读安全的(`cd x && ls` 过第一层)。`cd` 后接 `;`、`||`、管道或无后续、非字面目标(`cd $(x)`、`cd ~`、`cd -`、裸 `cd`)、以及破坏性伴随命令(`cd x && rm y`)仍拦截。
- **cd 跟踪(D-CH-4):** `&&` 链上的字面 `cd` 为后续所有段移动生效目录,全部路径检查(W3 写目标、W4 deny 规则——规则文本仍锚定会话 cwd,候选路径按 cd 后目录解析:配 `Read(./.env)` deny 时 `cd sub && cat ../.env` 正确拦截)、P1-4 保护写、mv/cp flag 升级全部适用。未跟踪的 cd 形态保持原 cwd 相对解析(已知残留:shell 在那些形态下同样会延续 cd)。

### Claude Code 批准清单导入（2026-12-09 已移除）

`/permissions import-cc` 是一次性迁移工具，已删除。`/core permissions` 现在只列出合并后的 allow/ask/deny 规则与 session grants（`/core permissions clear` 清空 grants）；按模式切换整组模型请用 `/core profile`。

### plan 模式判定顺序(SPEC 2026-10-07 P0-1)

| 步 | 检查 | 结果 |
|---|---|---|
| 1 | `evaluateToolPermission` → deny | 拦截(`Denied by permission rule [...]`) |
| 2 | **plan 硬限制**(`plan-gate.ts`)——不受 allow/ask 规则影响 | 拦截,不弹窗 |
| 3 | verdict = ask(规则 ask,或 family 首见询问) | 弹窗 / 子代理转发,**尊重结果** |
| 4 | verdict = allow(规则 allow / session grant) | 放行(此时只剩 plan 允许的调用) |
| 5 | passthrough | 读工具、`tool_search`、plan 文件编辑、只读 bash、未知非 MCP 工具:维持现状 |

顺序修正后的效果:allow 规则不再能解锁 plan 下的写操作/非只读命令(D2a);读工具命中 ask 规则时照常询问且 Block 结果被尊重,不再被静默无视(D1);经 family 治理的 MCP 调用在 family 裁决为允许时仍可在 plan 中使用(规则 / session grant / 首见批准——D2b),无 family 认领的 MCP 形状调用维持拒绝(D2c fail-closed)。硬限制收敛在 `plan-gate.ts#planHardBlock`(纯函数;adapter 采集路径/family/env facts)。扫描边界:内置 `edit/write/bash/powershell/codemode` 名字永不豁免;只有既是 MCP 形状(lib/mcp-shape 权威)又被 family 认领的调用才跳过 generic 嵌入命令扫描——其 `command/run/cmd/then_run` 是远端 schema 参数,不是本地 shell。

### 无 UI 时的 family 首见(SPEC 2026-10-07 P3-1 S3,D6=B)

headless 会话(含 subagent 子会话)在未授权 family 首见调用上依旧
fail-closed,但 block reason 现在原样携带该 family 给出的建议 allow
规则与重试指引——例如 `mcp__exa__search` 被拒时会提示:在父会话/交互
会话向权限规则加入 ``mcp_exa_*`` 后重试。不写授权、不弹窗,family
首见不进入父会话审批转发协议(D6 将转发保持限于常规 ask 询问路径)。

## 关键表面

- **命令**:2027-01-02 命令收口后只剩 `/mode`(`ask | plan | auto | bypass`,带参数补全)一个顶层命令;
  每个模式名的快捷命令(`/ask`、`/plan`、`/auto`、`/bypass`)、`/permissions`、`/permissions-clear-grants`、
  `/model-profile` 与 `/plan-execute` 均已删除——前两者并入 `/core`(`permissions`、`profile`),plan 执行只从
  `plan_ready` 审批对话框启动。
- **状态**:`modes` footer 槽 + `plan-todos` widget;向总线发布 `modes`
  通道(及 `display.footer`),并写 legacy 键 `__piPermissionModes` /
  `__pmWorkingStats`。
- **Session entry**:`modes` 类型(契约钉住,P0-CT-08)。
- **消息**:`pi-modes-event` custom 消息(`display:false`,不触发也不 steer run;契约 MODES-MSG-01):`mode`(会话启动与每次切换落定后发 `[PERMISSION MODE <mode>]`;plan 附计划文件;plan 执行是 `mode: auto` + `phase: executing`,恢复会话时重发;正文只有标记行,至多再加一行 `Plan file: <path>`——纪律在 `MODES_MODE_SKELETON` 里)、`injection`(同一信号在会话内只发一次)。`compliance` 不再产生(2026-12-06):被拦调用已经以 tool result `{ block: true, reason }` 回到模型,骨架的 auto 行已带重试指引;kind 仍留在 details 联合类型里供旧会话反序列化。

## 内部地图

| 领域 | 文件 | 说明 |
|---|---|---|
| 权限引擎 | `permissions.ts`、`permission-rule-parser.ts`、`permissions-loader.ts`、`bash-permission-match.ts`、`path-permission-match.ts`、`shell-rule-matching.ts`、`dangerous-permissions.ts` | 规则解析/加载/匹配(Claude-Code 风格 `tool(content)` 规则);loader 合并用户级 + 项目级规则文件 |
| 裁决 module(P2-1) | `adjudication-facts.ts`、`adjudicate.ts`、`interpret.ts`、`classifier-retry.ts` | `adjudication-facts.ts` 收集廉价的内存事实(`createAdjudicationFacts(deps).collectAdjudicationFacts(call)`,含 fusion 工具 schema 扫描);纯 `decide(facts)→Decision`(判定顺序表见 adjudicate.ts 头注释)+ `interpretDecision` 经注入端口执行副作用;入口是 index.ts 里的 `createPermissionAdjudicator(deps).check(call)`。Step 1+2 已迁 bypass/规则/plan/ask/auto 阶梯;classifier 经 classify 决策走 `classifier-retry.ts`(clock 注入,Step 3 已完成)。对拍 golden:`test/lib/adjudication-parity.test.ts` |
| 审批流 | `approval-flow.ts` | 审批副作用层(`createApprovalFlow(deps)`):唯一决策执行器 `applyApprovalDecision`、四选一 `promptWithPermissionOptions`(含父转发子路径)、规则族 first-seen 弹窗、`promptApproval`、ask 模式 edit/write 五选一对话框;同时导出共享的 `Block` 类型 |
| 规则族(接缝) | `rule-families.ts` | `registerRuleFamily` —— web-gov/mcp-gov/core-tools 使用的扩展点;会话授权、裁定缓存、bypass 状态。`core-tools`(`families/core-tools.ts`,规则在 `lib/core-internal-tools.ts`;2026-12-09 起三个规则族及其单测都在 `families/` 下)是唯一默认 **allow** 的族:core 自有效果有界的工具(goal lifecycle、`session_recall`、`obs_recall`、`pi_review_report`)与只点名它们的 codemode 脚本不进分类器、不弹审批,分类器掉线不再卡住 goal 完成;用户显式规则仍然优先(deny > ask > allow,`Core(update_goal)` / `Core*`),脚本只要碰到别的工具、工具发现、`models`、转义或 `constructor` 就退回今天的分类器路径 |
| auto 分类器 | `classifier-client.ts`、`classifier-prompt.ts`、`classifier-prompts/`、`classifier-transcript.ts`、`classifier-tool*.ts`、`classifier-redact.ts`、`classifier-messages.ts` | auto 模式的可选 LLM 分类器;读取 AGENTS.md 上下文、脱敏、缓存裁定;每次分类调用都写进会话的 `usage` entry(`kind: classifier`,note = 工具名),页脚成本与 `/session` 都计入(pi ≥ 1.8,旧宿主 no-op)。`auto_mode_system_prompt.txt` ≤ 2 400 字节(钉在 `classifier-prompt.test.ts`):不再罗列预放行层级(规则与 `adjudicate.ts` 在分类器之前已裁决),并明确 force-reset/force-push 需要用户明确意图 |
| 子代理集成 | `permission-forwarding.ts`、`mode-inherit.ts`、`forwarding-responder.ts` | 审批转发经 `~/.pi/agent/sessions/permission-modes-forwarding/sessions/<id>/{requests,responses}`(P0-CT-05)——父侧响应器(轮询 + claimed ids + 响应写入)在 `forwarding-responder.ts`;`PERMISSION_MODES_INHERITED_MODE` 继承(P0-CT-04) |
| Profiles | `profiles.ts` | 模型 profile(`provider/model[:effort]` 经 `lib/model-id.ts`);未设置时 `applyProfileModelForMode` 返回 undefined——没有静默 medium 默认。按模式的 `skills` / `tools` 键已退役(BREAKING 2026-11-29):忽略并告警一次——技能清单不再随模式变化,plan 在调用期门禁工具 |
| Plan 模式 | `plan-session.ts`、`branch-stats.ts`、`fusion-tools.ts`、`config.ts`、`plan.ts`、`plan-gate.ts` | `plan-session.ts` = PlanSession 状态属主(E13b/CORE-17:executing 标志、阶段、todos、offer 冷却/suppress;plan_ready 是 codemode-only、非 plan 下在执行期拒绝;注册 plan_ready;`/plan-execute` 已于 2027-01-02 删除);plan 文本/文件原语在 `plan.ts`;`plan-gate.ts` = 纯 plan 硬限制块(P0-1);index.ts 保留模式状态与持久化 entry 的拼装 |
| 工作统计 presenter | `stats-presenter.ts`、`working-stats.ts` | 流式计数器、working-stats 快照推导、工作消息刷新（C4 批次 1） |
| auto 模式引擎 | `auto-engine.ts`、`denial-tracking.ts`、`classifier-retry.ts` | 本地 tier-3 阶梯、classifier 调用与拒绝计数（C4 批次 2）；`PERMISSION_MODES_CLASSIFIER_DEBUG=1` 打开分类器调试日志 |
| Working stats | `working-stats.ts` | **AR1005-ST(2026-10-05)**:流式统计缓存 —— cheap key = sessionManager 实例(WeakMap id)+ sessionId + leafId(合法空 branch 的 null 可缓存;getter 缺失/抛错 = 不可缓存,绝不当作"空 leaf")。message_update 命中 key = 零 getBranch/getContextUsage 调用(实测 1K/10K/50K branch × 200 次 update 全零;基线为 200 次 getBranch —— 即复现的 10K 下 200 万次 parent-map 读取)。失效:session_start/session_tree/session_shutdown reset;session_compact invalidate;message_end markDirty(先于宿主 append —— 与 leafId key 双保险,契约 AR1005-ST-HOST 对真实 SessionManager 钉住 leaf 移动);model_select onModelChange;turn_start/turn_end force(已提交终态)、before_provider_request forceUsage(不再无条件重求和)。无 cheap key 的旧宿主走无缓存读路径(peer floor 不变);读取失败绝不缓存为成功空快照 |
| Bash 风险分析 | `bash-analysis.ts` | safe/destructive/auto-fallback/auto-approvable 分级裁决（自旧 `utils.ts` 拆出，arch review C3） |
| 路径安全与项目身份 | `path-safety.ts` | outside-cwd/敏感路径检测；project root/id（自 `utils.ts` 拆出） |
| Mode prompt | `mode-prompt.ts` | `MODES_MODE_SKELETON`——modes 对 system prompt 的唯一常量贡献(四种模式的契约 + untrusted-output 纪律),幂等地注入 `<!-- permission-modes:context -->` 标记之间;`modeEventText` 构造 `pi-modes-event` 正文。按模式过滤 skill 已删除(2026-11-29) |
| Auto 风险 | `auto-risk.ts` | auto 模式的 bash 分类模式 + outside-cwd 写入风险（自 `utils.ts` 拆出） |
| UI | `ui/footer.ts`、`ui/meta.ts`、`ui/confirm.ts`、`ui/plan-widget.ts`、`ui/plan-approval-dialog.ts` | `MODE_META` 单点维护 icon/label/role(总线 `meta` 通道) |

**去冗余（2026-12-09，spec `2026-12-09-debloat-and-module-consolidation.md`）。**
`outside-writes` 整套移除：写 CWD 外文件不再同步整文件备份到 `.pi/projects/<id>/tmp/outside-writes/`，不再有 `📝 tracked outside-cwd` 通知，`/outside-writes`、`/undo-outside-writes` 与 `outside-writes-list` 面板都不复存在。正则注入扫描（`injection-probe.ts`）一并移除：工具结果里碰巧含注入短语不再产生 `kind: "injection"` 的 `pi-modes-event`，骨架里的数据/指令隔离原则句保留、由模型自行判断；`path-safety.ts`、`protected-writes.ts`、`bash-path-check.ts` 的确定性硬拦截不变。`/permissions import-cc`（一次性 Claude Code 迁移工具）已删除——`/permissions` 只列出合并规则与 session grants；按模式切换整组模型走 `/model-profile`。`Shift+Tab` 不再弹 `Mode: …` toast：模式由底部常驻栏展示，只有切换失败才通知。

## 不变量与坑

- **system prompt 在会话内静态。**modes 只写常量 `MODES_MODE_SKELETON`;模式、plan 阶段、注入告警全部走只追加的 `pi-modes-event` 消息,`context` 投影不再编辑任何消息(旧的 `modes-context` 只留最后一条的改写已删)。进入 plan 不碰声明集——`plan_ready` 是 codemode-only(`[PERMISSION MODE plan …]` 事件自带 `tools.plan_ready({ summary })` 调用形式)、非 plan 下在执行期拒绝;plan 门禁(`plan-gate.ts`,在 `adjudicate.ts` 里先于 allowlist)在调用期拦下所有有副作用的调用,codemode 脚本只有在除 `PLAN_MODE_CODEMODE_TOOLS`(迁到 codemode 之前在 plan 模式下本就是直接调用的工具:plan_ready、propose_goal_draft、get_goal、pi_review_report、TaskList)之外什么都够不到时才放行。由 `test/contracts/core-prompt-stability.host.test.ts` 钉住(CORE-STAB-01:ask → plan → auto → bypass、一次被拦调用、一次注入信号,system prompt 字节相同)。
- **[C4] 自修改边界**(`protected-paths.ts`、`protected-writes.ts`):`write`/`edit` 写 `~/.pi/agent/permission-modes.json`、`~/.pi/agent/settings.json`、`~/.pi/agent/rules/`、`<cwd>/.pi/rules/`、`<cwd>/.claude/rules/` 在任何模式下都被阻断,包括 bypass;bash 的重定向/mv/cp 由 bash 路径检查拦截。`session_start` 取 sha256 基线、`agent_end` 对比,被其他手段改过只告警一次。这道守卫与笔记目录无关:2026-11-28 起对笔记目录的写入走普通权限路径(笔记可能在 Obsidian vault 里)。
- 会话授权/裁定状态在 `rule-families.ts` —— 各规则族必须经过它,不得自持
  授权状态。
- 模式 profile 触发的 effort 副作用走 `lib/effort-owner.ts`(绝不直接调
  `pi.setThinkingLevel`)。
- `PERMISSION_MODES_INHERITED_MODE` 由 core 自己生产和消费,不是 pi-subagents:父进程把当前模式写进自己的进程环境(`mode-inherit.ts` 的 `publishInheritedPermissionMode`,profile 应用路径调用),子 pi 进程随环境继承。
  仅当 `PI_SUBAGENT_CHILD=1` 同设时才生效(`applyInheritedModeForChild`),与审批转发同一条 fail-closed 规则:单独的 env 不授予任何模式。
- legacy 键写入(`writeLegacyAliases`)与总线发布在同一同步批次内完成。

## 测试

就近 vitest 套件(`*.test.ts`,约 5 000 行)—— 唯一就近放测试的模块;
`pnpm run test` 直接拾取该目录。

## 权限与路径匹配是便利层，不是沙箱

allowlist 与路径匹配（含 memory write-root carve-out）是**便利层而非沙箱**。主边界（`isOutsideCwd`）带逐段 symlink 逃逸探测，memory write-root carve-out 已 realpath 收紧；但 memory scoping（`paths` frontmatter 字段）是召回过滤不是访问控制——任何安全决策不得建立在 paths scoping 之上。

**热路径（2026-12-08，性能加固 W-PR1）。** `publishCapability` 按值去重：流式阶段每秒几十次 `message_update` 带着同一份缓存数字，`modes` 快照没变就不再抬 bus revision（预热后 200 次更新：revision 3003 → 2，单次 1.49 → 0.89 µs）。`loadMergedPermissionRules` 按 `(cwd, 配置路径)` 缓存合并结果，指纹是三个权限文件的 mtime:size，所有写入方（`addPermissionRule`、`writeProjectPermissionsFile`、`writeGlobalPermissionsConfig`）显式失效（`invalidatePermissionRulesCache`），同指纹改写不会吃到旧缓存；调用方不得原地修改返回数组。`pathEscapesCwdViaSymlink` 改为对目标与 cwd 各做一次 `realpathNearestExisting`，不再对每个已存在的祖先逐个 realpath（已存在路径 37 → 25 µs）。被 turn 信号中止的权限转发轮询会顺手删掉自己的 `requests/<id>.json`，父会话不会再为已放弃的调用弹确认框。数字见 `scripts/perf-bench.mjs`。
