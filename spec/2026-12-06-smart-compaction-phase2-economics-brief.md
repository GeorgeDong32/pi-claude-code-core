# 需求简报：Smart Compaction 阶段 2 —— 带成本刻度的比例寻优回测

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 状态 | **简报**（需求 + 上下文 + 开放问题），交 Gemini 产出完整 spec |
| 目标仓 | pi-claude-code-core · `scripts/compaction-replay.mjs`（阶段 1 保真度修复已落地 `04b8207d`） |
| 宿主 | pi `@earendil-works/pi-coding-agent` 1.8.0 |
| 参考 | [`2026-11-08-smart-compaction-takeover.md`](2026-11-08-smart-compaction-takeover.md)（POL-09/10、附录 C 默认值、W2 指标 M1–M10）；`docs/zh/compaction.md`「回放保真度修复（2026-12-06）」；笔记 `cc-core-smart-compaction-field-backtest` |

> 读法：§0 一页；§1 已核实的事实（不要再重新论证）；§2 要回答的问题；§3–§4 工具与数据现状；§5 必须建模的量；§6 约束；§7 开放问题（**spec 必须逐条给出取舍**）；§8 交付物与验收。

---

## 0. 一页摘要

**要做的决策**：`precomputeRatio / applyRatio / targetPostRatio`（默认 0.60 / 0.75 / 0.45）该不该改、改成什么；是否用固定提前量或速率自适应替代固定比例。

**阶段 2 交付的不是答案，是一把带成本刻度的尺子**：在两台机器的真实会话语料上离线模拟不同参数，输出「省了多少用户可见阻塞时间 vs 多花了多少压缩次数 / 未缓存 prefill token / 摘要器输入 / 钱」的**帕累托前沿**，并给出一组有证据、带不确定性说明的推荐值。生产默认值不在本阶段改（O2 决策仍归用户）。

**为什么现在做**：阶段 1 修完回测的 5 处模型缺陷后，回放显示 fixed-lead 与修正后的 rate-adaptive 在 M1/白做上都优于当前默认 fixed-ratio（见 §1），但回放只看「接管」和「白做」两维，缺成本维——更早 `applyRatio` 很可能多触发一次压缩、多打穿一次前缀缓存，总 token 成本反而更贵。没有成本刻度就调比例是盲调。

---

## 1. 已核实的事实（本机，2026-12-06）

**运行期**（`scripts/compaction-metrics.mjs`，12 个带埋点会话、31 次预压、21 次早提交）：
- `computeMs` p50 107 s / p90 163 s / max 257 s；compute lead（compute-start 时距 T_n）p50 199 K tokens。
- 早提交 21/21，阈值兜底 0 次，`observedEarlyTakeoverRate` = 1.0 —— **「无感」目标已达成**，阶段 2 的空间在成本与压缩后体积，不在接管率。
- 白做率（现场）9/28 = 32%：快照在 apply 前过期（V8b 效率闸或穿越前未提交）。

**压缩后体积**（`firstKeptEntryId` 分解，控制器提交 p50 125 K）= 静态 15 K + 摘要 4 K + 切点尾部 28 K + **compute→apply 增长 75 K（60%）**。原生阈值压缩 500 K → 48.5 K（0.11），控制器 375 K → 125 K（0.33）。增长来自 `applyRatio` 0.75 比 compute 0.60 晚 0.15·T_n ≈ 75 K（增速 ~7 K/min 的长会话）。

**成本**：摘要器 $0.14–0.31/次（CPA glm-5.4 / glm-5.3-flash）；`usage` entry `kind:"compaction"` 自 2026-12-04 起记成本与 token，之前的会话只能估。

**阶段 1 修正后的回放**（11 会话 / 12 次原生阈值穿越 / 13 次手动压缩；排除 7 个控制器时代会话）：

| 方案 | M1 阈值前提交 | M1b 接管 | M6b 省阻塞 | M10 白做 |
|---|---|---|---|---|
| fixed-ratio 0.60（现默认） | 1.00 | 1.00 | 1.00 | 0.17 |
| fixed-lead-25k / 50k / 75k | 1.00 | 1.00 | 1.00 | 0.00 / 0.00 / 0.05 |
| rate-adaptive（修正后） | 0.75 | 1.00 | 1.00 | 0.00 |

样本只有 12 次穿越，**方向性参考，不是结论**；其中 2 次穿越（445 K、167 K）可能是手动 `/compact` 被误判——T_n 推断需要按模型的窗口表（§7.6）。

**候选方向**（都未用成本尺子验证）：
- (a) `applyRatio` 0.75 → 0.67–0.70：直接缩 75 K 增长；约束是 lead ≥ 摘要耗时（compute p50 1.8 min / p90 2.7 / max 4.3，按 ~7 K/min 增速需 ≥ ~30 K lead）。
- (b) 固定提前量替代固定比例（回放白做 0）：窗口随 T_n 变化时不漂移。
- (c) 修正后的速率自适应：慢会话晚启动、快会话早启动。

---

## 2. 阶段 2 要回答的问题（按优先级）

| # | 问题 | 产出 |
|---|---|---|
| Q1 | 在真实语料上，(precomputeRatio, applyRatio) 网格内每个点的：省阻塞占比、压缩次数比、额外未缓存 prefill、摘要器输入（有效 + 白做）、白做率 | 一张可复核的表 + 帕累托前沿 |
| Q2 | 现默认点在前沿上的位置；若不在前沿上，最近的候选是什么，代价是什么 | 推荐值 + 证据 |
| Q3 | 75 K 的 compute→apply 增长能否用更早 apply 或更长 lead 换掉而不增加白做/兜底 | 增长–白做权衡曲线 |
| Q4 | 固定提前量 / 速率自适应是否支配固定比例（成本维也要算） | 方案对比 |
| Q5 | 实测 `computeMs` 分布替代线性延迟模型后，§1 的回放结论变不变 | 敏感性分析 |

---

## 3. 工具现状（阶段 1 之后）

`pnpm exec tsx scripts/compaction-replay.mjs <corpus…> [--json] [--tn N] [--keep-recent N] [--window N] [--self-check]`

- 输出：`corpus`（files / sessionsWithThreshold / sessionsWithoutThreshold / sessionsExcludedControllerEra / thresholdSource / keepRecentTokens）、`m6_nativeBlockingMs`、`m8_estimateDeviation`、`m9`、`schemes.{fixed-ratio, fixed-lead-25k/50k/75k, rate-adaptive}` 各含 `m1 / m1b_takeoverRate / m6b_savedBlockingShare / crossingOutcomes{precommitted, fallbackSupply, fallbackWait, nativeFull} / nativeFullReasons / m3 / m3b / m3c / m4 / m5 / m7 / m10`、`raw`。
- 已建模：窗口按上次压缩切片、V8b 用生产 `estimatePost` 在真实长度上算、四腿兜底结算、T_n 取原生 entry 上簇、控制器时代会话排除、手动压缩单独计数。
- **已知限制**（阶段 2 要处理或绕开）：
  1. 延迟模型仍是线性的 `10 s + 0.5 ms × 0.4·tokens`，且被 `test/lib/compaction-replay.test.ts` 钉死——引入实测分布时**替换**该用例，不是删。
  2. 回放视图缺 thinking 块、custom entry、先前摘要 → M8 测的是视图完整度（p50 ≈ 2.0），不是估算器精度；不要拿它下结论。
  3. T_n 从数据推断，没有按模型的窗口表；1M 窗口模型无覆盖时 T_n ≈ 984 K 从不压缩，应排除。
  4. 无跨机去重；输出只有 JSON；无成本模型；`fixed-ratio` 的 0.17 白做里含「提交后轨迹不收缩导致的重复计算」这一合成轨迹伪影，解释时要剔除。
  5. 「提交」按 `lastCommittedAt` 判定，不建模 V8b 以外的拒绝原因（refused 冷却、degraded）。

---

## 4. 可用数据

- **session JSONL**（`~/.pi/agent/sessions`，本机 1 533 文件；Air 机器有同构副本）：
  - `type:"compaction"`：`tokensBefore`、`firstKeptEntryId`、`summary`、`fromHook`（控制器草稿 true）、`details`、`usage`（摘要器 token）。
  - `type:"usage" kind:"compaction"`：2026-12-04 起的摘要器成本/ token。
  - `customType:"cc-core-compaction-metrics"`（v1，按 `cycleId` 分组）：`event ∈ {compute-start, compute-ready, proposal, applied, fallback-start, fallback-end}`、`tokens`、`tn`、`phase`、`elapsedMs`、`estPostTokens`、`reason ∈ {threshold, overflow, manual}`、`failed`。
  - assistant `usage`：`input / output / cacheRead / cacheWrite / totalTokens` 逐轮；`model_change` entry 切模型时刻。
- **`scripts/compaction-metrics.mjs`**：现场聚合口径（computeMs/fallbackMs 分位、lead、早提交、兜底计数）。
- **`scripts/cache-backtest.mjs`**：前缀缓存 miss 定义——同会话同模型相邻两次请求 `cacheRead` 跌半且 > 10 K 未缓存，归因到两次请求之间落盘的 custom entry。阶段 2 的缓存成本口径应与它对齐，不要另造定义。
- **参数**：默认 `precomputeRatio 0.60 / applyRatio 0.75 / targetPostRatio 0.45 / hardFitRatio 0.9 / overflowFitRatio 0.75 / summaryTokenEstimate 12 K / unknownOverheadTokens 8 K / keepSlackTokens 40 K / fallbackDeadlineMs 150 s / minPrecomputeGapTurns 3 / refusedCooldownTurns 15 / degradeAfterRefusals 3 / idleGapMs 600 s`；用户覆盖 `reserveTokens = 500 000`（CPA glm 两模型）；pi 默认 `keepRecentTokens 20 000 / reserveTokens 16 384`。
- **POL-09 可行性**（`policy.ts#jointFeasibility`）：任何候选点先过可行性下界，不可行的点直接标 infeasible，不进前沿。

---

## 5. 必须建模的量（定义要能被别人复算）

| 量 | 定义 | 备注 |
|---|---|---|
| `compactionCountRatio` | 方案下模拟压缩次数 / 同会话原生压缩次数 | 更早 apply 会让一个长会话多压一次 |
| `extraUncachedPrefillTokens` | 方案相对原生多出的「压缩后首请求未缓存 prefill」+ 多出的压缩次数 × 每次重建量 | 压缩后首请求天然 miss；怎么算「额外」见 §7.2 |
| `summarizerInputTokens` | 有效摘要输入 + 白做摘要输入（已有 `m10_wastedInputTokens`） | 成本主项 |
| `savedBlockingMs` / `savedBlockingShare` | 已有 `m6b`；分母为原生阻塞代理（前一条目到压缩条目的间隔，剔除 > 10 min） | 阶段 1 已落 |
| `postCompactionTokens` | 提交时 `estimatePost.total`（真实长度） | 对应现场 125 K，用于验证 75 K 增长的建模 |
| 成本 | 有单价的模型折算成 $（usage entry 里的 cost），否则只报 token | 敏感性分析用 |

**帕累托前沿**：x = 额外成本（token 或 $），y = 省阻塞占比；标出现默认点与 fixed-lead / rate-adaptive 点；被支配的点不进推荐。

---

## 6. 约束

- INV-7：只输出聚合，不泄露会话正文、路径、session id（`test/lib/compaction-replay.test.ts` 有源码钉）。
- 回放不调模型；确定性（同语料同参数同输出）。
- `--json` 保持机器可读；人类可读表另出（`--sweep`、Markdown 输出属于阶段 3，若顺带做了要分开标注）。
- 不改生产默认值；改 `extensions/compaction/` 的任何生产代码都不在阶段 2 范围。
- 三道门禁全绿；新用例先红后绿；`summaryLatencyMs` 线性模型用例替换而非删除。
- 跨机去重默认开启（同内容哈希折叠、同 sessionId 取最长前缀、分叉日志隔离），可 `--no-dedup`。

---

## 7. 开放问题（spec 必须逐条给出取舍与理由）

1. **目标函数权重**：阻塞毫秒、token、$ 三者怎么合成一个排序？建议主序用 token 成本、$ 只做敏感性（单价随 provider 变）。
2. **缓存 miss 的「额外」口径**：压缩后首请求必 miss，那么「更早 apply 多一次压缩」的缓存代价 = 多出的那次压缩的首请求 prefill + 前一次压缩到后一次之间本可命中前缀的损失；要不要直接复用 `cache-backtest.mjs` 的相邻请求 `cacheRead` 口径来估？
3. **延迟分布来源**：`computeMs` 按 `inputTokens` 分桶 / 线性回归 / 直接抽样（`--latency-profile <metrics.json>`）；样本只有 31 个，怎么表述不确定性。
4. **75 K 增长的建模**：apply 点越早 post 越小，但 lead 不足 → 白做 / 兜底上升。这是阶段 2 的核心曲线，spec 要给出 `applyRatio` 的扫描范围（建议 0.60–0.80，步长 0.025–0.05）与 `precomputeRatio` 的范围（0.50–0.70）。
5. **自适应触发的安全约束**：POL-09 可行性下界 + lead ≥ `computeMs` p90 + 余量；余量取多少、要不要随增速变。
6. **按模型窗口表**：来源（`models.json` + settings `modelOverrides`）、与 `cc-core-compaction-metrics` 的 `tn` 实测值冲突时以谁为准、缺表时怎么退化（现在是上簇推断）。
7. **两机语料合并**：去重口径、分叉隔离、同一会话在两机各有前缀时取谁。
8. **样本量**：只有 12 次穿越；spec 要说明哪些结论样本支撑不了（例如 rate-adaptive 的 0.75 M1 是 3 次穿越的事件）。

---

## 8. 交付物与验收

- **Spec**（本目录惯例）：§目标/度量/非目标、§模型与指标定义（§5 表逐项）、§派工与文件所有权、§验收矩阵、§风险/回滚。
- **实现**：`scripts/compaction-replay.mjs` 扩展（`--latency-profile`、成本指标、帕累托输出、去重、窗口表）+ `test/lib/compaction-replay.test.ts` 新用例；阶段 3 的 `--sweep`/Markdown 报告若顺带，单独列。
- **报告**：两机语料复跑的表 + 帕累托图（聚合数据即可）+ 推荐值（含「不推荐改」这个可能）+ 不确定性说明。
- **验收**：(1) 现默认点在前沿上可被定位；(2) 任何推荐值都能指出它在 Q1 表里的行与代价；(3) INV-7 源码钉仍在；(4) 门禁全绿。

## 9. 非目标

- 改生产默认值或生产代码；阶段 3 的网格 UI / 报告美化；真机 A/B（离线回测之后才谈）；摘要质量评估（G4 信息保真是另一条线）。
