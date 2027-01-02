# DEVIATIONS — 与 spec 的偏差记录

> 每条偏差:内容 / 理由 / 影响面。小决策按 spec 精神自行裁定;本文件是唯一台账。

1. **契约套件独立 vitest config(而非同一 include)**
   Spec P0-CT-11 只要求「`bun run contracts` 一键跑」。实现用 `vitest.contracts.config.ts` 独立入口,主 `bun run test`(vitest.config.ts)不含契约——vitest 的位置参数过滤仍受 include 限制,且两套件独立运行本来就是 spec 意图(「同一套件,P1 起换被测对象」)。断言文件不变,无契约影响。

2. **goal 0.6.0 源码对 0.85.1 的两处类型漂移(白名单而非修复)**
   `goal-auditor.ts:142`(ResourceLoader 缺 `getSystemPromptSource`/`getAppendSystemPromptSources`)与 `:206`(`CreateAgentSessionOptions.modelRegistry` 不存在)是 goal 0.6.0 按 pi 0.74 类型编写、与 0.85.1 的真实漂移。P0 禁改源包,`@ts-expect-error` 无法抑制其他文件内部的错误,故 `scripts/check.mjs` 维护**精确两行**的自动过期白名单(漂移修复后 check 反而失败并提示移除)。运行时全绿(契约套件真实例化 goal 工厂)。P2 fork 入树后修复并撤白名单。

3. **P0-CT-09 两处用源码行钉住而非行为断言**
   - pm `permission-modes.json` 默认路径:config.ts 的默认值是模块级 `let` 初始化,setter 无恢复语义,无法在测试进程内取回未污染默认值 → 钉源码行 `join(homedir(), ".pi", "agent", "permission-modes.json")`(任何路径改动必改此行)。
   - review `runs/` 目录:构造式在 `prepareRun` 内部且未导出 → 同法钉 `join(cwd, ".pi", "pi-review", "runs", runId)` 源码行。
   其余 CT-09 项全部为行为断言(实际落盘后断言路径)。

4. **P0-CT-08 的 goal/review entry 行使范围**
   spec 验收允许 CT-08「绿或带去向标注」。实现:四包实例化 + session_start + pm shift+tab 切换路径真实产出 `modes` entry(非空转断言);goal/review 的 entry 类型由其命令族触发,属 P2 迁移套件的红绿范围,此处钉「实例化 + session_start 不产生白名单外类型」。已在测试注释与 PROGRESS 标注,非静默缩窄。

5. **`bun run check` 由 tsc 直跑改为 scripts/check.mjs 双 project 门**
   原因见 #2(跨包类型检查需要独立 project + 白名单)。主 project(exclude test/contracts)零错才过;契约 project 除两行白名单外零错才过。语义上仍是「tsc 零错」,且比单 tsc 更严(以前 contracts 根本不在检查内)。

6. **fake-host 的 ExtensionAPI 类型策略**
   P0-CT-12 说「参照 panel 0.4.x 的 fake host 先例」。实现参照 pm index.test.ts 的 createFakePi(plan2 C1 模式,pm 自己的先例),以运行时鸭子对象 + `asPi()` 跨版本断言(四包 ExtensionAPI 类型来自不同版本,不可能同时静态满足);fake-host 的类型由契约 project(tsconfig.contracts.json,compilerOptions 与主 project 相同)的 tsc 检查覆盖。

7. **writeForwardedRequest 断言落盘而非函数输出**
   P0-CT-05 spec 说「仅断言路径构造函数输出」;`forwardingSessionDir` 未导出,改断言导出的 `writeForwardedRequest` 实际落盘树(`sessions/permission-modes-forwarding/sessions/<id>/{requests,responses}`)——更强的行为断言,同一契约。

---

## P1 偏差(2026-09-21)

8. **effort 随迁测试计数 72 ≠ spec 的 74**
   源包同跑法(`tsx --test tests/*.test.ts`)基线实测 72(spec 的 74 为估算误差)。随迁 72=72 等价。

9. **effort integration 测试对 0.85 的 setup 适配(断言零改动)**
   ① import 命名空间 `@mariozechner→@earendil-works`(P1-EF-01 本职);② `AuthStorage` 与 loader 辅助函数 0.85 起不在包根导出,改 deep path import;③ `AuthStorage.set(provider, cred)` 改 `modify(provider, fn)`(roundtrip 实测等价);④ `ModelRegistry.create(authStorage, modelsPath)` 与 `createAgentSession` 的 `authStorage/modelRegistry` options 已被 0.85 的默认 `modelRuntime`(读 agentDir/auth.json+models.json,同路径)取代,删除显式构造;⑤ effort.test.ts 的 ThinkingLevel 漂移守卫补已知上游别名 "max"。

10. **lib/settings 接口微扩:onInvalid 回调 + write opts.mode**
    `readJson(path, fallback)` 增第三参 `onInvalid?(reason)`——pm 441 测试钉住了 malformed 配置的 console.warn(profiles.test "returns {} and warns"),需要区分 missing/empty(静默)与 malformed/non-object(warn);`writeJsonAtomic(path, value)` 增 `opts?: {mode?}`——profiles 写 model-profiles.json 带 `0o600`(安全行为,不可丢)。两参签名语义不变。

11. **lib/overlay 增 showComponentOverlay(组件注入);effort picker 组件保持原实现**
    P1-EF-02「picker 改用 lib/overlay.ts」按字面替换组件会杀死 effort-picker.test.ts 的 23 条断言(盒线渲染/9 行布局/居中标题被钉死),违反零断言改动。实现:picker **组件**原样保留,`ctx.ui.custom` + overlayOptions + 几何参数的**底座管线**收敛为 lib/overlay 的 `showComponentOverlay`(pm plan-approval-dialog 同样需要组件注入,items 型 showOverlay 无法服务)。等价性说明:custom 调用参数与几何逐项相同;非 TUI 的 select 降级仍在 effort 调用方(原样)。

12. **bus planPhase 联合补 "refining"**
    P1-BUS-01 的 planPhase 三值联合漏了 pm 现状的 `"refining"`(PlanPhase 实为四值)。按红队「以现状钉住」原则补全(types 与 bus 同步)。

13. **types subpath 文件布局细化:.mjs/.d.mts 分名**
    spike 定稿的 `.js + .d.ts` 在本仓 vitest/vite 下被 TS-importer 重映射抓到 `.d.ts` 当源码解析(实证)。布局改为:runtime `types/core-status.mjs`(无同名声明,vite/tsc 直取)、声明 `types/index.d.mts`(exports "types" 指向;bus.ts 等 type-only import)。消费端经 exports map `./types` 的语义与 spike 验证一致(types→index.d.mts,import→core-status.mjs;jiti/node/tsc 三通路不变)。

14. **EffortOwner 接口微扩(spec 签名全部保留)**
    增 `envPin()`(返回①值或 null;P1-EF-06 c 的「被 env 钉死」提示需命令侧感知而 spec 的 setExplicit 为 void)、`currentSource()`(bus effort.source 四值需要)、`setExplicit` 返回 `"applied"|"pinned-by-env"`(同一语义的机器可读形式)。OwnerEffortLevel = pi ThinkingLevel 联合(含 "off")——alt+t 必须能表达 "off",spec 文字中的 EffortLevel 按 effort 包 ALL_LEVELS(含 off)理解。

15. **--effort flag 与 alt+t 归入②;/effort reset 新子命令**
    flag=启动期手动意图(src "command");alt+t=src "shortcut"(红队 #1)。`/effort reset` 为 P1-EF-06 b) 要求的行为,parseEffortCommand/handler 增 `{kind:"reset"}`(USAGE 字符串不动——30 条 effort 单测钉住其文案;reset 不在 USAGE 列举中与 min/max 同为语义别名,可接受)。

16. **modes publishCapability 委托 bus(P1-PM-04 白名单之外的接线)**
    P1-BUS-03「publishCore 唯一发布口」的必然落点:modes 的 publishCapability 函数体改调 coreBus().publish,4 个调用点零改动;`__pmWorkingStats` 的 legacy 派生移入 bus(仅在 snapshot.modes.workingStats 非空时写,负例行为与 CT-02 钉住一致)。功能语义零变化。

17. **契约 targets 切 core + bus 测试重置钩子**
    targets.modes/effort 切 core 模块(P1-PM-03/04 验收),redirect setter 同步改用 core 模块实例(必须与被测对象同模块,否则重定向无效)。bus 增 `resetCoreBusForTests()`(生产不调用;否则共享单例的 snapshot 跨契约用例泄漏,CT-02 负例把上用例 stats 带回)。

18. **Cmd 内建 kind 暂不注册**
    P1-BUS-01 形状列出 setMode/setEffort;v1 仅交付 registry 机制 + unknown 契约(P1-BUS-08),不注册真实处理器(modes setMode 需交互 ctx;owner setEffort 可 P2/P4 随 /core 面板接)。无契约要求内建 kind 可用。

19. **permissions-loader 迁 lib/settings 时的 malformed 语义修复(P1 复查发现)**
    初版迁移丢了原版两处行为:`readJsonFile` 对损坏文件的 console.warn;`writePermissionsToFile` 对损坏的既有文件「warn + 不写」(初版静默以 {} 覆写=自愈)。复查指出后已恢复两者(readJson onInvalid 检测 + corrupted 短路),行为与 pm 2.8.0 等价。教训:settings 迁移的等价性不只 happy path,malformed 分支也在 441 测试的既有语义内。


---

## P2 偏差(2026-09-21)

20. **goal 随迁测试计数 75(spec 记 103;源包基线 66+3 文件加载失败)**
    源包未安装 node_modules,三个 UI 测试文件(goal-auditor/questionnaire/widget,各 4 test)在源包目录直接 ERR_MODULE_NOT_FOUND;core 内 0.85 依赖齐全后 75/75 全绿(66+9=75,多出的即那 3 个文件的测试)。spec 的 103 为估算误差。随迁断言零改动:14 个测试文件对照**本地 ec2bcbe 检出**(非 npm tarball——其 package.json files 不含 tests/,REVIEW-2026-09-22 #8 指正)仅 import 路径扁平化(#25)。
    *(2026-09-22 修复批注:#8 引证失实已修正;#9 FORK.md 命令族枚举补全;#10 goal bus 发布移出 hasUI 门控与 review 通道对称。)*

21. **goal-auditor 两处 0.85 类型漂移入树修复**
    P0 期只读源包靠 check.mjs 白名单豁免(goal-auditor.ts:142/206);P2 fork 入树后同文件进 tsc 主门,必须修复:ResourceLoader 补 0.85 新成员(返回 undefined/[]);createAgentSession 删 modelRegistry 选项(0.85 默认 modelRuntime 读同一 agentDir,auditor model 已显式解析)。白名单按自动过期机制撤除。详见 FORK.md。

22. **review 降级 gate 范围:仅 /review**
    spec P2-REV-03 说「/review 族命令返回明确错误文案」。裁量:/review-config(编辑 json)、/review-agents(列 .md frontmatter)、/review-show(重渲染最近报告)不依赖 subagent 工具,保持可用更符合「其余 core 功能不受影响」的精神;唯一 spawn reviewer 的 /review 被 gate。降级提示:一次性 install-hint warning + 每次明确的「review skipped」error。

23. **P2-BUS-02 覆盖范围**
    goal 通道经真实恢复路径(磁盘 goal 文件 + session entries)+ /goal-pause 命令翻转;review 通道 done 经 pi_review_report 工具真实路径。running 发布点在 /review 命令 handler 内(prepareRun 后),单测不驱动(需 git/PR 环境),由 P2-REL-02 真机冒烟覆盖。已在 PROGRESS 剩余风险记录。

24. **0.1.7 议题消解(handoff 笔误)**
    npm 实测 @capyup/pi-goal 无 0.1.7(版本线 0.1.0-0.1.2→…→0.5.0→0.6.0 最新);npm 0.6.0 tarball 与 fork 基线 ec2bcbe 内容一致(白名单三文件除外,逐文件 diff 实测)。spec §8「0.1.7↔0.6.0 diff 盘点」无对象,OPEN-QUESTIONS #3 关闭。

25. **goal tests import 扁平化**
    源包布局 tests/ 与 extensions/ 平级(import ../extensions/x.ts);core 布局 tests 在 extensions/goal/ 内,统一改为 ../x.ts(P2-GO-03a import 包内化;断言零改动)。

26b. **review 随迁计数 165 vs spec 161(P2 复查补记)**
    源包基线同跑法实测 165=165(与 effort/goal 同类的 spec 估算误差),随迁断言零改动(diff -rq tests/agents/reference 零差异)。补记以对齐 #8/#20 先例。

26. **降级提示计数语义**
    session_start 的 headless 探测只 console.log(不置一次性 flag),首个用户可见提示(命令路径)才消耗 degradedNoticeShown——否则 headless 启动会吞掉 UI 会话的一次性 warning。


---

## P3 偏差(2026-09-21)

27. **lexical 阈值标定(首查②,真实存量回放)**
    用本机 CherryDev CC 存量(81 文件)回放:MIN_TOKEN_OVERLAP=2 时目标命中精准(builtin-provider prompt → add-builtin-provider-recipe),无关 prompt 零注入,但一个 symlink prompt 召回 3 个弱相关文件(被 maxFiles=5 钳制)。首日取 2(召回优先);推翻条件(DRIVING-MEMORY (a) 误报高烧预算)触发时升 3。标定脚本为一次性,未入仓。

28. **P3-RU-13 ② parallel steer 未真机冒烟**
    steer 送达语义按 pi 0.85 docs(「本 turn 工具执行完、下次 LLM 调用前送达」)实现;parallel tool mode 下的实际批次需要带 LLM 的多工具并行会话,本会话无此预算。归 P3-REL-01 真机冒烟清单。①input.path 已实测确认(read.js schema + pm 2.x 同款用法)。

29. **rules/paths.ts 未实现 session 历史挖掘**
    P3-RU-11 布局注释提到 paths.ts 含「session 历史挖掘」,但行为规范(P3-RU-01..10)无对应条目——按「spec 不给 ID 即不做」省略。paths.ts 仅实现 tool_call 目标路径提取。

30. **modes carve-out 插入两处(ask-ladder + 漏斗)**
    P3-PM-01 预想单点插入;实测 ask 模式 edit/write 有内联 select 弹窗(index.ts:1919 不经 promptWithPermissionOptions),故 ask-ladder 分支为主插入点,promptWithPermissionOptions 开头为防御性第二点(覆盖 plan-execute/forwarding 等其它弹窗路径)。行为等价、覆盖更全。

31. **memory 模块 cwd 口径统一为 ctx.cwd**
    实现中 memoryDir(ctx) 以事件 ctx.cwd 为锚(process.cwd() 仅兜底)——与 modes carve-out 同口径,避免双口径漂移(carve-out 测试曾因此红)。context 事件经 ExtensionHandler 两参签名拿 ctx(0.85 types:902 确认)。

32b. **P3 复查补记的未申报偏差(已裁定合理,补台账)**
    ①globs 匹配为手写 globToRegExp 而非 picomatch(零依赖;`*`/`**`/`?`/`{a,b}` 实测正确,字符类/extglob 不支持——规则文件作者用基础 glob 即可,记录于 render.ts 注释);②>4KB 记忆文件 selectForTurn **整体跳过**而非 spec 测试计划的「截断标记」(静默截断记忆内容有误用风险,跳过+按需 Read 更安全);③hermes 导入未保留 created/last 元数据(§ store 无此字段,启发式转换从简);④fake-host isProjectTrusted false→true(rules wiring 需要 trust 门控放行,契约断言不受影响);⑤wiring 头注释指向不存在的 rules-command.test.ts(已修正)。

31b. **ctx.cwd 口径统一的两处残留(P3 复查发现,已修)**
    session_start 的可写性探针 statSync(memoryDir()) 未传 ctx、session_recall 工具用 process.cwd()——均已改为 ctx.cwd 优先。另:contextBudget/memory 两条新 bus 通道此前零断言,已补(rules-wiring + memory.test);动态 yield 翻转后快照不更新已修(probePrompt 翻转时补 publish);>4K globs 规则首触永不 steer 且被永久标记的缺陷已修(steer 正文改从 collectRules 原文取,不再依赖 render 内联输出);extraDirs 因 find 单目录静默失效已修(collectRules filter 循环);P3-RU-04「绝不截内容中部」红线(收尾 slice + 尾注超预算)已修(降级循环核算全部字节,含尾注预留);lastInjectedFiles 只写不读已删(去重由「同 turn 文件唯一 + 60KB 累计」承载);rules 渲染测试容忍 +64 收紧为精确 ≤budget。

32. **yield 静态探测的 agentDir 随 HOME 现解析**
    gate 构造读 process.env.HOME 而非 homedir() 快照——生产等价,测试可注入;DEVIATIONS #26 同族(测试可注入性优先)。


---

## P4 偏差(2026-09-21)

33. **direct 命名形态需 knownServers 白名单(P4-MC-01 收紧)**
    spec 风险②已预警:direct 形态(exa_search)若按纯命名启发式认领,任意 foo_bar 扩展工具会被误 claim(实测:未配白名单时 some_custom_tool 在 ask 模式被弹窗,违反 P4-FAM-02④ 不变面)。修:direct 仅当首段 server id 在 createMcpRuleFamily({knownServers}) 列表内才认领;native mcp__ 前缀与 proxy 形态不受影响。README 的 exa 引导注明。

34. **web family 规则优先于预批准清单**
    P4-WB-02 未定义显式规则与 builtin 预批准的冲突序;实现取「显式规则 > 预批准」(deny github.com 必须成立)。

35. **broker 镜子的 allow 判定引用 rules 快照**
    mirror 的 hasAllowRule 在 session_start 时以 loadMergedPermissionRules(ctx.cwd) 构建闭包(与 gate 同源);rules 运行中变更的镜像刷新归 /core 面板展示兜底(v1 不做每事件重载——mirror 只在 adapter 在场时活跃,本机 absent)。

36. **/permissions 的 grants 管理形态**
    spec「/permissions 面板可见可清」实现为:列表段 + 独立 /permissions-clear-grants 命令(非交互式清除)。v1 简单可审计,交互化留 /core 面板迭代。


---

## P4 复查补记(2026-09-21)

37. **P4 复查发现并已修**(阻塞 B1 + 顺手项):①resolve 序 deny>allow>ask 违背 spec「deny>ask>allow」(用户显式 ask 被 allow 前缀吞)——mcp/web 两处改序并补断言;②mirror 的 bypassActive 生产装配硬编码 false(红队 #3 的 bypass 支重演)——modes setMode/session_start 经 setBypassIndicator 同步,mirror 读 isBypassActive;③session_shutdown 不清 grants/spec 明文要求——clearSessionState 双钩子;④WB-01 域名规则应「先于 mcp 前缀规则」——装配序改为 web 先注册(URL 工具 host 特化优先,非 URL mcp 工具回落 mcp family);⑤ruleMentions 不识别尾通配 ask 规则——改前缀匹配;⑥P4-MC-04 矩阵测试头注释失真——诚实化并补 uiPrompts≤1 断言到端到端用例;⑦plan/auto 首调弹窗(红队 #2 增补态)补端到端;⑧PROBE11 残留删除。

38. **v1 未实现/不可达项(挂账)**:①P4-MC-05 的 busVersion floor 撤 claim 与「缺字段按 cached」未实现(adapter absent 下无消费方,重开条件=adapter 真机接入);②P4-MC-06 的静态 inventory 只扫 mcp.json(settings packages 扫描与 mcp.json 配置链未做)、green 判定无 cached 表达;③P4-FAM-05「headless/转发审批计入」结构性不可达——headless 走 fail-closed、subagent 转发路径在 promptWithPermissionOptions(不受 family first-seen 走),family 工具的转发 allow 在现架构无入口;重开条件=first-seen 弹窗接入转发机制。


---

## REVIEW-2026-09-22 修复批注(2026-09-22)

39. **#11 放行链缺口修复**:一次性 Allow 的记录点收敛到 `applyApprovalDecision`(交互 select、headless 转发 resp "allow"、promptWithPermissionOptions 三路必经);`allow_always_*` 落盘后记 rule-allow。#38③ 的「转发 allow 无入口」表述作废——显式 ask 规则的 promptWithPermissionOptions 即入口;一致性矩阵缺口闭合,新增 review #11 端到端用例(gate 放行 → adjudication 在 → mirror allow_once)。
40. **#13/#14 预算核算与降级次序**:降级循环计入段头(`## Rule details`)+ 连接符 + 条件内联块的 connector 位,预算为精确断言(≤budget);降级次序改为「条件 fold-in 先降 → 最大 always 次之 → 索引行尾部整行丢」,对齐 spec「条件规则先降为索引行」。
41. **#15 steer 钳制落地**:首触 steer 正文超 `DYNAMIC_STEER_MAX`(8K)时改发「按需 Read」指针行,不截全文(渲染红线对 steer 同样成立)。
42. **#16 便宜性修正**:指纹升级为文件级(mtimeMs+size,内容编辑可见;成本改为每 dir 一次 readdir + N 次 stat——spec「每 dir 一次 stat」表述在内容可见性需求下不可两全,取正确性,本条即偏差申报);tool_call 复用指纹缓存(collectRules 结果随指纹缓存,匹配工具调用零额外扫描);activatedNames 不再随指纹清空(每 session 一次语义保住)。
43. **#17 可写探测**:statSync 存在性 → `accessSync(dir, W_OK)`;不可写时真降级为 policy-only(不注索引),通知与行为一致;chmod 测试可行(本机非 root),已补。
44. **#18 reconciler 短路前置**:热路径(mtime 未变且上次无 skip)零文件内容读,entries 走缓存。
45. **共享实现进 lib(Standards #4/#6)**:新增 `lib/rule-text.ts`(ruleValueText / ruleMatchesId / isInsideDir),替换 4 份 ruleValue 提取、2 份尾通配匹配、guard 的裸 startsWith;25K 常量统一 import `MEMORY_INDEX_MAX`。**修实一个真 bug**:ruleValue 为 parser 对象时旧提取 `String(.value)` 失明(持久规则对 first-seen 判定/ruleMentions 不可见)。
46. **注释/死代码批清(Standards #1/#2/#3/#8/#9 + Spec #20)**:resolve 序 stale 注释 ×4、check.mjs 成功消息、types 注释指向旧文件名、memory/index 死常量与 paths 绑定、memdir 无变异重算、importers 无效三元、paths.ts 恒等替换、render/rules-paths 投机参数与 `@/abs` 双斜杠、session_recall 空文案 cwd 口径、overlay 死 disable 指令、effort-owner d) 用例实化、planPhase 生产者补齐、fresh-clone 守护。**(复查二轮修正:本条初版虚报两项——web-gov 注册序注释与 memory `void ctx` ×2 当时未实际修改,复查抓出后已补修;check.mjs 不可达分支保留,成功路径恢复输出。)**
47b. **修复批复查二轮(2026-09-22):四处自报失实修正**
    复查 subagent 亲证以下四项初版自报「已修」实际不存在(python 批量替换静默失败的再现,同 P4 running 事件):①#10 goal bus 移出 hasUI 门控(goal.ts 零改动);②contextBudget/memory 通道断言(文件中无);③web-gov 注册序注释;④memory `void ctx` ×2。**全部已补修**(publishGoalChannel 移至 hasUI early-return 之前,两通道对称;两条 readCoreStatus 断言入 rules-wiring/memory 测试;注释反转;void ctx 删除/参数收敛)。同批顺手:#13 块间连接符欠账补入核算((N−1)+(R−1) 个 `\n`);#16a 激活检测热路径改 cachedRules 内存 glob 匹配(真零扫描,冷路径保留全量回退);mirror allow_always 写失败改 fail-closed(与 firstSeen 一致);check.mjs 成功路径恢复输出;memory temp-write fallback 幽灵注释与 rules 头注释过时表述修正。**教训重申:python replace 静默失败是本仓事故主源——凡是「已修」自报必须以复查或实测背书。**

47. **择优认定(不修,挂账)**:①#5 writeJsonAtomic 使 model-profiles.json 每次写入均 0600(pm 仅创建时)——安全正向,保留;②#4 config.ts malformed 首读后 mtime 缓存内不再 re-warn——诊断降级可接受;③Standards #8 的 `as never`(context 注入对象 vs AgentMessage)——类型面成本高于收益,留;④#12 direct 形态生产装配 knownServers 恒空——配置 seam(`PI_CORE_MCP_DIRECT_SERVERS` env)已在 mcp-gov/index 接入,README 注明。

---

## 二轮深审修复批(2026-09-22,REVIEW-II)

> 来源:code-review skill 双轴全量深审(Spec 4 应修 + Standards 11 应修 + 实质性建议项)。台账自本批起 #48 连号;两项历史自报失实随批闭案(#47b② memory 通道断言本轮 S4 补真;#46 paths 恒等替换已删)。

48. **S1 effort 兜底翻转(pm 等价性主动让位 §3.3)**:`resolveEffortForMode` 无显式 effort(ModeConfig.effort 或 `:suffix`)时返回 `undefined`(原兜底 `"medium"`,DEFAULT_PROFILE_EFFORT 删除);modes 消费点 `if (!effort) return` 从死代码变为真守卫——profile 无 :effort 切 mode 完全不动 thinking level。两个 pm 随迁用例红绿翻转(index.test「defaults to medium」→「leaves alone」,断言 off)。P1-EF-06 d) 的 modes 侧守卫自此真实存在。
49. **readJson onInvalid 语义收紧**:onInvalid 回调 throw 现在原样传播(一次、真实 reason),不再被外层 catch 吞成二次 "malformed" 上报;文件头与函数 doc 更新。effort 的 `readSettingsObject` 改用 throwing-onInvalid 复现「corrupted settings.json 不可被 writeFastMode 静默覆写」守卫(与 pm permissions-loader #19 同型)。
50. **settings/model-id 收敛补完(P0-LB-01/04「P2 收尾全收敛」兑现)**:effort.ts 的 readSettingsObject/writeSettingsObject 与 permission-forwarding 的 atomicWriteJson 迁 lib/settings(0o600 经 opts.mode;forwarding 的 readJsonFile 保留——「任意类型 parse-or-null」控制流语义,非 settings 原语重复);profiles.ts 自有 parseModelId 改为 lib/model-id 薄适配(字段名映射,签名/测试不变)。**PLAN §1.4「×2 份 provider/model 解析」表述失实记录**:review 的 resolveModel 实为 "inherit" 哨兵解析,从来不是第二份 parser;真收敛对象只有 profiles 这份。
51. **C1 CJK bigram 分词(新能力)**:tokenize 对 CJK 连续段切 bigram(ASCII 词不变)——此前整句中文并入单 token,换措辞即失配,中文 lexical 注入实际不可用(二轮深审最重发现);中文单字停用词删除(bigram 下单字 token 不再产生)。MIN_TOKEN_OVERLAP=2 对 bigram 语义不变;#27 的英文标定结论不受影响(英文路径零改动)。
52. **C7 字节口径统一**:selection(selectForTurn 预算对比/会话累计)、policy(indexEntrypoint 封顶)、memory/index(60KB 计入标题+新鲜度头+整块,`slice(0,4096)` 死代码删除)全部 Buffer.byteLength——CJK 体量原低估至 1/3。
53. **A4 memdir 缓存键控+失效**:reconcile 缓存从模块级单例改为 per-memoryDir Map,键含文件名清单(namesKey)——删除/改名(不 bump 任何 mtime)也失效,索引死行不再永久滞留;同进程多项目互不污染。
54. **A5 注入热路径**:新增 `scanMemoryDirCached`(name:mtimeMs:size 指纹缓存,含 body);before_agent_start 与 context 两个 hook 共用——原每 turn 3 遍全文读(两处 scanMemoryDir + context 逐文件 readFileSync)降为指纹未变时 1 次 readdir+N stat、零内容读;`gitCanonicalRoot` 按 cwd 进程内 memo(原每次 memoryDir() 都 execSync git)。git root 变更需重启进程才可见(可接受,worktree 场景 root 不变)。
55. **S3 web family 认领限定 mcp 形态**:match() 先过 `canonicalizeMcpTool`(native/proxy/direct+knownServers)门再做 URL 提取;knownServers 解析抽为 `directKnownServersFromEnv()`(mcp/web 两 family 同口径);proxy 形态的 effectiveName(input.tool)同样过 URL_TOOL_HINT。非 mcp 工具带 url 参数恢复 passthrough(P4-FAM-02④)。p4 用例翻转(webfetch 字面名不再被认领)。
56. **S5 特异度分层(P4-MC-01 前缀优先级)**:resolveMcpVerdict 改为「精确名 > `mcp_<server>_*` > `mcp_*`」三层特异度优先,同层内 deny>ask>allow——`deny mcp_*` + `allow mcp_exa_search` 现判 allow(原被宽泛 deny 吞)。（2027-01-02 起由 #175 取代：deny 永远胜出，特异度只在非 deny 规则间比较。）
57. **S6+C5 family 规则形态内化**:RuleFamily 接口新增 `matchesRule(rule, canonicalId)`(mcp=ruleMatchesId;web=webfetch(domain:) 形态);`ruleMentions` 升级为 `familyRuleMentions`(带 family)。效果:web 显式 ask 规则可被识别→走 promptWithPermissionOptions 全弹窗(allow_always_local 可达,S6);family deny verdict 展示真实 deny 规则文本+真实 source(原为 allow 建议串+硬编码 "global",C5)。
58. **C3/C4/A3 broker 三连**:canonicalIdForEvent 复用 canonicalizeMcpTool(adapter 事件带 native `mcp__` 前缀不再拼出 `mcp_mcp__exa__search` 导致 adjudication 全 miss 误拒);mirror `start()` 防重入(先退订再订阅)+mcp-gov wiring 在 session_start 先 `mirror.stop()` 再重建、session_shutdown 补清理(订阅泄漏/双重 deny 计数);/core 面板 ruleSummary 换 ruleValueText(对象型 ruleValue 不再显示空串,#45 漏点再现的堵口)。
59. **memory 其余修复包**:C2 secret regex 修正(收尾引号可选+值类含 `=`,base64 padding/无引号 token 不再漏拦);C8 readLines UTF-8 chunk 边界 withhold(多字节字符不再产生替换符;position 只推进已解码字节,截断尾防死循环);C10 context 注入自选文本不再可能成为下一轮 recall prompt(过滤 customType user 块);C11 双导入器「本地编辑优先」(内容分歧 skip+note,不再静默覆写);C9 extractHost 移除 query 键(搜索词不是 fetch 目标)+预批准子域名匹配(`host === d || host.endsWith("." + d)`,非前缀伪造);S11 defaults search-channel description 与定版 content 同步。
60. **effort/rules 小项包**:S7 `--effort` flag env pin 下补 notify(返回值检查,与命令/picker 路径对齐);A7 ALL_LEVELS 加 `"max"`(pi-ai 原生 max 档此前被 isEffortLevel 过滤掉,模型最高档不可用);C6 syncEffortUi 的 appliesNow 默认改 `ctx.isIdle()` 口径(changed 回调不再以「立即生效」刷 working message 与 "(applies next prompt)" 自相矛盾);C13b /effort reset 通知不再谎报 currentSource(「control returns to profile/model default; currently X」);A8 steer 发送提取 `steerRule()` helper(两段逐字重复消除);A9 renderFor 死参数删除+globalHome 默认 `process.env.HOME ?? ""`(漏调 setRulesHome 时 @~/ 不再解析到空);C13a render 降级循环加「降级后更大则不降」守卫(小块不净增体量,极端情形走索引尾丢);review-run `void writeFileSync` 死代码与 import 清理;memory/paths sanitizePath 恒等替换删除(#46 闭案)。
61. **择优认定(不修,挂账)**:①A6 rule-families.ts 四职责(family registry/bypass 指示/sessionGrants/adjudication)拆分——结构重构风险大于收益,重开条件=P5 或下次 family 接入需求;②C12 yield 动态探测标记押注 pi systemPrompt 非累积语义——真机验证后定;③review-run 空 diff 守卫晚于 prepareWorkspace(白付一次 clone,TTL 兜底);④C6 的「run 中 changed 回调」无独立单测(fake host 的 isIdle 序列成本高),由 53 条 effort node--test 与真机冒烟覆盖。

## 对抗审计批(2026-09-22 二轮,红队 3 subagent)

62. **对抗审计修复(4 实锤 + 2 顺手)**:真实性轴全绿(#48-#61 逐条属实、15 测试无空转、计数吻合——未发生第三次自报失实);回归轴抓出 4 项修复残留并全部修毕:
①**C8b**:utf8SafeEnd 回扫上限 3→4——4 字节 emoji 序列恰在 chunk 尾时 lead byte 被孤立解码(红队实测产生替换符),修复后增补平面字符边界完整(emoji 边界用例);
②**C11b**:importFromHermes 存在性检查从 scanMemoryDir().entries(仅 valid)改为 existsSync——frontmatter 损坏的本地文件此前仍被静默覆写(invalid 用例);
③**C13ab**:降级循环 break 出口改为「整块丢弃最小 inline 块」——全部块小于索引行且无索引行时原样输出超预算,违反 #40「精确 ≤budget」不变量(30×40 字符 + budget 300 用例);
④**C1b**:中文高频虚词 bigram(我们/一个/这个…20 条)入 STOPWORDS 且 bigram 分支补停用词过滤(原只在 ASCII 分支过滤)——红队实测「我们需要整理一个计划」凭两个虚词 bigram 误命中无关记忆;信息密度低于英文词的固有松散由 #27 升 3 通道继续跟踪。
顺手:broker probe 前 stop 旧 mirror(throw 时不再遗留订阅);globalHome 惰性初始化(静态初始化会在测试 HOME 覆盖前捕获)。
**挂账(红队疑点,择优认定)**:broker direct 双拼 `mcp_exa_exa_search`(fail-closed 方向安全,adapter 真机接入时观测);Tab 补全 max 在模型原生含 max 时重复展示;effort 三处裸调 ctx.isIdle 与 syncEffortUi 防御风格不一(真实运行时 isIdle 恒在,extensions/types.d.ts:232);ALL_LEVELS_WITHOUT_XHIGH 无消费者(dead export);C2 人类句子误拦(`password: "my-password-is-long-enough"`)——over-blocking 声明内。测试 vitest **574**(+4)+ node--test 312 + 契约 17 全绿。

## memory v2 批（DESIGN-MEMORY-V2，2026-09-24）

67. **modes carve-out 判定外移（V2 唯一跨模块改动）**：任务约束「不动 core 其它模块」，但 D1 用户层（~/.pi/agent/memory/）的模型写入若不进 P3-PM-01 豁免，ask 模式下每次写用户记忆都弹审批，「自动化优先」不成立。改法：`memory/paths.ts` 导出 `isMemoryWritePath(path, cwd)`（两层根目录单一真相，guard 与 modes 共用防漂移），modes/index.ts 判定行换调它（净 -1 行，依赖方向 modes→memory 原本已存在）。豁免行为由新增用例钉住（memory-v2-storage.test.ts「modes carve-out skips the approval dialog for USER-layer writes」）。
68. **hermes 子进程 fallback 链不迁移（择优认定）**：hermes 的 direct→`pi -p` 子进程兜底（超时预算共享/交接/心跳/锁协调全套）整体不迁移，direct 失败=静默跳过记 `/memory` 诊断，下个钩子自然重试。理由：捕获类钩子（review/correction/flush）天然有下一次机会，fallback 链是 hermes 复杂度大头；重开条件=真机 parse_error 率实测偏高（spec §10a）。

69. **goal token 记账改四通道求和（cache-inclusive，用户指令 2026-10-01）**：`assistantTurnTokens()` 由 `input+output` 改为 `input+output+cacheRead+cacheWrite`（turn_end 与 agent_end abort 两条路径共用该函数，一处改全生效）。理由：pi `Usage` 四字段中上游 fork 只记前两个；prompt caching 下非缓存 input 只占真实处理量的零头，旧口径把 tokensUsed 低报约一个量级（实测样例：goal 全程账面 235K，cache 命中后 provider 口径为 M 量级）。影响面：bus goal 通道/`tokensUsed` 字段/compact 摘要渲染形状零变化，仅数值变大；历史 goal 记录不受影响（只增量、不回填）。已登记 FORK.md 白名单表 goal.ts 行。

70. **memory 召回机制修订（spec 2026-10-01-memory-recall-fix v3.1，MR-01..09）**：P3-ME-04 的「去重」由 messages 反查（`surfacedRecallKeys`，经宿主源码取证证实从未生效——投影 request-ephemeral 不回流）改为 **per-turn pin & re-project**：turn 首个 context 事件选取并 pin（query = 最后一条非 customType user 消息），turn 内所有请求重投影字节级同一块；`surfacedKeys` 收窄为纯计费判重（每文件每 session 扣一次，经 `selectForTurn` 新增 `isPrePaid` 谓词不再消耗剩余预算），投影永不抑制。匹配域改双域制：primary（title+description ≥2）或次级（≥1 且 body ≥2，v3.1 校准：≥4 对 3-bigram query 数学不可达）入选，body 仅同分 tiebreaker——body-only 命中永不入选。v1 的 session 级去重方案经对抗审查（F1）否决：会把 memory 修成「每 session 只在一个请求可见」。用例翻转：memory-v2-storage「AD1: never re-injected」改写为 v2 语义（prior block 不抑制重注入、不成为 query）；顺手修预存测试隔离 bug（mode-inherit.test「ignores invalid modes」未清环境变量——在 pi 会话内跑测试时 ambient `PERMISSION_MODES_INHERITED_MODE` 经 afterEach 还原泄漏，非本批功能改动引入）。**对抗 review 折入（2026-10-01,v3.2）**:F1 计费守卫测试补齐（40-turn 不重复计费 + 耗尽阻断新文件/已付文件不受影响两条 hook 级用例）;F4 删除 selectForTurn 耗尽早退（原实现把校准③要救的已付文件在耗尽态一并致盲——unpaid 由循环内 remaining 检查拦截,行为不变）;F5 `!prompt` 分支补 pin 空决定（与空选取路径对称）;F3 旧 P3-ME-04 主用例按 pin 语义重写（budget 断言移至 MR-05 直测,原 30× hammer 在 pin 下不再经过任何预算路径,用例名与注释已失准）;F2/F6/F7-F10 文字与 nit 同步（spec §4 残留、空选取吞 steering 话题登记 §7.5、注释缩进、CHANGELOG 双 Unreleased 合并、docs try/catch 措辞、MR-09① 逐元素守卫）。

71. **goal-hijack 修复（spec 2026-10-01-goal-hijack-fix，GH-01..06）**：`loadState` 在子代理会话（`PI_SUBAGENT_CHILD=1`，复用 modes/permission-forwarding 的 `isSubagentChildProcess`）跳过磁盘 goal 池收养；`reconcileFocusedGoalFromDisk` 同判定直接返回（实施中发现的补充守卫:10+ 命令/工具调用点 mid-session 重读磁盘池,loadState 守卫盖不住,GH-02b 用例钉住）；`queueContinuation` 顶部同判定早退（双保险，覆盖全部五个调用点）。根因：pi-subagents 同 cwd spawn 子会话 → goal 模块 session_start 无条件收养 `<cwd>/.pi/goals/` 活跃 goal 并武装续跑 → `<pi_goal_continuation>` checkpoint 占住子会话 agent loop → 派发任务 prompt 被拒（"already processing"），goal 活跃期间项目内 subagent 派发全部失败（events.jsonl 实证，2026-10-01）。父会话零行为变化（GH-05 红绿钉住：stash 守卫后仅子会话用例翻红）。测试侧：FakeHost 补 `idle`/`hasPendingMessages` ctx 选项（fidelity 缺口——缺后者时 product 的 try/catch 吞掉 TypeError 直接 return，续跑在 fake 里从未武装，属既有 harness 缺陷顺手补）。**对抗 review 折入(2026-10-01,v1.2)**:F1 测试运行器 env 纪律——run-tests.mjs 顶部 + 契约套件 setupFile(test/contracts/env-setup.ts)剥离 PI_SUBAGENT_CHILD/PI_SUBAGENT_PARENT_SESSION/PERMISSION_MODES_INHERITED_MODE(子代理内跑套件曾假红 6 goal + 2 contracts 用例,reviewer 实测复现;测试一律建模父会话语义,需子语义的测试自行置位);F2 GH-04 工具集断言补齐(FakeHost setActiveTools 从空操作改为记录);F3 GH-03 用例注释区分力边界(绿由 GH-02 保证,belt 走查覆盖,spec §3 预留路径);F4/F5/F7/F8 台账同步(FORK 补 reconcile 差异、spec §5.3 登记子会话写盘不可达的既有防线及失效条件、PROGRESS 计数、CHANGELOG 双 Unreleased 再合并)。

## 架构优化 8-batch（2026-10-02 起，方案 v2 经 2 轮 glm-5.3-flash 对抗审查定稿）

72. **不变量 4 表述精确化 + plan gate MCP 形状泄漏修复（B1 / 候选 C1）**：modes plan gate 的 MCP 形状判定原是 0.99-adapt 批引入的私有 `__`-only 正则（modes/index.ts `MCP_TOOL_NAME`），与 authority 已分歧——全单下划线 `mcp_exa_search`、proxy（工具名 "mcp" + `input.tool`）、direct-named（knownServers 门控）、裸 `mcp_*` 在 plan 只读 gate 全部穿透（invariant 4 的 single authority 结构上不可达：family.ts import modes/rule-families + permissions，modes 反向 import 即 P1→P4 倒挂成环）。修法：canonicalizeMcpTool 的纯函数核心下沉 `lib/mcp-shape.ts`（零 extension import，5 分支逐字保留），family.ts 组合之（对外签名/行为不变；`directKnownServersFromEnv` 同步下沉并由 family re-export 保持 web-gov import 面不破），modes plan gate 改消费同一底座（knownServers 从同一 env 解析取）。不变量 4 语义精确化为「authority = canonicalizeMcpTool（对外唯一入口）；shape 判定底座 = lib/mcp-shape.ts（authority 与 plan gate 共享）；禁止第三份实现」。行为变化：plan gate 从放行变拒绝上述 4 形态（bug fix，红绿 pin：modes/index.test.ts 4 条 shape pin + p4-families.test.ts authority 回归）。对抗审查处置：Round1 F1/F2 采纳（knownServers 参数化、文档同步三件套）；Round2 F3 采纳（5 分支枚举按 regex1/regex2/passthrough/proxy/direct 重写）。

73. **goal monolith 结构性拆分（B7 / 候选 C3，分步推进）**：goal.ts（~2500 行六合一 closure）按 DECOUPLE-PLAN 已验证模式分步拆分。已完成并三绿：step 1 continuation loop → `goal-continuation.ts`（三 loop 变量收进 module，idle probe + emit seam 注入，7 条直测；GH-03/g谓词逐字保留；statemachine 零改动全过）；step 2 completion-audit flow → `goal-audit-flow.ts`（ledger 三事件 + started/rejected/passed emits 经注入 seam，auditor 可注入，3 条直测）；step 3 pendingGoalAchievement 归入 audit 域（createPendingAchievementSlot）。**验收缩水记录**：goal 的 B7 验收原定「goal.ts 退化为 thin pi adapter」——状态机核心（persist/setGoal/replaceGoal/stopActiveGoal/loadState/池管理/记账）与 confirmation intent 粘合状态仍居 goal.ts（confirmation 的验证/对话框半边本就在 goal-draft/goal-questionnaire 有家），thin adapter 终态未在本批达成；已拆出的三个 module 均可独立直测。FORK.md P2-GO-06 上游跟进条款同步改写为结构性 fork 自持（上游 cherry-pick 通道放弃，diff 仅作人工参考）。终审对抗阶段对此缩水复核。**〔2026-10-08 关闭；2026-10-09 重开〕**原以 P2-2 四步落地为由关闭（见 #118）；用户以真实 `createGoalLifecycle` 调用复现读入口泄漏活引用 + 四静默原语仍公开（见 #120），关闭条件不成立，重开。

## memory 召回 v2 批（2026-10-02，spec 2026-10-02-memory-recall-v2 R1）

74. **MR-01/03/04/05/06/09 被整体取代（R1/D1-D3）**：前序 spec 2026-10-01-memory-recall-fix 的 per-turn pin & re-project、MR-03 query 快照、MR-04 双域词法、MR-05 计费判重、MR-06/09 缓存纪律随 request 级投影一起删除——词法召回（`selection.ts`）与状态机（`recall-session.ts`）整文件移除，代之以持久化一次投递 + LLM 清单选择器（`recall.ts` + `selector.ts`）。理由：实测 27 session/1253 request 复盘，request 级尾部重投影 = 4878KB 未缓存注入字节（持久化一次后 160KB，≈30×），且 run 级 pin 使 steer 消息（11% 用户消息）永不重选（RC-1/RC-2）。MR-08（已读抑制）与 MR-02（预算重置）语义保留但改为历史推导（RV-07 / compactionSummary 窗口）。

75. **删除的用例逐条登记（replace, don't layer）**：`recall-session.test.ts`（8 用例，被 `recall.test.ts` 11 用例取代）；memory.test.ts 的 `P3-ME-04 per-turn lexical injection`（1）、`P3-ME-04 lexical selection determinism`（1）、`MR memory-recall fix v3.1` describe（8 + isPrePaid 直测）、`C1 CJK bigram`、`C7 字节口径`（原则移入 recall.test 用例 9 的 CJK 截断）、`C1b 功能词 bigram`（词法门已不存在）；memory-v2-storage.test.ts 的 selection pooling 与两条 AD1 用例改写为 RV 语义（fake selector + before_agent_start；AD1 计费语义翻转 → RV-06 硬判重）。`P3-ME-09 resilience` 从 throwing context handler 改写为 throwing recall 路径。

76. **前序 spec 更正（2026-10-01-memory-recall-fix）**：①v3.1 校准②「before_agent_start 载荷无用户文本」在 pi 0.99.1 不成立（`BeforeAgentStartEvent.prompt` 存在，types.d.ts:688-698；`BeforeAgentStartEventResult.message` 持久化为 custom message，:1077-1081 + agent-session.js:1547-1556——已双通道静态核实 + 契约/单测钉住）；②§7.5 F6「steer 不重选是设计代价」结案：RV-01/03 改为每条真实用户消息一次选择（message_end 兜 steer，before_agent_start 承 prompt 路径）。

77. **召回常量不进 `CONTEXT_BUDGET` 发布对象（D10/S3 例外）**：`RECALL_*` 常量入住 `lib/context-budget.ts`（预算权威单一居所），但刻意不加入 bus 发布的 `CONTEXT_BUDGET` 对象——rules-wiring.test.ts 钉住对象形状，召回无外部消费方。风险由该测试承担（加字段必红）。

78. **附记 A.1 ③ 顺手修复（评审增量）**：automation 写入路径对「body 自带完整 frontmatter 的 op」叠双 frontmatter，correction 的 description 对索引不可见（实证：project 层 `pi-memory-recall-reinject-symptom.md`）。修法：`store.ts` `hoistLeadingFrontmatter`——前导 frontmatter 块的字段提升、body 取其 body-part；红绿钉住（memory-v2-consolidate 新 describe）。

79. **R3 实现范围与 spec 行完全对齐（2026-10-02-memory-recall-v2 R3）**：glob 上提（lib/glob.ts，rules re-export）、paths: 解析与作用域过滤（splitFrontmatter 仅内联列表——块列表行本就整文件判无效，属解析器现状而非新限制）、policy user 索引过滤、automation 三提示词路由指引 + store apply 层 user→project 重路由（projectKey 为 sanitized 目录尾段启发式，worktree 目录会露出 worktree 名——可接受，已注释）、importer 外项目条目改路由（找不到项目层 = skip+注明，替代旧「进 user 层加前缀」——migration 两条用例随之改写）、/memory 错层诊断。**无偏差**；migration 断言改写按 spec §7 R3 行明示登记。

80. **scopeMatches 的目录本体匹配（RV-14 实现细节）**：rules glob 引擎按语义不把 `dir/**` 匹配到 `dir` 本身（激活语义是文件）；召回作用域要「该项目含根目录」。修法：scopeMatches 对每个模式同时尝试 root 与合成子路径 `root/__scope_child__` ——不改 glob 引擎（rules 语义零影响），语义差异收在唯一消费点。

81. **TR 实施与 spec v1.1 的两处偏差(2026-10-02-core-tool-renderers)**:① 结果头行弃用 spec 示例的 📎 emoji,纯文本 + muted 着色(用户视觉口味克制,spec 自审 R6 补录);② B 的 resultStatus 用「Container 包装 + 追加行」而非 spec v1 初稿的改写文本(v1 自审 R1 判定初稿无效,修订版即实施版——builtin 从 details 渲染 diff 时不读 content text)。零包装规则:无 then_run 的 write/edit 返回原组件引用。

82. **goal notes 无 spec 直做(2026-10-02)**:resumeNote/userNote 为用户当日直接请求的小特性,无对应 spec 文件;按仓库纪律以测试+台账钉住。设计要点:resume note 为一次性内存态(不落盘,防重启后陈旧指示);user note 为 record 持久字段且仅用户可写(/goal-note)。ledger 未加事件类型(避免触碰 goal-ledger 三处 render switch;notify+持久化已可观察,后续需要再补)。

83. **recall v1.2 修订(2026-10-03,用户实机体验驱动,cctui handoff §3 诊断材料,取代 spec v1.1 三处)**:① D4 默认 waitMs 4000→0 —— 实测阻塞 before_agent_start 串行链导致 Enter→上屏延迟;② RV-03/04 投递改完成驱动:挂起选择一完成即 sendMessage(triggerTurn:false) 入 pi pending custom 队列,宿主在下一个 turn_end(最早=首条模型消息结束)落盘 —— run 内 request #2 可见、run 结束下一轮 request #1 可见,取消「continues=true 门控 + run 结束丢弃」(onTurnEnd 入口删除);③ agent_end 不再 abort 在途选择(晚到照样投递),latest-wins 改由下一条用户消息的 before_agent_start abort 承担。投递时重滤用消息时快照的惰性 thunk(选择期间新读文件仍排除)。display:false 隐式性双 TUI 源码核证。测试:recall.test.ts 3/4/5 重写、wiring 18 改完成驱动断言 + display 隐式断言。


84. **memory shutdown flush 推翻(2026-10-03,spec 2026-10-03-memory-exit-flush)**:DESIGN-MEMORY-V2 §4 的 `session_shutdown(reason≠reload) flush(10s 硬顶,静默)` 一项被整体推翻 —— 实测根因:宿主串行 await 全部 shutdown handler 且无超时兜底,主模型(glm-5.3)在真实 23KB 尾窗上冷调 11-12.4s、cache 命中仍 10.5s(瓶颈=生成速度 ~70tok/s,非 prefill),每次长会话退出必打满 10s 且 applied=0 纯浪费。替代:shutdown 只原子落盘 cursor 相对后缀 60 条到 `~/.pi/agent/memory-queue/`(P0-CT-09 已登记),下一同项目 session_start 后台 drain(≤5 条/次、≤3 次/条、projectsDir 精确路由、7 天/2MB GC)。compact flush(session_before_compact,60s 跟 event.signal)保留 —— 其挂在本就等待且可 Esc 中止的路径,非退出卡顿源。配套修复(对抗审查 A1):session_start 重置全部每会话闭包态 —— 原实现里 /new,/resume,/fork 后已死的 AbortController 会静默杀死全部 automation(现存 bug,独立于本 spec 成立)。附随:side-channel 模型回退链改 `model → recallModel → 会话模型`(llm.ts resolveModelRef 单一实现,selector.ts 委托,D3 语义不动)。

85. **compact flush 保留条款推翻(2026-10-03,arch review C2,用户批准)**:#84 明确保留的 `session_before_compact` 60s awaited flush 被推翻 —— 巡查发现 12s 退出停顿只是被搬家而非消灭:宿主对 compaction 同样串行等待,每次 /compact(≥3 用户轮)在侧通道生成上等待 ~10s(上限 60s)。替代:compact 与 shutdown 共享 `stageUnextractedTail`(同一 queue seam,cursor 相对后缀、clamp ≤60×2000 字符、原子写、同 sessionId 记录替换),下次同项目 session_start 后台 drain;runOps 的 "flush" kind 与 FLUSH_COMPACT_MS 随之删除。用户指示原话:「Compact 其实不太需要记忆,改成 queue seam 也可以」。测试:compact 两测重写(零 LLM + stage 记录断言)。

86. **json-lift 归一的轻微行为面变化(2026-10-03,arch review C4)**:四处手写的「模型文本捞 JSON」归一到 lib/json-lift(canonical 顺序:fences 文档序后先 → 整文 → 字符串感知平衡 span 文档序 → 最外层切片;每 candidate 先原文后修复变体)。行为升级三处:① memory llm/selector/review 三消费方现默认启用 BOM+尾逗号修复(原仅 modes classifier 有);② selector 修掉字符串感知缺口(value 内 `}` 断 span → 静默 parse_error,recall v2 新代码);③ review extractVerdictBlock 的兜底在「fence 可解析但非 verdict 形状」时也生效(原仅在无任何 fence 可解析时)。多顶层 object 时谁先命中由各消费方 payload 校验决定,顺序差异已在 lib 头注释记录并有测试钉住。

87. **goal auditor 拒绝块统一(2026-10-03,arch review C6)**:goal.ts before_agent_start 里两份手抄的 [AUDITOR REJECTION] 注入(上游 capyup/pi-goal 继承的复制漂移)收敛为 goal-prompts.ts 的单一 `auditorRejectionBlock(report, goalId)`。选择丢弃 active 分支的 `completion_requested` 门:探查(R2 复核)证实 `audit_result` 唯一写入者 `runCompletionAudit` 必先 append completion_requested(goal-audit-flow.ts:91-98),该门在「append 成功」前提下不可达;DEVIATIONS 前提措辞:completion_requested 的 append 被 try/catch 静默吞,撕裂写世界里两分支统一后行为恒等(paused 的无门行为反而更安全)。行为面变化:paused 分支 header 从 `[AUDITOR REJECTION]` 变为带 goalId(与 prompt 族 marker 格式对齐);无测试 pin 过旧注入(补了 builder 直测)。纯搬移部分:渲染三件套 → renderers.ts,oneLineSummary → goal-core.ts,行为零变化。

88. **alt+t 归属 effort + 单档模型零写入守卫(2026-10-03,arch review C5 Move A)**:modes 的 THINKING_LEVELS 硬编码六级表 + 写探测循环删除,alt+t 由 effort 注册并与 ctrl+shift+e 共享 cycleShortcut handler(纯决策函数 decideCycleShortcut:write/noop/unavailable 三态)。修复两处用户可见行为:① 单档/clamp 模型下,旧循环最多 6 次把被 clamp 候选写进持久化 explicit 槽(②>③ 整 session 压制 profile effort,仅 /effort reset 可解)——现 noop 只通知零写入;ctrl+shift+e 现存的同类单档污染同修。② 循环改为模型感知(getUserFacingLevels,alt+t 额外含 off;ctrl+shift+e 保持不含 off)。effort.md en/zh 自「modes 注册」现状描述更新为目标态。modes 侧负例测试钉死双注册不可能(registerShortcut 为 per-extension Map.set 静默共存)。DEVIATIONS #15(alt+t 归入所有权链②)语义不变——两实现本就经 owner。

89. **modes profiles 有状态半边迁 profile-apply.ts(2026-10-03,arch review C5 Move B)**:lazy 首激活/reload 重盖章/entry 恢复覆盖 flag//model-profile/alt+i/--model-profile 自 index.ts 迁入 ProfileController 工厂(deps 注入 getMode/onStateChanged/sendList);四个保真点逐字保留(①lazy 在 apply 路径非 init;②重盖章仅内存不改盘;③entry 恢复覆盖 flag;④undefined effort 不碰思考档)。frozen entry activeProfile 字段形状不变(persistState 读 controller.active)。纯内部搬移零行为变化,456 modes 测试全绿含全部 profile 用例。

90. **session_recall 前置 bug 修复 + 有界异步扫描(2026-10-03,arch review C8 + R2 P1-1)**:① `sessionsDirFor` 命名修复 —— 原用 projects 层的裸 sanitize 形态,pi 的 sessions 层实为 `-${sanitizePath(cwd)}-` 包裹横杠(实机 51/53 目录 + 本 session 自身路径实证),导致工具真机恒返回空(消费者仅 session_recall 一条链);修复后工具真机首次可用(CHANGELOG 记)。② 扫描异步化(fs/promises 有界读,不再卡事件循环)+ 三重上限(200 文件/单文件 1MB 有界部分读——R1 的整文件跳过设计因系统性丢弃最新大会话被否——/总预算 8MB)+ 透明度行(scanned/truncated_size/budget/bytes;budget 截断才提示收窄 query)。披露:单条 >1MB 行不可匹配(此类行本被 extractText 排除);预算挤占使旧小文件可达性低于跳过方案(近期优先取向,spec §5.4 记录)。

91. **随手修四项(2026-10-03,arch review)**:① memory 两处手写 settings.json 读取(automation.ts loadMemorySettings / yield.ts staticProbe)改走 lib/settings readJson —— 回退语义逐字保持(missing/malformed → 默认,静默);删 AutomationDeps.now 死成员(声明后零引用)。② lib/glob globToRegExp 加模块级 Map memo(rules tool_call 热路径曾每 glob×每 path 重编译;模式集来自规则文件,天然有界,不设逐出)。③ queue drain 并行化:≤5 条记录由串行(最坏 5×20s)改 Promise.allSettled(最坏 max(20s));前提写明 applyMemoryOps 全同步(事件循环下原子,无 corpus lost-update);两个语义变化:串行版 infra 失败 catch→return 中止整个 drain 的行为消失(各记录独立尽力),QUEUE_DRAIN_MAX 保持只数 eligible 记录。④ memory 三处防御式 sessionManager cast(historyFor 的 buildSessionProjection / 两处 getBranch / sessionIdOf)收敛到 modes/session-branch.ts 读取器(session-branch 补导出 readSessionProjection;getBranch 读取后局部统一 shape cast,防御探测归读取器)。

92. **C1 memo key 加宽 + code 审查 R1 修复(2026-10-03,arch review)**:① C1 identity memo key 实现为 `${root}\0${toolName}\0${toolCallId}`(spec §1.1 初稿为不含 toolName 的简式)——toolCallId 单独不唯一(不同 tool 的消息可共享 call id),加宽后有碰撞负例测试钉住;spec 文本同步。② code 对抗审查 R1 的 P1 修复:session_recall 消费循环 limit-break 时显式 `iterator.return()` 关闭挂起的 async generator(否则 reader 的 finally 不执行、FileHandle 泄漏,命满即泄,长会话累积 EMFILE);P3-1 drain 诊断聚合单点写入、P3-2 identity 保留成本披露。详见 REVIEW-2026-10-03-arch-followups-code-r1-adversarial.md。

93. **code 审查 R2 处置补正(2026-10-03,arch review)**:R2 ACCEPT 但抓出 R1 处置的两处虚记 —— P3-2(projection.ts 保留成本披露)与 P3-4(ledger.ts re-arms 措辞)的替换脚本未断言匹配、实际未落地即记账;本轮以断言 + grep 复核真正落地(虚记教训与既有台账纪律条目同源:处置必须逐条对文件验证)。附 R2 report-only 两项采纳:drain 聚合的 flushes/lastFlush 现按 applied>0 计数(旧版 ops.length>0 即计;仅 /memory panel 诊断面、无测试钉住、语义更准——真写入次数);session-recall finally 注释缩进归位。

94. **policy 文案路径不一致修复(2026-10-03,project memory core-memory-policy-path-mismatch)**:POLICY_COMPACT 静态文案写 `PROJECT memory (<project>/memory/)`(字面项目目录)而实现(resolveMemoryPaths)读写 `~/.pi/agent/projects/<git-canonical-root>/memory/` —— 2026-10-02 有 session 按字面把记忆写进仓库根 memory/(不入索引/recall;当日已合入 canonical 并清理)。修复:POLICY_COMPACT 常量改为 `policyCompact(projectMemoryDir)` 函数,注入真实绝对路径 + 显式「NOT in a memory/ directory inside the repository」防复发子句;buildPolicyInjection 与 degraded 注入点(index.ts policy-only 分支)均传入实际 dir。回归钉:单测断言插值路径出现/字面形态消失(memory-v2-storage)+ e2e 注入断言(memory.test P3-ME-03)。

95. **/memory 面板 recall 状态误标修复(2026-10-03)**:面板 reason 原逻辑「machine 为 null 且 recallModel 已配 → 报 'recallModel unresolvable'」——但 machine 只在 before_agent_start 时创建,新开 session 尚无 agent turn 时面板把「尚未尝试」误标为「unresolvable」(实测探针:真实 registry 下 resolveModelRef('CPA/model-fast') RESOLVED,headless 复现 on;用户重启后面板仍报 unresolvable 即此误标)。修复:/memory 处理器报状态前先 ensureRecallMachine(cctx) 重试(幂等、无 LLM 调用);真不解析时仍如实报 unresolvable。双测钉住(panel 自愈 on / 真 unresolvable off)。

96. **review 提取挪 agent_end(2026-10-03,用户设计决策)**:bulk 整理(review)从 turn_end 门槛命中即开火改为 run 结束(agent_end)时判定开火——完整 run 为提取快照单元(不再从进行中对话提取)、单 run 至多一次 LLM 提取、cursor 推进缩小 shutdown/compact stage 尾窗(与 latency 拆解结论②对齐)。correction 留在 turn_end(6-part 窗口靠新鲜度,挪走会被长 run 挤出丢纠正)。新增:REVIEW_MAX_PARTS=60 suffix 上限(queue-clamp 对齐,防超长 run 单次 prompt 无界);空窗口守卫(cursor 以来无新内容 → 重置计数器不发 LLM——旧版会对空对话开火,既有测试依赖该行为,已改为提供 sessionEntries)。测试:全量 review 用例加 agent_end 触发点 + 新增「turn_end 达阈但 run 未结束不开火」节奏钉。turn_end 保留计数与 correction。

97. **pi 1.0.x 适配:依赖矩阵全量升级与 peer 上界放宽(2026-10-03,spec 2026-10-03-pi-1.0-adaptation,计划对抗 2 轮)**:devDeps 四包(pi-agent-core/pi-ai/pi-coding-agent/pi-tui)0.99.1→1.0.1;peerDeps 三条 @earendil-works 上界 `<1.0.0`→`<2.0.0`(floor 不动:pi-ai >=0.86.0、其余 >=0.87.0)。上界取舍:`^1.0.0` 会丢 >=0.87 旧宿主支持故不取;`<1.1.0` 逐 minor 放行维护摩擦大(earendil 家族 lockstep 发版)故不取;**1.x minor 未逐一实证,接受三门禁+契约套件(pi-host-semantics ③④⑤⑥ 直 import 真包)兜底,出问题回退 peer 上界**。证据:四包 0.99.1→1.0.1 对 core 全部 34 个直接 import 符号 additive-only(pi-tui 仅 :8/:28 两条 export 行扩充,pi-ai 仅 JSDoc 措辞,pi-agent-core d.ts 零删除);唯一代码适配 = modes 测试 fake host 补 `registerToolRenderer` no-op(1.0.1 ExtensionAPI 新必选方法,core 生产代码未用到)。codemode 交互钉测试 2 个:ask 档本体静默放行是设计行为(安全边界在嵌套调用逐工具 gate——上游 tool.js:5-9/execute.js:304 嵌套调用走完整 tool pipeline,此为上游文档化事实非钉测试);plan 快照/恢复与 codemode active 共存(两步构造防假绿)。ask 档是否应对 codemode 本体 prompt 属产品决策,记「不做」。

98. **AR1005-JS json-lift 字符串保真 + 惰性候选(2026-10-05,spec 2026-10-05-core-architecture-reliability §3)**:① repair 由不识别字符串的正则 `/,\s*([}\]])/g` 改为字符状态扫描(跟踪双引号字符串与反斜杠转义;仅字符串外「逗号+JSON 空白+`}`/`]`」时删除该逗号及空白)——文档同时存在真实尾逗号时字符串正文不再被改写(基线已复现:`"literal ,} sequence"` 被改成 `"literal } sequence"`;JS-T01/T02 先红后绿钉住)。② 候选生成改为私有惰性 generator(jsonCandidates 收集、liftJson 直接迭代),阶段 1/2 成功时 balanced span 扫描不再执行(JS-T07 用模块内计数 seam 以操作次数断言,不用机器毫秒门槛);候选顺序与 Set 去重语义同基线逐字一致。③ 按规格 AR1005-JS-03 **保留** balancedObjectSpans 既有恢复规则:仍需 span fallback 的畸形输入保留平方最坏情形(本批披露不修;后续如优化须独立建立差分语料,不得顺手改容错能力)。④ 新增模块内测试观察导出 `_spanScanCountForTests`/`_resetSpanScanCountForTests`(规格允许的私有候选生成 seam 计数替身;非跨模块候选协议、不进包 exports、不入工具 schema)。⑤ docs en/zh lib.md 补 json-lift 表行(0.2.1 C4 批的文档遗漏,本批一并补齐)。四消费者连接钉测试各一(classifier/selector/ops/review verdict)。

99. **AR1005-RC recall 生命周期(2026-10-05,spec 2026-10-05-core-architecture-reliability §4)**:① RecallMachine 增终态 `dispose()`(幂等不可逆;abort 保持可复用重置);每请求 generation + AbortController + 等待 timer + cancelled resolver —— 新消息/abort/dispose/机器替换立即失效:在途 await 即时返回 null(不挂死在忽略 abort 的 selector 上;规格只要求「立即/有界」,cancelled-resolver 给到立即),晚到完成零 history 读取/零投递/零状态污染。② `onUserMessage` total promise(RC-02):入口与延迟段全部抛错收敛为 null + 每失败请求至多一条 `diagnose` 诊断(新增可选 dep,默认 no-op,wiring 接 console.log);selector 同步 throw 用 `Promise.resolve(...).catch` 归一(已 settled 原生 promise 保持同一性,零额外 tick)。③ RC-03:deferred 仅在 deliver 同步成功后提交 runDelivered/deliveries(旧版 assemble 内先记账,deliver 抛错时假标记已交付 + unhandled rejection);immediate 维持「返回即已交付」约定不变。④ wiring(RC-04):session_shutdown 任意原因同步 dispose(独立 handler,与 automation 的 shutdown 并存);session_start 防御性 dispose + 清 label/prompt 标记/recallOffNotified;ensureRecallMachine 在 label 变更/关闭召回时先 dispose 旧机。正常 agent_end 不 abort/dispose(v1.2 语义保留,DEVIATIONS 历史条目继续成立)。⑤ 契约 AR1005-RC-HOST 先登记后测试(§13.1 四行一并登记);unhandledRejection 验证用隔离子进程(rc-host-scenario.ts 由 bun 显式拉起 —— node strip-only 模式拒收参数属性,且 vitest 下 process.execPath=node 时包 exports 封锁深路径 import,故 loader 走相对路径);基线红证据:SCENARIO_UNHANDLED + exit 2。⑥ 旧缺陷测试均以 stash 方式在基线确认红(recall.test 8 红 + memory.test T09 3 红)。

100. **AR1005-AU audit 预中止与 session 释放(2026-10-05,spec 2026-10-05-core-architecture-reliability §5)**:① AU-01 封套顺序改为「先建立内部取消结果监听与清理 → 连接外部 signal → 立即检查其当前状态」:预中止的 update_goal 不调用 auditor、不启动新模型工作,直接走既有 rejected outcome 文案(goal remains active);started 事件与 completion_requested/audit_started/错误 audit_result 台账语义保持("started = 流程被请求"而非"模型已启动");timer/外部 listener/内部 listener 全部退出路径释放。② AU-02 auditor:session 创建一解决即进入覆盖全部剩余生命周期的 try/finally —— 创建期间取消:不 prompt、dispose 恰好一次;subscribe/prompt/unsubscribe 任一异常仍 dispose(unsubscribe 与 dispose 各自 try/catch 守护,一处抛错不跳过另一处);创建失败(无 session 对象)不调用不存在的 disposer;flow 超时/中止返回后的晚到完成只清理资源、只产出 aborted 错误 outcome,绝不补发 passed。③ 新增 `sessionAdapter` 内部测试 seam(受控 adapter 对真实 createAgentSession,单一宿主边界非全 mock 间接层,规格 AU-02 明示允许)。④ 基线红证据(stash):AU-T01/T03/T04/T05/T06a/T06b/T06c 七项红(基线预中止仍调用 auditor 并产生 "Auditor error: Auditor aborted." 文案;session 泄漏路径若干);AU-T02/T05-flow 为附加钉(基线 a01a083 已覆盖,保留为回归面)。

101. **AR1005-FU then_run 展示解释权收敛(2026-10-05,spec 2026-10-05-core-architecture-reliability §6)**:① 新增纯解释模块 `action-fusion/outcome.ts`(规格允许的"仅包含纯结果解释的内部 module"):结构化 `details.thenRun === "succeeded"` 为第一权威(未知字段值不强断为成功——生产今日只写 succeeded,failed/skipped 走 throw);文本兼容为行锚定(协议行 = 以 marker 起始的行,或生产 text block 开头),不再任意行中子串 includes;历史 `ok` alias 仅在文本兼容层保留。renderers.ts 不再持有第二套 marker 常量/判定优先级。② FU-02 能力探测:renderResult 消费 `ToolRenderContext.args` / `.isPartial` 与 `ToolRenderResultOptions.isPartial`(契约 AR1005-FU-HOST 以编译期 type-level 钉在真包上——字段被删则 contracts 门禁的 tsc 先红;运行时缺字段的保守回退由结构化缺字段替身测试覆盖):args 在场而无 then_run → 永不包装(正文含 marker 也不);partial → 无终态;args 不可得(旧宿主)→ 旧扫描行为。③ 成功 UI 文案保持 "✓ ok" 设计,协议 token 不改名为 ok;fusedCount 维持仅按结构化成功计数(B6 语义);解释不改写 content/details。残留披露:无结构化来源且日志伪装成完全相同协议行时,纯文本历史无法无歧义判定(规格明示接受)。④ 基线红证据(stash -u):tool-renderers 3 测试红(T04 零包装、T06 生产 succeeded 徽标 + T02 结构化压制、行中 prose 误配);then-run.test 的 FU 组因 outcome.ts 在基线不存在而整文件失败(模块缺失红),其行为红由 tool-renderers 侧同语义断言兜底。

102. **AR1005-GO-A goal 计时余数(2026-10-05,spec 2026-10-05-core-architecture-reliability §7.2)**:① 新增 `goal/goal-accounting.ts` 时钟模块(四能力:begin 开新段且保留该 goal 余数 / settle 结算 floor((elapsed+carry)/1000) 并保留余数、null 表示无活动段由调用方 begin / preview 只读预览 / pause 丢段保留余数、forget 释放完成或清除 goal 的余数);goal.ts 的 `accounting` 双可写变量删除,知识集中。② 旧缺陷:accountProgress 每次 `Math.floor` 后无条件重置 lastAccountedAt —— 8×250ms 工具结束事件把真实 2 秒记为 0 秒(基线红证据:`actual: 0, expected: 2`,FakeHost + 注入固定时钟)。③ 时钟 seam 经 goal factory 第二可选参数注入(`deps.now`,装配不传 → performance.now 单调时钟);updatedAt/ledger 时间戳仍走既有 Date.now/nowIso 墙钟。④ GO-A-02 冻结取舍:落盘仍整数 activeSeconds、不加 carryMs 字段、不迁移旧记录 —— 重启至多丢当前段未持久化的亚秒余数(规格明示接受,不得回退为逐事件丢失)。⑤ setGoal 在 goal 永久离开(null/complete)时 forget 余数;paused 保留(removeFocusedGoal 为无调用方死代码,未接线)。⑥ GO-B(同事件读取收敛)为独立后续提交,本提交不动 persist/reconcile 的读取结构。

103. **AR1005-GO-B 同事件读取收敛(2026-10-05,spec 2026-10-05-core-architecture-reliability §7.3)**:① accountProgress(用量行为入口,GO-04)创建每事件 `{ goal }` 读取上下文:reconcileFocusedGoalFromDisk 以可选 `captureDiskGoal` 填充刚解析的聚焦盘上 goal,persist/syncGoalPromptFromDisk 在上下文在场时复用其 objective、不再 mergeGoalPromptFromDisk 重读重解析。② 语义边界:上下文仅同一同步调用段有效(无 path-keyed 缓存、不跨事件、不跨 await);下一事件重读池并观察外部 objective/status/autoContinue/删除(GO-T09 钉);零 usage 早退保持在 reconcile 之后(外部取消/删除检测不跳过);全池 reconcile 与 preserveMemoryUsage max 合并不变;命令、无上下文 persist、状态转换、await 后路径均 fresh read;writeActiveGoalFile 的路径/symlink 检查与原子写全保留(仅减少读取侧重复解析,未触碰写侧安全)。同步段外部读取时点 = 事件开始 snapshot,不新增跨进程事务隔离。③ 操作次数证据:goal-files 增测试观察 seam `_parseGoalFileCountForTests`(计数替身,非公共协议);基线红:单事件 4 解析(池 3 + persist 合并 1),修复后 3;benchmark 1/10/100 goal → 每事件 N 解析、零额外聚焦读(基线 N+1),O(N) 池扫描按规格保留。④ 本项与 GO-A 独立验收:GO-A(计时)先红 `0 ≠ 2` 后绿;GO-B(读取)先红 4 解析后绿 3。

104. **AR1005-RU 规则激活整轮预算(2026-10-05,spec 2026-10-05-core-architecture-reliability §8)**:① 新增 `rules/activation.ts` 激活预算模块(规格 §8.2 建议形态):turn = turn_start → 下一个 turn_start,同 turn 全部 pi-rules-activate content.length 累计 ≤ DYNAMIC_STEER_MAX(JS 字符长度,标题/空白/指针说明全计);session_start 重置激活集+预算 epoch,turn_start 仅重置本轮用量,首个 turn_start 前的工具调用用 session 初始化的零用量 epoch;不在 before_agent_start/每 tool_call/每条命中处清零。② 下发阶梯:全文(放得进剩余)→ 既有完整指针(逐字保留)→ 短指针(完整路径+最小说明,不截路径不截正文)→ 本轮不发不标记(无后台队列,下次匹配重试);send 同步成功才消费预算并标记 activated(指针成功也算,与历史超大单条语义一致);检查/预留/发送/提交-回滚在同一无 await 同步过程(预留先于 send,同步重入 adapter 观察到扣减后的预算;send 同步抛错回滚预留、保持未激活、不影响其余)。③ wiring:index.ts 增 turn_start handler + 同步 send adapter(pi.sendMessage 同步抛错 = 激活失败,异步 rejection 不算);activatedNames/steerRule 删除,once-per-session 判定与 /rules 面板计数改由模块提供。④ 公开行为变化(超预算时部分全文变指针或等下次命中)已按规格 §8.3 写入 CHANGELOG 与双语文档;未超预算的单规则输出逐字不变。⑤ 基线红证据(stash index.ts):T01 `expected 18036 ≤ 8000`(3×6K = 18,036,即规格复现数字)、T02/T07 红;模块级 T06(throw 回滚/同步重入不双花/短指针保完整路径)为新增 seam 行为。⑥ 契约 AR1005-RU-HOST 已登记;真机 turn 生命周期无法无模型自动驱动 → 按 §13.2 test.todo 指向 Phase 4 宿主验收 + 注释内人工步骤。

105. **AR1005-ST 流式统计读取缓存(2026-10-05,spec 2026-10-05-core-architecture-reliability §9)**:① 新增 `modes/working-stats.ts`(快照+失效+usage 快照唯一所有者;accumulateBranchStats 求和与前缀检查不动):cheap key = sessionManager 实例(WeakMap id,拒绝以 ctx 对象身份为 key)+ sessionId + leafId(经 session-branch 形状权威新增 readLeafId/readBranchEntriesStrict;合法空 branch null 可缓存,getter 缺失/抛错 = 不可缓存走旧读路径,不提 peer floor;读取失败绝不缓存为成功空快照,下一事件重试)。② 失效表:session_start/session_tree/session_shutdown → reset(含累积器);session_compact → invalidate;message_end(新增 handler,先于宿主 append)→ markDirty(与 leafId key 双保险);model_select(新增 handler)→ usage 失效;turn_start/turn_end → force 一次已提交读(turn_end 旧版同 handler 内重复读两次,现一次);before_provider_request → 仅 forceUsage(不再无条件重复相同 branch 求和);message_update → 纯 key 命中。③ 展示/发布不动:publishCapability 节奏、fallback adapter、legacy keys、TPS 公式与格式保持(ST-03/ST-06);流式片段不入 branch totals(口径不变)。④ 证据:ST-T01 基线红 `expected 200 to be 0`(基线 200 次 getBranch,即规格复现的 2M parent-map 读取),修复后 0/0;benchmark 1K/10K/50K × 200 update → getBranch=0 getContextUsage=0 getLeafId=201;ST-T03 对真实 SessionManager.inMemory 对照 brute-force 四通道求和一致;契约 AR1005-ST-HOST ⑩(真实 SM append 后 leaf 移动 + branch 增长 = key 失效信号)+ ⑪ todo(真机 run-loop 的 message_end 先于 append 顺序无法无模型自动驱动,Phase 4 人工验证;接线另以 markDirty 双保险,正确性不单靠该顺序)。

106. **AR1005-OB 稳定 observation 投影 memo(2026-10-05,spec 2026-10-05-core-architecture-reliability §10)**:① ProjectionState 增 `placeholder: Map<memoKey, {text, tokens}>`(与 identity 同键 `${root}\0${toolName}\0${toolCallId}`;值仅 placeholder 字符串 + token 估算,不复制全文、不驻留 split 数组)与 `placeholderConstructions` 计数(状态上的诚实可观察量,非 monkeypatch/生产导出配置——规格许可的构造计数 seam)。② 语义:首次 replacement 需要时生成(full-send 阶段零构造,基线亦然,T02 钉)、逐字复用(T01 跨请求 + 跨 fresh state 逐字一致,含 CRLF/无末尾换行/Unicode/长单行)、memo 在 ledger append 之前写入 —— ledger 失败保留 memo 但计数/节省不提交(T05)、不跨 root/tool(T03)、进程重启重生成、磁盘 id/hash/filePath 不变。③ OB-02 全保留:store/appendLedger 顺序、FULL_SENDS、sentCounts 恢复、首替换计费与 sentinel 完全不动;每次 replacement 请求仍追加 ledger 行(memo 绝不跳过审计,T07)。④ 证据:基线红 3 项(计数断言 undefined);benchmark 16 KiB/2 MiB/8 MiB × 51 请求 = 1 次构造、热请求 ~0.001 ms(基线 8 MiB 单次构造 ~26 ms);5×2 MiB 多旧结果 = 5 次构造。⑤ 内存成本披露延续:memo 正比于短 placeholder 数量(每 identity 一份短字符串 + 数字),不新增全文驻留;沿用既有 identity 全文驻留取舍,不因此批加 compaction/LRU。

107. **AR1005-CL 删除 memory preflight 死读取(2026-10-05,spec 2026-10-05-core-architecture-reliability §12)**:applyMemoryOps 每 op 的 `const existing = listMemoryFiles(dir)` 无任何消费方(单文件唯一出现,引用检查确认),删除;batch 开始时为 postFileCount 读取两目录的必要计数与真正的存在/安全检查全保留。纯死工作删除,不引入新 module/interface/缓存,不加"证明某行被删"的专门测试 —— 回归面即既有 storage/consolidate/batch/automation 套件(93 测全绿)。store.ts header 的 per-op preflight 语义行同步标注。

108. **AR1005-RV 跨仓 review 规则上下文(2026-10-05,spec 2026-10-05-core-architecture-reliability §11)**:① prepareRun 的 `discoverRulePathsLocal(cwd)` 从"workspace 准备之前、以调用者 cwd"改为"workspace 重试/HEAD 检查落定之后、以最终 workspacePath"(RV-01 路径事实表:配置加载/run artifacts/manifest·diff·workflow 写入归调用者 cwd;目标源码/目标规则/reviewer 工作目录归最终 workspace)。manifest.rulePaths(冻结的相对路径数组形状不变,相对 workspace 解释)、ChangeProfile.rulePaths、rulesheriff 路由(adaptiveSkips)与 directive 全部消费同一份 prepared 值,无各自重推导。② RV-02 全保留:gh pr diff 权威、force-push/HEAD mismatch 重试与失败语义(T04 实测重试后取最终 workspace 规则)、local dirty/clean 与 diff-file 的 workspace 选择(T05 钉)、rulesheriff explicit disabled/fixed/adaptive/lite 优先级(T02/T06 + 既有套件)、artifacts 冻结路径与 manifest 字段形状、不加载目标仓 reviewer 配置、不扫描目标仓之外的更多规则目录。③ 规则发现失败沿用既有读取降级语义(discoverRulePathsLocal 内部 try/catch 忽略,未新增错误策略)。④ 证据:基线红 5 项(T01/T02/T03/T04/T06 — 调用者 cwd 推导的错误结果),修复后 24/24 绿;受控 clone fake 在 cloneDir(args[4],git clone 形状)种入目标规则文件,断言 manifest 与 reviewerIds 而非 directive 子串。

109. **plan 硬限制先于 allow 规则(2026-10-07,spec 2026-10-07-p0-1-plan-gate-precedence,D2a/D1 用户拍板)**:偏离 pm 2.8.0 继承的「规则层 allow 短路一切」行为——plan 模式判定顺序改为 规则 deny → plan 硬限值(不弹窗)→ ask 尊重结果 → allow → plan 放行清单;同时删除 reason 文本前缀嗅探(`"Denied by permission rule"` startsWith)。影响面:依赖「allow 规则在 plan 中放行写操作」的用户被新拦截(CHANGELOG 已给替代方案);plan 下读工具 ask 的 Block 从被无视变为生效;无 family 的 MCP 形状调用维持拒绝。auto/ask/bypass 不受影响。

110. **generic 嵌入命令扫描的 family 豁免边界(2026-10-07,同 spec D2/R2)**:plan 下只有「权威 MCP shape + family 认领」的调用跳过 generic command/run/cmd/then_run 扫描(远端 schema 参数不当本地 shell,交给 family deny/ask/allow);内置 edit/write/bash/powershell/codemode 与非 MCP 工具照扫。基线行为:family 认领的 MCP 在 plan 中本就经 verdict 提前返回、不进 generic 扫描——本条为把该事实显式化为协议并钉测试,非行为翻转;但 auto/ask 下先前漏检的 `then_run` 对象形状现在会被检查(FUS-SHAPE,见 CHANGELOG)。

111. **memory queue 所有权协议的临时文件布局与预算披露(2026-10-07,spec 2026-10-07-p0-3-memory-queue-claim)**:① 新增 claim/pending/GC-token 后缀布局(契约表 P0-CT-09 memory-queue 行已登记);旧 ready 名与 record v1 冻结不变。② apply 与 settle 之间的崩溃重试窗口按 spec §1 保留披露,不声称 exactly-once。③ 2MiB 为软预算:活 claim/写入 tmp 计入字节但不可被 GC 删除;仍超预算时新暂存只能自弃,不牺牲他人在途记录 —— 与旧实现「按 mtime 无差别驱逐」相比是有意收紧。④ 混合版本(旧 core 未升级)并行 drain 不安全,升级指引:先停旧进程。⑤ 同 session 替换与 GC 从「枚举即删」改为「claim→重读核实→settle/release」,被 worker 持有的文件不再可能被并发删除。⑥ queue JSON 写入沿用自身 atomicWrite(tmp `<file>.<pid>.tmp` + rename)而非 lib/settings#writeJsonAtomic:后者 tmp 名形 `.<basename>.tmp.<pid>.<uuid>` 不匹配本协议 WRITE_TMP_RE 语法(死 owner tmp 回收依赖该形状),且 pretty-print 会改变记录字节;两者同目录 tmp+rename 原子性等价。

112. **P1-1 的 F1/F2 实现形态与 off 例外(2026-10-07,spec 2026-10-07-p1-1-bus-surface-for-cctui)**:① F1 保持 `footer: string[]` 形状,多来源经 `ui/footer-lines.ts` 单一 helper 按 source 合并后整体发布(未新增 `footerBySource` 字段);② F2 降级提示的 console.warn 保留在加载期,footer 行改为首个 session_start handler 内发布(原为加载期 publish,违反 bus 不变量 3);③ D5 的 off 例外:/claude-tui off 后宿主 stock footer 持槽,不显示 display.footer,core 不因 presence=false 自动接管 —— 契约 XPKG-07 已登记;④ D4 未决:readCoreStatus 运行时导出、CoreStatus 类型与全部 reader 行为断言原样保留,仅做加性补齐(instance/costUsed),reader 删除/收窄不在本批。

113. **P3-1 小项的删除与语义收紧(2026-10-07,spec 2026-10-07-p3-1-small-refactors-and-cleanup)**:① S5 删除不可达的 `diff-file` target kind 与 `ReviewTarget.diffPath`(构造路径随 --diff 废弃 flag 死亡;manifest 的 diffPath 字段与旧 manifest 读取能力保留);钉住该 kind 的 target-workspace 测试随之删除。② S1 三份 spawn adapter 合一,采用 review-report 版本保留 spawn 错误信息 —— target-workspace/review-run 两处在同步 spawn 抛错时的 stderr 从固定 "spawn failed" 变为 err.message(exitCode 契约不变)。③ S2 统一转移后 plan_ready 路径新增 widget 同步(可见修正,已记 CHANGELOG)。④ S6 删除 goal 的 updateFocusedGoal/removeFocusedGoal/draftingHiddenWorkTools —— 基线即无调用方,不构成行为修复;⑤ S3(firstSeenPrompt 无 UI)2026-10-08 按 D6=B 实施:拒绝文案追加 family 建议规则与预置重试指引,零授权写入、不进父会话转发协议(基线红 2 例取证后落地)。

114. **goal 回合锁收窄到真停止 + G3 字段修复(2026-10-08,spec 2026-10-07-p0-2-goal-turn-lock,D3=A 用户已确认)**:① 删除 `tool_call` handler 中 non-progress 工具设置 `turnStoppedFor` 的 else 分支——只有 pause_goal / abort_goal / update_goal=complete(审计通过)/ apply_goal_tweak 的成功 execute 会锁回合;obs_recall / subagent / MCP / codemode 及嵌套调用变为进度中性(放行、不计进度、不锁)。上游 capyup 的原实现即含此误锁,偏离方向为「删除」而非「迁移」。② G3:进度例外读取从不存在的 `event.args` 修正为宿主真实的 `event.input`(pi ≥0.87 ToolCallEvent 无 args 字段)——echo bash 与读 `.pi/goals/` 的例外自此才真正生效(不再计进度、不清 get_goal 提醒计数)。①②按 spec §7 同批提交/回滚,禁止单独回退其一。③ 审计通过路径的集成测试经 goalExtension 的 deps.auditor 注入(与 goal-audit-flow 已有同名参数 seam 同构;生产留空走真实 subagent auditor)。

115. **`./types` 子路径转纯类型(D4=B,2026-10-08,spec 2026-10-07-p1-1 §4.3,用户已确认)**:① 删除 `types/core-status.mjs` 运行时 reader、`CoreStatus` 接口与 `readCoreStatus` 声明;`package.json` 的 `exports["./types"]` 仅保留 types 条件,运行时 import 报 ERR_PACKAGE_PATH_NOT_EXPORTED。保留:`CoreSnapshot`/`CoreCommand`/`CoreCommandResult` 纯类型、bus 本体、legacy key 派生与 `writeLegacyAliases`、cctui 自身 duck-typed 回退(不在本仓)。② 原依赖 reader 的测试断言迁移:bus-channels/rules-wiring/memory 改读 `globalThis.__piClaudeCodeCore` 真实快照(D4b=A,断言意图不变);bus-types 删除「reader 总函数/回退链」用例,孪生守卫改为真实 publish 形状直证并加 instance 字段(patch 不可覆盖);observation-sites ② 删除 reader 白名单两断言(契约表 D4-READER-REMOVE 行已先登记,commit 62f3642)。③ B7 验收:外部 tsconfig fixture 编译 type-only 消费者 + node 运行时 import 负例 + npm pack 清单不含 reader(`test/contracts/types-subpath.test.ts`),不以「相对导入 d.mts 成功」冒充 package exports 验证。④ 历史一次性 spike(test/spikes/types-subpath-spike)保留并在 RESULT.md 标注归档。⑤ 版本号/tag/push/发布另行安排;CHANGELOG 已记 breaking(下次 minor ≥0.4.0)。

116. **permission 裁决 module Step 1(2026-10-08,spec 2026-10-07-p2-1-permission-adjudication-module)**:① tool_call gate 拆为 纯 decide(`adjudicate.ts`,判定顺序表在头注释)+ interpret(`interpret.ts`,八注入端口,全部映射既有闭包函数);入口 `createPermissionAdjudicator(deps).check(call)`(规格 §4.1 seam)。Step 1 迁入 bypass/规则(deny/allow/ask 含 family 首见)/plan(硬限制+allowlist)/ask dispatch(read outside/edit-write 5 选/bash);auto 以过渡 `legacyAuto` 决策整体走抽出的 legacyAutoGate(旧代码逐字搬移,含 embedded auto 扫描——Step 2 收编)。② 采集层(collectAdjudicationFacts)只做内存廉价探测(verdict/family match/路径与命令纯函数),plan 探测仅 plan 模式,bypass 不探测 plan 文件。③ 对拍:golden fixture 落自基线 2902384(旧 handler),47 case 零差异;fixture 重生成需人工 UPDATE_PARITY_FIXTURE=1,禁止新实现自动重写期望。④ 无行为变化:FakePi gate 用例零删减(Step 3 才做覆盖删减并附清单)。⑤ Step 2(同日):auto tier 梯子(embedded auto 扫描/tier1/1.5 allow/1.5b soft_deny/tier2/敏感路径/outside-cwd fall-through)迁入 decide,`legacyAuto` 决策与 legacyAutoGate 删除;classifier 经 `classify` 决策留在 approveAutoTier3 端口(Step 3 收编);旧 `allowToolCall()` 的 classifierDenialState 重置建模为 `AllowEffects.resetAutoDenialState`(verdict-allow@auto + 阶梯 allow 点;bypass/plan/ask allow 不重置——与旧代码逐点一致);parity golden 零差异、未重生成。⑦ C4 独立审查(2026-10-08)修复:P2-1——auto 的 tool_search 旧 gate 直接 return undefined(不经 allowToolCall),误加的 `resetAutoDenialState` 已撤(原 #116 ⑤「逐点一致」对该点失实,以此更正);P3-4——applyPermissionVerdict 死代码删除(职责已由 decide 步骤 4/5 + interpret 端口承接);P2-2——补 `interpret.test.ts`(记录式端口分派 + effects 顺序;转发 approved/denied 的 gate 级覆盖维持既有 FakePi/forwarding 单测,timeout 在 poll 级有单测——gate 级 600s 默认不可测为基线既有缺口,非本批引入);P3-3——矩阵补 5 个 spec 点名族(then_run 字符串×2、已授权 MCP command 参数 R2 豁免、proxy 形态、非 MCP family),增量 golden 在基线 worktree(2902384)生成,且基线再生成的前 47 case 与原 golden 字节一致;P3-6——补 abort-listener 释放断言。⑥ Step 3(同日):`classifier-retry.ts` 抽出可见重试层(`runClassifierAttempts`)+ `ClassifierClock` 注入(now/setTimer/clearTimer);`classifyToolCall` 超时 envelope/cache 时间戳/abort 清理全部走 clock,出口释放不变;AR1005-R3 flaky 真实计时器测试(index.test.ts「retry loop bounded」)删除,由 classifier-retry.test.ts 6 例确定性 fake-clock 测试替代(attempts×timeout、timer 全清、SDK abort-resolve 语义);至此 P2-1 三步完成,删除的 FakePi 用例仅此 1 条,清单见本条。

117. **goal lifecycle module Step 1(2026-10-08,spec 2026-10-07-p2-2-goal-lifecycle-module)**:① pool/focus 状态所有权迁入 `goal-lifecycle.ts`(factory+ports 形态,TransitionReport 只读描述);setGoal/setFocusedGoalId 的完整副作用集逐行迁入动词,静默原语承载 reconcile/loadState 的裸数据搬移。② goal.ts 保留过渡 adapter:goalsById 池引用别名(读路径未迁)、setGoal/setFocusedGoalId 薄壳、releaseStaleTweakGate port 回写闭包 drafting 状态——按 spec §4.3 步骤 1 属允许的过渡形态,步骤 3/4 撤除;不以当前形态宣称 #73 关闭。③ 行为冻结:现有 502 node:test 零改动通过;新增 goal-lifecycle.test.ts 6 例转移表。accounting/continuation/audit 语义零改动(仅经 ports 调用既有实现)。

118. **goal lifecycle module Steps 2–4（2026-10-08，spec 2026-10-07-p2-2-goal-lifecycle-module）**（终态独立审查 PASS-with-nits，修复后复审见 PROGRESS 同日条目）：①Step 2 complete/terminate(kind,by) 终结动词（update_goal 内联块 + /goal-clear|/goal-abort 共同行为 + abort_goal 工具 by:agent 变体；appendUserTerminationEvent 死代码删除）。②Step 3 封闭事件入口 handle(event)（union：restore/turn-start/turn-stopped/tool-call/usage-accounted/draft-start(goal|tweak)/draft-cancel/draft-applied/nudge-reset/agent-settled/dispose）；confirmationIntent/tweakDraftingFor/goalWorkToolCalledThisTurn/turnStoppedFor/activeGetGoalTurnsByGoalId 全部私有化，撤 releaseStaleTweakGate/resetNudge 写回端口；isMeaningfulProgressToolCall 与 POST_STOP/GOAL_PROGRESS 集合随迁（goal.ts 模块级副本删除）。restore 只清 turn flags（等价论证在头注释）；usage-accounted/agent-settled 为路由钉（不得触碰 owned 状态，有测试）。③Step 4 撤过渡代理（goalsById 池别名、state 代理、两薄壳）；新增 create/unfocus/pause/resume/reconcileFromDisk 动词（replaceGoal/handleGoalResume/pauseActiveGoal/reconcileFocusedGoalFromDisk 核心迁入；pause_goal 工具保持 policy builder + setGoal 组合——该路径历史上不 emit goal_paused ledger，行为保真优先）；goal-pool 五个池读取函数签名放宽 ReadonlyMap（只读访问类型级不泄漏写权），resolveSessionFocus 的 legacy 收养改注入回调。④行为保真：goal 既有 FakeHost 套件全程零改动通过（statemachine/turn-lock/ledger/notes/hijack 等）；goal-lifecycle.test.ts 24 例（动词转移表 + 每 tag 一条事件 interface 测试）。ledger-before-notify 的次序变化（create/resume 动词内先 ledger 后通知）为已知可观察差异，无测试钉住且语义等价（best-effort disk append vs 展示队列）。用例删减清单：经逐文件核对未发现与转移表纯重复的 FakeHost 用例（它们钉的是真实入口接线——规格明令保留），零删减。

119. **C5 终态独立审查发现与处置（2026-10-08，read-only subagent）**：审查结论 PASS-with-nits（九动词真实且可达、owned state 在 goal.ts 零残留写路径、12 事件 tag 全有生产来源、效果顺序对拍成立、#73 关闭条件成立）。**〔2026-10-09 勘误〕**该审查与 #118③④⑤ 的「外部写权已收口/关闭条件成立」结论被用户真实调用复现推翻（见 #120）：审查只核对了 goal.ts 不再调用旧名字，未尝试从公开读入口与静默原语绕过 lifecycle——「owned state 在 goal.ts 零残留写路径」为真但「入口不再保有第二份写权」为假。教训：封装验收必须包含主动绕过尝试，不能以「生产代码不再调用 X」代替「X 不可达」。发现与处置：①P2——terminate 用户路径 ledger reason 文案漂移（union 判别词 "clear"/"abort" 泄入持久化 ledger,旧 appendUserTerminationEvent 文案为 "user cleared/aborted"）→ 已修复（模板映射回旧名词,测试钉旧串）;②P3——abort_goal 工具(by:agent)的 ledger 移至 setGoal(null)/notify 之前 → 增补进 #118④ 的已知次序偏离清单（与 create/resume 同等等价类）;③P3——补齐 spec §4.4 失败序列测试：storage 抛错传播奇偶性（旧 archiveCurrentGoal 同样不裹 try/catch,钉传播+中间态）、ledger 抛错 best-effort（complete/terminate/create/pause 全动词）、reconcile orphan-memory 分支直测;④P3——unfocus 为文档化 focus(null) 具名别名（无生产调用点,spec §3 清单项,非虚假交付）;⑤P3——apply_goal_tweak 的 adopt 绕过（旧代码有注释的蓄意行为,persist 会回读旧盘面）与 /goals replace 分支的 archive+setGoal(null) 组合（旧版即不 emit goal_aborted）为终态声明的两条已记录边界——两条边界在本轮 #120 修复中分别由 applyTweak / retireForReplacement 语义动词承接。

120. **C5 封装真缺口与收口（2026-10-09，spec 2026-10-07 P2-2 后续；#73 因此重开再关）**：**缺口（对 c8429f4 真实调用复现，6/6 成立）**——①`focused()`/`pool`/`confirmationIntent` 返回内部活引用：`focused().objective = …`、`pool.get(id).usage.tokensUsed = …`（嵌套 usage 对象）、`confirmationIntent.originalTopic = …` 均直改 owned state，零转移动词零副作用；`pool` 的 ReadonlyMap 仅类型级，运行时 Map 可 set/delete；②输入别名：setGoal 传入的记录对象入池后调用方仍持活引用可改内部（`alias.objective = …` 生效）；③`adopt/replacePool/setFocusedSilently/removeFromPool` 四静默原语在公开 interface 上，goal.ts 生产路径（accounting 归入/persist 回读/磁盘同步/legacy 收养/complete 记录移除/审计 stamp/tweak 写入/loadState 池重建）仍全部经它们回写；④persist 以 port 形式回调 adapter、adapter 再经公开 adopt 写回内部状态——port 环路本身即第二写权。**修复**——⑤读入口防御性副本：focused()/pool getter（逐记录 clone 的拷贝 Map）/confirmationIntent getter（浅拷贝，字段全基元）/TransitionReport.record 全部 cloneGoal 出境；嵌套 usage 由 cloneGoal 覆盖；⑥入池边界一律克隆：静默收养、restore/reconcile 的盘面读入、storage port 返回值（writeActiveGoalFile/archiveGoal/mergeGoalPromptFromDisk）入池前 clone——调用方与 port 均不再持有内部活引用；storage port 调用时传出亦用副本；⑦四静默原语与 setGoal 全部转模块内部函数（adoptInternal/replacePoolInternal/setFocusedInternal/removeFromPoolInternal/setGoalInternal），公开面 = 读投影 + handle(event) + 业务动词；⑧按生产路径补齐语义动词：restore（loadState 核心：池重建/焦点解析/legacy 收养/migrated entry/complete 清理/halt+pause，adapter 只扫 session 条目）、applyUsage（accounting 结果归入）、recordAuditAttempt（审计计数 stamp+persist）、applyTweak（tweak 权威写，绕 persist 的旧行为保留并钉测试：merge port 零调用）、persistRecord/syncObjectiveFromDisk/refreshDisplayFromDisk（磁盘同步三件）、pauseByAgent（pause_goal 工具路径，无 ledger 旧行为）、activate（session 恢复确认的内联激活，无 ledger/clock/nudge）、setUserNote、retireForReplacement（#119⑤ 边界承接，无 goal_aborted ledger）；pause/resume 改为读内部记录（不再收全量 record 入参）；complete 折入旧 adapter 的 auditTarget 预收养（adopt→merge→stamp→setGoal 顺序不变）；⑨persist port 撤除，goal.ts 的 persist/syncGoalPromptFromDisk/refreshGoalDisplayFromDisk 退化为动词薄壳；ports 增 writeActiveGoalFile/appendStateEntry。**行为保真**：D3=A/G3、四真停与次回合复位、pause carry/终结清 carry、tweak 不被旧盘面覆写、drafting clear/abort 只取消 draft、审计 await 目标校验、storage 失败传播/中间态、ledger best-effort、session/disk 格式、工具 schema、continuation 节奏全部保持——既有 goal FakeHost 套件零改动全绿即冻结证据；goal-lifecycle.test.ts 重写为 41 例（封装 5 例钉上述全部绕过路线失败 + 转移表 + 每 tag 事件测试 + 新动词次序钉 + 失败注入）。修复前红证据：/tmp 独立脚本对 c8429f4 六项复现全 leak=true（记录于测试文件头注释）。**独立对抗审查（2026-10-09，read-only subagent，双任务 PASS 零 P1/P2）**：14 项主攻 + 4 项异形攻击（真实 bun 脚本 import 本模块）全部未能穿透——出/入境边界（读投影/verb 入参/storage port 双向/盘面读入）实测零泄漏，公共面 29 项无写形入口，四静默原语与 setGoal 不可达；adapter 通读无第二写权；六项冻结语义源码定位证实。P3×4 处置：①draft-start 事件 focus 字段按引用入 owned intent——DraftingFocus 为 string 联合、生产全传字面量，类型正确输入不可达，记边界不改动；②port 同步重入无守卫（会指数递归）——port 属 adapter 可信接线、生产 13 port 无重入，契约未承诺重入安全，记录在案；③两处内部纯度依赖（reconcile 传 owned 记录入 mergeFocusedGoalWithDisk、restore 传 owned Map 入 resolveSessionFocus）→ 已修：改为 cloneOut(current) + 浅拷贝 Map + 注释钉死只读契约；④handle(null) 抛 TypeError（garbage-in-crash 非泄漏，保持）。
121. **bg-shell 模块 vendor 与 CC 偏离（2026-10-18，BG）**：用户需求的 background shell + `/tasks` 管理选择 vendor `gvanderclay/pi-bg-bash` v0.2.1（MIT）而非自研（BG-D1）——上游已解决的进程组清理四态、UTF-8 边界截断、nonce marker 防伪造、reload 存活语义、resume 跳号均为必踩坑，MIT 允许整块搬运；attribution 保留在每个 vendored 文件头。相对上游的偏离：①log 根从 `$XDG_STATE_HOME/pi-bg` 改为 `~/.pi/agent/cc-core/logs/bg-shell`（用户拍板，cc-core 统一 logs 根第一块，BG-P1/BG-DISK-01）；②工具名从 `bash_output`/`bash_kill`/`bash_tasks` 改为 `TaskOutput`/`TaskStop`/`TaskList`（用户拍板，对齐 CC 模型先验，BG-D3）；③命令 `/bg` → `/tasks`；④marker/env/symbol/customType 命名空间 `__PI_BG_*`/`PI_BG_BASH_*` → `__CC_BG_*`/`CC_CORE_BG_*`；⑤`findLastIndex` 改倒序循环（tsconfig lib 低于 es2023）。相对 CC 的刻意裁剪：CC `/tasks` 面板管七种任务类型（agent/teammate/workflow/monitor 等）并提供 `f` 键重挂前台——本模块只管 shell 任务，pi 无 turn 内重挂机制故不做 `f`；registry 的 Task 结构未加 `kind` 判别字段（YAGNI，挂第二类任务时再引入）。

122. **架构评审批次（2026-10-19）：C2-2 回退、C3/C5 不立项（对抗审查 R1 P1 打回）**：**C2-2（agent-dir 单点）尝试后回退**：动机「三策略合一」被审查证伪——modes/core-economy 的 `~/.pi/agent` 是**冻结盘布局根**（invariant 7 / P0-CT-09），必须 homedir() 定址；effort 的 settings.json 是宿主文件，跟随宿主 `getAgentDir()`（尊重 `PI_CODING_AGENT_DIR` env）是**有意语义**。两种语义合并 = 设 env 的用户 permission-modes.json 静默改址丢规则。modes 内 profiles.ts/permission-forwarding.ts 与 config.ts 的 homedir 分裂为既有状态，不在本批扩面。保留：惰性化 `??=`（import 零副作用）。
  **C3（goal 工具骨架工厂）不立项**：报告声称「8×90 行同形」经逐处核实不存在——8 个 renderCall 中 7 个带 args 定制（sisyphus 前缀/status 色/reason 截断），questionnaire 两工具同形段 ≈10 行，低于动作门槛。
  **C5（TUI 特性槽位 seam）不立项**：前提失准——入口实际 515 行非 3000+；ReplicaSession 视图/控制器分离已于 2026-10-07（spec P2-1）落地。

123. **gitCanonicalRoot 在本机 git 从未生效，G1-C3 前提修复（2026-10-19，熵控制 G1）**：`git rev-parse --git-common-directory` 在本机 git 2.56 上于有效 repo 内也回显参数原样（exit 0）——`gitCanonicalRootUncached` 恒返回 null，长期被掩盖（pi 通常在 repo 根启动，null-fallback 的 cwd 恰与 root 重合）。修复：`--show-toplevel` 优先（本机验证有效，返回 worktree 根），旧形式保留为兜底且对回显参数（`--` 开头）显式判 null。盘布局影响（P0-CT-09）：cwd=repo 根时 sanitized project key 不变；**仅从子目录启动的会话**现在按 repo 根 keying PROJECT 层（原设计意图，此前按子目录 keying）——无数据迁移需求（用户实际会话均从根启动）。

124. **只读复审批（2026-10-20）：session 数据驱动审查 + 小修批 + C4 前两刀（挂账处置）**：三路只读审查（session 异常扫描 34 jsonl / 挂账复核 / 已知痛点影响面）产出：①两条过时记忆更正（sessionabort-dead 已修于 1d275ae；goal auditor hang 已修于 a01a083——update_goal p50 349s 属审计设计区间 3-9min）；②小修批落地：F1 guardMemoryWrites 双入口漂移（删 import 残留+双语 docs 改指 guardMemoryToolCall）、F2 bg-shell /tasks 三类 transient notice 收敛共享入口（#122 漏网补账，测试改钉 bus 队列）、F3 recall-aggregate delivered-turn distance 口径改 landing position（原口径实测「落点绝对序号」非「距 trigger 距离」，C22 结论以 waitMs 主逻辑为准不受污染）、挂账③空 diff 守卫上移（省 depth-50 clone）、BLOCKERS_MARKER 共享常量、SelectionCandidate.body 可选字段化、modes configCache 迁 readJsonCached、文档 nit×3；③C4（modes 拆分）执行前两刀：stats-presenter.ts（working-stats 切片含 streaming 计数器私有化；删 computeStats 死代码）+ auto-engine.ts（classifier 链含 denial state 私有化，interpret 端口经 noteAllowed/resetDenialState 触达）；index.ts 2079→1751。**第三刀（plan-mode 域）不做**：applyApprovalDecision 与 interpret 端口/gate 接线强耦合（deps 面将覆盖半个 index 闭包集），plan offer 段与 agent_end 事件纠缠——抽出为 shallow module 搬家费大于结构收益；重开条件 = P2-1 式分步模块化（先收 interpret 端口接线，再谈域抽离），或 modes 再次膨胀时。行为零变护栏 = modes 全套 532 用例 + FakePi gate 套件零差异。
  **对抗审查 R1（flash，fresh context）**：无 P1；P2×3 已修（index 死导入 ~17 处清批、bg-shell 两测试套件补 bus reset 防 order 耦合、review-run 孤残半句注释）；P3×3 已修（interpret/adjudicate 头注释改名、docs 双语 Internal map 补两模块行并删 config-cache.ts 幽灵行）；P3-3（新文件 2 空格 vs tab）**主动跳过**：保持搬移文本与源 index.ts 逐字可对（traceability 优先），待 index.ts 整体 tab 化时一并处理。

125. **provider 输出防线 + recall 频率调参批（2026-10-20，spec docs/{en,zh}/{tool-call-loop-guard,recall-frequency-tuning}.md，R1 REJECT→修→过）**：①D1 同批逐字节重复抑制——message_end(assistant) 建 BatchDupIndex（parts 顺序首个放行、跟随者 block，reason 引导自愈），tool_call handler 第一步、先于 adjudicator（bypass 不豁免，防线非权限）；fail-open（id miss 放行）天然覆盖 codemode 嵌套调用（parentToolCallId 不在 parts）。②D1b parent 级熔断——Map<parent, Map<key,count>>，maxIdentical=20（第 21 个拦）、maxParents=256 FIFO、maxKeysPerParent=64（新 key 超界放行不记录）。③B 首免 3 / 冷却 2——统一规则「未实际跑 selector 的 turn 计数 +1、跑则归 0」；resume 种子从 sessionManager branch 数 user 消息（before_agent_start 先于 in-flight 消息持久化，无 off-by-one；禁用 agent.state.messages）；env seam PI_CORE_RECALL_{WARMUP,COOLDOWN}_TURNS（每次判定读 env 非 import 固化）；lastReason 新增 warmup/cooldown（details v1 冻结面未动）。④D2 bash schema timeout 参数 description（PROMOTE_MS 模板 + sleep 豁免）。**spec R1（flash/fresh）REJECT 定于 B 冷却语义三处矛盾 + 不可达断言**；修定统一递增规则并采纳全部 P2×3/P3×6（截断边界说明、key 上界、种子时序钉死、reason 措辞、parts 顺序钉死、role 过滤、文案模板、阈值命名）。**测试适配**：既有 recall/memory/memory-v2-storage/pi-host-semantics 套件经 env seam 禁用门（wiring 用例测生命周期非频率；B 行为由新套件 recall-frequency.test.ts 10 例 + loop-guard.test.ts 14 例 + index.test.ts 集成 5 例（含 R2 轮补的 sequential 批间 toolEnd 不清索引用例）钉住）。**上游建议（不实施）**：①codemode 沙箱 timeout_ms 默认值（如 300s）堵纯 JS 死循环（gate 无事件可见）；②agent loop 单响应 toolCall 数上限（如 50）纵深防御。
  **code-review R1（flash/fresh）REJECT**：P1-1 宿主源码级缺陷——sequential 分发批在批内 gate 调用之间发 toolResult message_end，无条件替换索引会把 D1 对整类 sequential 批解除武装（core 的 plan_ready + goal 系 10 个 sequential 工具都走该路径）；修为 REPLACE-ONLY（非 assistant message_end 永不清持有索引）+ spec 双语 lifecycle 句同步 + 宿主顺序忠实用例。P2-2 防线自身 fail-open（宿主对 handler 抛错为 fail-CLOSED）+ P2-1 种子链路回归钉 + P3 全清。**R2 ACCEPT**（宿主源码逐点复核 REPLACE-ONLY 无反向洞；P3×4 记录项已顺手处置）。
  **部署副本同步记录（2026-10-20，B1 审计补）**：批次主提交 2234341 推送（SSH）后执行双机同步——桌面 `~/.pi/agent/git/github.com/GeorgeDong32/pi-claude-code-core` 与 Air（gd32@100.88.88.3 同路径）均 `git fetch git@github.com:... main && git reset --hard`，实测输出 `desktop deploy: 2234341` / `air deploy: 2234341`（dirty=0）。同步配方固化为 `scripts/sync-deploy-copies.sh`（SSH-first，供复现与后续批次）。审计修复批（80d6c66/81ba5b5）推送后经该脚本复同步：双机 `desktop deploy: 81ba5b5` / `air deploy: 81ba5b5`；脚本首版误用本地 origin/main 引用（https 遥跟踪断连时过期）已修为 FETCH_HEAD。

126. **CherryStudio 借鉴批次一（2026-10-20，spec docs/{en,zh}/cherry-batch1-spec.md，R1 REJECT→修→过）**：①B1 `lib/truncation-verdict.ts`（classifyLengthStop 封闭枚举：length + `usage.output >= maxTokens` → output-limit / 其余 length → context-clamp / 非 length → not-length；未知上限保守判 context-clamp，文案带 maxTokens hedge）+ modes turn_end 接线（isAssistant 收窄 + ctx.model 直连缝 + sharedNotify 通知「截断不静默成功」）——FakePi 三例（恰一条通知/正常零通知/配额文案）；**接線侦察修正**：core 扩展层此前零消费 turn_end stopReason（completion 级消费点=memory/llm、classifier-client、goal）。②B2 `lib/live-jsonl.ts`（readCommittedLines：O_NOFOLLOW→ELOOP 映射 symlink、8MB 上限、读后 inode/dev 复核、**bytes 双读 TOCTOU**、撕裂尾丢弃计数 fail-open、坏行跳过计数）+ goal-ledger 读路径换 adapter（LiveReadError→空结果+缓存删，fail-open 保持）——**消费点侦察修正**：memory-queue（tmp+rename 原子）与 observation objects（写后不变）不接，review 无 .jsonl 不接；goal-ledger 现行本就逐行 parse+malformed 计数，真实增量=撕裂尾/四守卫。测试：live-jsonl 11 例（含 R2 P2-A 补的 prefixMatches 两态回归钉——append 容忍/rewrite 拒绝，回退全 buffer 比较即红；shrink/unstable 竞争窗口单进程同步 IO 不可确定性注入，按诚实注释钉自洽面）+ ledger-live-read 5 例。③B3 pi-host-semantics 契约 B3-ANCHOR 钉 pi-ai estimateContextTokens 锚点失效判据（合成前缀数组序在前+时间戳更新→lastUsageIndex null；新 usage 到场恢复→指向之）——**侦察修正**：pi-ai 0.99+ 已含 latestPrefixTimestamp 修复（Cherry backport 源 8973ae2 已在依赖内），B3 定性为钉现状防回归；B1-TRUNC 行为钉按 P0-CT-13 走 todo+Phase（failToolCallsFromTruncatedMessage 是未导出 bundle 内部，不可探测）。契约表先登记（CB1-B1/CB1-B3）。
  **规约（B3 预防性）**：core 新增任何 usage 派生路径（cost 记账/OBS-09 节省计数/classifier 上下文信号）必须在实现注释声明锚点失效语义——合成前缀（压缩摘要、rules/memory 注入块）使更早的 assistant usage 不再描述当前上下文；pi-ai 侧判据=timestamp >= 数组序在前的运行最大时间戳（本批契约钉住）。
  **code-review R1 REJECT→修→R2 ACCEPT**：R1 P1-1（双读全 buffer 比较——并发 append 误报 unstable，恰是模块要容忍的场景）改前缀比较；P2-1 错误空结果曾被无条件 set 缓存（null 流转修复：LiveReadError→null→调用方 delete 不 set）；P2-2 readAll 读间增长无上限（循环内 cap）；R2 遗留处置：P2-A 两态回归钉已补（prefixMatches 导出+直测）、P3-B zh spec 残行/unstable 类型块已清、P3-C 台账已正、P3-D BOM trim 已修；P3-A（跨进程 shrink 落在 fstat2 与 read2 之间时误标 unstable 而非 shrunk——kind 标签失真、fail-closed 不变）**记录不修**（单进程不可复现、消费方一律映射空结果，修复收益为零）。

127. **CherryStudio 借鉴批次二（2026-10-20，spec docs/{en,zh}/cherry-batch2-spec.md，spec R1 REJECT→修→过）**：①B5 effort 写入期钳制——`clampToSupported`（off 恒过/等距取低侧/null→undefined 调用方保持拒绝）统一三路：/effort 命令与 --effort flag 由拒绝式改钳制式（写最近支持档+通知含候选），profile 路径（profile-apply.ts:146 原零校验）加钳制+info 通知；effort-owner 零改动（不变量 2）；既有用例「rejects xhigh」改钉钳制语义。**侦察修正**：命令路径本有拒绝式校验（spec 草案漏查），真缺口=profile 零校验+拒绝式≠goal 钳制式。②B6 willRetry——契约钉（CB2-B6）：AgentEndEvent 无 willRetry 的**编译期 keyof-extends 钉**（红灯只亮在 check 契约 tsc pass）+ 压缩三事件 willRetry 在场钉；**守卫撤下**（spec R1 P1-1/P2-3：review 侧落点不存在——extensions/review 无 agent_end handler、memory/automation:536 天然幂等；goal:2130 刻意结算 aborted 消耗、跳过 willRetry 反而漏记）——改为「字段到达即红→激活评估」（逐消费点问答记录在 spec §B6）。③B8 路径匹配审计——**方向逐消费点如实**（spec R1 P1-2 推翻草案「词法=保守」全称断言）：isOutsideCwd 已有逐段 realpath（不动）；guard.ts 层判定词法真保守（注释+保持）；**isMemoryWritePath（carve-out=放行条件）realpath 收紧**——词法 pass 后双侧 realpath（各经最近存在祖先解析，兼容新文件与新项目）、dangling symlink 先拦（fail-closed）、miss 回落审批路径；protected-paths 保持词法+记录 alias 绕过注记（硬编码清单+弱攻击面，随 G1 证据再评估）；「convenience, not containment」口径落 docs/{en,zh}/modes.md。测试：clamp 5 例 + profile-apply 钳制 1 例（R1 P2-1 补）+ 既有 carve-out/v2-storage 用例核对通过无需改动 + b8-write-root 6 例（dangling/真 alias/新文件/新项目/unresolvable）+ 契约 2 条。
  **code-review R1 ACCEPT**（1 轮过，无 P0/P1）：P2×2（profile 钳制零测试→已补 vitest 用例钉 bus 通知；台账「carveout 用例适配」虚记→已更正为「核对通过无需改动」）+ P3×7 全清（flag 钳制通知移 outcome 后、spec B8-1 标注既有 G1-C2 覆盖、B6-C2 样本最小注释、paths TOCTOU 窗口注记、protected-paths 常量旁注记、spec 门禁算术口径 +B2 条、CHANGELOG 语言措辞）。行为面知悉（R1 §A）：非推理模型 /effort <tier> 现钳到 off（spec 规定，通知含候选——比现状拒绝保留旧值更诚实）。

128. **B4 数据侦察（2026-10-20，报告 docs/{en,zh}/b4-declaration-recon.md）**：probe 扩展钩 before_provider_request 实测真实 provider 请求 tools 数组——当前配置（exa 单 server、direct）声明 5,370B ≈ 1,343 tokens（占全体 25 工具 27,925B 的 19.3%），**超 ≥1K/server 阈值 → GO**；声明为每请求重复 input 体积（长会话 ×N），多 server 线性叠加。方案方向：mcp-gov declaration diet 复用 pi 原生 exposure 五档（面板可见 + 一键 direct↔codemode 切换；描述压缩挂二档）。佐证事实：direct 声明不依赖连接活性（exa token 过期声明仍在）；pi 原生 codemode 档即「可脚本调不声明」——core 不发明新机制。

129. **批次三 B4 落地（2026-10-20，spec docs/zh/cherry-batch3-b4-spec.md，R1 无 P1 修订后实现）**：declaration meter（dialect 容忍：flat/Bedrock toolConfig/Google 嵌套；三桶归类 mcp/core/other，静态 core 名单非运行时查询）+ `/core exposure <server> <tier>`（4 档，codemode-deferred 别名归一；项目层 override 拒写；原子写 + /reload 提示）+ 面板 declarations 行（live/static 两态都渲染）。spec R1 P2×7/P3×7 全数采纳（含 recon 命名口径更正待办：web_search_exa 等裸名展示为 payload 侧 as-declared 形态 mcp__exa__*）。二档挂账：优先评估 toolExposure 单工具切档（agent_run ≈788 tok）再谈描述压缩。三门禁 exit 0（contracts 49+4todo 不变——本批无新契约）。

130. **批次三 B4 code-review R1 修订记录（2026-10-20）**：R1 REJECT（P1×1+P2×5+P3×3）全数修复——F2-2/F2-3 假测试改真调 switchExposure（含别名归一落盘、项目层拒写、malformed 不写断言）；afterEach 误删 PI_TEST_HOME_OVERRIDE 改删 PI_B4_TEST_HOME；formatTok 改走 pi-ai estimateTextTokens（与 B3 锚点同源，÷4 只留 recon 报告）；meter 头注如实化（payload 侧 as-sanitized 名解析，门禁分类仍归 lib/mcp-shape）+ 删 knownServerIds 死参数；core 名单补 6 个 goal/modes 注册名（import goal-tool-names 常量防漂移）+ bg_wait/Task* 加注保留理由；新增 F1-4 面板两态渲染测试；空 server 段落 unknown；not-found 行附 unreadable；CHANGELOG 恢复 ## Unreleased 锚点；EN spec 镜像同步 R1 修订注记。三门禁复跑全绿。

131. **Cherry 三批部署同步台账补记（2026-10-21，补 auditor 遗留项）**：批次一 `f5fbb27` / 批次二 `f380256` / 批次三 `fe17755` 推送 GitHub main 后双机同步完成——桌面镜像 `~/.pi/agent/git/github.com/GeorgeDong32/pi-claude-code-core` 经本地 fetch+reset（SSH 通道被 fake-IP TUN 拦截时的既定旁路）；Air（gd32@100.88.88.3）同路径经 https+proxy fetch+reset。两镜像均核对 `git log -1` = `fe17755`、工作树干净（auditor 第二轮已独立复核同一状态）。生效需重启 pi。另记：`bun run test` 全量套件中 `review-degradation P2-REV-03` 在沙盒审计环境（无网络 subagent）超时为既有环境敏感项，在三批父提交上同样失败，非本三批回归（auditor 对照实验已确认）。

本条自身（ade6a3b）的推送与镜像同步说明：上文「两镜像均核对 git log -1 = fe17755」描述的是本条撰写时刻（ade6a3b 提交前）三批主提交的同步状态；本条随后经 https+代理推送 GitHub main，两镜像再同步至 ade6a3b（核对 `git log -1` = ade6a3b、工作树干净）。注：URL 直推不更新本地 `origin/main` tracking ref——审计时请以 `git ls-remote origin main` 或镜像侧实际 SHA 为准，勿以陈旧 tracking ref 判定未推送。

132. **内置规则集移除（2026-10-22，用户裁定）**：删除 `extensions/rules/defaults.ts`（BUILTIN_RULES：sources-and-references / mcp-tool-use / search-channel 三条）及 `rules/index.ts` 的 builtin:// 虚拟目录接线（import、dirsOf 条目、realFs 两分支、fingerprintOf 分支）。理由：用户偏好不属于发布包——search-channel 写死 exa 服务器名，对未装该 server 的 core 用户是噪音（P4-WB-03 的「rules default」决策就此推翻）。三条规则迁至用户自有 `~/.pi/agent/rules/`（search-channel 用 exposure 中性措辞，兼容 direct/codemode/deferred）。引擎机制不动：render.ts 的 SCOPE_PRIORITY 仍含 builtin 层（未来可复用），仅不再内置任何数据。迁移落盘受 [C4] 自改保护拦截（write/edit 工具禁写 rules 目录，bypassPermissions 不豁免）——按 guard 设计哲学留作人工步骤（cp），非 agent 工具写入。前序：同日 b57f989 曾把 search-channel 改为 exposure 中性措辞，本条直接超越之。

133. **mcp-gov estimate import 改实体路径（2026-10-22，pi 加载器兼容）**：B4 的 `@earendil-works/pi-ai/utils/estimate` 子路径 import 在 pi 扩展运行时必炸——pi 1.3.0+ 的 jiti alias 把裸 `@earendil-works/pi-ai*` 前缀重写为 compat 入口文件路径，任何子路径都被拼成 `<compat.js>/utils/estimate`（1.3.0 报 Cannot find module、1.4.0 报 exports 未定义；vitest/bun 原生 resolver 认 exports map 所以测试恒绿——只有 pi 运行时受影响）。fe17755 引入后一直没炸是因副本文件长期未变、jiti 缓存命中；10-22 副本同步（cfa2531）使缓存失效后冷解析暴露。修正：mcp-gov/index.ts 内联 estimateTextTokens（ceil(len/3.5)，pi-ai 1.4.0 同源常量，注释标注同步义务）——既绕 alias 又不绑定 dev node_modules 布局（`pi update` 安装的机器无 devDeps，ae34f6d 的相对实体路径方案在无 node_modules 副本上会指向空气，随即修正）；回迁条件：pi alias 表长出子路径条目。上游改进方向：alias 表补 `@earendil-works/pi-ai/utils/*` 条目。

134. **bypass CC 对齐剩余缺口 W1-W5（2026-11-07，用户逐项拍板，handoff `.pi/handoff/2026-11-07-core-bypass-cc-alignment.md`）**：四项有意偏差 CC 的设计——①W1：family 合成默认-ask（MCP 首见/web-gov 非预批域名）在 bypass 下自动放行（CC 只对显式 ask 规则弹窗）；②W2：bypass edit/write 敏感集 = CC DANGEROUS_FILES/DIRECTORIES ∪ pi 额外（.env 前缀、密钥、.ssh/.gnupg）——比 CC 更严（有意超集），Windows 特有模式（UNC/8.3/ADS）未移植；③W3：bash 写目标安全检查仅 bypass、复合命令近似 CC（其余段非只读则不触发，交由整体审批）；④W4：Read/Edit deny 规则作用于 bash 路径类命令、所有模式、整条 deny——CC 无此跨工具行为（pi 加强，用户 deny 语义拍板）；开关 PI_CORE_BASH_PATH_CHECKS（all/safety/deny/off 四档）同时控制 W3 与 W4，关闭即恢复改动前行为。另：sudo 弹窗主案（2026-11-07 前期排查）真拦截源为用户侧 `~/.pi/agent/extensions/codeisland.ts`（非 core），CodeIsland 侧另行修复，本批不涉及。

135. **Smart Compaction 阶段 2 对 spec 的三处有意偏离（2026-12-06，用户拍板 D3/D4）**：① §7.6 宿主 `settings.json`/`models.json` 不默认自动读取，改为显式 `--model-windows <file>`（同一语料在不同机器上结果可复现；两机语料各带一份窗口表）；② §7.7 分叉日志不隔离丢弃，改为保留最长分支（分叉 = 同会话换 cwd 续写，丢两支会丢掉真实穿越）；③ §7.5 的 rate-adaptive 按 D4 替换阶段 1 的修正版，另加锚在阈值的 `lead-adaptive`（spec 的自适应锚在 apply 线，Δ_cycle 被 apply 线封顶，追不上提前量家族）。另：spec 未预见阶段 1 视图缺 thinking/工具结果的问题，本批一并修正（见 docs/zh/compaction.md 阶段 2 节）。

**#134 增补（2026-11-08 复核修复批）**：
- **P0-1 前提更正**：上批 W3 的「其它模式本来就会问」不成立——allow 规则命中时 ask/auto 不问；allow 收紧（命令替换/敏感重定向不匹配）归入 safety 档后该缺口闭合。CC isSafeHeredoc 已移植（`git commit -m "$(cat <<'EOF'…EOF)"` 豁免）。双机 14 天 11251 条 bash 回放：allow 基线命中 0、收紧后新增询问 0。
- **P1-2**：install 不在 CC COMMAND_OPERATION_TYPE（保持 destination-only）；mv/cp 已按 CC 改为全位置参数。
- **P1-4 有意超集**：CC 无「bash 写入 pi 自身保护路径」检查（CC 靠 .claude 目录段间接覆盖）；pi 显式复用 [C4] matchProtectedPath 清单、所有模式弹窗（非硬拦——启发式检测留人工出口）。
- **P2 已知差距**：deny/ask 子命令展开为单层正则近似（$() 与反引号）；`(...)` 分组与 `{ ...; }` 未展开（CC 用 AST）——真实场景罕见，后续如需完整展开引入 shell AST 解析器。
- **P0-2/3**：引号脱引号限「整段单/双引号字面量且内部无 $ ` \」——比 CC 的宽松 strip 保守（CC validatePath 只剥首尾引号）。
- **复核二审增补（2026-11-08 flash review，P1×2/P2×4 已修）**：①P0-1 敏感重定向检查改用与 W3 同一 tokenizeSegment（原 \s+ 分词漏贴连形态 `2>file`/`>>file` 与引号空格目标）；②mv/cp 带 pre-`--` 旗标一律按命中弹窗/拒绝（CC COMMAND_VALIDATOR parity，`-t`/`--target-directory` 可藏目的地）——**install 豁免**（`-m 644` 是最常见合法形态，维持 destination-only）；③裸 `Bash` allow 规则（无内容）同样受 P0-1 硬化（原实现 early-return 跳过）；④`--` 后旗标解析停止（sed `-- -i` 的 -i 是脚本非 flag；find `--` 后全量按路径收集，CC 超集语义）；⑤W5 开关单源化（collectFacts 算一次 allowHardening 穿透 evaluateToolPermission→ruleMatchesToolCall，测试不再依赖环境）；⑥**已知压制形态（钉住不改）**：复合命令中任一段含重定向即非只读 → 整条 W3 取消（`echo x > /tmp/log; echo y > ~/.zshrc` 第二段不弹）——bypass 语境下「交由整体审批」不成立，此为 handoff W3 拍板的刻意近似残余，有测试钉住；⑦P3 未修项：heredoc 余量无 CC 二次安全校验（zmodload 类向量靠单段要求兜住）、`''EOF''` 变异分隔符未移植（fail-closed 方向安全）、`dd of=`/`ln -sf`/`find -delete`/`truncate` 两边都不查（CC parity 成立）。

## Smart Compaction（SPEC SC 2026-11-08-smart-compaction-takeover.md）

SC-1. **默认 mode：`shadow` 期已结束 → 用户显式批准 default-on（2026-11-10 批准，2026-11-11 落地）**
   - 历史：发布时默认 `shadow`——§7.3 门槛要求 BLK 全绿（✅ 7/7）且 **M1 ≥ 0.90**，W2 本机回放 M1 = 0.52（12/23；8 次为单个小窗口会话属 POL-09 设计内不可行 R15、3 次未归因——中位数 T_n 代理下为临界失误，与估算误差相容但未证实，2026-11-11 修正此前"已闭环"措辞）。
   - 现状：恢复条件**②**命中——用户于 2026-11-10 显式批准以当前状态默认接管（default `mode:"on"`）。这是 **user override，不宣称 gate 通过**：M1 事实不变、SC-3 真机待证据清单不变。
   - **2026-11-10 用户 O2 拍板**：发布标准改为**长对话的稳定性/可靠性 + 压缩效果 + 时间节约**；全样本 M1 ≥0.90 降级为信息性指标、不再是门槛；POL-09 判不可行的小窗口会话声明为接管范围外（longtail，不承诺）。本拍板与 spec §7.3 字面"M1 ≥ 90%"门槛冲突，spec 文本未同步修改——按用户决定执行，正式 spec 修订待后续拍板。
   - **2026-11-10 跨机复测**（语料待证据项已关闭）：Air 29/29，保守去重合并 39/50=0.78（未去重 41/52）；可行子集 39/42=92.9% 不替代发布分母。详见 docs/{en,zh}/compaction.md 跨机复测节。
   - 影响面：default-on 下控制器预计算并提议 draft；自动降级不受影响（原生 compaction 禁用 → shadow，POL-06；conflict-edit 连续超标 → shadow；overridden 累计 2 次 → shadow，SC-2）。回滚一行：`PI_CORE_COMPACTION=shadow` 或配置文件 `mode:"shadow"`。
   - 未关闭项：3 次未归因遗漏待真机 `cc-core-compaction-metrics` 原因码裁决；H-SC 真机证据见 SC-3；压缩效果/时间的真实数据待实跑积累（estPostTokens/computeMs）。
   - **2026-11-14 FX-4 实测采集**：默认开启后首次真机遥测采集（两机只读；本机真实条目 0——旧「34/2 条」口径经复核为正文污染，见 FX-4/FX-6；Air 3 周期全 applied、接管率 3/3、零兜底零降级，样本 n=3 判数据不足）。**3 次未归因遗漏仍未裁决**：样本零 discarded/refused 事件、无原因码，保持未关闭；需长跑积累。

SC-5. **shadow 模式为完全被动（2026-11-10 review C8 对齐）**
   - 内容：spec §7.3 原文"shadow 仍会在 `session_before_compact` 之外运行预压"；实现中 shadow 与 off 在 onApplyPoint/供稿腿同样早退（index.ts），唯一的 shadow 独占行为是 FB-08 原生摘要审计。
   - 理由：预压本身消耗摘要 LLM 调用；观测型模式不应产生成本与状态扰动，审计已覆盖"原生路径质量"的观测需求。文档（docs en/zh）已按实现表述。
   - 恢复条件：若未来需要 shadow 下的预压实测数据（如 M1 对照），恢复 spec 字面行为需在 index.ts 两处早退中放行 start-computing 并补测试。

SC-2. **lost(overridden) 后快照存活（以 BLK-2(a) 执行规范为准）**
   - 内容：§5.2 字面为"proposed → lost [快照作废]"，但 §4.4 BLK-2(a) 保护断言与对应测试要求"快照不消耗、后续 clean 边界可提交"。实现取后者：lost(overridden) → 回 ready、新 nonce 复提议；lost(branch-changed/dropped) 仍作废快照。
   - 理由：BLK 用例是阻断性执行规范（发布硬门槛），且语义上 override 丢失的是"提议"而非"快照"（分支未变、V1 仍成立）。已在 index.ts 代码注释注明。
   - **增补（2026-11-10 review 修复，rework R3 定稿）**：复提议现有上界——会话内累计 `OVERRIDE_DEGRADE_AFTER = 2`（state.ts 导出常量，与 conflictEditDegradeAfter 同族；无 env 缝——未登记契约的环境变量禁止，INV-10；commit 不清零，仅 session reset 清零）次 overridden 后控制器降级 shadow；**每次** overridden 写 APP-08 discarded 遥测（`reason:"overridden"`，origin precompute）；计数会话级、reset 清零（同批修正了 conflictEditTotal 跨会话泄漏）。

SC-3. **真机验收的已验/待证据拆分（H-SC 未全过即不称完成）**
   - 已验（真实 pi 1.5.0 --print 沙盒 + 本地扩展仓）：扩展整套加载无错、控制器真实运行（ST-01 遥测落盘真实 jsonl）、POL-09/切点/准备管道在真实投影上执行并正确 refused、`PI_CORE_COMPACTION=off` 零新增痕迹（H-SC-5 前半）。
   - **第二台机器语料已补（2026-11-10）**：用户授权 Air 只读取得 367 个 JSONL，391 052 581 bytes，12 个可推导阈值文件、29 次回放事件；已做单机及去重合并回放。1 个活跃文件仍增长，快照少于最终远端 3 141 bytes，未宣称原子一致；0 坏 JSONL 行。原文仅存本机私有临时目录，不入库。
   - **2026-11-15 SR 批真机验收（rex 驱动真实 TUI + `CPA/glm/glm-5.3-flash`，沙盒证据 `~/.cache/pi-core-acceptance/2026-11-15/LEDGER.md`，不入库）**：H-SC-1（接管全链路：proposal@91,369/applied、metrics 四拍、无原生 spinner、TUI 摘要行、91k→45k 同 run 继续）、H-SC-2（resume 重放+摘要支撑续聊）、H-SC-3（0.98/0.99 比例组原生阈值触发+兜底腿 `native-backfill` 18.8s ≪ 150s）、H-SC-4（手动 /compact 原生 spinner、条目无 ccCore）、H-SC-5 后半（enabled=false→shadow 被动零遥测）、H-SC-6（死模型→refused/reason:"error"+冷却+原生接手+会话不崩；注记见 SR-9）、S3-GLM（thinking-off 两次真实摘要均为正文且未截断，含 8192 cap 注入）→ **全部已验**。原始证据不入库（SC-3 先例）。
   - 待证据（2026-11-15 TR 批再收窄）：**S3-GPT 一项**——CPA 代理对整个 gpt-6* 家族返回 400 "unknown provider"（该部署无 gpt 后端）；core 侧 refused 行为已在 S3-GPT 预探中再次佐证（refused/reason:"error"+冷却）。H-SC-7 真实 orchestrator run 已验（TR 批，全判据 PASS，沙盒 2026-11-15-tr/LEDGER.md）；S3-MiniMax PASS（M3.1-Flash，正文未截断）；S3-OpenAI 兼容路径 PASS（pi openai-completions 适配器全链路）；H-SC-6 严格腿 PASS（真·死模型：refused+冷却→regenerate 腿按设计用会话模型→native-backfill 真摘要→会话存活）。
   - 恢复条件：S3-GPT 需可路由的真实 GPT 端点（CPA 部署加 gpt 后端，或 models.json 配其它 OpenAI 系 provider）。

SC-6. **M1 运行期插桩独立于冻结 ST-01（用户授权，2026-11-10）**
   - 内容：新增 display-only `cc-core-compaction-metrics` v1（SC-MET-01 已登记），仅 on 模式写时间/token/随机关联 id/阶段等元数据，不含正文；不扩展或重命名原有 ST-01 字段，不新增设置或环境变量。off/shadow 无插桩写入，原压缩参数不变。
   - 口径：实测提前接管率 = 阈值前确认 draft 提交数 /（全部确认 draft 提交数 + threshold 兜底尝试数）；manual/overflow 单列。该指标不等于回放反事实 M1，报告明确 `counterfactualM1Available:false`，旧 M1=0.52 与未达发布门槛的状态不变。
   - 范围：本次只为后续使用采集数据，不替代 H-SC 真机验收；用户要求先查清边界计数和 goal 续跑再发版，当前不发版、不进行真实模型调用。

SC-7. **边界时钟口径澄清（2026-11-10 follow-up）**
   - 已修：同一宿主 apply-point 先 observation、后提议原本推进两次 `turns`。提议现走独立 `propose` event、不推进时钟；回放仍可使用原有单次 combined boundary API。
   - 风险修正：基线真实宿主为 8 个边界却记成 9 次；但正常可达 ready 状态的冷却/gap 均为 0，未证实“冷却减半”或额外摘要成本，不再以此描述该缺陷。
   - 保持原有行为：冷却单位是宿主 boundary，独立的 turn_end/agent_before_settle 各计一次；压力为 null 时不 compute/propose，但时钟仍推进。此处明确保留原实现，不借计数修复改变 cooldown 配置单位；这与 POL-04 字面“不推进状态”存在时钟口径歧义，本补丁不修改 spec、不宣称满足“null 时钟冻结”，若要求后者须另行明确行为并调整冷却测试。
   - goal 续跑疑点已证伪：agent_end 自行排队，midRun after 跳过排队不取消它；新增真实 goal+AgentSession 永久契约，生产 goal 代码不变。

SC-4. **旧草案 `2026-11-08-smart-compaction.md` 正式取代**
   - 本 spec 落地后旧草案仅为取证参考（其 §2 pi 源码取证仍有效），不再有实施义务。

## 回测加固批（SPEC BH 2026-11-14-backtest-hardening.md，2026-11-14）

来源：Devin 会话 `dour-arithmetic` 审查补完（静态 A/B + 本机/Air 双机回测）驱动的 13 项修复，4 路按模块并行派工（W-A modes / W-B goal / W-C economy / W-D memory+web），逐分支独立只读审查后合入。条目 ID = spec BH 的 BH-*。

BH-1. **R4：vendored 偏离 gvanderclay/pi-bg-bash（D-BH-2 用户拍板）**
   - 显式 `timeout` 不再关闭 120 s 自动转后台；晋升后 timeout 成为任务截止时间（与 waitFor 既有语义一致）。刻意**不猜测单位**（模型频繁把毫秒当秒传，回测 1,136 次 timeout>3600 s）；schema 描述改为 "Seconds (not ms)…"。
   - 上游 0.5.0+（最新 0.6.0）方向相反——完全移除定时器自动晋升。core 刻意不移植上游 0.5.0+ 行为，保留并扩展自动晋升；已在 vendored 头注释与 docs/{en,zh}/bg-shell.md 的偏离节同步记录。

BH-2. **R5：then_run 默认 600 s 超时（偏离 pi bash 无默认值）**
   - pi 原生 bash 无默认超时且不转后台；then_run 挂住会同时卡死整个 turn 与该文件融合队列。默认值为命名常量 `THEN_RUN_DEFAULT_TIMEOUT_SECONDS=600`，刻意不可配置、无新 env/设置键；超时错误附 background-bash 提示；描述移除 start/restart 引导。

BH-3. **R3：修正 82d35c2 引入的 mv/cp 过度拒绝**
   - 只有 `-t DIR` / `--target-directory[=DIR]` 改变目标槽位；其余已识别旗标剥离后按裸位形式分析（操作数仍全部受检，无隐藏路径）；未识别旗标由「一律 deny」改为 ask（与注释宣称的 prompt 行为对齐）。`ssh … <<EOF` 正文属远端执行，W3/W4 扫描前掩蔽；本地 `bash -s`/`sh -s` heredoc 正文保持分析。

BH-4. **E1：goal 用量持久化频率偏离（spec 授权）+ 两条连带记录**
   - usage 事件改内存累积，落盘收敛至三时机（agent_end 有变化 / session_shutdown / 真实状态转移）；条目格式不变（P0-CT-08 绿），50 回合 run 实测 50→1 条。
   - 旧用例按 spec §3 逐例更新 6 处（GO-T01/GO-T07 wiring、GO-T09、goal-cost-accounting ×3）——断言数值零改动，唯 GO-T09 磁盘解析计数 3→0 属刻意 IO 指标变化，在此逐例如实记录。
   - 同项目双进程并发写同一 goal 的收敛语义由「逐事件 max 合并」变为三个落盘点的 last-writer-wins；单会话行为不变，最坏丢失一个 run 的用量增量（spec §8 已接受的残余等级）。
   - spec 验收项「预算超限同事件触发」不适用：goal 模块不存在用量预算检查机制（全模块 grep 证实）；内存值仍随事件同步更新，未来接入预算判定读到的总是新值。

BH-5. **E3：observation-pack 豁免与 ledger 去重（偏离上游 SoL-Pi 逐请求 ledger 语义）**
   - obs_recall 结果整体豁免投影（避免嵌套包）；占位 ledger 行每对象 id 每进程一条（行格式不变；首替换仍审计；追加失败不标记、下次重试，OBS-08 保留；OBS-09-SITES 依赖的 `sendNumber=FULL_SENDS+1` 首替换行存活，契约 108 全绿）。AR1005-OB 中「每次 replacement 请求仍追加 ledger 行」的表述由本条取代。
   - `context` handler 主体 fail-open（不变量 8 补齐）；`isPureTextResult` 移入逐消息 try。

BH-6. **R1：provider-error 暂停的两处受控偏离**
   - `GoalRecord.stopReason` 联合被 P0-CT-08 冻结，自动暂停 stamp `stopReason:"user"`，以 pauseReason 前缀 `provider error: ` 识别（用户暂停恒为 `user: ` 前缀、agent 暂停由 prompt 渲染首分支拦截，无歧义）；ledger `goal_paused.reason` 记 `"provider-error"`（自由字符串字段，读取方不校验取值）。pause 走 lifecycle 动词（#120 封装保持）。

BH-7. **E6：修复位置偏离任务书字面（flow 层 → auditor 层）**
   - flow 层不持有 session 引用（AU-02：auditor try/finally 是唯一 dispose 点）；修复改为 goal-auditor.ts 将 prompt await 与 abort signal 竞速（败者同步挂 `.catch`，无 unhandled rejection 窗口），使既有恰好一次 dispose 的 finally 在 prompt 永不 settle 时必然执行。复现证据：超时后调用序列 subscribe→prompt→abort、dispose 0 次（修复前红）。

BH-8. **W-D 审查裁决的两条附带行为（超出条目字面、同类缺陷一并处置）**
   - E2 附带：过期**黑名单**记录同样被处置（黑名单 skip 与 projectsDir skip 同源同病——skip 先于过期检查导致永不过期）；非过期黑名单记录保持 skip 语义，测试双侧钉住。
   - S2 附带：无 scheme / 空字符串 / 非层次 schema 的 `url` 字段一律按解析失败 → ask（fail-closed）；后果是显式 domain deny 对这类输入降级为 ask（无法解析出可信主机做 deny 匹配），仅同原始字符串的精确授权可放行。已记 docs/{en,zh}/web-gov.md。

BH-9. **E5：复现成立，修复为 model-switch 窗口（spec 授权的唯一 lib/ 例外）**
   - 宿主源码证实：pi 1.5.2 `AgentSession.setModel` 在调用内部同步 `setThinkingLevel(模型切换默认)` 并 emit `thinking_level_select`，effort 监听器把该重置记为显式选择（source session），永久压制 profile 槽位（profile :effort 在首次 profile 驱动模型切换后失效）。
   - 修复：`lib/effort-owner.ts` 新增 beginModelSwitch/endModelSwitch 窗口 + noteModelSwitchLevel（仅 echo 记账 + 清陈旧 profile 槽位；显式槽 ② 与 env pin ① 永不被模型切换触碰）；modes/profile-apply.ts 在 `pi.setModel` 前后布窗（仅模型实际变化时）；effort 监听器窗内事件走 noteModelSwitchLevel。优先级链 env pin > 显式 > profile > 模型默认恢复。lib 未新增任何 extensions 导入（不变量 1/2 保持）。

BH-10. **流程注记**
   - `bun run test` 唯一红项 `test/lib/review-degradation.test.ts > P2-REV-03` 为既有环境敏感项（#131 同款）：干净树触发 `git fetch origin main`，本机实测 fetch 耗时 5.7 s > vitest 5 s 超时（有网也超）；脏树路径 3/3 通过。四路 worker 与两轮独立审查在 base 25e6484 复现同款，非本批回归。**已于 FX-1 关闭（见 FX-1 条目）**。
   - 审查 P2-1：`scripts/run-tests.mjs` 补接 extensions/{memory,web-gov}/tests（memory 既有 3 套件此前从未入 gate；web-gov 为 BH-S2 新增）——memory 既有缺口属 pre-existing，非 W-D 引入。
   - W-A worker 因任务被误标取消未能交付台账稿，其 6 项（S1/R3/R6/R7/E4/E5）由 orchestrator 亲自审查（红基线 21+4 例在 base 复核属实）后代拟本节；W-A 重派 worker 零改动退出避免了同 worktree 对拍污染。

## 小修批（SPEC FX 2026-11-14-followup-small-fixes.md，2026-11-14）

来源：BH 批遗留 + BH spec 非目标三项。用户决策 D-FX-1（测试隔离+fetch 时限）、D-FX-2（E5 方案 B：识别并恢复用户设置）、D-FX-3（三项检查全纳入，授权只读 ssh Air）、D-FX-4（spec 后直接派工）；沿用 D-BH-4 只本地提交。三路并行（W-R review / W-E effort / W-M memory+compaction），逐分支独立审查（三路均 PASS-with-nits）后按 W-M→W-E→W-R 合入。

FX-1. **review-degradation 长期红（BH-10 / #131）关闭**
   - 红基线（base 2f25dfe，净树）两次实测：`git fetch origin main --quiet` 阻塞 5030ms / 6004ms > vitest 5s 用例上限，base 第 3 用例恰在 5000ms 超时。注意：repo 内任何 untracked 文件（含 spike/测试文件自身）都会把树变脏、绕开 fetch 路径——复现红基线必须在全净树上进行。
   - 修复（D-FX-1 全按 spec，无偏差）：`run-cmd.ts` 新增可选 `timeoutMs`/`env`（不传行为逐字节不变，旧 fake 签名兼容）；`acquireLocalDiff` base fetch 15s 上限 + `GIT_TERMINAL_PROMPT=0`（常量硬编码不可配置，INV-10），超时/失败共用既有非致命 stale-base warning，文案区分 "timed out"/"failed"；测试改 mkdtemp 隔离 + spy 断言零 fetch + finally reset。main 全量 test 零失败。
   - 审查 nit（N3–N6，下一轮可顺手处理）：超时仅 SIGTERM 无 SIGKILL 升级；timer 前一刻正常退出的子进程可能被误标 timed out；`stderr.includes("timed out")` 启发式可能把 git 自身的 connection timed out 误归属；`timeoutMs ≤ 0` 语义未文档化（当前无调用方）。

FX-2. **E5 边界方案 B：识别与恢复的落地口径（spec FX-2 节授权，无实质偏离）**
   - 识别基线 `switchBaselineKey`（provider+id）在 session_start / model_select / agent_start / turn_start 维护；恢复只在确认切换的 model_select（不在 BH-E5 窗口且前后模型不同）触发，且基线更新刻意排在恢复之后——被宿主钳制的恢复写入再入 thinking_level_select 时仍判为切换所致，不会二次采纳。
   - 退化（spec 明示接受）：外部扩展抢先注册 tls 且分发被卡时 model_select 先到，迟到重置仍采纳为显式——等同修复前行为，单测钉住，docs/{en,zh}/effort.md 记录。
   - **残余缺口（审查 F1，P2，记台账）**：ctrl+p 模型选择器把当前模型预选为默认项，Enter 重选当前模型时宿主 `setModel` 仍会重置 thinking 但因 `modelsAreEqual` 早退不发 `model_select`——core 无事件可识别，用户显式等级可能被静默降级并固化。属宿主侧限制，建议向 pi 上游提修复（同模型 setModel 跳过重置，或 modelsAreEqual 时也发 model_select）；core 侧无事件可用，不在本批修。
   - 测试口径注记：② 的「下一次模式切换 profile 生效」以 fixture 命令复现 profile-apply.ts 对共享 owner 的同一 setFromProfile 调用（双 factory 同 api 装载，与生产 assembly 同构）；profile 配置解析本身由 modes 套件覆盖。lib 未新增 extensions 导入（不变量 1/2 保持）。

FX-3. **memory 25K 核实：结论「无缺陷」，base 即绿**
   - 新增 `test/lib/memory-index-bypass.test.ts` 钉住「绕过 writer 直写 >31K MEMORY.md」场景（注入 ≤ lane 预算且巨型索引不泄漏、`needsConsolidation` 按原始字节数返回 `index N/25000 bytes`、turn_end 发一条 ConsolidationTrigger 指令）；变异验证（裸注入/关触发器均转红）证明断言有效。`extensions/memory/` 零改动。
   - 两机字节数普查（只读，仅字节数）：本机 user 7,650 / 项目最大 20,500；Air user 6,337 / 项目最大 17,723——均低于各自上限，现实数据无超限。
   - 审查 nit（F1/F2）：新测试的「不重发」注释初版把 10 轮节流误标为 in-flight 守卫，合入前已修正（in-flight 守卫本身仍未被隔离钉住，与既有 memory-v2-consolidate 用例同款，列入下一轮）。

FX-4. **SC 默认开启后实测：结论「数据不足」，不外推**
   - 遥测普查修正：orchestrator 早期口径「本机 ST-01 34 条/4 文件、metrics 2 条/1 文件」经严格条目形状复核确认**全部为正文污染**（assistant 消息反引号提及 + observation-pack 文本对象），本机真实遥测条目为 0；Air 无 rg 曾致首轮探测误报 NONE。实测数据全部来自 Air：3 会话 3 周期（时间戳 2026-11-12，默认 mode:on），全部 applied（origin=precompute、validated）、SC-6 实测提前接管率 3/3=1.0、threshold 兜底 0、降级 shadow 0、丢弃/拒绝 0。样本 n=3 判「数据不足」，压缩效果（estPostTokens 34.3%/43.7%/58.5%）与时间节约无法据此下结论。
   - **SC-1 的 3 次未归因遗漏仍未裁决**：样本零 discarded/refused 事件、无原因码可查，该项保持未关闭；需长跑积累含原因码的遥测。
   - 观察项（非缺陷）：2 会话的 commit 落在 compute-ready 后数小时（过夜空闲），草稿持有至下一宿主边界，符合设计。docs/{en,zh}/compaction.md 新增「默认开启后实测（2026-11-14）」节。

FX-5. **review/ 模块深度审查（REPORT：REVIEW-2026-11-14-review-module.md）**
   - P0：0 条。P1：1 条已修——PR 路径全部子进程无时限（私有仓 + gh 不可用 → https 兜底 clone 永久等凭据），修复 clone 120s / pull fetch 60s / `gh pr view`+`gh pr diff` 60s + `GIT_TERMINAL_PROMPT=0`（FX-1 移交裁决项，深审确凿后本批修复，未扩出 review 模块）。
   - P2：2 条、P3：9 条记录不修（内层 SHA 守卫重试失败静默放行、脏树 untracked 全量读入无上限、workflow-schemas 死代码、config 头注释路径失真等），详见证报告；熔断未触发（P0/P1=1 ≤ 5）。审查 nit（N1/N2，报告初版 R1 行号引用混用修复后状态、门槛计数 183 未更新为 188）已修正。

FX-6. **流程注记**
   - W-R 与 W-M 首派 worker 死于 model_provider_unavailable（与 BH 批 W-C 同款），续派（resume）后各自接手半成品完成；W-R 半成品经逐行复核后沿用，缺失的红基线证据由续派 worker 补齐（净树 spy 两次实测）。
   - 台账更正一处 orchestrator 错误：FX-4 节所记「34/2 条」基线为正文污染（见 FX-4），以严格形状复核为准。

FX-7. **发版前双轴审查（code-review skill，519cd86...5db2cc7）与 BH-R6 修订修复**
   - 双轴结论：Standards 零硬违规（6 条判断题坏味道：bash-path-check 三处重复表达式 + 空数组参数 hack 双扫描、BashDenyHit 名不副实、adjudicate bashFlagAsk prompt 块镜像重复、review-run stderr.includes("timed out") 弱契约、effort modelKey 与 profile-apply 字段比较双编码）；Spec 零缺失、2 条已登记轻微越界、1 条低危实现问题（见下）。
   - **修复：BH-R6 tier 顺序**——spec 要求「任一段命中 soft_deny 即判 soft_deny」，但 adjudicate.ts 的 allow tier（1.5）先于 soft_deny tier（1.5b）返回：某段同时命中两个清单（每段都 allow-match 且任一段 soft_deny-match、且两段均 tier-2 approvable，如 `git add -A && npm test` 配 allow ["git","npm"] + soft_deny ["npm test"]）时被快速放行，与 auto-rule-match.ts 头注释 "soft_deny wins" 相悖。该顺序承自 base（非 BH 批引入）。修复 = 1.5/1.5b 互换（soft_deny 先判，allow 层注释同步），红基线坐实（前置红 → 后置绿，decide 级 + 接线级双钉）。接线级碰撞用例的构造依赖 tier-2 白名单事实（npm test approvable，npm install/publish 不可 approvable 到达不了 allow tier）——已写进用例注释。
   - tier-1（bashTiers.safe）与 soft_deny 的先后未动：safe 是 core 内建只读判定而非用户规则层，「soft_deny wins」语义只约束用户规则两 tier；如需收紧另议。
   - 其余发现（Standards 6 条 + review/ 深审 P2×2+P3×9 + run-cmd N3–N6）记下一轮，不阻发版。

## 清理加固批（SPEC CH 2026-11-15-cleanup-hardening.md，2026-11-15）

来源：review/ 深审遗留 R2–R12 + 双轴审查 Standards 六异味 + run-cmd 超时边角 N3/N4/N6 + FX-2 残余 + BH spec 非目标 P3 小项。用户决策 D-CH-1…5 见 spec 首节（范围、R11 三处对账、R12 元数据干跑、E1 放行 cd + 追踪、批准后直接派工）。三路并行（W-R review+超时 / W-M modes 异味 / W-B shell+economy），三 worker 一次成功（无 model_provider_unavailable）；逐分支独立只读审查（三路均 PASS-with-nits）后按 W-B→W-M→W-R 变基 ff 合入。

CH-1. **R9 不修（有意设计）**：`pr-ref.ts` 的裸 `pull/N` 正则会把正文里的 PR 引述也解析成评审目标——CC 风格设计，`pr-ref.test.ts` 钉住，仅记录。

CH-2. **R7 超出清单一项**：除 spec 列出的 6 处外，`review-report.ts` 的 `runCmd` 值导入同样零消费方，一并删除（与 `spawn`/`RunCmd` 同行导入）。`setRunCmd`/`resetRunCmd` 转出口保留（不在删除清单）。

CH-3. **E12 范围界定**：去重覆盖全体评审者共享的前缀行与 bugbot/security-review 共用的 docsOnly 行、userContext 后缀；各 lane 独有条件行保持内联。`taskLiteralsOf` 测试助手从正则抽取改为真实执行脚本抽取（断言语义不变，golden fixture 钉逐字节一致）。实测默认全员 directive 15,311 → 11,363 字符（−26%），上限常量 12,500。

CH-4. **R11 实现注记**：agent_end 对账仅在「running 发布后经历过一次 agent_start」的回合触发（武装纪律）；报告落地（tool-wrapper 发 done）与 agent_end 的竞态由「仅 running 态复位」守卫覆盖，测试钉住。审查确认无 done→idle 误复位洞。

CH-5. **E1 残留与既有断言修订**：
   - 非 `&&` 形式的 cd 路径追踪不做（spec 非目标已列）：`;`/`||`/管道后的 cd 与非字面目录（`$`、反引号、`~`、`-`、无参数）整条命令不算 safe，路径解析保持 cwd 相对——shell 实际会延续 cd，属已记录的保守面。
   - W3 复合近似收紧一处：`rm x && cd sub && ls` 现在提示（base 返回 null）——tracked cd 在 W3 命中后按只读安全处理，与放行方向一致。
   - `echo git -C x push` 因破坏性匹配同时跑在剥离视图上而 fail-closed（base 的 echo 白名单判 safe）——收紧，有测试。
   - 一条既有断言按正确语义修订：`cd x && cat a && cat .env` 的复合 deny 用例改为 cd 无关形式 + 新增 cd 相对命中形式（x/.env 本就不该命中 /w/.env 规则）。
   - **W-M 审查 P1（合入前修复，main `a64f5ac`）**：`/dev/null` 精确匹配的 lookahead 未排除引号，`echo hi >/dev/null"leak"` 被剥离成 safe 而 shell 实际写 `/dev/nullleak`。红证据先行，修复 = lookahead 排除 `'"`，双引号/单引号用例钉住。

CH-6. **W-B 备注（P3×3，不修记档）**：① join-in-flight-kill 路径的注释措辞强于实际保证（第二个并发 TaskStop 仍会追加第二行 killed——既有行为，非本批回归）；② `notifyOnce` 发送失败回滚标志后、下一 poll tick 前 TaskStop 落入会让 E5 路径抢发真实状态行（窄窗口，可见行仍在）；③ run-tests 空测试目录会以无参调 tsx（当前不可达，base 的 zsh glob 行为更差）。

CH-7. **W-B 实现口径**：E11 `estimateTokens` 相对 SoL-Pi 上游（length/4）有意偏离（spec 授权），字段形状不变；E7 计时器与外部信号同时触发时标签取外部 `aborted`（仅纯计时器中止为 `timeout`）；E9 vitest 目标一并转 execFileSync（spec 允许保留）；D1 顺带修正 `memory-index-bypass.test.ts` 的误标注释（inFlight 守卫先于节流生效）。

CH-8. **W-R 备注（P3×6，不修记档）**：run-cmd 边界竞态微窗口（timer 与 exit 同 tick 时仍可能标 timed out，非回归类）；agent_start 武装过宽时无关回合的 agent_end 可把 pending 的 running 复位为 idle（报告工具随后发 done 自愈，化妆品级）；R3 占位 hunk 计入 changedFiles/additions（与 spec「文件仍列出」一致）；T1b 测试遗留 ≤5s 孤儿 sleep（自灭）；两个文件无尾随换行（沿既有风格）。

CH-9. **D2 上游提案**：`UPSTREAM-2026-11-15-pi-same-model-thinking-reset.md`（仓库根，英文）——FX-2 残余（重选当前模型时宿主重置 thinking 但 `modelsAreEqual` 早退不发 model_select）的证据对照安装版 pi 1.5.2 重新核实，提案两方案（同模型跳过重置 / 相等也发事件）。**仅入库，未对外提交**。

CH-10. **AGENTS 磁盘表修正（R5 出模块项）**：`AGENTS.md`/`AGENTS.zh.md` 的 review 行原把 `pi-review.json` 列在 `<cwd>/.pi/pi-review/` 下；实际 config 在 `~/.pi/agent/pi-review.json`（P0-CT-09 冻结），runs 在 `<cwd>/.pi/pi-review/runs/<runId>/`。本次拆行更正。

## 拆分与真机验收批（SPEC SR 2026-11-15-spec-sr.md，2026-11-15）

来源：用户批准的 SPEC SR——E4+E13 代码批（W-B/W-G/W-M 三路 worktree）+ 真机验收批（rex 驱动 TUI）。代码批本地提交不合不发（D-SR-5）；0.6.0 安装为用户单独授权的一次性动作。

SR-1. **E4 TaskOutput 参数扩展（W-B）**：`block`（默认 true 保持原语义）与 `timeout`（秒，默认 30，上限 600，>600 拒绝不截断；无 `block:true` 时传 `timeout` 拒绝）。等待被用户插话打断时返回当前可得的 `output/completed` 快照（与 bg-shell bg_wait 同款语义）；任务已完成的普通读取继续走 claim-on-read。schema 描述同步。审查 P3×2 记档（TR 批已修，见 TR-1）：`refresh()` await 间隙未守卫；`timeout ≤ 0/非有限` 未前置校验——**2026-11-15 TR 批勘误**：当时记档称「落到 600 上限比较被拒，行为安全」是错的，实测 `timeout: 0/-5` 被**接受**并当作普通读取返回 "[still running after 0 s]"（仅 Infinity 被上限拒绝、NaN 挂起），SR-1 原措辞据此更正。

SR-2. **Goal.ts 拆分（W-M）**：2378 行 → 1022 行 + 6 个新文件（goal-entries/turn-usage/summary/settings/commands/tools）。特征测试先行（红于 base）后拆分，行为等价由 pin 测试背书。

SR-3. **modes/index.ts 拆分 + PlanSession（W-G）**：1975 行 → 969 行 + 5 个新文件（plan-session.ts 511 / adjudication-facts 256 / approval-flow 385 / forwarding-responder 147 / outside-writes-commands 162）+ plan-flow.test.ts 558。**CORE-17（计划模式会话状态）随 PlanSession 落地关闭**。顺带删除 modes 内死代码（不可达 registerCommand 包装，行为中性）。实现口径：全仓 `registerCommand` 调用为 15 处（早前口误 16）；模式 split 的顺序/快照微差异经审查裁定不可观测。

SR-4. **三路审查结论**：W-B PASS（P3×2 → SR-1 记档）；W-G PASS（2 处措辞 nit 已在分支上修复合入；实现偏差 a/b/c 接受）；W-M APPROVE（孤儿 import 已修；记档项：`PlanSession.startExecution` 接口成员暂无调用方（为后续执行流预留，如确认不用应删）、`isAssistant`/`getText` 与既有 helpers 重复、plan-flow pin 测试钉的是 gate 结果而非原始 facts）。

SR-5. **0.6.0 安装（用户一次性授权）**：`scripts/sync-deploy-copies.sh 4ce33f8` 同步桌面机与 Air 的部署克隆；`pi --version` 双机 0.6.0 验证。此后任何 push/release 仍需用户授权。

SR-6. **真机验收（H-SC 全景）**：rex 驱动真实 TUI + `CPA/glm/glm-5.3-flash`（本机 8317 代理）。沙盒 HOME + 独立 `PI_CODING_AGENT_DIR`，core 以 `git archive` 快照装载。结果：H-SC-1/2/3/4/5b/6 全 PASS（H-SC-6 带注记，见 SR-9）、H-SC-7 机制 PASS（真实 orchestrator run 半边待证据）、S3-GLM PASS（可观测判据：正文且未截断；MiniMax/OpenAI 直连待证据）。RU-HOST/XPKG-09-HOST PASS、ST-HOST ⑪ 已裁决（SR-7）。字段级结论与四拍 metrics 记录于 `~/.cache/pi-core-acceptance/2026-11-15/LEDGER.md`（含沙盒台账与抽查记录）；原始 jsonl/截屏 45MB 留存该目录，不入库（SC-3 先例）。DEVIATIONS SC-3 条目已同步收窄待证据清单。

SR-7. **AR1005-ST-HOST ⑪ 裁决——前提在 pi 1.5.2 上反转**：11/11 个 message_end 时刻 `getLeafId()` 已含该消息且 `getBranch()` 已 +1——message_end 触发时 append 已发生（与契约注释"message_end 先于 append"的假设相反）。modes 的 dirty 缓存按设计在多事件上双标，不依赖该先后，无正确性影响；契约 README 与测试注释补证据注记（本批不改断言）。AR1005-RU-HOST PASS（同消息双 read 共享同一 turn_start，下一消息新生命周期）。

SR-8. **XPKG-09-HOST 异步面证据（双加载序）**：core-first 与 tui-first 两序中，timer 于回合中段注册的 aboveEditor widget 均按注册序落 map 尾部（渲染在 session_start widget 之下）——todo 注释同步证据（todo 本体保留：场景无法自动化）。

SR-9. **H-SC-6 前提注记（CPA 代理）**：CPA 代理把未知模型 id 兜底路由到默认后端，"持续死模型"在 CPA 下不可构造：cycle-1 预压 `refused/reason:"error"`（入 cooldown 13 turns）符合预期，但阈值处原生兜底反而产出真摘要（22.1s）。四项验收判据（refused+原因码、冷却、原生接手不崩、status 展示）全部命中；直连端点的持续故障注入记待证据。

SR-10. **沙盒操作面观察（只记录，非缺陷）**：① `core-economy.json` 刻意走 `homedir()/.pi/agent` 不认 `PI_CODING_AGENT_DIR`——沙盒若只设环境变量会静默落回宿主配置（曾致两次重启排查）；② observation-pack 默认开启时大读取被投影，上下文无法自然达到压缩阈值——验收场景须关 observationPack（两模块设计目标不同，生产无碍）；③ 沙盒 startup 噪声：core 的 shift+tab 与宿主内置快捷键冲突警告、TUI claude-code 主题回退（均与本批 modes/compaction 改动无关）。

SR-11. **纯接管路径的 probe 观察——TR 批核实为设计内（勘误）**：原生兜底路径 probe 见 `session_before_compact`+`session_compact`；纯 precompute 接管路径两者未出现。对照 SC spec H3/W5 与 SM-02：**boundary-draft 提交路径本来就不发 `session_compact`**（避免 goal 多记一轮 surplus），goal/modes/memory 经 seam 通道触发、SM-02 三方 × {已提交, 提议丢失, 原生} 契约覆盖——非缺陷亦非待查项，本条由「观察」改判「设计内，已闭环」。

## 收尾与发版批（SPEC TR 2026-11-15-tail-release.md，2026-11-15）

来源：SR 收尾候选清单（用户圈定 A+B+C+D）。A 真机补证据 + B H-SC-7 真实 run + C P3 卫生批（SR-1/SR-4/CH-6/CH-8 记档项）+ D 发版 0.7.0（D-TR-4 用户授权：bump/tag/push/双机安装）。D-TR-2：FX-2 上游提案本轮不做（草稿原样，其复现第 3 步的不准确处仅在此告知：core 实际会把重置档位记成显式选择，即「静默降级并固化」，草稿写的"会话状态仍是 high"不对）。D-TR-3：H-SC-7 失败兜底转被动收集（实际未触发——主动构造一次通过）。决策 D-TR-1…5 见 spec 首节。

TR-1. **C 批 P3 卫生（3 路并行，先红后绿）**：bg-shell——SR-1a awaitTaskEnd 成员检查先于 refresh（endSession 遗忘任务的 pid 不再落入下一会话 emptyGroups，防进程泄漏复用）；SR-1b timeout 前置校验非有限/≤0 拒绝（勘误并修正 SR-1：0/-5 原本被**接受**；Infinity 落 finite 文案；不改 schema 数值约束以保 handler 文案）；CH-6① 汇入 in-flight kill 加 notified 守卫（并发 TaskStop 单行 killed，仿 E5 行）；CH-6② 特征测试钉「发送失败回滚后 TaskStop 抢先」窗口（不改代码）；CH-6③ run-tests 空目录跳过（原状更糟：tsx 无参全仓 glob 把 vitest 也跑进来）。modes——SR-4a 删 PlanSession.startExecution 接口成员（内部函数 3 调用点保留，类型级）；SR-4b isAssistant/getText 合并 plan.ts 导出 isAssistantMessage/assistantMessageText（逐字照搬；与 compaction textOf 语义不同不合并；补 agent_end 带计划正文用例——原零覆盖）；SR-4c 新增 adjudication-facts.test.ts 七场景字面量钉原始 facts + 修正两处「parity golden 钉住」过度声称。review——CH-8a run-cmd 超时判定外包 setImmediate（poll 相先递送 pending exit 再走 T2 分支；T5 红基线 8/8；与 deadline 真同时的窗口写头注释不消除）；CH-8b 武装从任意 agent_start 收窄为 directive 的 message_start（customType=pi-review-directive，hoisted 常量；docs/头注释/harness 同步）；CH-8d T1b/T2 孤儿 sleep 以 echo $! >&2 + finally SIGKILL 收割（时长不短——会掩盖 drain 回归）；CH-8e review 12 文件 + modes 3 文件补尾随换行（纯空白独立提交）。审查：三路 PASS-with-nits（P3-only）；本批引入的 nit 直修分支（W-M cleanStepText 注释、W-R 常量提升 + pid 解析健壮化），其余记档：killForLogLimit join 行状态强制 killed（既有行为）、any 类型（spec 逐字要求）、adjudication-facts 测试 shortenPath/tmpdir 假设、review steer 路径武装无 harness 用例（reconcile 2/3 兜底）。
TR-2. **门禁（main 6cdfe6a）**：check 双过；vitest 91 文件全绿（+adjudication-facts 7、plan-flow 12、plan 25、review-bus 6）；node:test 1138 全绿（bg-shell 305 +7、review 204 +1、其余不变）；contracts 108+4todo（契约面零触碰）；金丝雀 5/5。**如实记录**：首轮全量 test 出现 1 个 bg-shell 失败（未捕获名，负载敏感一次性抖动，疑似 T5 竞态测试）；随后同套件连续 4 次 + 全量重跑共 5 次全绿。另：合入操作事故——git add -A 把 worktree 的 node_modules 符号链接带入提交并用 checkout 覆盖了主仓真实 node_modules，已 amend 移除 + pnpm store 1.2s 重建，门禁在修复后跑了全部四门。
TR-3. **A 真机补证据（沙盒 2026-11-15-tr，GLM Flash 驱动）**：S3-MiniMax PASS（M3.1-Flash + 8192 cap：applied/validated，2,533 字符正文）；S3-OpenAI 兼容 PASS（CPAO provider 走 pi openai-completions 适配器全链路，3,041 字符正文）；S3-GPT 被 CPA 代理阻断（gpt-6* 全系 400 unknown provider——待证据，恢复条件=可路由 GPT 端点；core 侧 refused 行为顺带再证）；H-SC-6 严格腿 PASS（DEAD provider 指 127.0.0.1:9：预压 refused/reason:"error"+冷却 10 turns→阈值 124,779 原生触发→regenerate 腿**按设计用会话模型**（summaryModel 只管预压，index.ts regenerateNow 传 ctx.model）→native-backfill 真摘要 3,906 字符→probe 双事件→会话存活）。SR-9 的 CPA 兜底注记由此形成对照：直连死模型构造成功且链条全对。
TR-4. **B H-SC-7 真实 orchestrator run 全判据 PASS**：被测会话（bypass，cwd=目标仓）跑完整 L2——DISCUSS 1-6 确认→planner session 产出 specs/r1-three-files.md@a019bbcb→worker/GK 独立 session（w/a·w1、gatekeeper·r1、w/b·w2、w/c·w3）→t1/t2 merge→**压缩中点**（tokensBefore 90,282，ST-01 applied/validated，9,369 字符摘要）→t3 压缩后用台账 id 正确派发（tool 日志仅协议工具，无 board 重读；期间 t3 一轮 rework 重做通过）→GK 回收、board r1:done、target 6 提交干净历史。摘要台账 `[flow r1 · reviewing]`：开放 run+闭环各一行+t3 todo+哨兵行；台账层诱饵零出现（如实注记：模型叙事层自行发现并提及 decoy 一次，控制器台账正确排除；更严构法应将诱饵置于扫描不可见处）。过程两次用户提示（session-vs-window 澄清、GK 闲置推动）；GK 初版未挂 watch 用轮询代替、orchestrator 检出发纪律提醒——均如实记。
TR-5. **沙盒证据**：`~/.cache/pi-core-acceptance/2026-11-15-tr/LEDGER.md`（字段级数字+抽查记录），原始 36MB 不入库（SC-3 先例）；沙盒台账含每场景 compaction 条目/ST-01/metrics 的直接 jsonl 核验。

## memory 策略修订批（spec 2026-11-23-memory-policy，2026-11-24）

来源：用户主导的 memory 系统反思（多轮方向讨论后定稿，spec 经用户批准）。四项主干：用户层退役、整合仅手动、任务边界召回、会话稳定注入。本节记录对旧 spec/台账的推翻与新决策。

M-1. **用户层退役为直接删除而非开关**：讨论中曾提出保留设置开关（`memory.userLayer: off`），用户最终裁定「直接退役，不留开关」——spec 2026-10-02-memory-recall-v2 的双层注入/召回/RV-15 写侧路由全部废除（RV-15 的跨项目泄漏数据成为退役论据而非保留理由）。遗留文件只读保留（pinned 文件仍注入直到迁移），guard 直接拒绝写入；`MemoryLayer` 类型与队列记录形状按 P0-CT-09 冻结保留，user 层 op 以显式理由跳过。

M-2. **整合仅手动（推翻 D4 自动 directive 链）**：`ConsolidationTrigger`（turn_end 触发、throttle 10-turn、2-per-session cap、inFlight 守卫）整类删除；`/memory-consolidate` 成为唯一入口（仅项目层，`user` 参数拒绝）。D4 的「超预算自动 directive」路径由 `/memory` 诊断 + 手动命令取代。被测行为（needsConsolidation 判据、must-shrink 事务）不变。

M-3. **任务边界召回（推翻 B 批 warmup/cooldown 与 RV v1.2 延迟投递）**：B 批（2026-10-20）的 `PI_CORE_RECALL_{WARMUP,COOLDOWN}_TURNS` 环境变量接缝删除（用户裁定不留接缝）；RV v1.2 的 message_end steer 路径与完成驱动延迟投递删除——召回仅 prompt 路径、仅任务头两条用户消息（`RECALL_BOUNDARY_TURNS=2`，自最近 compactionSummary 计数）、超时即 abort+丢弃（`stats.late` 计数，`delivery` 恒 `immediate`）。`recallWaitMs` 默认 0→5000（真机 5s 等待是可接受的边界代价；0 曾是 v1.2 为「不阻塞上屏」的取舍，在边界触发下频率大降故默认回收正值）。候选池加会话回声过滤（mtime ≥ sessionStartedAtMs 排除）。预算收紧 5 文件/60KB → 3 文件/16KB。`RecallDetailsV1` 字段集冻结不变（P0-CT-08）。

M-4. **会话稳定注入**：policy 块仅在 session start / compaction 计数变化时重建（此前每次 before_agent_start 都重扫重排，中途写入会翻转让 KV 缓存失效）。

M-5. **沙盒真机验收计划**（已执行，全判据 PASS——见 PROGRESS 同批条目）：HOME=/tmp 沙盒 + 真实 config + 42 文件快照，经 rex 驱动真实 pi TUI；判据：0 自动整合 directive、召回仅边界回合且全 immediate、0 回声、项目商店完好、会话内注入字节稳定。

M-6. **迁移前置审批**：用户层遗留笔记（本机 29 文件 + Air 35 文件名）与〔Obsidian〕标记偏好项的 Obsidian 迁移清单、`~/AGENTS.md` 三条已批准行，均须用户批准后才能落盘；批准后删除三条偏好记忆文件（其中 exa-search-via-codemode.md 为唯一 pinned 文件，迁移时定去向）。
M-6a. **迁移执行决议（2026-11-24，AskUser 四问）**：清单按提案执行；**`~/AGENTS.md` 三条新行用户裁定不加**（ research 期拟的 headless 禁令/sudo 交还/编号拍板三条作废，AGENTS.md 零改动）；本机 user 层**全部保留只迁移不删**（29 文件 + MEMORY.md 原地不动，M-6 中「批准后删三条偏好文件」不执行）；Air 35 文件本次不动，待 Air 升级退役版后单独一批经 SSH 迁移。落点为 OneDrive 真 vault（`~/Library/CloudStorage/OneDrive-个人/Note/Notes-Obsidian/`，含 `.obsidian` workspace；本地 `~/Notes-Obsidian/` 是分叉的部分副本——`obsidian` CLI 报 Vault not found，本地树里还滞留 11-19 的 `GeorgedeMac-mini-macos` 笔记，已复制入真 vault、原处保留）。迁移事故与修复：rex/、hermes/ 为既有文件夹，其 index.md 被迁移写入误覆盖——rex 按 README.md（该夹自述索引）重建：删除误写 index、README 目录树扩充三条新笔记；hermes 重建合并索引（cron-model-pinning + hermes-gateway-notes）并注明可从 OneDrive 版本历史还原旧索引；其余 7 个目标夹均无预存文件（逐夹核查预存 md 数）。29 文件正文逐字进 vault（14 篇抽查零失配），另有 w1 审计节单列 rex/w1-audit-osc7501-pty-wrapper.md。

M-7. **spec §1「后台分批整理」被会话内决策取代（用户 2026-11-24 确认）**：spec 文件 `~/.factory/specs/2026-11-23-memory-policy.md` 第 1 节写的是后台分批整理（background-consolidate.ts、90% 阈值、两步 LLM、40% 护栏、独立锁）；会话讨论后改为仅手动（M-2），用户在实施中途以 AskUser 明确确认「仅手动 /memory-consolidate（维持现状）」。spec 其余各节（边界召回、policy 精简、验证、台账）不受影响。spec 文件本身不再回改，以本条为准。

## memory 模块下线批（spec 2026-11-28-notes-index，2026-11-28）

M-8. **原 memory spec（2026-10-02 / 2026-10-03 / 2026-10-23 / 2026-11-23）整体作废（用户裁定）**：自动提取、recall v2、整合、队列/drain、导入、统计探针全部删除；core 只保留索引注入（`extensions/notes-index/`）。替代来源：Obsidian vault 的 Agent Notes（所有 agent 共享）+ core 之外的夜间 dream agent（捕获）。契约套件按 README 表登记：`pi-memory-recall` / `cc-core-memory-stats` / `pi-memory-status` 生产方移除但存量会话形状永久冻结（`legacy-memory-entries.test.ts`）；memory-queue 磁盘布局行换成默认笔记目录行；`MemoryPatch` 附注、AR1005-RC-HOST 行标已满足。
M-8a. **[C4] 自修改边界随迁**：`protected-paths.ts` + `write/edit` 阻断 + sha256 基线从 memory 模块搬到 `extensions/modes/protected-writes.ts`，行为不变（spec v1 曾把它误当记忆保护删除，审查 C0 纠正）。
M-8b. **笔记目录免审批例外与 bash 保护取消**（spec D1）：目录可能位于 OneDrive 同步的 vault，不给「整目录可信」；写入走普通权限路径。
M-8c. **spec v1.1 文字与实现的六处偏差（代码审查 F3 登记）**：(a) 测试放 `test/lib`（vitest，仓库惯例「新套件进 test/lib」）而非 spec 写的 `extensions/{notes-index,session-recall}/tests`（node:test）；(b) custom-message run 同样注入同一索引块（spec N1 写「skip」，实现与 README 第 28 行、docs 一致：不按 messageType 分支）；(c) 目录不可读 → 只有标题的块，而非 spec 的「无块 + 警告」；(d) 无 frontmatter 的笔记描述退化为第一个标题，再退化为 `(no description)`；(e) 新增 `notesIndex.pinnedDir`（全局置顶目录，默认 `<agentDir>/memory`），spec N1 只有 `{enabled, dir}`；(f) 块头格式为 `# Project notes` + `Directory: <dir> — …` 两行，而非 spec 的单行 `# Project notes (<dir>; …)`。
M-9. **前缀稳定性批（2026-11-28/29，Lane 0–2）的两处 spec 文字偏差**：(a) Lane 2 骨架的 untrusted-output 句子采用 pi 自带的规范句（`TOOL_OUTPUT_INJECTION_WARNING` 原文）而非 spec §2.1 的改写——与宿主提示用词一致；(b) Lane 2 的 mode 事件把 plan 阶段写进首行 `[PERMISSION MODE plan phase=exploring]`，不再另起 `Phase:` 行（spec §2.2 表格的写法作废，审查 C1-1 后执行期为 mode=auto + phase=executing）。两处均为改进，行为由 CORE-STAB-01 / MODES-MSG-01 钉住。

136. **内存优化 spec W-M1 的 `session_tree` 重置未采用（2026-12-06）**：对 `c488dde0`（改动前）与 `7a620cc1`（改动后）做差分测试（60 个真实会话 852 条大结果、notes 40 目录 181 篇、rules 四种场景、四个缓存），唯一可观察差异正是 `session_tree` 重置——每次树导航后两条大结果各多发两次全文、ledger 多两行 full 事件；而 identity 去原文后每条只剩 ~1 KB，重置收益极小。故只在 `session_start` / `session_shutdown`（会话切换前后，root 不同、无可观察差异）重置，`session_compact` 后的窗口裁剪保留（仅导航回压缩点之前才可观察）。

## 去冗余与模块整合批（spec 2026-12-09-debloat-and-module-consolidation，2026-12-09）

137. **W-C4 的清理范围超出 spec 的文件清单（Batch 1）**：spec 只列了 `goal-commands.ts` / `goal.ts` / `goal-prompts.ts` / `goal-core.ts` / `widgets/` / `goal-record.ts` / `storage/goal-files.ts`，但 `sisyphus` 还活在 `goal-tools.ts`（`create_goal` / `propose_goal_draft` 的 `sisyphus` 参数与 promptGuidelines、遗留 `step_complete` 工具）、`goal-draft.ts`（focus 联合类型、起草提示词分支、focus gate）、`goal-policy` / `goal-summary` / `goal-pool` / `goal-questionnaire` / `renderers` / `goal-ledger` / `goal-lifecycle`。场景 4.1 要求「提示词中不再包含 sisyphus 相关文本」，起草提示词与工具 guideline 都是模型可见文本，故按整个模块清理；`step_complete` 自首次 `syncGoalTools()` 起永久隐藏，删除不改变模型可见工具集，`SISYPHUS_STEP_TOOL_NAME` 与 `CORE_DECLARED_TOOL_NAMES` 里的名字同步移除（契约 XPKG-06：cctui 已是 schema 驱动摘要）。解析侧保持容忍：磁盘头、台账行、事件 details 里的旧 `sisyphus` / `focus: "sisyphus"` 都静默按普通 goal 处理。
138. **已发布快照里的 `goal.widget.goal.sisyphus` 字段保留（恒 `false`）**：红线「不改动 `CoreSnapshot` schema」优先于「移除 sisyphus UI 分支」；`goal.ts` 发布时与 `extensions/bus.ts` 的结构类型互相校验（tsc 会在字段缺失时报错），所以只删 widget 的徽章分支，字段本身留着。
139. **W-C5 的合并日志是判别联合而非给 `CompactionMetric` 加可选字段**：两份日志的 `reason` 类型不同（fallback-start 是 `"threshold" | "overflow" | "manual"`，telemetry 是自由串），且 telemetry 没有 token / 阈值 / 阶段基字段——硬塞进一个接口会让类型失真。落地为 `CompactionPhaseMetric | CompactionOutcomeMetric`（`event: "outcome"`），outcome 行保留原 telemetry 全部字段（spec 只点名 3 个调试字段，其余 `cutClass` / `summaryChars` / `tokensBefore` / `tokensAfter` / `computeMs` / `applyMs` / `waitedMs` 一并带上以免丢维度）。`ledger` 字段今天没有任何写入方（既有死字段），按 spec 原样保留声明。
140. **W-C2 连带删除 `lib/session-branch.ts#readBranchMessages`**：注入扫描是它唯一的生产调用方，移除后成为本次改动制造的孤儿；连同其单测与 `docs/*/lib.md` 的行一并清理。`InjectionEvent` 按 spec 从 `ModesEventDetails` 移除（core 没有任何按 kind 反序列化的读方，旧会话不受影响）。
141. **web 规则族的测试由 node:test 移植为 vitest（Batch 2，W-C6）**：`extensions/web-gov/tests/bh-s2-host.test.ts` 搬进 `extensions/modes/families/` 后会被 vitest 的 `extensions/modes/**/*.test.ts` glob 吞下，而「同一套件目录不混框架」是仓库约定，故改写为 vitest（`families/web.test.ts`，19 例同名同断言，`after` → `afterAll`）。这是「框架随起源」约定在本批唯一一次让步；node:test 目录清单（`scripts/run-tests.mjs`）相应少一项。
142. **W-C6 目标树与仓库事实不符**：`extensions/mcp-gov/` 实际只有 `index.ts` / `family.ts` / `broker.ts` / `panel.ts` / `declaration-meter.ts`——spec 写的 `mcp-shape.ts` 是 `lib/mcp-shape.ts`（B1 共享核心，留在 lib）、`exposure.ts` 是 `index.ts#switchExposure`、`tests/` 不存在（其单测在 `test/lib/p4-families.test.ts` 与 `declaration-meter.test.ts`，vitest）。按「单测随文件迁移」把这两个模块自有套件移入 `families/`；跨模块的 `test/lib/adjudication-parity.test.ts` 留在 `test/lib`。
143. **规则族单槽位放在 notes-index 之后（而非 core-tools 原来的 permissionModes 之后）**：spec 要求「统一由 `registerBuiltinRuleFamilies(pi)` 按原顺序装配」且零行为变化。mcp-gov 是三者中唯一注册宿主处理器（`session_start` / `session_shutdown` / `before_provider_request`）与命令（`/core`）的模块，放在原 web/mcp 的位置可让全部宿主注册顺序与整合前逐条一致（FakeHost 对拍：149 条注册序列、32 命令、19 工具完全相同）；core-tools 没有任何宿主注册，族间顺序 core → web → mcp 由 `families/index.ts` 的调用顺序保证，`test/lib/compaction-wiring.test.ts` ST-06 钉住该槽位相对 notes-index / compaction 的位置。

## 工具面瘦身与 Schema 压缩批（spec 2026-12-10-tool-surface-slimming，2026-12-10）

144. **plan 门禁对 codemode 的处理与 spec 冲突（Batch 1，T1.1 / 场景 2.1）**：spec 要求 `plan_ready` 迁 codemode 后「经 codemode 调用仍正常触发审批对话框」，但 `plan-gate.ts` 在 plan 模式下无条件拒绝所有 `codemode` 调用（codemode 能执行别的工具）。以代码真实行为为准适配：`planHardBlock` 只放行「除 `PLAN_MODE_CODEMODE_TOOLS` 之外什么都够不到」的脚本（`isCoreOnlyCodemodeScript` 复用 `lib/core-internal-tools.ts`），名单 = 迁 codemode 之前在 plan 模式下本就是直接调用的工具：`plan_ready`、`propose_goal_draft`、`get_goal`、`pi_review_report`、`TaskList`（`/goals` 在 plan 模式下的提案路径同样依赖它）。其余脚本（点名 `update_goal`、`goal_question`、`edit`、`bash`，或用 discovery 全局）仍按原理由拒绝；名单里每个名字都有守卫测试要求 ∈ `CORE_DECLARED_TOOL_NAMES`。
145. **`syncGoalTools()` 不再把 `get_goal` / `propose_goal_draft` 加回激活集（Batch 1，T1.3）**：pi 的 `setActiveToolsByName` → `_applyToolLoadout` 会激活任何已注册、非 hidden 的工具，不看 exposure；若保留这两行，迁成 codemode 的工具会在工厂期被重新声明成直接工具，常驻表瘦不下来。现在它只保证工作工具（read/bash/edit/write）在声明集里；`create_goal` 的 `active.delete` 随工具删除一起消失。
146. **goal 的 stop 锁放行「只够得到 get_goal」的 codemode 脚本（Batch 1）**：`POST_STOP_ALLOWED_TOOLS = ["get_goal"]` 原本让模型在 goal 于本轮早些时候被停掉后仍能直接读 goal；迁 codemode 后外层 `codemode` 调用会先被锁拦下。`goal-lifecycle.ts#allowedAfterStop` 对 `codemode` 复用 `isCoreOnlyCodemodeScript(code, POST_STOP_ALLOWED_TOOL_SET)`，行为与迁移前等价（嵌套的 `get_goal` 调用照常发 `tool_call` 事件）。spec 未提，属于保持既有行为的适配。
147. **`TaskList` 进入 `CORE_INTERNAL_TOOL_NAMES`（Batch 1，T1.4）**：spec 只写了改 exposure。但 auto 模式下未归族的 codemode 脚本会落到分类器（`index.test.ts`「auto: codemode falls through to the tiered gate」），分类器不可用时直接 fail-close；`TaskList` 是只读列举，符合该集合的定义（效果有界于 core 自身状态），进族后 `tools.TaskList({})` 不进分类器。`TaskOutput` / `TaskStop` 是常驻直接工具，本次不动。
148. **`create_goal` 的删除范围大于 spec 列出的四个文件（Batch 1，T1.3）**：名字还出现在 `lib/core-internal-tools.ts#CORE_DECLARED_TOOL_NAMES`、`goal-tool-names.ts#GOAL_WORK_TOOL_NAMES` 与 `goal-hijack` / `goal-event-render` / `goal-tool-names` / `goal-registration-order` / `goal-tools-diet` 五个测试的钉桩里，一并清理；契约台账 XPKG-06 / GOAL-STAB-01 行同步。
149. **`terminate` 不穿过 codemode（Batch 1，已知语义差）**：`plan_ready` 的「stay / refine」分支与 `propose_goal_draft` 的 Confirm 分支带 `terminate: true`；pi 的 `agent-loop` 只看顶层工具批次的 `terminate`，嵌套调用（`ctx.executeTool`）的不传出，所以经 codemode 调用时改由结果文本收尾（「Plan review closed. Wait for the user's next message」「Goal created …」）。plan 模式本身只读，风险可控；真实宿主 GOAL-STAB-01 已验证提案 → Confirm → checkpoint → pause → resume → abort 全流程不退化。
150. **旧会话恢复时的声明集（Batch 1，pi 行为，不处理）**：pi 在 resume 时按 transcript 里记录的 loadout 恢复激活集（`agent-session.js` 的 `_restoredToolNames`），所以升级前录制、含 `get_goal` / `propose_goal_draft` / `plan_ready` / `pi_review_report` / `TaskList` 的旧会话恢复后这五个工具仍会直接声明到该会话结束（会话内仍恒定，prompt cache 不受影响；`create_goal` 已不注册，被忽略）。新会话起就是瘦身后工具面。
151. **预算上限的算术（Batch 3 前置说明）**：spec 的单工具上限之和为净增 515（140+120+50+90+115），高于同节写的「净增 ≤ 500」；总量上限 1,120 等价于净增 ≤ 502。门禁测试以聚合上限为准，单工具上限同时断言。
152. **SM-03 契约夹具重标（`compaction-goal-lifecycle.test.ts`）**：goal 骨架与声明集变小后（goal-only 宿主：system prompt 4,176 → 3,681 字符，tools JSON 3,482 → 2,814），`FIRST_PROMPT_CHARS` 的 active / autoContinueOff 档 27,400 → 28,600（28,300 起全绿、28,100 仍红），属已知的按请求大小标定问题，不涉及控制器。
153. **T2.4 的清理范围（Batch 2）**：spec 列了 `WRITE_THEN_RUN_DESCRIPTION` / `baseWrite` / `writeTemplate` / `selfCheck()`，实际还连带删除了因此成为孤儿的 `ActionFusionOptions.writeOptions` 选项、`createWriteToolDefinition` / `WriteToolOptions` 导入，以及 `probePiCompat` 对 `write` 工厂的存在性探测（只探测 `edit`）；`TOOL_DESCRIPTION_GUIDANCE` 与 `fusedGuidance()` 也在此批删除（spec 把它列在 Batch 3 的 `edit` 条目下，但它同时服务 `write` / `edit`，覆写一删就成了半孤儿）。
154. **XPKG-04 / XPKG-05 两条跨包契约随 Batch 2 改写（README 先改、断言后改）**：`obs_recall` 的选择结果 details 不再带 `tail`（`filter` 选择只追加 `filter, matchedLines, totalLines`）；`write` 不再携带 `then_run`。消费方 cctui 的 `cc-rows.ts#parseObsDetails` 只读 `bytes/lines/offset/nextOffset/eof`、then_run 徽标按 `args.then_run` 是否存在判断，两处都不需要改（已读其源码确认，未跑 cctui 测试）。
155. **`obs_recall` 渲染层保留对旧 `tail` 条目的支持（Batch 2）**：`renderers.ts` 的 `RecallCallArgs.tail` / `RecallResultDetails.tail` 分支只服务升级前录下的会话条目，新会话不再产生；按「冻结面不破坏既有用户数据」保留，不随参数一起删除。
156. **`obs_recall` 的 `promptSnippet` 直接删除而非压缩（Batch 3）**：spec 给了「移除或 ≤ 10 词」两个选项；它复述的正是描述首句（按 observation id 读回大结果），删除后系统提示 Available tools 段少一行，无信息损失。
157. **`bash` 描述按 spec 参考稿删掉的三句（Batch 3，有意识的内容取舍）**：① CI 等待配方（「background 一条阻塞命令如 `gh run watch <run-id> --exit-status`，不要 `sleep N` 轮询」）——spec 文案原则「不写 CLI 教程示例」，保留的只有「(do not poll/sleep)」；pi 内置 bash 描述与系统提示里都没有这句，属于净减少的指引。② 自动转后台的 `sleep` 例外——行为不变，只是不再写进描述。③ 交互提示卡住的提示——补救办法（`TaskStop` + 管道输入）随 stall 通知本身一起到达（`notify.ts#stallText`），完成消息也自带「用 TaskOutput 读取」，不丢信息。
158. **`edit` 的预算余量只有 1 tok（Batch 3）**：spec 参考稿实测 452 / 上限 453、净增 89 / 上限 90；之后任何措辞改动都要重新压缩，否则 TOOL-BUDGET-01 直接红。`bash` 266 / 288、`TaskOutput` 112 / 120、`TaskStop` 48 / 50、`obs_recall` 100 / 115 同理偏紧，这是 spec 设定的目标。
159. **TOOL-BUDGET-01 把 pi 内置底座（bash 148 / edit 363）钉成等式跳线（Batch 3）**：净增口径依赖这两个数；pi 升级改了内置描述时测试会先红，提示按契约台账 TOOL-BUDGET-01 行重标（与 SM-03 夹具同性质），而不是放宽上限。
160. **core-only codemode 判定改为「只扫代码」的词法器，而不是给 `/\\/` 开口子（Batch 1 复审修复）**：迁移后 `propose_goal_draft` / `plan_ready` / `pi_review_report` 的参数（objective、summary、评审备注）是整段散文，经 codemode 以 JS 字符串字面量传入；原实现对原始源码文本跑禁用词，`\n`、`\"` 这类字符串转义触发 `/\\/`，散文里的 this / import / tools 也触发禁用词——plan 模式下 `/plan`、`/goals` 会被硬拦，auto 模式下白走分类器（`update_goal` 的多行 completionSummary 早就中招）。没有采用「放行 `\u` 以外的反斜杠」的小改法：它修不了散文误杀，也没法加 `this`（`this` 进散文会立刻误杀绝大多数 objective）。现在的做法是 fail-closed 词法器 `maskLiterals`：按 JS 词法把字符串、模板文本、正则、注释（含 `<!--` / 行首 `-->`）的内容抹空后只扫代码；`/` 在 `)`、`}`、`++` `--`、上下文关键字（await / of / yield）之后一律判「拿不准」→ 不算 core-only；未闭合字面量同理。行首的 `/` 不需要特殊处理：操作数之后的 `/` 对 JS 解析器就是除号，ASI 只在被拒 token 处补分号，而除号永远不会被拒（V8 与 QuickJS 对 `a\n/re/.test(x)` 都直接报 SyntaxError），所以这种脚本根本不会执行。顺带补上复审之外的一个既有漏洞：pi 把脚本当非严格模式箭头函数体求值，顶层 `this` 就是全局对象，`this["to" + "ols"].bash()` 原本会被判 core-only，现在 `this` 与 `globalThis` 同列禁用。逐行复审抓到并已修的两个词法缺陷：① 模板文本里的 `\` 只步进 1 个字符，被转义的反引号被当成模板结束，`a\` ; ` ; tools.bash({}); //` 这种合法脚本会把 bash 调用藏进「假模板」（QuickJS 实测会执行）；② 行注释只认 `\n`，而 CR / LS / PS 同样是行终止符，`// c\rtools.bash({})` 在 QuickJS 里会执行 bash。证据：acorn 差分模糊测试三轮各 7 个种子 × 10 万样本（第三轮生成器加入转义反引号模板、`\${`、四种行终止符、`-->` 变体），每轮约 19–20 万条可解析脚本中 5.7–6.3 万条真实越界全部被拒、0 条漏放；把词法器各条规则分别变异（去 `this`、去掩码、`of`、属性名关键字、转义步进、行终止符集合），单测都会红。
161. **diag 文件日志批与 spec §1 / §3 的适配**：① 日志路径经 `lib/agent-dir.ts#coreAgentDir()`（AGENTS.md：agent 目录下的路径不得再拼 `homedir()`；顺带支持 `~` 与测试用的 `process.env.HOME` 沙箱），效果等同 spec 的 `PI_CODING_AGENT_DIR ?? ~/.pi/agent`。② 3 处 headless 命令输出（`/permissions`、`/bg`、`/review` 在 `!ctx.hasUI` 分支的 `console.log`）改为 `process.stdout.write` 而不是 `diag`：它们是 print 模式的命令输出，只在 `!ctx.hasUI` 下执行、从不在全屏编辑器下运行；改走 diag 会让 `pi -p "/permissions"` 之类没有任何输出。其余 36 处（含 `review/index.ts` 会话启动时的降级提示）全部 `diag`。③ `lib/pi-compat.ts`、`lib/core-economy.ts` 两处不在 spec 的 `extensions/` grep 范围，但同在运行路径（economy 模块降级时调用），一并替换；lint 范围相应覆盖 `lib/`。④ 级别映射：契约只有 warn / error，`console.log` / `console.debug` / `console.info` 统一映射为 `diag.warn`（profiles 的「Created … with defaults」、分类器的 debug 行等）。⑤ `setDiagSinkForTest` 返回被替换的 sink（spec 签名为 `void`）：测试套件装了套件级 no-op sink，单个测试装自己的 sink 后要能还原。⑥ 目录 0o700 / 文件 0o600（spec 未规定，沿用 bg-shell debug log）。⑦ 传 Error 对象的调用点（bus / plan / modes index / permissions-loader / profiles）用 `errorText` 渲染成 stack（console 原本就会打印 stack），不丢信息。⑧ 静态检查是独立脚本 `scripts/lint-console.mjs` 并接进 `check.mjs`（spec 只说「core 的 lint/check 脚本」）。⑨ spec §3.4 的「7 个测试文件 16 处 stub」按 `console.xxx(` 直接调用扫描只得 5 文件 6 处，另 2 个文件用的是 `vi.spyOn(console, "warn")` 形式；7 个文件均已迁。⑩ core 没有 oracle 套件（spec §3.5 的「oracle suites」是 TUI 仓的概念），门禁为 check / test / contracts。
162. **跨平台 parity Batch 1 与 spec §2 X1.3 的适配**：① 盘符路径、`%USERPROFILE%` / `$env:USERPROFILE` / `%TEMP%`、`~\.ssh`、`.git\` 这些 Windows 命令写法只在 `platform === "win32"` 时参与 `commandTargetsOutsideCwd` / `commandReferencesSensitivePath`（spec 未写门控）——在 POSIX 上 `C:\x` 是字面文件名、`%USERPROFILE%` 不会展开，无条件识别只会给 POSIX 用户添弹窗，违背硬不变量 3。② `NUL` 空设备与 `.exe` / `.cmd` / `.bat` 后缀剥离不分平台（POSIX 上这些名字不是敏感路径也不是写命令，只增检查不放松），小写折叠只在剥了后缀时发生，POSIX 的 `RM` 仍按原样。③ `lib/agent-dir.ts#userHome` 判定「有效 win32 HOME」用的是盘符 / UNC 正则而不是 `path.win32.isAbsolute`——后者把 `/c/Users/x` 也算绝对路径，正是要挡的 MSYS 形态。④ `argv[0]` / 远端 heredoc 命令名顺带改成从保留引号的原前缀经分词器取——原实现只看引号抹空后的前缀，`"C:\Program Files\…\ssh.exe"` 这类带空格的 Windows 路径本来就识别不出（POSIX 的 `'/usr/bin/ssh'` 同样），属于同一处代码的最小修正。
163. **跨平台 parity Batch 2 与 spec §2 X2 的适配**：① `signalGroup` 在 win32 下一律 `taskkill /PID <pid> /T /F`，不区分 spec 写的「优雅 / 强制」——Windows 对控制台进程没有 SIGTERM，不带 `/F` 的 `taskkill /T` 对 bash.exe / node.exe 只会报「只能强制终止」并失败；若把这次失败当成「已结束」返回 false，`kill.ts` 就不再升级 SIGKILL，任务会活着。pi 自己的 `killProcessTree` 同样永远带 `/F /T`。② `taskkill` 从 `%SystemRoot%\System32\taskkill.exe` 的绝对路径调用（与 pi 一致），避免 PATH 上的同名程序。③ runner 的 GONE 清理在非 win32 主机上退化为 `kill(-pid)` 进程组信号，这样 Scenario 2.2 能在 macOS / Linux 上用真实子进程验证；win32 分支只多一个 `taskkill`。④ `launch()` 接受可选 `platform`（默认 `process.platform`）而不是直接读 `process.platform`，同理是为了在 macOS 上走真实的 runner 路径。⑤ `Shell.commandTransport` 为可选字段：pi 1.10.0 只在 win32 的 Git Bash / 旧 WSL 形态返回它，Unix 上没有这个字段；缺省按 argv。⑥ 重试助手 `lib/fs-retry.ts` 只对 `EPERM` / `EBUSY` / `EACCES` 重试（spec 列的三个码），退避 25 / 50 / 75 ms，其它错误码一次即抛；`extensions/bg-shell/debug.ts` 里轮转用的 `renameSync` / `unlinkSync` 不在 spec 清单内，未动。
164. **跨平台 parity Batch 3 与 spec §2 X3 的适配**：① `contract.test.ts` 的「pid 1 不可信号（EPERM）」用例在 spec 写之前就已带 `skip: process.getuid?.() === 0`（root 容器），本批只补上 `process.platform === "win32"`。② `goal-auditor.ts#parseBlockers` 已经逐行 `trim()`，CRLF 本来就兼容；本批不改代码，只补一条 CRLF 回归用例钉住。其余按 `\n` 切行的点（`permissions-loader.ts` 读 `.gitignore`、`bash-permission-match.ts` 的复合抑制形识别、`live-jsonl.ts`）要么逐行 `trim()`，要么识别不出就退回正常扫描（安全方向），未动。③ 门禁脚本改成 `process.execPath` + 包的 JS 入口（`typescript/bin/tsc`、`vitest/vitest.mjs`、`tsx/dist/cli.mjs`），而不是 spec 给的另一个选项「补 `.cmd` + `shell: true`」——后者要过一层 shell，命令行转义又回到 Windows 的老问题。`pnpm run contracts`（`vitest run --config …`）由 pnpm 自己的 shim 机制跑，三平台都能用，未改。④ X3.4 的 CI 矩阵：仓库没有 `.github/workflows`，按 spec 的备选只在汇报里注明，没有新建 workflow——是否启用 GitHub Actions 是仓库策略，不该由本批顺手决定。⑤ Scenario 3.1「三平台门禁全绿」在本机只能验证 macOS：测试里还有 4 个文件用 symlink、2 个直接起 `sh`、若干 `0o600` / `getuid` 假设，原生 Windows 上的整 suite 结果需真机抽测（清单见汇报）。
165. **parity 复审三项与 review 原文的适配**：① 第 1 项要求的「单测确认失败路径不会在未关闭句柄时删除文件」在 macOS 上无法直接观测（POSIX 允许删除已打开的文件，不会 `EBUSY`）；测试改为两端夹住——`discardOpenLog` 单测断言 fd 已关（`fstatSync` → `EBADF`）且文件已删，失败路径用「cwd 是普通文件」制造真实的 spawn `error` 事件（`accessSync` 通过、`spawn` 失败），断言原始错误码原样抛出且日志已删，POSIX 与 win32 两条启动路径都跑。② 第 2 项之外顺带修了同一根因的两处：`literalCdTarget` 原先拒绝带引号或含 `\` 的目录，`cd "C:\Users\x\.pi\agent" && rm settings.json` 不会被跟踪（修复后按字面量进入 cd 跟踪）；`bash-permission-match.ts#redirectTargetsSensitivePath` 里有一份同样的「遇 `\` 就跳过」逻辑，改为共用 `unquoteLiteral`。③ 为让三条场景在 macOS 上可回归，`checkBashProtectedWrite` / `checkBashWriteTargets` / `checkBashDenyScan` / `checkBashDenyHit` 加了可选 `platform`（默认 `process.platform`），调用方未改。

162. **切点位置与 2026-11-08 规格不同（spec `2026-12-26-context-economics` §3.1）**：① `user` 边界从「用户消息之后」改为「之前」——原设计把最新请求压进摘要（35 次里 18 次），现在请求连同回复留在尾部；紧跟用户消息之后的位置降为最后手段，只在尾部窗口 `[keep, min(keep+slack, tailMax)]` 内没有其它合法位置时使用（CUT-08 容量优先不变）。② `git-commit` / `verified` / `tool-turn` 在该次调用最后一条工具结果之后触发，而不是在工具调用条目上——后者下一条是工具结果，本来就不是合法切点，从未生效。③ `goal-step` 只认 `complete` / `aborted`（派单裁决：goal 事件里没有单独的「步骤完成」），并切在它后面的回合边界。④ 新增 `jj commit` / `jj describe` 与 `pnpm run contracts|typecheck|lint` 的识别（仓库全用 jj；门禁三条都是验证）。影响面：契约夹具里切断回合的场景改为单次摘要调用，`compaction-protection` (a)(b)(c)、`compaction-off-invariants` INV-7、`compaction-length-boundary` 各去掉一条多余响应，断言不变。
163. **台账指令与 2026-11-08 规格不同（spec `2026-12-26-context-economics` §3.3）**：原设计把用户指令按 standing / normal 分类、跨压缩携带并对最旧的折叠成 `(see session)` 指针，现场 2,117 行里 1,761 行只剩编号。现在只保留本次压缩区间内最近几条用户消息原文（≤ 5K 字符，最新的在前），不再携带、不再分类，其余一行写会话文件路径并提示 `session_recall`；`standingPatterns` 设置键按 SC-CFG-01 冻结保留但运行时不再读取；`LedgerDegradation` 的 `directivesCollapsed` / `directivesPointerOnly` 恒为 0（契约字段保留），新增 `directivesDropped`。格式版本 `v1` 与标题不变。摘要要求多一条「原样引用用户最近的请求并写明做到哪一步」。
164. **文件清单的继承规则比 pi 宽（spec `2026-12-26-context-economics` §3.5）**：pi 的 `prepareCompaction` 只从 pi 自己写的上一次压缩（`details` 且无 `fromHook`）继承清单；SC 自己的提交带 `fromHook` + `details.ccCore`，被同一条规则跳过，于是连续压缩每次从头统计。现在两种都继承，并在 `compact()` 之后用合并后的清单（本周期最新的在前，再接旧清单，改过 100 / 读过 50 上限）替换 pi 追加的尾巴。单周期的提取逻辑不动（SUM-02 差分测试仍逐项比对 pi）。排序从字母序改为最近使用序——这是 spec 要求的「新的优先」，与 pi 原生压缩的输出顺序不同。
165. **固定冷却与「校验失败即拒绝」与 2026-11-08 规格不同（spec `2026-12-26-context-economics` §2.1）**：① 拒算后的冷却不再固定 `refusedCooldownTurns` 轮——压力到达「拒算时压力与强制线的中点」时即可再算，保证强制线之前至少能再试一次；中点未知（压力为 null）时仍按轮数冷却。② 校验失败不再一律拒绝：重试后仍只缺标题（`assembled:headings`）或长度不超过上限 1.5 倍（`assembled:max-length` ≤ 60K 字符）的摘要被接受，被放行的项记在 compute-ready / applied 行（`softAccepted: true` + `failures`）；为空、被截断、只有推理、只有文件清单、缺段落仍然拒绝。③ 成功提交后清零 `refusals` 与冷却——此前累计 3 次就停用，中间成功也不清零。④ 重试提示按真实失败原因给（太长 → 缩短），不再固定说「上一次是空的」。影响面：metrics 行新增可选 `softAccepted`（SC-MET-01 已登记）。
166. **提交时机从「到 applyRatio 即提交」改为「窗口内等自然停顿」（spec `2026-12-26-context-economics` §2.2 §3.2）**：2026-11-08 规格由 `precomputeRatio` / `applyRatio` 两个静态比例决定启动与提交；现在 `commitWindow: "auto"` 时启动点 = 强制线（`Tn − 12K`）− 窗口（`min(45K, 12% Tn)`）− 本会话摘要期增长 p90，摘要就绪后在窗口内等任务 / run / goal 结束或 git 提交（后半段加测试通过）再提交，到强制线立即提交。首发默认 `"off"` 保持旧行为（spec §6 上线顺序）；计划过不了 POL-09 时回退静态比例。`refusedUntilP` 的「强制线中点」在 auto 下用派生后的 applyRatio。
167. **手动 `/compact` 的兜底顺序（spec `2026-12-26-context-economics` §2.3）**：2026-11-08 规格里 manual 没有附带指令且无就绪快照时直接走原生；现在先 supply 就绪快照 / 等在算的 / 在 `fallbackDeadlineMs` 内重生成，失败才退回原生。`/smart-compact now`、切模型与恢复会话的按需启动走 `compute-start` 事件，提交用 propose 的 `decided` 旁路跳过静态 applyRatio 复核（安全 apply point 与预检仍要过）。
168. **提交 / 测试信号以 `isError` 为准（spec `2026-12-26-context-economics` §5.1 的「提交成功 / 测试通过」）**：2026-11-08 的实现只看输出文本里的 `exit code`；pi 的工具结果消息把退出状态放在 `isError`，文本判定在真实会话里几乎全军覆没（"0 failed" 被判失败、管道掩盖的失败被判成功）。现在 `isError: true` 一律失败，文本只补充识别非零计数 / runner 失败标记 / `exit=N`。链尾另一条命令失败而提交 / 测试本身已发生时（本机 371 个提交结果里 11 个）保守算失败。
169. **切换前的模型只在新模型装不下时写摘要（spec §2.3「优先用切换前的模型」）**：原话可读成「只要装得下就优先旧模型」，打回意见定为「仅新模型装不下当前上下文时用一次，提交成功或会话重置后清除」，按后者实现。
170. **`/smart-compact now` 可以从拒算状态重新开始**：固定冷却（2026-11-08 规格）对自动路径不变；用户显式要求时绕过冷却与中点重试，不可行窗口与降级状态则如实拒绝。
171. **`apply_goal_tweak` 工具保留声明、tweak 起草访谈在用户面无可达入口（spec `2027-01-02-slash-command-consolidation.md` §3）**：spec 要求删除 `/goal-tweak` 命令、同时冻结 8 个 codemode 工具声明集（GOAL-STAB-01），并允许「无外部导入与测试依赖」时清理 `startGoalTweakDrafting`。实际有测试依赖（`goal-turn-lock` L3c、`goal-tools-diet` 的 tweak 访谈步骤都要进入 tweak 起草态），因此函数保留并通过 `goalExtension(pi, { onCommands })` 这一与 `deps.now` / `deps.auditor` 同类的注入缝暴露给测试；用户面没有任何入口能开启 tweak 访谈，`apply_goal_tweak` 只在执行期拒绝（文案改为引导 `/goal clear` + `/goal <topic>`）。`/goal-note`、`/goals-set` 为无替代删除。
172. **TUI 侧 `/claude-tools` 无参切换随命令一并消失（spec §1.1 / §6）**：spec 只要求删顶层命令、把 `auto|on|off` 留在 `/claude-tui` 面板；`setToolRows("")` 的「无参 = 自动/切换」分支只剩被删命令一个调用方，按删孤儿代码原则一并移除，`session-lifecycle` oracle 的 `ToolsArg` 文法同步去掉 `""`（构造历史「无参先重置再切换」删除），未新增 gap。
173. **Batch A 加固超出 CC 的部分（spec `spec-batch-ab-perf-and-modes-security.md` v2，A5 / A7 / A8）**：以下几项 CC 本体没有，属有意加固——① deny/ask 侧前缀剥离：除 CC 也做的安全 wrapper 与 `$()`/反引号展开外，core 还迭代剥离外层成对 `(...)` / `{ ...; }`、前导 `! `、控制流关键字 `then|do|else|if|while|until`、word 0 的前导 `\`（`\rm` → `rm`）以及 `command ` / `builtin `（CC 依赖 tree-sitter 对每个 SimpleCommand span 匹配 deny，core 无 parser，用词法剥离逼近；`case x in a) rm …;;` 不在本批）。② Read/Edit/Write 路径规则匹配把目标经 `realpathNearestExisting` 解析后再比对一次（原路径与真实路径任一命中即匹配），每次 tool call 只解析一次并下传；CC 用 `ignore` 库不解析 symlink。③ 危险 allow 规则表在 CC 之外补 `timeout` / `nohup` / `nice` / `time` / `stdbuf`（它们经 `stripSafeWrappers` 等价于全放行）与 `/^\*+$/`（`Bash(**)`、`Bash(***)`）。④ `sed -n` 的安全判定拦截任意 `w` 命令与 `-i` / `--in-place` / `-ni`（含 `-n` 后同一词内的 `i`），`find` 的 `-ok` / `-okdir` / `-fprint*` / `-fprintf` / `-fls` 进破坏性模式。影响面：只收紧 deny/安全侧，allow 侧不放宽。
174. **A4：`time NODE_ENV=prod ls` 不再命中 `Bash(ls:*)` allow（对齐 CC，行为变化）**：allow 侧改为 Phase 1 严格 env（`/^([A-Za-z_][A-Za-z0-9_]*)=([A-Za-z0-9_./:-]+)[ \t]+/` AND `SAFE_ENV_VARS` 白名单，删除旧的 `[...]` 下标兜底）→ Phase 2 安全 wrapper 的单向剥离，禁止剥 wrapper 后再剥 env（HackerOne #3543050）。副作用：`time` 是 shell 关键字，bash 实际会以 `NODE_ENV=prod` 运行 `ls`，CC 出于保守不放行，core 跟随；deny 侧保留宽 env 正则不受影响。
175. **A6：mcp 规则家族改为 deny 永远胜出（取代 #56 的「特异度跨 behavior」）**：任意 tier 的 `deny` 命中即 deny；无 deny 时按 tier（精确 tool > 整服 > `mcp_*`），同 tier `ask > allow`。与 core 其它家族（`permissions.ts` deny→ask→allow 首配即赢）和 CC `checkRuleBasedPermissions` 一致。用户可见：`deny: [mcp_*]` + `allow: [mcp_exa_search]` 从 allow 变 deny（安全方向）；`ask mcp_*` + `allow mcp_exa_search` 仍 allow。同时兼容 CC 规则形态 `mcp__<server>__<tool>` / `mcp__<server>__*` / `mcp__<server>`（整服），历史 `mcp_<server>_<tool>` / `mcp_<server>_*` 并存；**`mcp_<server>`（无 tool）也按整服解释**（CC 语义；此前只匹配同名 exact id）。server 边界：canonical id `mcp_<server>_<tool>` 本身不带边界，pi 1.12 原生工具名 `mcp__<server>__<tool>` 与 `PI_CORE_MCP_DIRECT_SERVERS` 直连形态在 canonicalize 时记下 server（`lib/mcp-shape.ts`，有界 Map），legacy 规则按该边界解读——`mcp_foo_*` 不会越权匹配 server `foo_bar` 的工具；未经 canonicalize 见过的 legacy id 仍按首个 `_` 切分（已知局限，记 docs/en|mcp-gov.md）。
176. **A7：Read/Edit/Write 路径规则保持 cwd 锚定，不改成 CC gitignore 的任意深度语义（评审决策 2）**：CC 的 `Read(.env)` deny 覆盖 `src/.env`（模式不含分隔符 → 任意深度）；core 把无前缀模式解析成 `<cwd>/.env` 精确匹配（BH-S1 钉死 `./a/.env.local` vs `./.env.*` => false）。改成任意深度会同时放宽 ALLOW 规则（`Read(./logs/*.txt)` 会放行 `src/logs/x.txt`，不安全方向）。本批把 `/**/` 修成匹配 0 层目录（`/cwd/**/.env` 现在也命中 `/cwd/.env`），用户要任意深度写 `Read(**/.env)`。顺手记：尾部 `/**` 不匹配目录本身（CC 剥掉 `/**` 后 ignore 视 dir 为匹配自身）。另外 `mcp__server__tool` 规则中的 tool 段允许含 `__`（对齐 CC `mcpInfoFromString` 按 `__` 切分后的 join）。
177. **A8：auto 模式 allow 条目收紧为「精确 或 尾 `*` 词边界」（正确性清理，非安全修复）**：`matchAutoRules` 的 allow 侧不再 `.includes()`，拒绝裸 `*`；soft_deny 保留子串语义。`adjudicate.ts` 放行条件仍是 `autoAllowMatched && autoApprovable`，allow 配置对裁决本就没有独立贡献，CHANGELOG 不写成安全修复。
178. **B5.2：notes 索引缓存键去掉 `countCompactions`，改用 Pi 真实事件失效**：原 `before_agent_start` 每回合做一次 `readSessionProjection()` 全量投影只为数 `compactionSummary`（而投影里只有最新一条压缩产出消息，数字实际只有 0/1）；现在缓存只在 `session_start` / `session_tree` / `session_compact` 清空（无 `session_switch` 事件），目录文件变化由 `scanNotesDirCached` 指纹覆盖。`lib/session-branch.ts#readSessionProjection` 因此成为孤儿并删除。
179. **B5.1：compaction `onApplyPoint` 单次计算 `lastSummaryTokens` 并下传；`buildSessionProjection()` 在同一 apply point 内合并**：`windowPlanFor` 改为接收 `lastSummaryTokens` 参数（5 个调用点各算一次），`:653` 的投影与 `tryPropose` → `composeFinalSummary` 共用同一份（`gatesForSnapshot` 同理）。纯重构，无行为变化；无红测可写（无调用计数 seam），由既有 compaction 单测 + 契约套件回归验证。

