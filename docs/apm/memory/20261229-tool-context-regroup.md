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

后续同族归位：`manager/tool/core/tool.manager.ts`（`ToolSchema` / `Tool` / `RegisteredTool` 三个类型 + `SKILL_TOOL_NAME` 常量）同样全是模型层内容，改名搬到 `internal/domain/model/tool/tool.ts`，14 个文件的引用改成别名路径；只跑了核心包类型检查。

测试：负责人说之后一起处理，这次没有修也没有跑完。`test/tool` + `test/mcp` 一次跑挂住不出结果，已停掉。直接构造旧平铺 ctx 的测试文件都要改成新形态，这是下一步。

user:
`readonly signal?: AbortSignal;` 不能让所有工具返回 inFlight 吗？由调用方决定是否中断，而不是通过传信号。先做，测试最后搞。

assistant:
仓库已有同款：`api/common/cancel/in-flight-request.ts` 的 `InFlightRequest<T>`（result + abort），模型请求、MCP 刷新都这么写；agent-runner 本来就用 `scope.onCancel(() => inFlight.abort())` 管模型请求。工具这环照此改：

- 契约：`Tool.run(input, ctx): InFlightRequest<Result<Output, AppError>>`。`ToolRunScope` 去掉 `signal`，只剩 `session` / `policy` 两份纯数据。
- helper（同文件新增两个裸函数，keep-bare）：`completedRequest(result)` 包不需要取消的工作；`abortableRequest((signal) => work)` 给只认 AbortSignal 的工作装外壳——调用方 `abort()` 即按下 signal，被按过则落 `Cancelled("user-stop")`，起工前被按则工作不跑；work 抛错让 result reject，由调用方归一。
- 十个工具：执行体提成本文件内函数 `executeX`，`run` 只负责包句柄。curl / website / task / MCP 用 `abortableRequest`，其余六个文件工具和 skill 用 `completedRequest`。`task` 的子回合 signal 改取句柄给的 signal，`BuiltinToolSubagentContext.parentSignal` 删除；`fetchFn` 保留在 `CurlToolContext`（测试钩子，第二刀再处理）。MCP 包装拆成 `createMcpCallDeps(entry)` + `runMcpTool(args)`。
- 运行器：`call()` / `runParallel()` 都返回 `InFlightRequest`；并发批的 `abort()` 按下所有已起调用、未起的不起并收成取消；先交句柄再起工（`Promise.resolve().then` 起步），调用方拿到句柄前按下也能拦在副作用之前。
- 桥只此一处：agent-runner `scope.onCancel(() => batch.abort())`。

行为变化：取消后现在等工具真的停下才落定（原来是赛跑立即返回）；MCP / curl / website 的在途请求会被真的打断。
验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS；helper 五条冒烟（完成 / 中途取消 / 起工前取消 / 可取消工作正常完成 / 抛错 reject）通过。测试按要求没改没跑。

user:
inflight 做不到立刻停止吗？abort 是假的吗？还有「给一段只认 AbortSignal 的工作装上在途请求外壳」？你就不能给每个工具做个适配吗？非得做封装？

assistant:
`abortableRequest` 外壳删了（负责人不要通用封装）。会取消的四个工具（curl / website / task / MCP）各自在 `run` 里建 `AbortController`，返回自己的在途请求：`{ result: 执行体(input, ctx, controller.signal).then(完成), abort: () => controller.abort() }`。`abort()` 是真的按下信号，fetch / MCP 调用带着它立刻停下并抛错，运行器收成 TOOL_CANCELLED；落定时机取决于工具自己停得多快，不需要取消的七个工具仍用 `completedRequest`。`completedRequest` 保留（运行器的早退返回也在用）。
`ctx.policy` 是运行器两道闸的数据：`toolNames` 本回合可用工具名（不在名单报 TOOL_NOT_FOUND）、`allowedPaths` 路径白名单（越界报 TOOL_FORBIDDEN）。

user:
allowedPaths 不是只有 vfs 才用吗？为什么不是 VfsToolContext 专用的？toolNames，一个 call 方法为什么要关注这个？这是使用方的职责吧？改。

assistant:
`ToolRunScope.policy` 整个删掉，只剩 `session`。
- `allowedPaths` 进 `VfsToolContext`（`ToolRunScope & { allowedPaths? }`），文件工具本来就在各自 `run` 里用 `VfsPathScopePolicy.check` 自己查（10 处，`ctx.policy.allowedPaths` → `ctx.allowedPaths`）。运行器那句通用 `ToolPathPolicy.check` 删了（同一件事查两次，还会白扫 curl / task 的入参）。
- 它原来还罩着 task 的 `fileAttachment`，所以 `TaskToolContext` 改为 `VfsToolContext & {...}`，task 在物化附件前按读口径自己查一遍（否则删掉运行器那道闸后子代理附件可以越界）。
- `toolNames` 不再进上下文：agent-runner 本来就持有本 run 的工具名单（`options.toolNames`），现在在派发循环里对模型给的名字校验，名单外直接记 `TOOL_NOT_FOUND` 的 outcome，不进 `ToolRunner`。运行器只留「不在册 → TOOL_NOT_FOUND」。
- 服务层 `assembleToolContext` 的 `toolNames` 参数删除；agent-runner 装配工作区展示改读 `toolCtx.allowedPaths`。
- `component/tool/tool-path-policy.ts` 生产已无消费者（只剩两个测试文件引用），按「测试最后一起处理」暂留。
验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS。

user:
`completedRequest` 能改成 object namespace 风格吗？`validateJsonSchema` 应该是 component 而不是 common 的吧？而且也应该是 object namespace。

assistant:
- `in-flight-request.ts`：类型 `InFlightRequest<T>` 之外新增同名常量 `export const InFlightRequest = { completed(...) }`（与 AbortError / RequestAbort 同款），裸函数 `completedRequest` 删除；六个源码文件的调用改成 `InFlightRequest.completed(...)`。
- 校验器搬到 `internal/domain/component/tool/json-schema-validator.ts`，写成 `export const JsonSchemaValidator = { validate }`；单测跟着搬到 `test/tool/json-schema-validator.test.ts`（路径与调用名机械替换，用例没跑以外的改动）。
- `JsonSchemaIssue` 没跟着搬：它是 `TOOL_INVALID_ARGUMENT` 载荷的类型，`api/common/errors/app-error.ts` 要引用它，而声明面不能反向依赖 internal。所以类型归声明面的 model：`api/model/tool/json-schema-issue.ts`（负责人指出纯类型该放 model）。
- 验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS，校验器单测通过。

user：
用循环代替递归更好吧？现在看起来很怪，而且 `const issues` 在函数内部被更改而不是作为输出；循环迭代的话整个 check 都能内联到 validate？

assistant：
校验器改成显式待办栈的单循环，整个折叠进 `JsonSchemaValidator.validate`：`validate` 开头建 `issues`，循环只做「取栈顶帧 → 处理 → 把新帧压回去」，`issues` 不再作为参数传给任何函数。
帧有两种：`check`（按一份 schema 查一个值，问题记进帧自己的 `issues`）和 `combine`（anyOf / oneOf / allOf 的分支计数，带着 index / passing / sink 进度，每派一个分支就把自己重新入栈等结果）。
子项逆序入栈以保持生成顺序；`fail` 闭包保留。7 条单测全绿，9 个 workspace 类型检查通过，风格门禁 PASS（之前三个 INLINE_CANDIDATE 和一个 CHAINED_TERNARY 随内联消失）。
