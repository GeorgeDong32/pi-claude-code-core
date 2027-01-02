# notes —— core 保留的唯一记忆能力

2026-11-28 起 `memory` 模块(自动提取、recall 选择器、整合、队列/drain、lookup/search 工具、统计)整体下线。所有 agent 共享的记忆系统是全局 AGENTS.md 下的 Obsidian vault(「Agent Notes」);捕获靠 AGENTS.md 纪律加 core 之外的夜间 dream agent。core 只做一件事:会话开始把笔记目录的索引注入 system prompt,让模型不用被提醒就知道有什么;读笔记和其他 agent 一样用 `rg` / `read`。

## 注入什么

`before_agent_start`(user 与 custom-message run 一视同仁)追加一块到 `systemPrompt`:

```
# Project notes

Directory: <dir> — read a note with rg/read when a row is relevant.

## Pinned memories (always active)

### <name>

<body>

- <slug> — <description>
…
… +N more
```

- 置顶笔记在前:frontmatter 里 `pinned: true`,来源包括笔记目录和全局置顶目录。上限:5 个文件、总计 2,000 字节、正文 ≤ 1,200 字符;被丢弃的置顶笔记用注释说明。已渲染的置顶笔记不再重复成行。
- 行由每个 `*.md` 的 frontmatter(`name`、`description`)生成,按 slug 排序,受 `MEMORY_INDEX_MAX`(25,000,`lib/context-budget.ts`)字节上限约束;截断时末尾补一行 `… +N more`。没有 frontmatter 的笔记退化为第一个标题,否则 `(no description)`;描述超过 80 字符带 `⚠`。`MEMORY.md` 与 `index.md` 是导航不是笔记。不拒绝、不改写任何文件。
- 每个会话只构建一次,只在 Pi 的 `session_start` / `session_tree` / `session_compact` 事件时重建,所以 system prompt 会话中途不动(KV 缓存)。2027-01-02 起(Batch B5)失效只由这些事件驱动:`before_agent_start` 不再为了数压缩次数而做全量会话投影(旧键本来就只有 0/1);笔记文件变化在下一次重建时由目录指纹感知。读取出错时没有块、只警告一次,绝不打断回合。

## 目录解析

1. `~/.pi/agent/core-economy.json` → `notesIndex: { enabled?: boolean, vaultDir?: string, dir?: string }`(`enabled: false` 关闭模块;路径为绝对路径,`~` 会展开,空白视为未设)
2. 解析顺序:设了 `dir` 就用它(显式覆盖),否则读 vault 里该项目的**所有机器**目录 `<vaultDir>/<机器>-<项目>/`——本机目录排第一,其余按名字排序。项目名取 **git 根** 的 basename,仓库子目录或 worktree 里开的会话看到仓库的那份;home 目录本身对应 `global-agent-config` 项目。两台机器上同名的笔记以本机那份为准;头部列出实际读过的全部目录。pi 项目层(`~/.pi/agent/projects/<key>/memory`)已删除:不设 `vaultDir` 也不设 `dir` 就什么都不注入。
3. 目录不存在 → 没有块,也不警告。
4. 置顶笔记就是同目录里 frontmatter 带 `pinned: true` 的文件(原来的全局 `pinnedDir` 已删)。

vault 在每台机器上都是存储(`~/Documents/agent-notes`,经私有 GitHub 仓库同步;布局是按机器按项目的 `<LocalHostName>-<项目>/`)。core 不往笔记目录写任何文件:写入走普通权限路径(没有免审批例外,也没有 bash 保护)。

## 相关

## `session_recall`

`extensions/notes/session-recall.ts` —— `session_recall` 工具(codemode):对
`<agentDir>/sessions/<sanitize cwd>/*.jsonl` 里的用户/助手文本做 AND 匹配,可选
`since` / `until` / `limit`。从 `memory` 原样拆出,始终 fail-open(没有会话就返回「no sessions
found」)。渲染器:`recall-renderers.ts`。

## 相关

- `extensions/modes/protected-writes.ts` —— [C4] 自修改边界(write/edit 对 pi 自身治理文件的阻断 + sha256 基线告警),同样从 `memory` 拆出;见 [modes.md](modes.md)。
- 带 `pi-memory-recall`、`pi-memory-status`、`cc-core-memory-stats` 条目的旧会话文件仍能加载(`test/contracts/legacy-memory-entries.test.ts`)。

**缓存占用（2026-12-06）。** `loadNote` 只在笔记为 pinned 且不超过 `PINNED_BODY_MAX`（1 200 字符）时保留 `body`——`body` 的唯一读者是 pinned 区块；其余笔记只留 `title` / `description`、`body` 为空，大笔记库不再整库常驻内存。目录缓存（`scanNotesDirCached`）最多保留 4 个目录（`lib/bounded-map.ts#remember` 的 FIFO）。钉在 `test/lib/notes-dir-cache.test.ts`（MEM-04）。
