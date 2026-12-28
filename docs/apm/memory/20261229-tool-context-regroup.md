---
date: 2026-12-29
title: 工具上下文按组重划，静态服务改为工具自取登记表
keywords: BuiltinToolContext, ToolRunScope, AgentToolContext, 工具托管, assembleToolContext, subagentSession, fetchFn
abstract: 负责人拍板：工具是登记表托管的 manager，静态服务不进上下文；上下文不平铺，按「关心的事」分组；子代理闭包收进服务层单一装配方法
---

user:
`BuiltinToolContext` 需要这种逐字段注入吗？各种 tool 可以用 DI 的思路吗？命名上都是 manager 了。ctx 应该是按组分的，而不是平铺字段。注册的工具对象可以像真正的 manager 一样被托管吗？测试不用管，之后一起处理。

assistant:
三件事合成一个方案做了：

- 上下文分组。公共底座是 `ToolRunScope`（`session{projectId, sessionId}` / `signal` / `policy{allowedPaths, toolNames}`），各工具用泛型挂自己那片：`SkillToolContext`、`WebsiteToolContext`、`TaskToolContext`；agent 回合装配出的完整形态是 `AgentToolContext`。没有用联合类型，因为 ToolRunner 要通用地读 `policy`。类型文件原名 `manager/tool/core/builtin-tool-context.manager.ts`，负责人指出「全是类型不该住 manager」，已改名为 `internal/domain/model/tool/tool-context.ts`（与同目录 `file-tool-names.ts`、`tool-output-limits.ts` 同族），43 个文件的引用改成别名路径。
- 静态服务出上下文。vfs、fileCache、agentManager、messages、sessions、技能 service、网站 queryById/run 都不再注入，工具在 `run()` 里 `CoreContainer.get(...)` 自取；`ToolPathPolicy.check` 改成直接收 `allowedPaths`，鸭子读 ctx 的 `readAllowedPaths` 删除。
- 工具托管。登记表新增内部行 `fileTools` / `subagentTool` / `skillTool` / `curlTool` / `websiteTool` / `subagentSession`；`BuiltinTools` 从登记表取再去注册。建子会话 + 发 `EVENT_SUBAGENT_CHILD_SESSION_CREATED` 收进 `SubagentSession`。
- 子代理闭包去重。服务层新增私有方法 `assembleToolContext`，主 / 子两个装配点各传一份参数（根父会话、直接父会话、scope、depth、模型、缺模型文案），原来两段各约六十行的重复没了。闭包里只留捕获了父回合状态的：`isSessionRunActive`（abort 登记表是服务私有状态，不能进容器）、`parentSessionId`、`resolveChildModelId`、`runChildAgent`、`depth`、`parentSignal`、`callableAgents`。

验证：9 个 workspace 类型检查通过。`nm-style check --changed` 剩 4 条 DEAD 是误报（工具行经 `CoreContainer.get("字符串键")` 消费，检查器看不见）和 1 条 AMBIGUOUS（`runChildAgent` 闭包与服务私有方法同名，仅提示）。

测试：负责人说之后一起处理，这次没有修也没有跑完。`test/tool` + `test/mcp` 一次跑挂住不出结果，已停掉。直接构造旧平铺 ctx 的测试文件都要改成新形态，这是下一步。
