# Smart Compaction（extensions/compaction）

第 14 个 core 模块：接管式压缩控制器——后台与主对话并行预生成摘要，在
`turn_end`/`agent_before_settle` 边界以 draft 提议落盘，并以宿主分支记录对账确认
（`ready → proposed → committed`）。原生压缩保留为 overflow/阈值/手动兜底腿——不带指令的
手动 `/compact` 现在先走 Smart Compaction 的切点与校验（就绪快照 → 等在算的 → 在
`fallbackDeadlineMs` 内重生成），失败才退回原生；`/core compact now` 则在后台生成摘要、
在下一个安全 boundary 提交，会话照常工作；切到窗口更小的模型且上下文已过新启动点时立即
开始计算（只有新模型装不下当前上下文时才由切换前的模型写这一次摘要，提交成功或会话重置后
清除），恢复会话已过启动点时同样立即开始（无定时器）；`/core compact now` 对拒算周期可按用户
要求重新开始，确实不能开始时如实说原因（不可行窗口、控制器降级），生成失败后不会留下待提交；控制器的
fallback 腿可在 `session_before_compact` 向原生路径供稿（预computed 或现场生成），
一切路径均受硬容量闸 V8a 约束。

完整设计见 `spec/2026-11-08-smart-compaction-takeover.md`（§5 需求表）。本页为机制摘要
与 W2 校准记录。

## 运行期插桩（SC-MET-01）

仅 `on` 模式写 display-only entry `cc-core-compaction-metrics` v1 的阶段行：
compute-start/compute-ready/proposal/applied/fallback-start/fallback-end。
只记录时间、随机关联 id、token 压力与有效阈值、配置比例、阶段/降级状态和耗时；
不含对话、摘要正文、文件路径或凭据。压缩参数不变。

自 2026-12-09（去冗余 spec W-C5）起这是唯一的压缩日志：不再写旧的 `cc-core-compaction` 遥测（SC-ENT-01），每个周期终态——applied / served / discarded / fellthrough / infeasible / refused，连同 reason、origin、validated 标志以及 `conflictEdit`、`summaryModelFallback`、`ledger`、`cutClass`、`summaryChars`、`tokensBefore`/`tokensAfter`、`computeMs`/`applyMs`/`waitedMs` 调试字段——都作为同一 entry 的 `event: "outcome"` 行写入，`on` 与 `shadow` 都写（shadow 模式的原生摘要审计因此保留）。2026-12-27（spec `2026-12-26-context-economics` §5.1）起 refused 行另带 `failures`（校验失败项码）、`attempts`、`summaryModel`；applied 行另带 `summaryModel` 与 `commitReason`（提交落点的位置类别 `task-end` / `run-goal-step` / `git-commit` / `verified` / `forced`）；每个 phase 行另带本次生效的启动点与强制线 `startTokens` / `forceTokens`（token 数；`windowTokens` 仅 `commitWindow` 为 `auto` 时有）。reason 为 `ledger-self-check-failed` / `ledger-over-budget` 的 refused / fellthrough 行另带 self-check 的发现：`missing`（前 20 条 `tierA-id:` / `tierA-status:` / `tierB:<entryId>`，只有 id、不含指令正文）、`missingTotal`、`ledgerChars`（超预算时也是真实 block 大小）、`ledger`（降级计数）和 `degradationLevel`（block 最后能放下的 0–6 梯级）。2026-12-17 之前这些行只有笼统 reason，现场分不清字段缺失还是超预算。outcome 行不带 token、阈值、阶段字段；`summarizeCompactionMetrics` 与回放脚本只统计阶段行；该日期之前写的会话文件里的 `cc-core-compaction` 条目仍可读。

在本仓库本地聚合会话文件（不调模型、不访问网络）：

```sh
pnpm exec tsx scripts/sc-report.mjs ~/.pi/agent/sessions [--json] [--since <ISO>]

```

JSON 报告包含预压耗时/提前 token 量的 p50/p90、触发 threshold 兜底时的阶段
（区分摘要还在计算与没有/无法应用快照），manual 与 overflow 单列。
`observedEarlyTakeoverRate` = 阈值前确认提交的 draft 数 /
（全部确认提交的 draft 数 + threshold 兜底尝试数）。被覆盖的提议不算提交，
压力未知不算成功；applied 保留提议时压力，避免压缩后 usage 为 null（H7）失真。
会话未结束/事件不完整、兜底失败仍通过计数可见；无样本返回 null，不伪报 100%。

这是**实际运行的接管指标，不等于回放的反事实 M1**：提前提交本身就阻止了原本
可能发生的阈值越界，无法直接观测回放分母。报告显式输出
`counterfactualM1Available:false`，不得据此宣称 >=90% 发布目标达成。
下文旧回放 0.52 的结果并未因加插桩而重新校准。

## 一页机制

- **边界时钟**：同一宿主边界只观察计数一次，随后的 apply-time `propose` 转移
  不再重复推进计数。不同的 `turn_end`、`agent_before_settle` 仍各计一次
  （含压力为 null 的观察）；冷却配置沿用既有的 boundary 单位。
- **压力策略**（`policy.ts`）：`T_n = contextWindow − 有效 reserveTokens`，
  `P = tokens / T_n`；`preRatio` 预压、`applyRatio` 提议、POL-09 联合可行性先行。
  `commitWindow: "auto"`（2026-12-27，spec `2026-12-26-context-economics` §2.2 / §3.2；默认 `"off"`）
  把这两个比例换成按会话算的 token 计划：强制线 `T_n − 12K`，窗口 `min(45K, 12% × T_n)`，
  启动点 = 强制线 − 窗口 − 本会话摘要期间增长的 p90（不足 3 个样本取 17K，换摘要模型重新统计）。
  计划仍要过 POL-09，过不了就回到静态比例。摘要就绪后在窗口内等自然停顿——任务 / run / goal
  结束或提交成功从一开始就算，测试通过只在后半段算——到强制线立即提交。
  `/core compact` status 显示计划；phase 行记 `startTokens` / `windowTokens` / `forceTokens`。
- **提交 / 测试信号**（`signals/commands.ts`）按 pi 实际写出的工具结果消息读取：`toolCallId`、
  `toolName`、`isError` 在消息上，输出在 text 块里。`isError: true` 一律算失败；文本只补充识别
  被管道或尾随命令掩盖的失败（非零计数、runner 的失败标记、`exit=1` 式回显），绝不因裸的
  "error" / "failed" 判失败——成功输出里有 "0 failed"，提交标题里也常有 error。夹在工具结果之间的
  状态行与自定义消息不会遮住归属的调用。台账的校验扫描用同一套判定。
- **切点**（`cutpoint.ts`）：容量优先窗口 `[keep, min(keep+slack, tailMax)]`，
  合法性复刻宿主规则，语义打分（user/idle-gap/plain-turn/tool-turn + W7/W8 信号）。
  2026-12-27（spec `2026-12-26-context-economics` §3.1）起：信号权重经设置键查找
  （`signals/generic.ts#signalWeight`），默认设置下 8 种信号都能触发；`user` 边界是用户消息
  **之前**的位置（最新请求留在保留的尾部）；`git-commit` / `verified` / `tool-turn` 在该次调用
  最后一条工具结果之后触发（支持一次调用多个工具，提交或测试失败不算）；`goal-step` 只认
  `complete` / `aborted` 事件并切在它后面的回合边界。紧跟用户消息之后的位置只是最后手段，
  仅在没有其它合法位置落在尾部窗口时使用。
- **摘要器**（`summarizer.ts`）：pi 公开 `compact()` 经 `streamFn` 包装器——逐子调用
  分类/捕获、`maxTokens` 注入、关 reasoning、SUM-04 双层校验、一次硬化重试。
  每次摘要调用都写进会话的 `usage` entry(`kind: compaction`),页脚成本计入(pi ≥ 1.8)。
  2026-12-27（spec `2026-12-26-context-economics` §2.1）起：摘要要求写明长度上限（目标 20,000 字符，
  硬上限 `maxSummaryChars`，有上一次摘要时合并精简、不要整份照抄）并原样引用最近的请求；重试提示
  按真实失败原因给（太长 → 缩短；为空 / 被截断 / 只有推理 → 补全）；重试后仍只缺标题、或长度不超过
  上限 1.5 倍的摘要被接受并记录放行的项（compute-ready / applied 行 `softAccepted` + `failures`）；
  为空、被截断、只有推理、只有文件清单、缺段落的仍然拒绝。拒算行带 `failures`、`attempts`、`summaryModel`。
  控制器在拒算时的压力与强制线的中点即可再试一次（不必等满 `refusedCooldownTurns`），保证强制线之前至少
  能再试一次；成功提交后清零拒算次数与冷却（降级只数连续失败）。
- **提议**（`apply.ts`）：V1–V10 前置校验（V10=避让不丢弃）、带对账 nonce 的 draft、
  分支扫描对账 → committed/lost、提交后冲突编辑审计。
- **文件清单**（`preparation.ts`）：摘要末尾的 `<read-files>` / `<modified-files>` 先列本周期
  动过的文件（最新的在前），再接上一次压缩记下的清单——pi 写的（有 `details`、无 `fromHook`）
  和 SC 自己写的（`details.ccCore`）都算——改过的最多 100 个、读过的最多 50 个。2026-12-27 之前
  SC 跳过自己提交的压缩，每次都从头统计，之前改过的文件会丢。单周期的提取逻辑仍是 pi 的
  （SUM-02 差分测试）；合并后的尾巴在 `compact()` 返回后替换 pi 追加的那一段。
- **台账**（`ledger/`）：确定性、落盘时重生成、12 000 字符预算 + 六级降级阶梯 +
  Tier A/B 自检。2026-12-27（spec `2026-12-26-context-economics` §3.3）起
  `## Directives (verbatim)` 只列本次被压缩区间里用户自己说过的话：最新的在前、原文、
  受 `directivesMax`（5 000 字符）与 `maxDirectiveLines` 约束；不再分类，也不再从上一次
  摘要携带旧指令（跨会话的规则在 `AGENTS.md` / rules 里，本会话的约束由摘要的
  「Constraints & Preferences」记）。更早的用户消息收成一行，写明会话文件路径并提示优先用
  `session_recall`（ask 模式下读工作目录以外的文件会弹确认，`session_recall` 不会）；
  rex-flow 派单文本和贴进来的模板会被过滤。格式版本仍是 `v="1"`、标题不变，旧会话文件照常可读；
  自检只覆盖渲染出来的内容。
  （2026-12-17 之前自检连被丢的行也要求存在，于是「携带 + 新增」指令超过 100 条的会话
  在每个 boundary 都被拒算，直到原生压缩才恢复——O2 试验期间两机 12 次拒算、2 次阈值
  回退的主因。）
- **兜底**（`fallback.ts`）：`session_before_compact` 供稿腿，单一总 deadline；
  原生摘要只审计（FB-08）不拦截。
- **seam**（`lib/compaction-seam.ts`）：goal/modes 在 draft 路径每次确认提交
  恰好一次触发；原生路径走它们自己的 pi 事件。同一条 seam 还承载 **ledger
  provider**:拥有磁盘状态的模块把 ledger 视图交给 compaction
  (`registerCompactionLedgerProvider`;goal 以 `goal` 之名注册,提供活动 goal
  记录),compaction 不读别的模块的文件。

配置：`~/.pi/agent/core-compaction.json`（ST-02）、环境变量
`PI_CORE_COMPACTION=off|shadow|on`、命令 `/core compact [status|mode …]`。
`shadow` = 完全被动：不预压、不提议、不供稿——仅保留 FB-08 原生摘要审计
（DEVIATIONS SC-5）。

默认：**`on`**——2026-11-10 用户显式批准（DEVIATIONS SC-1 恢复条件②），
属 user override 而非 gate 通过：回放事实保留（跨机合并 M1 = 39/50 = 0.78
未达 0.90 全样本目标，可行子集 92.9%；第二台机器语料已补）、真机 H-SC
待证据清单保留（SC-3）。自动降级不受影响；回滚一行
（`PI_CORE_COMPACTION=shadow`）。

**POL-07 提议闸（A1，2026-11-10 review 修复）**：draft 路径本身评估 apply-point
安全性——从边界 branch 读**最后一条 assistant** 的 stopReason（同时覆盖
`turn_end` 与 `agent_before_settle`）；`length` 边界永不提议，原生恢复不被吞。
**served 转移（A2）**：供稿腿供出快照后相位离开 `ready`（转 idle）——控制器重新
预压缩，而不是对已消费的 draft 复提议。**overridden 上界（A3）**：
lost(overridden) 复提议有上界——**会话内累计** `OVERRIDE_DEGRADE_AFTER = 2`
（state.ts 导出常量，与 conflictEditDegradeAfter 同族；commit 不清零，仅
session reset 清零）次 overridden 后降级 shadow；**每次** overridden 写
APP-08 discarded 遥测（`reason:"overridden"`）。

**Batch D 补强（2026-11-10 review）**：`off` 现在完全静默——FB-08 原生
摘要审计也关闭（G5 字节级一致；`shadow` 仍保留审计，SC-5）。台账继承
（LED-02b）与 run-id 提取只读上一轮摘要里**最后一个**完整 v1 块，且
compose 时 narrative 段先经标签中和——LLM 回显用户文本伪造的
`<cc-core-ledger>` 块不再遮蔽真台账（D4）。降级阶梯 ⑤ 的 goal 行 clamp
只钳 objective——id/status 等身份字段逐字保留（LED-01⑤，D5）。

**Batch B5（2026-01-02，热路径）**：每个调用点只算一次 `lastSummaryTokens`（它要读 branch）并下传给 `windowPlanFor` / `jointFeasibility`，一个 apply point 最多做一次 `buildSessionProjection()`——commit 位置读取、`tryPropose`、`composeFinalSummary` 与 `gatesForSnapshot` 共用同一份。纯重构，数值不变（DEVIATIONS #179）。

## W2 回放校准记录（2026-11-09）

工具：`tsx scripts/compaction-replay.mjs <语料目录>… [--self-check] [--json]`
（仅输出聚合——INV-7）。语料：本机 pi 会话（1 166 个 jsonl；可推导阈值的会话 11 个、
原生阈值事件 23 个）。这是历史基线；第二台机器语料已于 2026-11-10 补入，
最新跨机结果与口径限制见本页末节。

| 指标 | 结果（固定比例默认值） | 说明 |
|---|---|---|
| M1 阈值前提交率 | **0.52**（12/23） | 校准目标 ≥ 0.90 在本样本未达——归因见下 |
| M2 切点合法率 | 1.00（构造保证，CUT-01 钉住） | |
| M3 尾部 ≥ keep | 0.65 | 压缩后小尾巴段的窗口回退所致 |
| M3b 容量 / 应用时 V8b | 1.00 / 1.00 | 容量优先选择在真实轨迹上成立 |
| M4 split 占比 | 0.10–0.30（各方案） | 低于原生——语义边界更多落在回合起点 |
| M6 原生阻塞 | 合计 ≈ 2 238 s / 23 次；p50 ≈ 103 s、p90 ≈ 171 s | 与 E1 的 53–171 s 带吻合 |
| M7 可行性覆盖 | 10/11 会话可行 | 1 个小窗口会话（T_n ≈ 45.7 K）按设计判不可行（R15） |
| M8 估算偏差 | p50 ≈ 0.52、p90 ≈ 0.59 | chars/4 与 usage 口径差——即下文校准因子的来源 |
| M9 回合增量 | p50 526 / p90 2 057 / p99 6 456 / max 26 623 tokens；>5 K：1.9%、>15 K：0.18%、>30 K：0 | burst 存在但远小于 25 K 提前量 |
| M10 白做率 | 0.18（固定比例）/ **0.00**（固定提前量 25k/50k/75k）/ 0.51（朴素自适应） | |

**O1/O2 三方案对比**（M1 / M3b / M10）：

| 方案 | M1 | M3b | M10 |
|---|---|---|---|
| 固定比例（默认） | 0.52 | 1.00 | 0.18 |
| 固定绝对提前量 25k | 0.52 | 1.00 | 0.00 |
| 固定绝对提前量 50k | 0.52 | 1.00 | 0.00 |
| 固定绝对提前量 75k | 0.52 | 1.00 | 0.00 |
| 速率自适应（朴素） | 0.52 | 1.00 | 0.51（V8b 0.50） |

结论：

1. **M1 的 11 次未预提交归因**：8/23 来自单个小窗口会话（T_n ≈ 45.7 K——默认参数下
   POL-09 判不可行，控制器正确不工作，R15）；3/23 发生在多次压缩会话、
   **未归因**——插桩 trace 显示其在中位数 T_n 代理下均为临界失误（预压未启动或
   P 未达提议线），与阈值估算误差相容，但 `tokensBefore` 是压缩点上下文量而非
   配置阈值，不能据此排除控制器/时序因素（2026-11-11 上线前审查修正措辞）。
2. **朴素速率自适应严格更差**（M10 0.51、V8b 0.50——早快照长大后过效率闸）；**2026-12-06 更正**：M10 0.51 / V8b 0.50 是回放脚本触发公式写反的产物，不是方案本身的问题，见下文「回放保真度修复」。任何
   自适应方案必须与 POL-09 联合求解（spec O1 注记）。**默认保持固定比例**；固定
   提前量是本样本上唯一略优候选（M10 0.00）但 M1 无改善——O2 决策留给用户，
   未拍板前不改默认。
3. **口径校准**：持久化消息 chars/4 ≈ 宿主阈值所用 usage 的 22–40%（系统提示 +
   工具定义——即 POL-10 的 overhead）。回放按会话缩放切点视图的消息体量
   （`sessionCharScale`，中位数 ≈ 3.0）；生产无需该因子——V8a 的估算直接用
   `getContextUsage()` 校准。
4. **附录 C 默认值维持不变**，待第二台机器语料与用户 O2 拍板。

自检：`tsx scripts/compaction-replay.mjs --self-check`（同由
`test/lib/compaction-replay.test.ts` 钉住）。

## 跨机回放复测（2026-11-10）

同一修复工作区版本、相同默认参数和摘要耗时模型，仅更换输入语料；
离线运行，不调用真实模型、不改变参数或默认模式。原始会话只留在本地临时目录，
不入库、不输出正文。Air 只读取得 367 个 JSONL（391 052 581 bytes），
全部可解析；补拉一次后仍有 1 个活跃文件继续增长，快照比最终远端少
3 141 bytes，不宣称原子一致或覆盖后续追加内容。

| 语料口径 | JSONL / 可推导阈值的文件 | M1（默认固定比例） |
|---|---|---|
| 本机，沿用旧的逐文件口径 | 1 167 / 11 | 12/23 = 52.2% |
| Air，逐文件 | 367 / 12 | 29/29 = 100% |
| 跨机保守去重 | 1 487 / 21 | **39/50 = 78.0%** |

去重规则：折叠 44 个内容相同的文件；同一 session id 的追加前缀快照取最长版本
（折叠 1 个）；另有同 id、互非前缀的 2 个本机分叉文件，各含 1 次压缩，
从合并样本排除，避免把同会话分支当独立样本或任意择优。原始未去重合计为
41/52 = 78.8%，同样未达 90%；排除冲突后不是“新算法提升”，只是样本口径变化。
本机与 Air 均无坏 JSONL 行；部分日志无 session header，只能按内容哈希去重。

**分层诊断，不替代发布分母**：合并样本中，回放判为可行的 20 个文件是
39/42 = 92.9%；1 个推导 `T_n≈45.7K` 的会话贡献 8 次不可行事件。
其余 3 次未提前提交已逐事件诊断（instrumented simulateSession trace，
2026-11-10；2026-11-11 上线前审查修正归因措辞）：2 次发生在同一会话、
1 次在另一会话。插桩 trace 显示，按会话中位数 `T_n`（441K/446K）回放时，
三次都是临界失误——控制器要么还在 precompute 比例之下，要么快照 ready 但
P 未达 applyRatio 提议线，回放推导的阈值先到。这与中位数代理的估算误差
**相容**，但不是已证结论：`tokensBefore` 是压缩落盘时的上下文量、不是配置
阈值（压缩可能晚触发而远高于阈值），其跨度不能证明"真实阈值比中位数低
119K–229K"。根因未归因，**不能排除控制器或时序因素**——需真机
`cc-core-compaction-metrics` 的提议/丢弃原因码裁决。生产使用宿主当刻
有效阈值（H8），不存在中位数近似。
工具以历史 `tokensBefore` 中位数推导 `T_n`，固定 keep=20K，历史压缩触发原因
也未独立标注，因此这些是回放代理结果，不是已知真实窗口或线上接管率。
Air 推导阈值约 251.6K–643.6K，语料差异不能解释成 Air 的硬件更快。

| 方案（去重合并） | M1 | M10 白做率 |
|---|---|---|
| 固定比例（默认） | **78.0%** | 6.1% |
| 固定提前量 25K | 70.0% | 2.0% |
| 固定提前量 50K | 74.0% | 0.0% |
| 固定提前量 75K | 76.0% | 1.3% |
| 朴素速率自适应 | 78.0% | 33.7%（应用 V8b 通过率 68.2%） |

结论：第二台机器语料证据已补，默认固定比例保留；**全样本 M1 门槛仍未过**，
可行子集不作为替代分母，H-SC 真机验收与端点合规仍待补。
复现各源基线：`pnpm exec tsx scripts/compaction-replay.mjs <会话目录> --json`；
合并需使用上述去重后的输入，不能直接平均两机百分比。

## 默认开启后实测（2026-11-14）

用户批准的默认开启（2026-11-11 落地）后的首次只读采集。方法：检索两台机器
`~/.pi/agent/sessions/` 下含 `cc-core-compaction`（2026-12-09 前的遥测条目）/ `cc-core-compaction-metrics`
条目的会话 JSONL，复制到仓库外的 /tmp 私有临时目录分析，评估后删除；
只输出计数与时长，不输出会话正文；Air 经只读 ssh 取数。

库存（按条目形状严格匹配，非正文提及）：

| 机器 | 含条目的会话 | ST-01 条目 | metrics 条目 |
|---|---|---|---|
| 本机 | 0 | 0 | 0 |
| Air | 3 | 3 | 12 |

对中期口径的更正：此前汇报的本机「ST-01 遥测 34 条（4 文件）、metrics 2 条
（1 文件）」是正文污染——助手消息反引号提及与 observation-pack 文本对象，
真实遥测条目为零。Air 缺少 `rg` 导致首轮探测误报 "NONE"；已用 grep 复核出
上表。Air 安装为 git clone（`426f8e9`，含 2026-11-11 默认开启返工）且无
`core-compaction.json`，即默认 `mode: "on"` 生效。

12 条 metrics 与 3 条 ST-01 的时间戳全部为 2026-11-12（三个会话本身起于
2026-11-02…11-04、后续续跑）。每个会话恰含一个完整 precompute 周期：

| 会话（Air） | 提交时压力 | T_n | estPostTokens | summaryChars | computeMs | 结果 |
|---|---|---|---|---|---|---|
| online_platform 01a19f76 | 378,002 | 500,000 | 129,525 | 17,570 | 66,708 | applied |
| SFC_AMASGO 01a19a55 | 392,749 | 500,000 | 171,814 | 26,633 | 62,455 | applied |
| SFC_AMASGO 01a1a5c0 | 375,267 | 500,000 | 219,552 | 32,121 | 82,721 | applied |

聚合（`scripts/compaction-metrics.mjs`，坏行 0）：

- SC-6 实测提前接管率：**3/3 = 1.0** —— 阈值前确认 draft 提交 3 /
  （确认 draft 提交 3 + threshold 兜底尝试 0）；manual 0、overflow 0，
  按 SC-6 单列。
- 无任何不良事件：0 discarded、0 refused、0 次 threshold/overflow/manual
  兜底、0 次兜底失败、0 次自动降级 shadow（每行 `degraded:false`，每条
  ST-01 `conflictEdit:0`）；三个周期均为 `origin:"precompute"`、
  `validated:true`。
- computeMs p50 66,708 / p90 82,721；apply 耗时 12–26 ms（draft 提交不在
  关键路径）。提交时压力低于 T_n 107K–125K；compute-start 提前量
  p50 129,816 / p90 199,705 tokens。
- 压缩效果：estPostTokens 为提交前压力的 34.3% / 43.7% / 58.5%
  （估算值，非压缩后实测上下文）。

**评估结论：数据不足。** 三个长跑会话中的三个周期，远不足以支撑 O2 的
长对话稳定性/可靠性、压缩效果与时间节约评估。「3 个周期零不良事件」与
设计意图相容，但不构成发布质量证据——不作外推；实测数据上 M1 仍不可得
（`counterfactualM1Available: false`）。SC-1 的 3 次回放未归因遗漏
**未被本样本裁决**：裁决需要 discard/refuse 原因码，而本样本零
discarded/refused 事件——该项保持未关闭。一条观察（非缺陷）：两个会话的
确认提交晚于 compute-ready 数小时（≈4.7 h / ≈8.5 h，过夜或长空闲会话）
——draft 保持 ready、在下一个宿主边界提交，属设计内行为。

复现：`pnpm exec tsx scripts/compaction-metrics.mjs <jsonl-or-dir>`。

## 真机交互验收（2026-11-15，SR 批）

H-SC 交互验收在真实 TUI 上执行（pi 1.5.2，经 rex PTY 面板驱动，模型
`CPA/glm/glm-5.3-flash` 走本机 8317 代理，隔离沙盒 HOME +
`PI_CODING_AGENT_DIR`，控制器以 `git archive` 快照装载）。场景配置按 spec
§7.3：`modelOverrides` 把 T_n 设为 1M 窗口上的 120K（reserveTokens 880000、
keepRecentTokens 8000）；~99 KB 种子随机文件（各约 23K token）做语料推上下文；
逐场景关闭 observation-pack（大读取会被投影、上下文到不了阈值——验收与投影
互斥，属环境注记非缺陷）。

| 场景 | 结果 | 关键证据 |
|---|---|---|
| H-SC-1 预压接管 | PASS | proposal @91,369（0.75 线）、metrics 四拍、ST-01 `applied/validated`、零原生 spinner 事件、91k→45k 同 run 续聊 |
| H-SC-2 压缩后 resume | PASS | `--continue` 重放「Session compacted 1 time」，凭摘要续答不重读 |
| H-SC-3 比例组 0.98/0.99 + 兜底腿 | PASS | 单轮双读推到 120,421；`origin:"native-backfill"`、兜底 18.8 s ≪ 150 s deadline；probe 见 `session_before_compact`+`session_compact` |
| H-SC-4 手动 /compact | PASS | 原生 spinner 抓屏在案；条目 `fromHook:false`、无 ccCore 来源；控制器仅 FB-08 审计 |
| H-SC-5 `PI_CORE_COMPACTION=off` / `enabled=false` | PASS（双腿） | off：零痕迹（早前批）；配置关：`mode: shadow (configured on)`、零遥测 |
| H-SC-6 摘要模型故障链 | PASS 带注记 | 死模型 → `refused/reason:"error"`、冷却展示、120,707 原生接手、会话存活。注记：CPA 代理把未知模型兜底路由到默认后端，持续死模型在 CPA 下不可构造；直连注入待证据 |
| H-SC-7 rex-flow 台账 | 机制 PASS | 可信路径 board 关联；摘要台账列出 run/开放任务/闭环任务（各一行）/门槛/哨兵；诱饵 board 零出现。真实 orchestrator run 待证据 |
| S3 GLM 端点合规 | PASS（可观测判据） | thinking-off 摘要为真实正文、未截断（3,674 / 5,861 字符；第二次注入 8192 token 上限）。MiniMax / OpenAI 兼容端点待证据（本机仅一个 provider） |

同批宿主侧发现：AR1005-RU-HOST PASS；AR1005-ST-HOST ⑪ 已裁决且前提在
pi 1.5.2 上反转（message_end 在 SessionManager append 之后触发——modes 缓存
按设计在多事件上双标 dirty，从不依赖该先后）；XPKG-09-HOST 异步面（timer 于
回合中段注册的 widget 双加载序均落 map 尾部）。字段级台账：
`~/.cache/pi-core-acceptance/2026-11-15/LEDGER.md`（原始 jsonl/截屏不入库）。
未了项：H-SC-7 真实 orchestrator run、S3 其余端点、H-SC-6 直连故障注入；
SC-1 的三次未归因遗漏仍无原因码。
2026-11-15 TR 批收尾（沙盒 `~/.cache/pi-core-acceptance/2026-11-15-tr/`）：上节未了项
大部分清账——H-SC-7 真实 orchestrator run **全判据 PASS**（完整 L2 流水线真实跑完：
planner/worker×3/GK 独立会话、t1–t3 merge、一轮 rework；压缩恰落在 t2 merged 后 t3
派出前（tokensBefore 90,282，ST-01 applied/validated，摘要 9,369 字符）；摘要台账
`[flow r1 · reviewing]` 含开放 run + 闭环各一行 + 开放 t3 + 哨兵行，诱饵 board 零入
台账；压缩后派 t3 用台账 id、tool 日志仅协议命令，零 board 重读）；S3-MiniMax PASS
（M3.1-Flash，applied/validated，2,533 字符正文）；S3-OpenAI 兼容路径 PASS（pi
openai-completions 适配器全链路，3,041 字符正文）；H-SC-6 严格腿 PASS（真·死模型
127.0.0.1:9：预压 refused+冷却→阈值原生触发→regenerate 腿按设计用会话模型
（`summaryModel` 只管预压）→native-backfill 真摘要→会话存活）——上批「CPA 兜底
路由使持续死模型不可构造」的注记就此闭环。仍待证据：S3-GPT（CPA 部署无 gpt 后端，
400 unknown provider；恢复条件=可路由 GPT 端点）；SC-1 三次未归因遗漏仍无原因码。

## 回放保真度修复（2026-12-06）

对 `scripts/compaction-replay.mjs` 的第二轮审计发现 6 处模型缺陷，修了 5 处；上文 W2
结论 2 是第一处的产物：

1. **速率自适应触发公式写反。** 原公式用窗口除以摘要所需份额，慢会话（窗口长、份额小）
   得到负触发点、Turn 1 就预压——只有增速 ≥ 60 K/min 的会话表现正常。现为
   `trigger = T_n − window × fraction`（慢会话在预压线启动，快会话贴近阈值）。
2. **cutView 从不按上次压缩切片**——每次评估都喂全量历史。窗口现从上次压缩的
   `firstKeptEntryId` 起；原生压缩落点所在的 turn 不再当边界评估。视图携带真实正文、
   工具调用参数与工具结果输出（按校准比例补长），四个生产边界信号已传入、可以触发。
   `native-equivalent` 切点单独报告（`m3c`），不再拉低尾底比例。
3. **阈值推断被污染。** `sessionThreshold` 原取全部 `compaction` entry 的中位数；控制器
   草稿（`fromHook: true`，0.75·T_n）与手动 `/compact` 把它拉低（本机语料 375 K / 327 K
   而非 500 K）。现取原生 entry 的上簇；含控制器提交的会话排除出反事实
   （`sessionsExcludedControllerEra`）；手动压缩重置窗口并报告（`manualCompactions` /
   `manualServed`）。`--tn` 可覆盖；`--keep-recent` / `--window` 取代写死的 20 K / T_n+16 K。
4. **V8b 与兜底腿。** 效率闸用生产 `estimatePost` 在真实内容长度上计算（摘要 + 保留尾 +
   实测 overhead）。穿越结算为 `precommitted`、`fallbackSupply`（穿越 turn 当拍就绪）、
   `fallbackWait`（计算中、`fallbackDeadlineMs` 内就绪）或带原因码的 `nativeFull`；报告
   新增 `m1b_takeoverRate` 与 `m6b_savedBlockingShare`（省掉的阻塞毫秒 / 原生代理值）。
5. **M8 真正评估 `estimatePost`**，不再用写死的 chars/4 + 20 K（`void est` 删除）。注意：
   回放视图缺 thinking 块、custom entry 与先前摘要，M8（p50 ≈ 2.0）测的更多是视图完整度
   而非估算器；可信的 M8 需要真实 projection。
6. 未做（阶段 2）：更早 `applyRatio` 的压缩次数 / 前缀缓存成本、实测延迟分布、参数网格、
   去重。

本机语料复跑（1 533 文件；11 会话 / 12 次原生阈值穿越；13 次手动压缩；排除 7 个控制器
时代会话）：

| 方案 | M1 | M1b 接管率 | M6b 省阻塞占比 | M3b V8b | M10 白做 |
|---|---|---|---|---|---|
| fixed-ratio 0.60 | 1.00 | 1.00 | 1.00 | 1.00 | 0.17 |
| fixed-lead-25k | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 |
| fixed-lead-50k | 1.00 | 1.00 | 1.00 | 1.00 | 0.00 |
| fixed-lead-75k | 1.00 | 1.00 | 1.00 | 1.00 | 0.05 |
| rate-adaptive（修正后） | 0.75 | 1.00 | 1.00 | 1.00 | 0.00 |

解读：W2 的「11 次遗漏」= 小窗口会话的 8 次（现为手动压缩——它们从未越过 0.9·T_n）+
500 K 会话里 122–441 K 的 3 次手动 `/compact`；控制器无法在手动调用前预提交，所以它们
从来不是遗漏。今天 12 次穿越里的两次（445 K、167 K）同样可能是手动——这是单凭数据推断
T_n 的已知边界，按模型的窗口表是阶段 2 的事。fixed-ratio 剩余白做是轨迹永不收缩时
提交后的重复计算。修正后的速率自适应不再「严格更差」（白做 0.00、接管 1.00、3/12 由
fallback-supply 服务）。测试：`test/lib/compaction-replay.test.ts`（「replay fidelity」块）。

## 阶段 2：经济学回放（2026-12-06）

Spec：`spec/2026-12-06-smart-compaction-phase2-economics.md`（W2-1…W2-3 已做；W2-4 的第二台机器
语料已不存在——Air 的 `~/.pi/agent/sessions` 于 2026-12-05 被清空，无副本留存）。回放拆成三个模块：
`scripts/compaction-replay-core.mjs`（解析、视图、Track A）、`scripts/compaction-replay-economics.mjs`
（去重、阈值、候选、Track B、前沿、报告）与入口 `compaction-replay.mjs`。
`pnpm exec tsx scripts/compaction-replay.mjs <语料> --latency-profile metrics.json --model-windows windows.json --sweep [--json] [--target-post-sensitivity] [--tn N] [--keep-recent N] [--no-dedup]`。

**对阶段 1 记录的两处更正。**（1）阶段 1 的视图丢了 assistant 的 `thinking` 块、算了工具调用参数却没算
工具结果（落盘为 `toolResult` 消息上的 `text` 块）、还把工具结果整成定长图片块——于是 `chars/3.5` 只覆盖
真实 usage 的 ~40%，`sessionCharScale` 是对此的补丁，M8 ≈ 2.0 测的是视图而不是 `estimatePost`。视图补全后
`chars/3.5 ≈ usage`（各 500 K 窗口比值 0.7–1.2），scale ≈ 1，生产的估算器没有问题。（2）Track A 像生产
一样在提议时重切，compute→apply 的增长落在保留尾部里；阶段 1 的冻结视图把它藏进了 overhead 项。

**模型。** Track A（对齐真实穿越）回答「每次真实原生穿越前草稿是否就绪」（M1 / M1b / M6b / 白做、兜底腿）。
Track B（用真实逐轮增量的连续合成轨迹）回答「该候选整个会话需要压几次、压缩后多大」——
Δ_cycle = 提交点 − 压缩后体积，是频率杠杆（spec §1.2）。每个候选的经济学量：额外未缓存 prefill
α·(Σpost_scheme − Σpost_native)，α 实测（≈ 1.0：压缩后首请求完全未缓存），加摘要器输入差——两边都经 pi 的 `compact()`
序列化（工具结果逐条截断），各自是 region−tail 的一个实测比例：控制器 0.59（2026-12-04 起的 `usage`
entry 与 compute-start tokens 配对），原生 0.86（带 usage 的原生压缩 entry）。候选：比例网格 0.50–0.75 × 0.65–0.85、固定提前量 25/40/50/75 K × apply
0.75/0.80/0.85、spec 的速率自适应（锚在 apply 线）与锚在阈值的速率感知提前量（`lead-adaptive`）。
护栏 m1b ≥ 0.95、m6b ≥ 0.95；推荐需 n ≥ 20 次穿越，或 m6b 增益 ≥ 3 个点 / 成本节省 ≥ 15%。

**本机语料结果**（1 533 文件 → 去重后 1 532；带模型窗口表可模拟 478 个会话，排除 37 个大窗口、7 个控制器
时代会话；Track A 由 10 次穿越 / 10 个会话承载；延迟取 33 个实测 `computeMs` 样本的 p50 常数，p90 / 线性
敏感性结果相同）：

| 候选 | 接管 M1b | 省阻塞 M6b | 白做 | 压缩次数（原生 9 次） | 相对原生额外 token | USD（cacheRead 0.8×） |
|---|---|---|---|---|---|---|
| **ratio 0.60/0.75（现默认）** | 1.00 | 1.00 | 0.50 | 28（3.11×） | +8.6 M | +5.45 |
| lead-50k | 1.00 | 1.00 | 0.00 | 15（1.67×） | +1.7 M | +0.05 |
| lead-75k | 1.00 | 1.00 | 0.17 | 15（1.67×） | +1.6 M | −0.05 |
| adaptive（锚 apply 线） | 1.00 | 1.00 | 0.22 | 22（2.44×） | +4.4 M | +2.31 |
| lead-adaptive（速率感知） | 1.00 | 1.00 | 0.00 | 12（1.33×） | +1.0 M | −0.42 |
| **lead-25k（前沿）** | 1.00 | 1.00 | 0.00 | 10（1.11×） | +0.3 M | −1.07 |

解读：现默认在每个维度都被支配——它的 Δ_cycle 只有 ~160 K（提交 ≈ 375 K + 增长，压缩后 ≈ 200 K），原生是
450 K，所以压缩频率是原生的三倍；一半的计算白做在从未到达 apply 线的会话上。锚在阈值的 25 K 提前量以
原生频率压缩、全额接管、零白做；周期成本约为 lead-50k 的三分之一、默认的 3%，其裁剪后的摘要器输入在
摘要器一项上仍比原生前台压缩便宜（−1.0 M），只是被多出的未缓存重建（+1.3 M）抵消。比例
家族里抬高 `applyRatio` 有帮助（0.72–0.85 → ~1.8× 原生）但追不上提前量家族：apply 线封顶了提交点，而
窗口增长持续抬高压缩后体积。标签仍是 **directional-candidate**：10 次穿越低于 n ≥ 20 门槛，且语料里没有
快增速会话——30 K/min 时 25 K 提前量短于 p50 摘要耗时，每次穿越都要走 wait-for-ready 腿（几十秒阻塞），
而 `lead-adaptive` 不会；这个取舍本语料测不到。压缩后体积用的是估算器（约为现场实测 125 K 的 1.5×），
对所有候选的压缩次数同向放大。

Review `REVIEW-2026-12-06-smart-compaction-phase2.md`（已修）：原生基线的摘要器输入补上自测的裁剪比例
（原先没有，使 lead-25k 看起来比原生便宜）；速率感知提前量钳到可行下界（突发增速曾把触发点推成负数、
伪造 94% 白做）；Track A 的自适应触发消费调用方的 p90 延迟；`aggregate` 对 native-equivalent 切点重复计数。

测试：`test/lib/compaction-replay.test.ts`（「phase 2 economics」：去重、阈值优先级、动态重切、Track B
频率、会话分类、lead-adaptive）+ 阶段 1 用例；`extensions/compaction/tests/metrics.test.ts` 钉住新增的
`computeMsSamples` 导出（`{ inputTokens, elapsedMs }`，无标识符）。INV-7：三个模块都扫描标识符；报告只含
计数、分位与 token 求和。

**宿主设置读取（2026-12-08，W-PR1.2 / W-PR2.4）。** `nativeCompactionEnabled` 与 `thresholdOf` 改走 `host-settings.ts#hostSettingsManager`：按 `(cwd, agentDir)` 缓存宿主 `SettingsManager`，指纹是两个 settings.json 的 mtime:size（单次查询 114 → 6.9 µs；文件改动下一次调用即生效）。`regenerateNow` 在等待摘要器之后复核 `runtime.state.generation`，若期间发生 `session-reset` 则以 `generation-stale` 兜底穿透，不再套用为上一代计算的摘要。
