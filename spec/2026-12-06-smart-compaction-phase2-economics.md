# Smart Compaction 阶段 2：带成本刻度的比例寻优回测规格与实施计划

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 状态 | **W2-1…W2-3 已实施（2026-12-06）**；W2-4 的 Air 语料已不存在。三处有意偏离见 DEVIATIONS #135，结果见 docs/zh/compaction.md「阶段 2：经济学回放」 |
| 前置基线 | Phase 1 保真度修复 `04b8207d`；权限/Web 复审修复 `0f6fd197` + `505792cf` |
| 目标仓 | `pi-claude-code-core`（仅回测工具链与测试，不改 `extensions/compaction/` 生产代码与默认值） |
| 宿主 | `@earendil-works/pi-coding-agent` 1.8.0 |
| 参考 | [`2026-11-08-smart-compaction-takeover.md`](2026-11-08-smart-compaction-takeover.md)、[`2026-12-06-smart-compaction-phase2-economics-brief.md`](2026-12-06-smart-compaction-phase2-economics-brief.md)、`docs/zh/compaction.md`、`scripts/cache-backtest.mjs`、`scripts/compaction-metrics.mjs` |

---

## 1. 目标、核心结构性洞察与非目标

### 1.1 目标

构建一把**确定性、可复算、带成本刻度**的离线回测尺子（扩展 `scripts/compaction-replay.mjs`），在双机去重后的真实会话语料上回答简报 §2 的 5 个问题（Q1–Q5）：

1. 在 `(precomputeRatio, applyRatio, targetPostRatio)` 网格以及 `fixed-lead` / `rate-adaptive` 方案上，输出「节省的用户可见阻塞占比」vs「额外压缩次数 / 未缓存 prefill token / 摘要器输入 token / 折算美元」的**帕累托前沿**。
2. 精确定位现默认点 `(0.60, 0.75, 0.45)` 在前沿上的位置；若被支配，给出最近的非支配候选及其确切代价与置信边界（允许结论为「样本不足以推翻默认，暂不改」）。
3. 量化「75 K `compute → apply` 增长」与白做/兜底之间的权衡曲线，并用实测 `computeMs` 分布验证线性延迟模型的结论稳定性。

### 1.2 核心结构性洞察（为什么不能只调低 `applyRatio`）

现场实测显示控制器提交后体积 p50 = `125 K`（静态 15 K + 摘要 4 K + 切点尾部 28 K + **`compute → apply` 增长 75 K**），而原生压缩后为 `48.5 K`。定义单次压缩周期的**净容量（吸收的新增上下文）**：

$$\Delta_{\text{cycle}} = T_{\text{apply}} - T_{\text{post}}$$

- **原生阈值压缩**（`T_n = 500 K`）：`500 K - 48.5 K ≈ 451.5 K/次`。
- **现默认控制器**（`0.60 / 0.75`）：`375 K - 125 K = 250 K/次`——净容量只有原生的 **55%**，长会话压缩频率近乎翻倍，每次额外压缩都会打穿一次前缀缓存。
- **单向调低 `applyRatio`（如 `0.75 → 0.68`）的陷阱**：虽然 `compute → apply` 增长从 `75 K` 降到 `40 K`（`T_post` 降 35 K），但 `T_apply` 也同步降了 `35 K`，导致 $\Delta_{\text{cycle}} = T_{\text{apply}} - T_{\text{post}}$ **几乎不变**，压缩次数与缓存失效成本并未改善。
- **真正可能改善帕累托前沿的方向**：**同步收窄 `applyRatio - precomputeRatio` 窗口并整体上移 `applyRatio`**（例如 `(0.68, 0.80)`、`(0.72, 0.82)`，或锚定在 `applyRatio = 0.80–0.85` 附近的 `fixed-lead` / `rate-adaptive`）——既把 `compute → apply` 增长压回 `35–50 K`，又把 `T_apply` 抬到 `400–425 K`，使 $\Delta_{\text{cycle}}$ 从 `250 K` 提升到 `310–340 K`（+25%–36%），同时降低压缩次数、缓存失效与摘要器开销。

因此，本规格将网格扫描范围**显式扩展至 `applyRatio ∈ [0.65, 0.85]`**（而非仅向下试探 `0.67–0.70`）。

### 1.3 非目标

- **不修改** `extensions/compaction/` 下的任何生产逻辑或 `DEFAULT_COMPACTION_CORE_SETTINGS`（O2 默认值变更须在双机报告评审后由用户单独拍板）。
- 不做真机 A/B、不调用在线 LLM、不做摘要语义质量（G4）评估。
- 阶段 3 的独立可视化/美化报告 UI 不混入本阶段必做范围（仅在 CLI 输出结构化 JSON 与精简终端/Markdown 汇总表）。

---

## 2. 仿真引擎保真度升级（消除阶段 1 残留伪影）

阶段 1（`04b8207d`）已修复 5 类核心缺陷，但在引入成本刻度前，必须先修补以下 **2 处直接扭曲 `postCompactionTokens` 与 `compactionCountRatio` 的仿真缺陷**：

### 2.1 `propose` 时刻动态重切 `keptMessages`（还原 75 K 增长）

- **现状缺陷**（`scripts/compaction-replay.mjs:290-308`）：`snapshot.keptMessages` 与 `snapshot.projectionMessages` 在 `start-computing` 时刻被冻结；到了 `propose` 时刻（晚 75 K tokens）仍拿旧的 `keptMessages` 调 `estimatePost`，导致 75 K 增长被错误挤进 `overhead` 并被 `0.3 * contextWindow` 上限截断，既低估 `postCompactionTokens`，又虚高 V8b 通过率。
- **修复方案**：
  - `snapshot` 仅记录 `cut.firstKeptEntryId`、`startedAt`、`readyAt`、`tokensAtSnapshot`、`inputTokens`。
  - 在 `propose`（及 `fallbackSupply`/`fallbackWait` 供稿）时刻 `turn.t`，调用 `cutView(session, turn.t, 1)` 重新取截至 `turn.t` 的真实消息序列，从 `firstKeptEntryId` 切片至 `turn.t` 作为 `keptMessages`，与生产 `extensions/compaction/index.ts:313-336` 完全对齐。
  - 若 `firstKeptEntryId` 在当前视图中找不到（跨压缩失效），按生产 V3 规则丢弃快照并记 `discard("v3-cut-invalid")`。

### 2.2 双时钟解耦：Crossing-Aligned vs Continuous Trajectory

- **现状缺陷**（简报 §3.4）：`fixed-ratio` 的 0.17 白做率中包含「提交后原始轨迹未真正收缩，导致在同一原生穿越前再次越过 `precomputeRatio` 触发第二次计算」的合成伪影；同时单靠在原生穿越点强行 reset，无法真实计算更早 `applyRatio` 引发的 `compactionCountRatio > 1`。
- **修复方案**：同一会话在一次模拟中并行维护两条互不污染的轨道（共享同一套 `extractSession` 与模型窗口表）：
  1. **轨道 A — Crossing-Aligned（接管与阻塞口径，用于 M1 / M1b / M6b / 兜底分解）**：
     - 沿真实历史时间轴运行，在每次原生阈值穿越点结算 `precommitted / fallbackSupply / fallbackWait / nativeFull` 并重置状态。
     - 修正提交后的 `reduction`：`reduction = Math.max(0, effectiveTokens - estimate.total)`（而非 `snapshot.tokensAtSnapshot - estimate.total`），且若本轮穿越已 `precommitted`，标记 `crossingHandled = true` 直到该原生穿越点到达（彻底消除“同一次穿越重复预压”的伪影）。
  2. **轨道 B — Continuous Synthetic Trajectory（频率、缓存与总成本口径，用于 `compactionCountRatio` / `extraUncachedPrefillTokens` / `summarizerInputTokens` / `postCompactionTokens`）**：
     - 从历史非压缩轮次提取每轮净增量 $\delta_i = \max(0, \text{tokens}_i - \text{tokens}_{i-1})$（遇到历史原生压缩导致的负跳变时，置 $\delta_i = 0$，保留原始时间戳间隔 $\Delta t_i$）。
     - 从 `simTokens = turns[0].tokens` 起步，逐轮累加 $\delta_i$：
       - **基线（Native）**：每当 `simTokens >= T_n(t)`，触发 1 次原生压缩，`simTokens` 落回 `nativePostTokens`（取该会话或语料实测原生压缩后中位数，默认 `keepRecentTokens + summaryEst + overhead`）。
       - **候选方案**：按真实 `evaluate()` 状态机推进；`propose` 通过 V8b 提交时，`simTokens` 落回 `estimate.total`（真实包含 `compute → apply` 增长）；若未能在 `T_n(t)` 前提交，走 `fallbackSupply` / `fallbackWait` / `nativeFull` 并在 `T_n(t)` 落盘。
     - 轨道 B 允许一个长会话自然跑出 2 次、3 次甚至 4 次压缩，从而无偏测出 `compactionCountRatio` 与累计成本。

---

## 3. 指标与成本模型定义（对应简报 §5，全部可复算）

所有指标均严格遵守 **INV-7**（仅输出语料级聚合计数、分位数与比率，绝不输出路径、session id 或消息文本）。

| 指标字段 | 精确定义与复算公式 | 口径来源 |
|---|---|---|
| `m1_thresholdPrecommitRate` | 轨道 A：`precommitted / crossings` | 沿用 W2 |
| `m1b_takeoverRate` | 轨道 A：`(precommitted + fallbackSupply + fallbackWait) / crossings` | 沿用 Phase 1 |
| `m6b_savedBlockingShare` | 轨道 A：`savedBlockingMs / blockingMsTotal`（剔除 `> 600s` 异常间隔） | 沿用 Phase 1 |
| `compactionCountRatio` | 轨道 B：`schemeCompactionsTotal / nativeCompactionsTotal`（仅统计至少发生 1 次原生压缩的会话） | 新增（Q1） |
| `postCompactionTokens` | 轨道 B 每次方案提交时的 `estimate.total` 的 `{ p50, p90, mean }`，并附带 `computeToApplyGrowthTokens` `{ p50, p90 }` | 新增（Q3） |
| `summarizerInputTokens` | 轨道 B：`validSummarizerInputTokens + wastedSummarizerInputTokens`；其中每次摘要输入取**真实压缩区 token** `max(0, tokensAtCompute - tailTokensAtCompute)`（不再硬编码 `0.4 * tokens`） | 升级（Q1） |
| `extraUncachedPrefillTokens` | 轨道 B：$\sum_{c \in \text{scheme}} \text{rebuildPrefill}(c) - \sum_{c \in \text{native}} \text{rebuildPrefill}(c)$，详细口径见 §4.2 | 新增（Q1） |
| `totalExtraTokenCost` | **主成本轴（Token 等价）**：`extraUncachedPrefillTokens + summarizerInputTokens_extra`（其中 `summarizerInputTokens_extra = scheme.summarizerInputTokens - native.summarizerInputTokens`，含白做） | 新增（Q1/Q2） |
| `estimatedUsdDelta` | **敏感性辅轴（$）**：仅对带 `usage.cost` 单价的会话，按 `(extraUncachedPrefillTokens * (p_in - p_cacheRead)) + (summarizerInputTokens_extra * p_summary_in)` 折算；无单价会话单独标 `unpricedSessions` 不强行估算 | 新增（Q1/§7.1） |
| `m10_wastedComputeRate` | 轨道 B：`computesWasted / computesStarted`（去除轨道 A 重复计算伪影后的真实白做率） | 修正 |
| `m10_wastedInputTokens` | 轨道 B：`wastedSummarizerInputTokens` | 修正 |

### 帕累托前沿定义

- 候选集合：所有通过 POL-09 可行性检查（`infeasibleSessions` 单独标出，不进前沿）的网格点 + `fixed-lead-*` + `rate-adaptive` 变体。
- 二维目标空间（**越左上越优**）：
  - **X 轴（越小越好）**：`totalExtraTokenCost`（单位：tokens；主轴），附带 `estimatedUsdDelta` 视图。
  - **Y 轴（越大越好）**：`m6b_savedBlockingShare`（范围 `[0, 1]`）。
- **支配规则**：点 $A$ 支配点 $B$，当且仅当 $X_A \le X_B$ 且 $Y_A \ge Y_B$，且至少一项严格成立。
- **护栏标注**：前沿上单独标记满足「无感体验护栏」（`m1b_takeoverRate >= 0.95` 且 `m6b_savedBlockingShare >= 0.90`）的点集；现默认点 `(0.60, 0.75, 0.45)` 强制标注其 `onFrontier: boolean` 及最近支配点 `dominatedBy`。

---

## 4. 开放问题逐条裁决（回应简报 §7.1–§7.8）

### §7.1 目标函数权重（阻塞 ms / token / $）

- **裁决**：**不构造人为加权标量总分**，采用**带硬护栏的二维帕累托排序**：
  1. 硬护栏过滤：`m1b_takeoverRate >= 0.95` 且 `m6b_savedBlockingShare >= 0.90`（保住已达成的「无感」基线）。
  2. 在满足护栏的集合内，按 **主序 = `totalExtraTokenCost`（tokens）升序** 排名，次序按 `m6b_savedBlockingShare` 降序。
  3. **`$` 仅作为敏感性列**：从会话 `usage.cost` 反推有效单价（`p_in = cost.input / input`、`p_cr = cost.cacheRead / cacheRead`），同时输出 3 档缓存折扣敏感性（`cacheDiscount ∈ {0.5x, 0.8x, 0.9x}`），避免因 CPA 代理或不同 provider 调价导致推荐值翻转。
- **理由**：用户时间价值（$/min）是主观偏好，写死权重会把偏好藏进代码；护栏 + 帕累托前沿把权衡显性交还给用户。

### §7.2 缓存 miss 的「额外」口径

- **裁决**：**与 `scripts/cache-backtest.mjs` 对齐**，采用「压缩重建首请求增量」模型：
  - 每次压缩落盘后，下一次 provider 请求前缀必然失效（对应 `cache-backtest.mjs` 中 `<compaction>` 引起的 miss），其未缓存重建量等于该次压缩后的上下文体积 `postTokens`（实测验证：在原会话中，原生压缩后首请求的 `input` 近似等于 `postTokens`；可从语料原生压缩后首请求测出平均 `cacheMissFraction = input / (input + cacheRead)`，通常接近 `0.85–1.0`，默认取语料实测中位数或 `1.0` 并在报告中显式打印）。
  - 因此单次压缩的未缓存 prefill 代价为 `postTokens * cacheMissFraction`；方案相对原生的额外缓存惩罚为：
    $$\text{extraUncachedPrefillTokens} = \sum_{c \in \text{scheme}} T_{\text{post}}(c) \cdot \alpha_{\text{miss}} - \sum_{c \in \text{native}} T_{\text{post}}(c) \cdot \alpha_{\text{miss}}$$
  - **关键优势**：这一公式**同时捕捉了两个效应**——① 更早 apply 导致压缩次数增多（求和项变多），② 75 K `compute → apply` 增长导致单次 `postTokens` 偏大（每一项的底数变大，125 K vs 48.5 K）。无需另造复杂的中途前缀命中估算。

### §7.3 实测延迟分布（`--latency-profile`）与 31 样本不确定性

- **裁决**：
  - 支持 `--latency-profile <metrics.json>`（直接消费 `scripts/compaction-metrics.mjs` 产出的 JSON 或扩展其输出附带 `computeMsSamples` / `{ inputTokens, elapsedMs }` 聚合分桶，严格不含 session id/路径）。
  - **建模方式**（31 样本量下不做高自由度分桶，避免过拟合）：
    1. **主模拟（p50 稳健点）**：用实测 `computeMs` 的 `p50`（当前本机 107 s）作为常数延迟，或在有 `(tokens, elapsedMs)` 对时做简单 OLS 截距+斜率拟合（下界钳制 `>= 15 s`）。
    2. **敏感性压力测试（p90 悲观带）**：自动加跑一组 `latency = p90`（当前 163 s）与 `latency = max`（257 s）的敏感性评估（对应简报 Q5），在输出中给每个方案挂 `sensitivity: { p50, p90, linear }`。
  - **测试策略**：保留 `summaryLatencyMs()` 线性函数作为无 `--latency-profile` 时的确定性默认退化；在 `test/lib/compaction-replay.test.ts` 中将旧线性用例升级为同时钉住「默认线性退化 + `--latency-profile` 覆盖生效 + 延迟增大时 M1 单调不增」。

### §7.4 75 K 增长建模与网格扫描范围

- **裁决**：
  - `propose` 动态重切 `keptMessages`（§2.1）已天然还原 `compute → apply` 增长。
  - `--sweep` 默认网格（先经 `validateRatioGroup` + `jointFeasibility` 过滤不可行组合）：
    - `precomputeRatio`: `[0.50, 0.55, 0.60, 0.65, 0.68, 0.70, 0.72, 0.75]`
    - `applyRatio`: `[0.65, 0.68, 0.70, 0.72, 0.75, 0.78, 0.80, 0.82, 0.85]`（约束 `applyRatio - precomputeRatio >= 0.05`）
    - `targetPostRatio`: 主网格固定 `0.45`，另对前沿 Top-5 点做 `targetPostRatio ∈ {0.35, 0.40, 0.45, 0.50}` 敏感性扫描（检查是否因收紧 `targetPostRatio` 触发 POL-09 不可行或 V8b 丢弃）。
  - 额外必跑对照组：`fixed-lead-{25k, 40k, 50k, 75k}`（分别搭配 `applyRatio ∈ {0.75, 0.80, 0.85}`）与 `rate-adaptive`（见 §7.5）。

### §7.5 自适应触发的安全约束

- **裁决**：`rate-adaptive` 触发阈值必须同时受 **POL-09 可行性下界** 与 **最坏延迟+突发余量上界** 双重钳制：
  $$\text{leadTokens} = \max\Big(\text{burstFloor},\; \frac{\text{ratePerMin}}{60\,000} \cdot (\text{latencyP90} \cdot k_{\text{safety}}) + \text{burstFloor}\Big)$$
  $$\text{triggerTokens} = \text{clamp}\big(T_{\text{apply}} - \text{leadTokens},\; r_{\min} \cdot T_n,\; T_{\text{apply}} - \text{burstFloor}\big)$$
  - 参数取值与依据：
    - `latencyP90`：来自 `--latency-profile`（默认 163 s，无 profile 时退化为 `summaryLatencyMs * 1.5`）。
    - `k_safety = 1.25`（已用 p90 而非 p50，无需再叠加过大系数导致过早触发）。
    - `burstFloor = 15_000` tokens（本机 M9 实测 p99 回合增量 = `6,456`，`>15K` 仅占 `0.18%`，15 K 可覆盖 99.8% 单轮突发且不随增速漂移）。
    - `r_min`：由 POL-09 反解出的最小可行 `precomputeRatio`（保证 `tailMax >= keepRecentTokens`）。
  - 这样在 7 K/min 慢/中速会话下，`leadTokens ≈ 7K × (163/60 × 1.25) + 15K ≈ 39 K`（远小于当前的 75 K）；在 30 K/min 极快会话下，`leadTokens ≈ 117 K` 自动提早启动，兼顾防兜底与控体积。

### §7.6 按模型窗口表与 `T_n(t)` 推断优先级

- **裁决**：引入 `--model-windows <json>`（可选，默认尝试只读加载 `coreAgentDir()/settings.json` 的 `compaction.modelOverrides` 与 `models.json`；测试中可显式传文件或 `--no-host-config` 保持完全隔离）。按轮次解析 `T_n(t)` 的严格优先级：
  1. **CLI 显式 `--tn <N>`**：最高优先（便于单模型隔离实验）。
  2. **同会话 `cc-core-compaction-metrics` 实测 `tn`**（按时间戳取最近一条）：宿主的真实有效阈值，零推断误差。
  3. **模型窗口表**：跟踪 `model_change` 与 `assistant` 消息的 `provider/model`，查 `contextWindow - effectiveReserveTokens`（含 `modelOverrides`，默认 `reserveTokens = 16_384`）。
  4. **退化兜底**：沿用 Phase 1 的原生 `tokensBefore` 上簇中位数（`native-upper-cluster`）。
- **1M 窗口静默过滤**：若会话全程解析出的 `T_n(t) >= 900_000` 且发生 0 次原生压缩，计入 `corpus.sessionsExcludedLargeWindowNoCrossing`，不拉偏分母。
- **冲突处理**：当实测 metrics `tn` 与窗口表不一致时，**以实测 metrics `tn` 为准**（反映当时真实生效的 `settings.json`），并递增 `corpus.thresholdSourceCounts.metrics`。

### §7.7 两机语料合并与内置去重

- **裁决**：在 `scripts/compaction-replay.mjs` 中**默认开启去重**（`--no-dedup` 可关闭，兼容单机调试），完全固化 `docs/zh/compaction.md` 既有口径：
  1. **内容完全一致**：按文件字节 SHA-256 折叠，只保留 1 份，计入 `dedup.exactDuplicatesCollapsed`。
  2. **同 `sessionId` 前缀关系**：提取 JSONL 首行 header 的 `sessionId`（无 header 则仅参与步骤 1）。若同 `sessionId` 有多个文件，按行数/字节序检查是否为严格逐行前缀（允许末尾 1 行 torn line 忽略）；若是前缀关系，**取最长文件**，计入 `dedup.prefixSnapshotsCollapsed`。
  3. **同 `sessionId` 互非前缀（分叉日志）**：**全部隔离排除**（不任意择优，不重复计数），计入 `dedup.forkedSessionsExcluded`。
- 输出 `corpus.dedup` 聚合统计，严格不输出任何文件名或 `sessionId`（满足 INV-7）。

### §7.8 小样本不确定性与统计护栏

- **裁决**：
  - 当前本机仅 12 次原生穿越（双机合并预计 ~35–55 次）。脚本对所有比率型核心指标（`m1`、`m1b`、`m10`）自动附带 **95% Wilson 置信区间**（`{ value, ci95: [lo, hi], n }`）。
  - **推荐门槛（防小样本噪音误调默认）**：报告生成推荐结论时，必须执行以下硬判据：
    - 若候选点相对现默认点在 `m6b_savedBlockingShare` 的差异 `< 0.03` 且 `totalExtraTokenCost` 节省 `< 15%`，或有效穿越数 `n < 20`，**结论必须标为「方向性候选，样本不足以推翻默认」**。
    - 特别注明：`rate-adaptive` 若仅在少数高速/临界会话上触发差异（如 3/12 次穿越），必须拆出「穿越样本数 `n`」与「差异会话数 `k`」，禁止单凭百分比宣称支配。

---

## 5. CLI 接口与输出规范

### 5.1 Phase 2 必做 CLI 扩展（向后兼容既有参数）

```sh
pnpm exec tsx scripts/compaction-replay.mjs <corpus-dir|file>... \
  [--json] \
  [--sweep] \
  [--latency-profile <metrics.json>] \
  [--model-windows <windows.json>] \
  [--no-dedup] \
  [--no-host-config] \
  [--tn <tokens>] [--keep-recent <tokens>] [--window <tokens>] \
  [--self-check]
```

- **默认（不带 `--json`）**：输出精简可读的终端汇总表（语料去重摘要 + 方案对比表 + 帕累托前沿表 + 现默认点位置与不确定性注记），修复当前 `--json` 与默认分支输出完全相同的历史遗留。
- **`--json`**：保持纯 JSON 输出，新增字段全为**增量扩展**（不破坏 Phase 1 既有顶层键 `corpus / m6_nativeBlockingMs / m8_estimateDeviation / m9 / schemes`），新增：
  - `corpus.dedup`、`corpus.thresholdSourceCounts`、`corpus.sessionsExcludedLargeWindowNoCrossing`
  - `schemes.<name>.economics`（`compactionCountRatio`、`postCompactionTokens`、`computeToApplyGrowthTokens`、`summarizerInputTokens`、`extraUncachedPrefillTokens`、`totalExtraTokenCost`、`estimatedUsdDelta`、`cacheMissFractionUsed`）
  - `schemes.<name>.ci95`（`m1`、`m1b`、`m10` 的 Wilson 95% 区间）
  - `schemes.<name>.sensitivity`（`p50 / p90 / linear` 延迟敏感性）
  - `--sweep` 时额外输出 `sweep: { gridCount, feasibleCount, frontier: [...], defaultPoint: { ..., onFrontier, dominatedBy }, recommendation }`。

### 5.2 与阶段 3 的边界切分

- **阶段 2（本规格）**：回测计算核心、成本模型、去重、窗口表、`--latency-profile`、`--sweep` JSON 与精简终端表格、双机语料复跑决策报告。
- **阶段 3（后续可选，不阻塞本阶段）**：交互式 HTML/SVG 帕累托图导出、跨时间段趋势对比、以及用户拍板 O2 后的生产默认值变更与真机 A/B。

---

## 6. 实施计划与派工拆分

本阶段全部改动收敛在脚本、测试与文档，建议按 **4 个顺序/半并行工作包** 推进（每个工作包先红后绿）：

| 工作包 | 范围与文件所有权 | 核心改动 | 依赖 |
|---|---|---|---|
| **W2-1 语料与阈值底座** | `scripts/compaction-replay.mjs`（语料/解析段）、`test/lib/compaction-replay.test.ts` | ① 内置三步去重（SHA-256 / 前缀 / 分叉隔离）与 `--no-dedup`；② `model_change` + metrics `tn` + `--model-windows` 按轮重建 `T_n(t)` 与 1M 无穿越过滤 | 无 |
| **W2-2 仿真双轨与延迟注入** | `scripts/compaction-replay.mjs`（`simulateSession` + 延迟段）、`scripts/compaction-metrics.mjs`（可选导出聚合延迟样本）、`test/lib/compaction-replay.test.ts` | ① `propose` 动态重切 `keptMessages` 还原 75 K 增长；② 轨道 A（消除重复预压伪影）与轨道 B（Continuous Trajectory）解耦；③ `--latency-profile` + `p50/p90` 敏感性；④ `rate-adaptive` 接入 `latencyP90` + `burstFloor` 安全约束 | W2-1 |
| **W2-3 成本模型与帕累托网格** | `scripts/compaction-replay.mjs`（聚合/CLI/输出段）、`test/lib/compaction-replay.test.ts` | ① 落齐 §3 全部经济学指标 + 真实压缩区 `summarizerInputTokens` + Wilson 95% CI；② 实现 `--sweep` 网格（含 `applyRatio` 上探至 `0.85`）、帕累托支配判定、默认点定位；③ 默认可读汇总表输出 | W2-2 |
| **W2-4 双机复跑与决策报告** | `docs/zh/compaction.md`、`docs/en/compaction.md`、`PROGRESS.md`、离线报告（只含聚合数据，不入原始日志） | ① 在本机 + Air 双机语料上跑 `--sweep --latency-profile`；② 产出 Q1–Q5 完整对比表、帕累托前沿与推荐值（含不确定性说明）；③ 同步双语文档与 `PROGRESS.md` | W2-3 |

> 注：`scripts/compaction-metrics.mjs` 若扩展导出 `computeMs` 分桶/回归参数供 `--latency-profile` 消费，须保持现有 JSON 字段完全兼容且严格满足 INV-7。

---

## 7. 验收矩阵与门禁

### 7.1 自动化测试验收（`test/lib/compaction-replay.test.ts`，先红后绿）

| 用例 ID | 场景与断言 |
|---|---|
| **R2-01 去重** | 构造「完全重复 + 同 `sessionId` 前缀 + 同 `sessionId` 分叉」4 个临时 JSONL，验证输出 `exactDuplicatesCollapsed=1`、`prefixSnapshotsCollapsed=1`、`forkedSessionsExcluded=1`、有效会话数正确，且 `--no-dedup` 关闭去重 |
| **R2-02 窗口表 `T_n(t)`** | 同一会话中段经 `model_change` 从 200 K 切至 1 M，验证各轮采用对应 `T_n(t)`；含 metrics `tn` 时优先采用实测 `tn`；全程 1 M 且 0 压缩被归入 `sessionsExcludedLargeWindowNoCrossing` |
| **R2-03 动态重切还原增长** | 构造 `compute` 后增长 60 K 的合成轨迹，验证 `propose` 时 `postCompactionTokens` 包含该 60 K 增长，且当 `post > precomputeRatio * T_n` 时准确触发 V8b 丢弃 |
| **R2-04 消除重复预压伪影** | 轨道 A 在单次穿越提前提交后，验证同一穿越窗口内不会重复触发二次 `computesStarted` 与虚假 `computesWasted` |
| **R2-05 连续轨道频率与成本** | 长合成会话（总增量 900 K、`T_n = 500 K`）上验证 `applyRatio = 0.65` 的 `compactionCountRatio` 严格高于 `applyRatio = 0.85`，且 `extraUncachedPrefillTokens` 与 `totalExtraTokenCost` 可按 §3 公式逐项复算 |
| **R2-06 延迟分布注入** | 传入 `--latency-profile`（`p50=120s, p90=200s`），验证延迟覆盖生效、线性模型用例已替换而非删除，且 `p90` 下的 `m1` ≤ `p50` 下的 `m1` |
| **R2-07 帕累托前沿与默认点定位** | `--sweep --json` 输出包含 `frontier` 与 `defaultPoint`；前沿中任意两点互不支配；所有被支配点均能指出其 `dominatedBy`；不合法/POL-09 不可行点不进入前沿 |
| **R2-08 INV-7 隐私红线** | 源码正则钉 + 运行期输出扫描：对包含特征文件名/sessionId/消息正文的临时语料跑 `--sweep --json` 与默认表格输出，断言 stdout 中零出现路径、sessionId 与正文子串 |

### 7.2 交付与门禁验收（对应简报 §8）

1. **三道门禁全绿**：`pnpm run check`、`pnpm run test`、`pnpm run contracts` 全部 exit 0；`tsx scripts/compaction-replay.mjs --self-check` 返回 PASS。
2. **决策可复核**：现默认点 `(0.60, 0.75, 0.45)` 在帕累托前沿图表中明确标出；任何推荐候选都能直接指回 Q1 表的具体行、各项代价与 95% Wilson CI。
3. **生产零变更**：`jj diff extensions/compaction/` 为空。

---

## 8. 风险、已知局限与回滚

| 风险 / 局限 | 缓解措施 |
|---|---|
| **连续轨道 B 的非平稳假设**：提前压缩会改变真实对话后续的上下文长度与模型行为（反事实不可观测），轨道 B 只能假设每轮净增量 $\delta_i$ 不变 | 在报告中显式声明「轨道 B 衡量一阶压缩频率与缓存重建成本，不建模摘要质量对后续回合长度的二阶反事实影响」 |
| **M8 视图完整度限制**（简报 §3.2）：历史 JSONL 缺 thinking 块与部分 custom entry | M8 不参与成本计算与前沿排序，报告中注明仅作视图完整度参考 |
| **31 条实测延迟与 ~40 次穿越的小样本方差** | 通过 `p50 / p90 / linear` 三组敏感性 + Wilson 95% CI + §7.8 推荐门槛兜底，避免过拟合噪声 |
| **回滚** | 本阶段不触碰生产代码与默认配置，零线上风险；若回测脚本改动需回退，直接 `jj revert` 对应提交即可 |
