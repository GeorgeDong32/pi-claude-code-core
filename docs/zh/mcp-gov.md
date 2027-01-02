# mcp-gov — MCP 治理

> 中文版。English: [../en/mcp-gov.md](../en/mcp-gov.md)

**目录**:`extensions/modes/families/mcp/` —— `extensions/modes/families/` 下三个内建规则族之一(P4-MC;2026-12-09 迁入)

## 做什么

三项职责,在 `index.ts` 装配:

1. **规则族**(`family.ts`):把 MCP 规则族注册进 modes 引擎——匹配
   `mcp_*` 形态工具(native / 代理 / knownServers 上的直连)并求值
   `mcp(server)` / `mcp(server, tool)` 规则。此处的 `canonicalizeMcpTool`
   是「是否为 MCP 形态工具」的**唯一权威**——web-gov 复用它。
2. **Broker 镜像**(`broker.ts`):从 pi-mcp-adapter 的探测端口镜像审批事件。
   adapter 不在 → idle、零副作用。镜像为同步纯函数,canonicalId 取自
   server/tool(不依赖 callId),对同步/异步两种 adapter 语义都免疫。
3. **`/core` 面板**(`panel.ts`):从总线快照渲染 core 状态(modes/effort/
   goal/review/memory/economy),规则经 `lib/rule-text.ts` 展示。

## 关键表面

- **命令**:`/core` 面板。
- **env**:`PI_CORE_MCP_DIRECT_SERVERS` —— 允许认领裸工具名的 server id
  逗号列表(如 `exa`);native `mcp__…` 命名始终可用。
- **env(测试接缝)**:`PI_B4_TEST_HOME` —— 覆盖 `/core exposure` 写入用的
  home 目录(仅测试)。
- **规则裁决(S5,2027-01-02 修订 / DEVIATIONS #175)**:任意命中的 `deny` 永远胜出;无 deny 时按特异度——精确 tool(`mcp_exa_search`、`mcp__exa__search`)> 整服(`mcp_exa_*`、`mcp__exa__*`、`mcp_exa`、`mcp__exa`)> 裸 `mcp_*`——同特异度 `ask` 压 `allow`。因此 `deny mcp_*` + `allow mcp_exa_search` 判 deny,`ask mcp_*` + `allow mcp_exa_search` 判 allow。
- **规则形态**:Claude Code 的 `mcp__<server>__<tool>` / `mcp__<server>__*` / `mcp__<server>` 与历史 `mcp_<server>_<tool>` / `mcp_<server>_*` / `mcp_<server>` 等价(CC 形态显式携带 server 边界;tool 段本身可含 `__`)。**server 边界**:canonical id `mcp_<server>_<tool>` 本身说不清带下划线的 server 名在哪结束,所以 `canonicalizeMcpShape` 对每个由 pi 原生 `mcp__<server>__<tool>` 名或 `PI_CORE_MCP_DIRECT_SERVERS` 直连名派生的 id 记住 server(`lib/mcp-shape.ts`,有界 Map),并用该边界解读 legacy 规则——`allow mcp_foo_*` 不会越权匹配 server `foo_bar` 的工具,`mcp_foo_bar_*` 才会。未经 canonicalize 见过的 legacy id 仍按首个 `_` 切分(已知局限)。裸 `WebFetch` 规则没有家族认领(A-R13)。

## 不变量与坑

- web-gov 装配在 mcp-gov **之前**,URL 类调用先命中域名规则(P4-WB-01)
  —— 保持 `extensions/index.ts` 中的顺序。
- 镜像必须保持为输入的纯函数;防重入,并在 `session_shutdown` 清理
  (C4 修复)。
- 直连命名按 server 经 env 显式开启;不要在代码里放宽。

## 测试

`extensions/modes/families/p4-families.test.ts` 覆盖两个规则族行为;broker 语义另在
`test/contracts/`(宿主语义)钉住,真机验证归 P4-REL(OPEN-QUESTIONS #6)。
