# Review Report: Smart Compaction Phase 2 Economics Replay (`77426a43`)

| 项 | 值 |
|---|---|
| 日期 | 2026-12-06 |
| 审查对象 | `77426a43` (`feat(compaction-replay): phase 2 — economics replay...`) |
| 门禁状态 | `node scripts/check.mjs` PASS；`test/lib/compaction-replay.test.ts` 20/20 PASS |
| 结论 | 架构拆分清晰、视图补全（thinking / toolResult / image）价值很高；发现 **2 处 P1 口径/逻辑 Bug**、**2 处 P2 实现缺陷**，以及 **O2 方案 (a) 的 2 处配置踩坑点**，需先修再存档本机基线数字 |

---

## 1. 代码缺陷清单（交 Coding Agent 修复）

### [P1-1] 原生基线 `simulateNativeFrequency` 漏乘 `prepTrimFactor`，导致「`lead-25k` 比原生便宜 −0.4M」的假象

- **位置**：`scripts/compaction-replay-economics.mjs:266`（对比 `startCompute` 第 284 行）与 `scripts/compaction-replay.mjs:184`
- **现状**：
  - 控制器侧（`startCompute:284`）：`const inputTokens = Math.max(0, tokens - tailTokens) * prepTrimFactor;`（实测 `prepTrimFactor ≈ 0.59`）。
  - 原生基线（`simulateNativeFrequency:266`）：`result.summarizerInput += Math.max(0, tn - (options.keepRecentTokens ?? 20_000));`（未乘 `prepTrimFactor`，等价于 `1.00`）。
- **影响**：原生压缩与控制器底层走同一套 `pi` 准备层裁剪逻辑，不对称口径白送了所有控制器候选约 **~210 K/次**（9 次原生合计 ~1.9 M tokens）的折让，直接造成 `lead-25k` 出现「压缩次数更多（10 vs 9）但总 token 反比原生少 0.4M」的反常结果。修正后 `lead-25k` 相对原生应约为 `+1.5 M`（依然显著优于默认 `+7.9 M`，但不再失真）。
- **修复建议**：
  - 给 `simulateNativeFrequency` 透传 `prepTrimFactor: simOptions.prepTrimFactor`（默认 `1`），第 266 行改为：
    ```js
    result.summarizerInput += Math.max(0, tn - (options.keepRecentTokens ?? 20_000)) * (options.prepTrimFactor ?? 1);
    ```
  - 回归测试：构造单次穿越会话，传入 `prepTrimFactor: 0.5`，断言 `simulateNativeFrequency` 的 `summarizerInput` 随 `prepTrimFactor` 同比例缩放，与 `startCompute` 同口径。

---

### [P1-2] `adaptive-tn`（`lead-adaptive`）缺少下界钳制，导致突发速率下负阈值误触发（94% 白做）

- **位置**：`scripts/compaction-replay-core.mjs:179-182`
- **现状**：
  ```js
  if (candidate.kind === "adaptive-tn") {
      const lead = Math.max(BURST_FLOOR_TOKENS, (context.ratePerMin / 60_000) * context.latencyP90Ms * ADAPTIVE_LATENCY_FACTOR + BURST_FLOOR_TOKENS);
      return tn - lead;
  }
  ```
- **根因**：`adaptive`（第 175 行）做了 `Math.max(rMin * tn, ...)` 下界保护，但 `adaptive-tn` 没有任何下界钳制。`ratePerMinute(recent)` 取最近 10 轮，只要会话初期出现 10–15 秒内密集工具调用（如 `ratePerMin = 180 K/min`），`lead` 会超过 `tn`、`tn - lead` 变负数，导致小会话开局即触发预压，制造了 94% 的虚假白做率。
- **修复建议**：
  - 给 `adaptive-tn` 补齐 POL-09 下界（或显式最大提前量上限，例如不低于 `Math.max(rMin * tn, ...)`）：
    ```js
    if (candidate.kind === "adaptive-tn") {
        const lead = Math.max(BURST_FLOOR_TOKENS, (context.ratePerMin / 60_000) * context.latencyP90Ms * ADAPTIVE_LATENCY_FACTOR + BURST_FLOOR_TOKENS);
        const rMin = context.minimalPrecomputeRatio ?? candidate.precomputeRatio;
        return Math.min(tn - BURST_FLOOR_TOKENS, Math.max(rMin * tn, tn - lead));
    }
    ```
  - 回归测试：在 `test/lib/compaction-replay.test.ts` 中对 `adaptive-tn` 喂极端高 `ratePerMin`（如 `500_000`），断言 `triggerLevel >= rMin * tn` 且永不为负。

---

### [P2-1] Track A `simulateSession` 忽略 `options.latencyP90Ms`，`p90` 敏感性测试被二次放大

- **位置**：`scripts/compaction-replay-core.mjs:334`
- **现状**：`const latencyP90Ms = latency(Math.max(0, effectiveTokens - keepRecentTokens)) * 1.5;` 完全忽略了调用方已传入的 `options.latencyP90Ms`。当 `summarizeSensitivity` 以 `mode = "p90"`（`163 s`）调用时，实际按 `163 s * 1.5 = 244.5 s` 计算触发点。
- **修复建议**：改为优先读取 `options.latencyP90Ms`：
  ```js
  const latencyP90Ms = options.latencyP90Ms ?? latency(Math.max(0, effectiveTokens - keepRecentTokens)) * 1.5;
  ```

---

### [P2-2] `aggregate()` 重复声明并双重累加 `cutsNativeEquivalent`

- **位置**：`scripts/compaction-replay-core.mjs:428, 437, 443, 455`
- **现状**：`totals` 对象里写了两次 `cutsNativeEquivalent: 0`，循环里执行了两次 `totals.cutsNativeEquivalent += r.cutsNativeEquivalent ?? 0;`，导致 `m3c_nativeEquivalentShare` 失真翻倍。
- **修复建议**：删去第 437 行与第 455 行重复项。

---

## 2. O2 决策与零代码现场试验避坑说明

赞成先走 **(a) 零代码现场试验** 收集 1 周 `compaction-metrics.mjs` 实测数据，再拍板是否开 **(b)** 生产改动，但原简报中的试验写法存在两处坑，**直接照改会静默失效**：

1. **配置文件路径**：Smart Compaction 配置位于 `~/.pi/agent/core-compaction.json`（见 `extensions/compaction/settings.ts:171`），**不是 `settings.json`**。
2. **比例组强校验**：`extensions/compaction/settings.ts:111` 强制 `targetPostRatio < precomputeRatio < applyRatio < 1`。单独设 `precomputeRatio: 0.95` 而 `applyRatio` 保持默认 `0.75`，会被 `validateRatioGroup` **整组静默回退到 `0.60 / 0.75 / 0.45`**。
3. **25 K 提前量余量偏薄**：在 `T_n = 500 K`、增速 `~7 K/min`、`computeMs p90 = 163 s` 下，仅摘要耗时本身就吃掉 `~19 K`，叠加 `>10 K` 单轮突发极易走 `wait-for-ready`。

### 推荐试验配置（`~/.pi/agent/core-compaction.json`）

以下两组均已核验通过 `validateRatioGroup` 与 POL-09 `jointFeasibility`，且同时兼容 `500 K` 与 `200 K` 窗口：

- **首选（稳健）**：`{ "precomputeRatio": 0.88, "applyRatio": 0.92 }`
  - `T_n = 500 K` 时：`440 K` 启动预压（`60 K` 提前量）、`460 K` 提交（`20 K` 增长窗口），预期 $\Delta_{\text{cycle}} \approx 380\text{K}$（较现默认 `~250 K` 提升 +52%）。
- **备选（激进）**：`{ "precomputeRatio": 0.90, "applyRatio": 0.94 }`
  - `T_n = 500 K` 时：`450 K` 启动（`50 K` 提前量）、`470 K` 提交（`20 K` 增长窗口）。

写入后用 `/smart-compact` 确认实际生效模式与参数、且控制台无 `ratio group invalid` 警告；跑 1 周后用 `scripts/compaction-metrics.mjs` 检查 `thresholdFallbacks`、白做率与 `estPostTokens`。若 `0.88 / 0.92` 表现稳定，后续可直接调整默认比例而无需新增 `leadTokens` 生产状态机。

---

## 3. Coding Agent 续修检查清单

1. 修复 P1-1（`simulateNativeFrequency` 乘 `prepTrimFactor`）、P1-2（`adaptive-tn` 下界钳制）、P2-1（Track A 消费 `options.latencyP90Ms`）、P2-2（`aggregate()` 去重 `cutsNativeEquivalent`）。
2. 在 `test/lib/compaction-replay.test.ts` 补齐上述 4 项回归用例（先红后绿）。
3. 重新跑本机语料 `--sweep --latency-profile --model-windows`，刷新 `docs/{zh,en}/compaction.md` 与 `PROGRESS.md` 中的校准表（特别核对修复后的 `lead-25k` 与 `lead-adaptive` 数字）。
4. 确认三道门禁（`pnpm run check` / `pnpm run test` / `pnpm run contracts`）全绿，且 `extensions/compaction/` 生产代码保持零改动。
