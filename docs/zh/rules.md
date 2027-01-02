# rules — 规则注入

> 中文版。English: [../en/rules.md](../en/rules.md)

**目录**:`extensions/rules/` —— 新模块(P3)

## 做什么

从仓库级与用户级收集规则文件,在字符预算内渲染后追加到 system prompt。
v1 只读(`/core rules` 命令);生命周期对象(setEnabled/lint/subscribe)刻意
延后(P3-RU-12),工厂外壳由此可在不破坏接口的前提下接受未来命令。

## 关键表面

- **命令**:`/core rules`(列出 + 渲染预览)。
- **System prompt**:`before_agent_start` 对 `renderRules` 输出做**只追加**
  拼接——不碰 `contextFiles`、不改写既有内容(P3-RU-06)。总线一次性发布
  `contextBudget`(P3-RU-10)。
- **Steering**:`tool_call` 捕获 edit/write/read 目标路径;首次命中 `globs`
  规则时按会话一次性 steer 完整规则文本(P3-RU-07)。**AR1005-RU(2026-10-05)**:
  同一 turn 的激活现在**累计**共享 `DYNAMIC_STEER_MAX`(8 000 字符,JS 字符
  串长度)—— turn = `turn_start` → 下一个 `turn_start`,期间所有工具调用共用
  同一预算 epoch(旧行为是每条消息单独对预算检查:一次 read 命中三条 6K 规则
  发出 ~18K)。每条首次命中规则的下发阶梯:全文 → 既有「Read on demand」
  指针 → 短指针(完整路径 + 最小说明)→ 本轮不发(不标记 activated,下一次
  匹配的工具调用重试,无后台队列)。已发出的指针算本 session 已激活(与历史
  超大单条规则语义一致)。规则正文永不截断。

## 便宜承诺(P3-RU-08,DEVIATIONS #42)

文件级指纹(每个规则文件的 `mtimeMs`+`size`)门控重扫:未变化的 turn 只花
**一次 readdir + 每目录 N 次 stat,零文件内容读取**。

## 内部地图

| 文件 | 说明 |
|---|---|
| `index.ts` | 工厂 `createRulesExtension(options)` —— 唯一导出(DESIGN-RULES D3)。接线 `turn_start`(预算 epoch)与同步 send adapter 到激活模块 |
| `activation.ts` | **激活预算模块(AR1005-RU)**:会话激活集 + 每 turn 字符预算;预留-发送-回滚阶梯在单一同步过程内完成(同步重入 adapter 无法双重花费;send 抛错回滚且规则保持可重试) |
| `render.ts` | `collectRules` / `renderRules` / `globToRegExp`;规则目录扫描 |
| `scan.ts` | 从工具调用提取目标路径 |
| `paths.ts` | 规则目录解析(项目级 + 用户级,可选 `extraDirs`) |
| `defaults.ts` | 内置规则文本 |
| `lib/context-budget.ts` | `RULES_MAX` 40K 钳制;steering 预算与 memory 共享 |

## 规则文件形状

规则文件位于项目/用户级规则目录(见 `paths.ts`);规则可带可选 `globs:`
匹配器,门控其生效路径。`/core rules` 展示当前激活与已渲染内容。

## 不变量与坑

- 注入只追加且受预算钳制——绝不重排或改写既有 system prompt。
- lib(`context-budget`)是钳制权威;不要在本模块再造预算常量。

## 测试

`test/lib/rules-render.test.ts`、`rules-wiring.test.ts`(vitest)。

**读盘与缓存（2026-12-06）。** `renderRules` 随 `output` / `activated` 一并返回收集到的 `rules`，`renderFor` 不再二次调用 `collectRules`（每次渲染每个规则文件只读一次），`tool_call` 激活路径复用同一结果。`cachedRules` 只保留 glob 条件规则子集（常驻 inline 规则正文已在 `cachedOutput` 里）；`session_shutdown` 清掉 fingerprint、渲染输出与 glob 子集。模块级 memo Map 经 `lib/bounded-map.ts#remember` 做 FIFO 封顶：`lib/settings.ts#cachedReads` 64、`classifier-client.ts#agentsMdCache` 32、`rules/glob.ts#globRegExpCache` 256、`path-safety.ts#projectIdCache` 64——miss 时退回原读盘/编译路径。钉在 `test/lib/rules-single-read.test.ts` 与 `test/lib/bounded-map.test.ts`（MEM-05）。

**glob 每次渲染只编译一次（2027-01-02，Batch B5）。** `renderFor` 在构建 `cachedRules` 时就把每条 glob 条件规则的匹配器（`RegExp[]`）编译好，read/edit/write 的 `tool_call` 只对路径跑 `test`，不再调用 `globToRegExp`（此前每条规则 × 每个路径的 memo 查找也一并消失）。钉在 `test/lib/rules-precompile.test.ts`。
