# 设计方案：Adaptive Smart Compaction —— 三层混合动态压缩控制架构

| 项 | 值 |
|---|---|
| 日期 | 2026-12-26 |
| 状态 | **设计方案（Proposal / RFC）** |
| 目标仓 | `pi-claude-code-core`（`extensions/compaction/` + `scripts/compaction-replay*.mjs`） |
| 宿主机线 | `@earendil-works/pi-coding-agent` 1.10.0 / `@earendil-works/pi-agent-core` 1.10.0 |
| 前置基线 | [`spec/2026-11-08-smart-compaction-takeover.md`](2026-11-08-smart-compaction-takeover.md)、[`spec/2026-12-06-smart-compaction-phase2-economics.md`](2026-12-06-smart-compaction-phase2-economics.md)、[`REVIEW-2026-12-06-smart-compaction-phase2.md`](../REVIEW-2026-12-06-smart-compaction-phase2.md) |

---

## 0. 一页结论

**核心判断**：Smart Compaction 的控制参数可以也应该从「全局静态比例（`0.60 / 0.75 / 0.45`）」升级为**基于本机数据的动态/半动态控制**，但**必须拆成「在线自适应」与「离线回放推荐」两层解耦**，绝不能把所有系数都做成运行期静默自动漂移。

**对「模型很快 → 可以晚一点压缩」的精确界定**：
- **成立的部分（后台预压提前量 `leadTokens`）**：摘要模型越快，`computeMs p90` 越短，后台预压确实可以大幅推迟启动，直接砍掉阶段 2 回测中暴露的 `compute → apply` 期间 **75 K 无效增长**（占压缩后体积的 60%）与 **32% 白做率**。
- **不成立的部分（无限推迟真正提交点 `applyTokens`）**：模型推理速度与 **Context Rot（上下文腐化）正交**；同时延后可能触发长上下文阶梯涨价（如 Haiku 5.5 >100K 跳 5×）或单次大工具输出溢出悬崖。反过来，压得太早又会打穿热前缀缓存（读取 `0.025×–0.1×` vs 重写 `1.25×–2.0×`）并加剧「负向约束侵蚀」。

**目标架构（三层混合控制）**：
1. **Layer 1（在线自动，按模型）**：用本机累积的 `summaryModel` 延迟分位 `computeMs p90` 与截尾 EWMA 增速动态计算 `leadTokens`，反推 `precomputeTokens`。
2. **Layer 2（在线弹性，按任务与缓存）**：把单点 `applyRatio` 扩展为弹性提交窗 `[applySoft, applyHard]`，在区间内优先等待既有 `SignalWeights` 高价值自然边界，或在 Prompt Cache TTL 刚过期时顺风车提交，并加入 3-in-3 防震荡熔断器。
3. **Layer 3（离线回放 + 人确认，参考 Magpie）**：将现有 `scripts/compaction-replay-economics.mjs` 升级为 `/smart-compact tune`，引入 Magpie 的 `Rework` 返工模型、防震荡下界、3% 滞回保守择优，并新增 Coding Agent 专属的「压缩后重复 `Read` 率」代理指标，输出帕累托前沿供用户确认写入 `modelProfiles.<model>`。

---

## 1. 背景与外部证据

### 1.1 现网问题（本仓已核实数据）
- 现默认静态比例：`precomputeRatio = 0.60`、`applyRatio = 0.75`、`targetPostRatio = 0.45`。
- 运行期实测（`scripts/compaction-metrics.mjs`，31 次预压 / 21 次早提交）：
  - `observedEarlyTakeoverRate = 1.0`（阈值兜底 0 次，「无感」已达成）。
  - `computeMs` p50 `107 s` / p90 `163 s` / max `257 s`；不同摘要模型之间延迟差异极大，但固定比例无法随模型速度自动收放。
  - **压缩后体积 p50 = `125 K`**，其中 `compute → apply` 期间的增长高达 **`75 K`（60%）**，直接源于 `0.75 - 0.60 = 0.15 × 500K` 的固定宽距。
  - **白做率 `32%`（9/28）**：预压过早启动导致快照在 apply 前失效或被 V8b 拒绝。

### 1.2 速度、缓存与上下文腐化的三角权衡
- **上下文腐化与推理速度无关**：
  - [Chroma Research — Context Rot](https://www.trychroma.com/research/context-rot)（18 模型）：输入越长性能持续下降，干扰项叠加会显著加速退化，思考模式能抬高基线但不能消除衰减。
  - [Du et al., EMNLP 2025（arXiv:2510.05381）](https://arxiv.org/abs/2510.05381)：即便 100% 保证检索命中，仅拉长上下文长度就会使准确率下降 **13.9%–85%**。
  - [NoLiMa（Adobe Research, ICML 2025）](https://github.com/adobe-research/NoLiMa)：去除字面词汇重叠后，10/12 个宣称 ≥128K 的模型在 **32K** 时跌破短上下文基线 50%。
- **压缩本身的隐性代价（不能无限早压）**：
  - **前缀缓存经济学**：[Anthropic Prompt Caching](https://platform.claude.com/docs/en/build-with-claude/prompt-caching) 5m TTL 写入 `1.25×`、1h TTL 写入 `2.0×`，而命中读取低至 `0.025×–0.1×`（OpenAI GPT-5.x/6.1 缓存读折扣达 `90%–95%`）。热缓存期间每轮维持成本极低；过早压缩会打穿前缀缓存并触发高价摘要输出（Anthropic 输出为输入 `5×`）。但一旦对话停顿超过 TTL，下一轮必然要付重写费，此时压缩的额外缓存惩罚接近于零。
  - **约束侵蚀**：[SWE-chat 实证（arXiv:2610.31778）](https://arxiv.org/html/2610.31778) 发现压缩丢失负向约束（"不要做什么"）的概率是功能需求的 **6 倍**。
  - **返工成本**：[Factory.ai 上下文压缩评测](https://factory.com/news/evaluating-compression)（36,611 条真实编码会话消息）表明，**压缩比是错误的优化目标，正确目标是「单任务总 Token」**——多保留 ~0.7% 结构化产物信息即可避免昂贵的重复读文件。
- **在线全自动调参的典型失效模式**：
  1. 本机缺少真值质量标签（无法直接观测隐性约束丢失）。
  2. 压缩震荡死循环：如 [Claude Code #85489](https://github.com/anthropics/claude-code/issues/85489) 记录的「3 轮内连压 3 次」，根因其实是常驻 `CLAUDE.md` / rules 挤压可用净空，而非工具输出。
  3. 单次大工具输出溢出悬崖（如 30,000 行日志瞬间打穿薄缓冲）。
  4. 任务阶段切换导致冷启动/过拟合（探索期与精修期增速、记忆敏感度完全不同）。

---

## 2. 参考架构：`yetone/magpie` 的上下文压缩窗口推荐

[`yetone/magpie`](https://github.com/yetone/magpie) 的 **「为你调优 / Tuned for you」**（[`internal/tune/tune.go`](https://github.com/yetone/magpie/blob/main/internal/tune/tune.go)、[`internal/gui/tune.go`](https://github.com/yetone/magpie/blob/main/internal/gui/tune.go)）采用**本机历史会话逐调用离线重放**，而非静态查表或外部 benchmark：

| 机制维度 | Magpie 实现细节 | 对本仓的借鉴与取舍 |
| --- | --- | --- |
| 数据门槛 | `Calls >= 50` 才出建议；记录了压缩耗时且 `>= 3` 次（`minTimed = 3`）才启用耗时约束 | **直接借鉴**：单模型 `≥ 50` 调用 & `≥ 5` 次真实压缩周期才输出推荐 |
| 习惯提取 | 中位数 `Peak`、`After`、`Growth`、`base`，以及 **`Rework`**（压缩后 10 轮内超出 `10 × median_growth` 的额外增量，`< 5` 次压缩保底 `10K`） | **借鉴并增强**：保留 `Rework`，额外叠加本仓可直接统计的「压缩后 10 轮内重复 `Read` 同一文件率」 |
| 成本公式 | $\text{compactCost} = \text{ctx}\cdot w_{\text{Read}} + \text{summary}\cdot w_{\text{Out}} + (\text{summary}+\text{rework})\cdot w_{\text{Write}}$；按实际路由单价覆盖默认权重，1h 写占比 >50% 自动切 `Write1h` | **与阶段 2 对齐**：并入 `scripts/compaction-replay-economics.mjs`，统一乘 `prepTrimFactor` |
| 防震荡下界 | $\text{floor} = \max\big(o.\text{Min},\ \text{roundUp}(\text{after} + \max(\text{after}/2,\ 20\cdot\text{Growth}) + o.\text{Reserve},\ o.\text{Step})\big)$ | **直接借鉴**：作为 Layer 3 候选网格硬下界，与 POL-09 `jointFeasibility` 双重约束 |
| 保守择优 + 滞回 | 无耗时数据时在最低成本 **1%** 内选最大窗口；有耗时数据时先过滤 `Compacts <= now.Compacts`，在最低成本 **3%** 内选最少压缩/最大窗口；仅当省 **≥ 3%** 才建议切换 | **直接借鉴**：避免为微弱省钱反复抖动配置 |
| 已知局限 | [Issue #1854](https://github.com/yetone/magpie/issues/1854)：纯省 Token 会激进压低阈值且不测记忆保持率；后续改名「最省 Token」+ 免责声明，并在 [Issue #1860](https://github.com/yetone/magpie/issues/1860) 开放整条曲线供手动选点 | **关键警示**：Layer 3 定位为「成本与返工辅助决策」，不静默覆盖用户配置，展示完整前沿表 |

---

## 3. 目标方案：三层混合动态控制架构

### 3.1 Layer 1 —— 按模型维度的在线提前量控制器（Online Per-Model Lead Controller）

**目标**：用动态 `leadTokens` 替代固定 `precomputeRatio`，让快模型晚启动预压、慢模型自动留足提前量，在保持 `observedEarlyTakeoverRate ≈ 1.0` 的前提下压缩 `compute → apply` 增长与白做率。

#### 控制公式
$$\text{leadTokens} = \text{clamp}\Big(\hat{r}_{\text{ewma}} \cdot \hat{L}_{p90}(\text{summaryModel}) \cdot \alpha_{\text{safety}} + B_{\text{burst}},\ L_{\min},\ L_{\max}\Big)$$

$$\text{precomputeTokens} = \max\Big(r_{\min}^{\text{POL-09}} \cdot T_n,\ \text{applySoftTokens} - \text{leadTokens}\Big)$$

#### 参数与估计算法
1. **摘要耗时分位 $\hat{L}_{p90}(\text{summaryModel})$**：
   - 持久化存储于 `~/.pi/agent/compaction-telemetry.json`，按 `summaryModel`（若未单独配置则按主模型 `provider/model`）分别维护最近 `N = 30` 次成功 `compute-start → compute-ready` 的 `elapsedMs` 环形缓冲。
   - **冷启动贝叶斯收缩**（`k = 5`）：
     $$\hat{L}_{p90} = \frac{n \cdot L_{p90}^{\text{obs}} + k \cdot L_{\text{prior}}}{n + k}$$
     先验 $L_{\text{prior}}$ 默认 `90_000 ms`（可在 `modelProfiles` 按模型覆盖，例如 Flash/Haiku 族 `25_000 ms`，慢速/深度思考模型 `150_000 ms`）。
2. **当前会话截尾增速 $\hat{r}_{\text{ewma}}$（tokens/ms）**：
   - 吸取 Phase 2 Review P1-2 中原始 10 轮速率被单次大输出拉爆的教训：每轮有效增量先做上限截断 $\Delta_{\text{clamped}} = \min(\max(0, \Delta_{\text{tokens}}),\ \Delta_{\max})$（默认 $\Delta_{\max} = 40\text{K}$），再以时间间隔 $\Delta t$（剔除 `> idleGapMs` 的空闲间隔）更新 EWMA（$\beta = 0.25$）。
   - 冷启动默认速率：`7_000 tokens / 60_000 ms`（约 `0.117 tok/ms`）。
3. **安全系数与钳制边界**：
   - $\alpha_{\text{safety}} = 1.3$（覆盖长尾抖动）
   - $B_{\text{burst}} = 15\text{K}$（吸收单轮中等工具输出）
   - $L_{\min} = 15\text{K}$，$L_{\max} = \min(0.25 \cdot T_n,\ 120\text{K})$
   - 必须通过 `policy.ts#jointFeasibility`（POL-09）校验；若动态值导致 `infeasible`，回退到静态比率并记录指标。

#### 典型数值对比（`T_n = 500 K`、`applySoft = 440 K`、增速 `7 K/min`）
| 摘要模型速度 | $\hat{L}_{p90}$ | 动态 `leadTokens` | 预压启动点 `precomputeTokens` | 对比现默认 `300 K` 缩减的无效增长窗口 |
| --- | --- | --- | --- | --- |
| 快模型（Flash / Haiku 级） | `20 s` | `~18 K` | `422 K`（84.4%） | `75 K → ~18 K`（−76%） |
| 中速模型 | `60 s` | `~24 K` | `416 K`（83.2%） | `75 K → ~24 K`（−68%） |
| 慢模型（现测 GLM-5.4） | `163 s` | `~40 K` | `400 K`（80.0%） | `75 K → ~40 K`（−47%） |

---

### 3.2 Layer 2 —— 任务阶段与缓存感知的弹性提交窗 `[applySoft, applyHard]`

**目标**：避免在代码精修/调试闭环正中硬切上下文，同时利用 Prompt Cache 过期窗口实现「零额外缓存惩罚」提交。

#### 触发规则
将单点 `applyRatio` 扩展为区间 `[applySoftRatio, applyHardRatio]`（满足 `targetPostRatio < precomputeRatio < applySoftRatio <= applyHardRatio < 1`，向后兼容：未配置 `applySoftRatio` 时退化为 `applySoftRatio = applyHardRatio = applyRatio`）：

1. **`P < applySoftRatio`**：不提交（仅按 Layer 1 准备后台快照）。
2. **`applySoftRatio <= P < applyHardRatio`（弹性择机期）**：
   - **优先提交条件（满足任一即提交）**：
     - **缓存已冷顺风车**：距离上一条 assistant 响应已超过当前 provider 的缓存 TTL（默认 Anthropic `5m` / `1h` 按实际 `cacheWrite` 推断，OpenAI `10m`，未知则不触发），此时下一轮本就必付全量前缀重写费，顺手提交几乎零额外缓存损耗。
     - **高价值自然边界**：复用 `extensions/compaction/settings.ts` 既有的 `SignalWeights`，当本轮边界分 `boundaryScore >= applyBoundaryThreshold`（默认 `55`，对应 `runClosed=100`、`goalStep=90`、`user=80`、`gitCommit=60`、`verified=55`）时提交。
   - **抑制条件（暂缓提交，等待自然边界或到达 `applyHardRatio`）**：
     - 处于连续 `toolTurn` 调试闭环（如 `edit → bash(fail) → edit` 尚未 `verified`）且缓存仍热。
3. **`P >= applyHardRatio`**：无条件提交（硬兜底，防止大输出直接撞穿窗口引发同步阻塞或溢出）。

#### 防震荡熔断器（3-in-3 Circuit Breaker）
- 借鉴 Claude Code `v2.1.220+` 实践：若连续 `3` 次提交之间每次间隔的对话轮数均 `<= 3` 轮，判定为 **compaction thrashing**（常见根因是常驻系统提示/`CLAUDE.md`/rules 占比过高或超大常驻上下文无法被压缩）。
- 触发后：状态机转入 `degraded`（本会话暂停自动提前提交，交还宿主原生兜底），并在 UI 给出明确诊断提示，而非继续死循环重压。

---

### 3.3 Layer 3 —— Magpie 风格离线回放调优器（`/smart-compact tune`）

**目标**：用本机累积的真实会话 JSONL 定期离线校准每个模型的 `applySoftRatio / applyHardRatio / T_n / cacheTTL`，**只给证据与建议，由用户显式确认落盘**。

#### 必须先修的阶段 2 回放缺陷（见 `REVIEW-2026-12-06-smart-compaction-phase2.md`）
1. **P1-1**：`scripts/compaction-replay-economics.mjs` 中 `simulateNativeFrequency` 补乘 `prepTrimFactor`，消除控制器侧与原生基线的不对称折让。
2. **P1-2**：`scripts/compaction-replay-core.mjs` 中 `adaptive-tn` 补齐 POL-09 下界钳制，消除突发速率负阈值导致的 94% 虚假白做。
3. **P2-1**：Track A `simulateSession` 优先消费 `options.latencyP90Ms`，避免敏感性测试被二次放大。
4. **P2-2**：`aggregate()` 去重 `cutsNativeEquivalent` 的重复声明与双重累加。

#### 新增建模项与择优逻辑
1. **数据门槛**：按模型聚合，单模型至少 `>= 50` 次调用且 `>= 5` 次真实压缩周期才输出推荐；否则返回「样本不足（当前 N/50）」并保持默认。
2. **双质量代理指标**：
   - **`reworkTokens`（沿用 Magpie）**：压缩后 10 轮内超出 `10 × median_growth` 的额外输入增量（`< 5` 次压缩时保底 `10K`）。
   - **`postCompactRereadRate`（Coding Agent 专属）**：统计压缩后 10 轮内 `Read` 工具重新读取「压缩前 20 轮内已读过且未被编辑的文件路径」的比例；若某激进候选点使 `postCompactRereadRate` 显著上升（如相对当前配置 `+15%` 以上），在前沿表标黄警示。
3. **候选下界与保守择优（沿用 Magpie）**：
   - 候选下界同时满足 Magpie `floor` 与 POL-09 `jointFeasibility`。
   - 有实测 `computeMs` 时，先过滤 `compacts <= current.compacts`；在最低加权总成本 **3%** 容差内，选**压缩次数最少、窗口最大**的点。
   - **3% 滞回门槛**：仅当加权成本净省 `>= 3%`（或阻塞时间显著下降且成本不增）时才给出变更建议。
4. **输出与落盘**：
   - CLI / 斜杠命令 `/smart-compact tune [--model <id>] [--apply]`：默认只读展示帕累托表（含当前点、最省 Token 点、保守推荐点及免责说明「基于成本/延迟/重读代理估计，不直接度量长上下文推理退化」）；带 `--apply` 或交互确认后写入 `~/.pi/agent/core-compaction.json` 的 `modelProfiles`。
   - 严格遵守 **INV-7**：回放与调优输出仅含聚合统计，不泄露会话正文、文件路径或 session ID。

---

## 4. 配置与遥测数据 Schema（草案）

### 4.1 `~/.pi/agent/core-compaction.json`（用户配置，向后兼容）
```json
{
  "mode": "on",
  "precomputeRatio": 0.60,
  "applyRatio": 0.75,
  "applySoftRatio": 0.78,
  "applyHardRatio": 0.90,
  "targetPostRatio": 0.45,
  "adaptiveLead": {
    "enabled": false,
    "safetyFactor": 1.3,
    "burstFloorTokens": 15000,
    "minLeadTokens": 15000,
    "maxLeadRatio": 0.25,
    "maxTurnDeltaClamp": 40000,
    "ewmaAlpha": 0.25,
    "minSamples": 5,
    "priorLatencyMs": 90000
  },
  "applyWindow": {
    "enabled": false,
    "boundaryScoreThreshold": 55,
    "rideCacheExpiry": true,
    "thrashMaxTurns": 3,
    "thrashStreakLimit": 3
  },
  "modelProfiles": {
    "cpa/glm-5.4": {
      "applySoftRatio": 0.86,
      "applyHardRatio": 0.92,
      "priorLatencyMs": 150000
    }
  }
}
```
> 兼容约束：`validateRatioGroup` 升级为检查 `targetPostRatio < precomputeRatio < applySoftRatio <= applyHardRatio < 1`；当 `adaptiveLead.enabled = false` 且 `applyWindow.enabled = false` 时，行为与现网 100% 一致。

### 4.2 `~/.pi/agent/compaction-telemetry.json`（运行期本地遥测，原子写）
```json
{
  "version": 1,
  "models": {
    "cpa/glm-5.3-flash": {
      "computeMsRing": [18200, 21500, 19400],
      "p50Ms": 19400,
      "p90Ms": 21500,
      "samples": 3,
      "updatedAt": "2026-12-26T01:00:00Z"
    }
  }
}
```
- 仅记录聚合耗时数组与时间戳，不存任何 prompt/路径/session 内容（满足 INV-7）。
- 写入采用 `tmp + rename` 原子替换，损坏或缺失时静默退化到先验，不阻塞主会话。

---

## 5. 分阶段实施路线与文件所有权

### Phase A：离线回放修复 + `/smart-compact tune`（零生产运行期风险）
- **改动范围**：
  - `scripts/compaction-replay-core.mjs`、`scripts/compaction-replay-economics.mjs`、`scripts/compaction-replay.mjs`
  - `test/lib/compaction-replay.test.ts`
  - 新增 `/smart-compact tune` 子命令入口（只读聚合 + 可选写 `modelProfiles`）
- **交付物**：修完 Phase 2 Review 4 处缺陷；补齐 `reworkTokens`、`postCompactRereadRate`、Magpie `floor` 与 3% 滞回；在两台机器真实语料上产出按模型的校准表。

### Phase B：Layer 1 在线提前量自适应（核心收益）
- **改动范围**：
  - `extensions/compaction/telemetry.ts`（新建：按模型环形缓冲、贝叶斯收缩 `p90`、原子持久化）
  - `extensions/compaction/policy.ts`（新增 `computeDynamicPrecomputeTokens`，严格走 POL-09 下界校验）
  - `extensions/compaction/settings.ts`（新增 `adaptiveLead` 与 `modelProfiles` 解析与校验，默认 `enabled: false` 先灰度）
  - `extensions/compaction/index.ts`（采集截尾 EWMA 增速、完成后写入 `computeMs`）
  - `extensions/compaction/tests/` + `test/contracts/` 回归与契约用例

### Phase C：Layer 2 弹性提交窗 + 缓存顺风车 + 熔断器（体验上限）
- **改动范围**：
  - `extensions/compaction/policy.ts`（`[applySoftRatio, applyHardRatio]` 判定 + 3-in-3 熔断状态）
  - `extensions/compaction/index.ts`（传入边界信号分与上次请求间隔 / provider TTL 推断）
  - `extensions/compaction/tests/` 边界抑制、缓存过期顺风车与 3-in-3 熔断单测

---

## 6. 验收标准与反转条件（Revisit Triggers）

### 验收标准
1. **门禁全绿**：`node scripts/check.mjs`、`vitest`、`node:test`、`contracts` 全部通过；INV-7 源码钉保持有效。
2. **向后兼容**：默认关闭开关时，所有现有压缩契约用例与回放结果零漂移。
3. **可测收益（Phase B 真机 1 周对照）**：
   - `observedEarlyTakeoverRate >= 0.95`（不回退到频繁同步兜底）。
   - 压缩后 `compute → apply` 增长较现默认 `75 K` 显著下降（快模型下降 ≥ 50%，慢模型下降 ≥ 30%）。
   - 白做率较现默认 `32%` 下降。

### 决策反转 / 止损条件
- **何时不做 Layer 1**：若 Phase A 离线回放表明，在你们日常模型集合上，静态按模型高比例（如 `modelProfiles` 里直接配 `0.88 / 0.92`）与动态 `leadTokens` 在帕累托前沿上的差距 `< 3%`，或者日常摘要模型高度固定、延迟方差极小，则**直接停在 Phase A（静态 `modelProfiles` + `/smart-compact tune`）**，不引入运行期动态状态机。
- **何时关闭 Layer 2 边界抑制**：若灰度期出现因等待自然边界导致的 `fallback` 兜底率上升（`> 5%`）或重复 `Read` 率不降反升，则收窄 `[applySoft, applyHard]` 窗口或仅保留「缓存过期顺风车 + 3-in-3 熔断器」。
