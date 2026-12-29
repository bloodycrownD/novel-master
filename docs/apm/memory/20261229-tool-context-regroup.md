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

## 第 12 轮：运行器三个小函数内联（2026-12-29）

**user：** `normalizeToolFailure` 按形状判 `name`/`code` 太绕，`isAppError` 直接返回、否则包一层就行；`isAbortError` / `failedOutcome` 能一行解决就内联，没必要抽出来。

**assistant：** 三个函数和 `TOOL_PASSTHROUGH_KEYS` 白名单全部内联删除。归一改成 `AppErrorOps.is(e) ? e : new AppError("TOOL_FAILED", …)`；「跨 duplicate module 实例 instanceof 会漏」的理由在同文件的 `failedOutcome` 里就没被当真（它用的就是 `instanceof`）。白名单去掉后，工具内部抛出的非 TOOL_* `AppError` 也原样透传，与 `Result.err` 返回通道口径一致（十个工具无一直接 throw AppError，实际影响为零）。AbortError 仍按形状判（没有可靠的共同基类），用提前返回写，避免连续三元。`tool-runner.test.ts` 当前 2 过 3 红，红的是在途请求改造带来的、留待测试统一处理。

## 第 13 轮：edit 并发锁从工具运行器收进 VFS（2026-12-29）

**user：** `runParallel` 里按路径串行化有必要吗？写操作只有 replace 和全文覆盖，顺序会影响结果吗？追问：edit 是读改写，事务和锁是干啥的；edit 的并发处理不该在 tool runner 做，应该用 select for update 行锁，或者 replace 一条 SQL 完成；认可「在 vfsManager.edit 里按路径加锁，不同文件互不影响」，并问要不要所有写操作都加锁。

**assistant：**
- 真正会丢数据的只有「同批里对同一文件多个 edit」：`vfsManager.edit` 是读全文 → 内存替换 → 整份写回，读在写事务之外，两边基于同一份原文写回，后写的盖掉先写的，且静默无报错。「写完又 edit」「同批写两次」是模型犯糊涂，串行化救不了。
- 行锁在这个栈里走不通：SQLite 没有 `SELECT … FOR UPDATE`；op-sqlite 驱动在已有事务时开的是 SAVEPOINT（嵌套）而不是排队，所以把 edit 包进事务也不会互斥。「replace 一条 SQL」也不现实：内容表按内容哈希寻址，哈希在 JS 里算，且 SQLite 的 `replace()` 只替换全部。
- 做法：`api/common/util/concurrency.ts` 新增 `KeyedAsyncMutex`（按键分道的 FIFO 互斥，键无排队者时自动清理）；`vfsManager.edit` 先规范化路径，再整段进 `editLocks.run(path, …)`。锁是模块级常量而不是实例字段，因为事务里会现造「事务内实例」，锁必须所有实例共用。
- `runParallel` 里 `pathTail` 链（约 15 行）删除；`FsCommandManager.classifyMutatingToolCall` 生产唯一消费者消失，连同方法、三个只为它服务的 import 一起删除（14 处测试引用留待测试统一处理）。skill 工具只读，技能文件的编辑走通用文件工具 → `vfsManager.edit`，覆盖面不变。
- 「所有写操作都加锁」的评估（待负责人定）：`write` / `mkdir` 是单次决定、已在事务里，谁后落盘听谁就是覆盖语义；`rm` / `mv` / 批量移动动的是整棵子树，按单路径加锁粒度不对，要锁全部后代或父目录，没有实证的 bug 前不值得。倾向只锁 edit 这一处读改写。
- 验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS；`KeyedAsyncMutex` 冒烟（同键依次、不同键并发、失败不阻塞后续、用完清理）通过。edit 端到端的并发用例留待测试统一处理时补。

**user：** 有写单元测试吗？担心出现死锁等并发 bug。

**assistant：** 补了两组单测（node:test）：
- `test/common/keyed-async-mutex.test.ts` 7 条：同键 FIFO、不同键并发、失败不阻塞后续且原样抛、任务内再入队另一个键不死锁、200 个任务跨 10 键时每键内部保序、结果不串、空闲后键自动清空。
- `test/vfs/vfs-edit-lock.test.ts` 6 条（真库，better-sqlite3）：同文件两处并发编辑都落地、同文件 40 处并发编辑都落地、一次失败不把锁留在手里、不同文件并发都落地、`//` 写法与规范路径走同一把锁、锁被占时别的文件照常。每条带 10 秒超时，真死锁会报失败而不是挂住。
- 变异验证：把 edit 的锁换成不加锁的等价写法后连跑 3 次，稳定红 3 条（同文件两处 / 40 处 / 重复分隔符），内容是 `'alpha\nBETA\n'` 这种丢修改的形态；另外 3 条（失败后、不同文件、互不阻塞）不依赖锁，绿是预期的。带锁连跑 9 次 6/6 全绿。
- 首次变异写错（拆成未调用的 async 箭头，edit 返回函数），6 条全红，是拆法错误不是测试问题；改成 `Promise.resolve().then(async () => …)` 后结论才成立。
- 死锁面分析：`KeyedAsyncMutex` 两种死锁形态是同键重入和跨键互相等待；`edit` 持锁期间只调 `read` / `write`，两者不取锁。锁序是 editLock → 驱动事务互斥（better-sqlite3 驱动 `transaction` 自带 mutex），反向（持驱动互斥再调 edit）在 better-sqlite3 上会先被 `NESTED_TRANSACTION` 拦掉，目前没有这条调用路径；已在 `edit` 注释里写明不要在持锁期间再调 edit。

## 第 14 轮：内置工具注册器拆成两个真 manager（2026-12-29）

**user：** `register-builtin-tools.manager.ts` 好乱，不是 class 的 manager，可以优化重写？先提交一波再改。

**assistant：** 原文件一个 `as const` 对象装了三件事（内置清单与注册、MCP 会话调用、MCP 工具执行体），头注释过时、两个 getter 没人用、`keep-public` 标注理由套错。改法：
- `manager/tool/core/builtin-tools.manager.ts`：`BuiltinTools extends BaseManager`（登记行 `builtinTools`），只有 `names()`（首次构造后缓存在实例字段）和 `ensure()`，私有 `list()` 是唯一清单来源。`mcp` 占位收成模块常量 `MCP_GROUP_PLACEHOLDER`，名字常量 `MCP_GROUP_TOOL_NAME` 放进 `model/tool/tool.ts` 并写明「它是什么、为什么存在」。
- `manager/tool/mcp/mcp-tool-adapter.manager.ts`：`McpToolAdapter extends BaseManager`（登记行 `mcpToolAdapter`），`register(enabledTools)` 去重并登记，私有 `call` 是执行体（取消、协议失败、isError、超长落盘）。
- `McpManager.callTool(serverId, toolName, args, signal)`：查行、404 清会话重发、成功写回会话编号，这段是 MCP 会话管理，归它；返回 `Result<unknown, McpFailure> | Interrupt`。
- 调用方：`run-agent-turn` 三处和 `AgentTools.resolveNames` 改成经登记表取 `builtinTools` / `mcpToolAdapter`；`assembleMcpTools` 的 `"mcp"` 字面量换成常量。静态调用形态全部消失。
- 验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS（剩一条 `run.abort` 的 PASS_THROUGH 是 exported 面的非阻断提示）；新 `test/tool/builtin-tools.test.ts` 6 条全绿（名单与顺序、ensure 覆盖且位置不变、占位不可调、适配器的名字 / 描述 / 入参、同名只登记第一个、覆盖换实体且旧条目不动）。
- 留待测试统一处理：14 个测试文件还在用静态的 `BuiltinTools.names()` / `ensure()` / `registerMcpTools()`；`ensure()` 每回合调两次的垫步没动。

## 第 15 轮：工具声明与执行解耦，一个工具一个类（2026-12-29）

**user：** `ensure()` 干嘛用的？占位完全可以单独建类；vfs 工具一个工具一个类拆开；这些 tool 叫 manager 但都不是 manager，应该把方法执行和 schema 解耦。

**assistant：** 四点是同一件事：工具的「声明」和「执行」没分开，才冒出占位实体和 `ensure()`。负责人认可「先解耦、再拆类、ensure 与占位顺手消失」的顺序，拍板「你改吧」。
- 契约（`model/tool/tool.ts`）：`ToolDefinition<Ctx>`（name / description / inputSchema / outputSchema，纯数据）+ `Tool`（`definition` + `run`）。`RegisteredTool<Ctx = any>`：表是异构的，上下文按 any 存。`BUILTIN_TOOL_NAMES` 静态常量 = `FILE_TOOL_NAMES` + task / skill / curl / website / `mcp`。
- 十个工具全部改成类（`extends BaseManager implements Tool<…>`，`readonly definition` + `run` + 私有 `execute`），各登记一行：`ReadTool` / `WriteTool` / `EditTool` / `FsTool` / `GlobTool` / `GrepTool`（`tool/vfs/*-tool.manager.ts`，原 `vfs-tools.manager.ts` 删除）、`SubagentTool` / `SkillTool` / `CurlTool` / `WebsiteTool`。类名不带 Manager（文件后缀是层规则）。
- 工具表登记行 `toolRegistry: (get) => {…}` 出生时登记十个内置工具；`ensure()` 与 `BuiltinTools` 类、`mcp` 占位实体全部删除。`mcp` 只是名单里的记号，不在表里。
- 调用方：`AgentTools.resolveNames` 与定义保存校验读 `BUILTIN_TOOL_NAMES`；`ToolDefinitionsRegistry.fromRegistry` 入参改成 `ToolDefinition[]`（agent-runner 传 `tool.definition`）；运行器读 `tool.definition.inputSchema / outputSchema`。
- 过程事故：转换脚本删旧文档注释时往前多删，吃掉了四个文件里紧贴着的 `curlPhaseError` / `SKILL_LOAD_SEEN_TIP` / `WebsiteToolOutput` / `RESUME_GUIDE`；靠类型检查抓到，从提交恢复后改脚本重跑。
- 验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS；`test/tool/builtin-tools.test.ts` 重写为 7 条全绿（名单顺序、表出生即满且 `mcp` 不在表里、声明面可求值、类形态文件工具经运行器 write → read 且入参不合法被拦、适配器三条）。`tool-registry.test.ts` 4 条红是旧形状（顶层 `name`）的存量，归测试统一处理。

## 第 16 轮：去掉旧工具名的兼容层（2026-12-29）

**user：** `file-tool-names.ts` 里的 V1 / V2 是什么？工具现在注册在哪？（答：V1 / V2 是应用两代工具名——`vfs.read` / `replace` / `move` 对 `read` / `write` / `edit` / `fs`；注册在 `core-rows.ts` 的 `toolRegistry` 行工厂里，首次取件时造表并登记十个内置工具，运行器按名字查表执行，只有 MCP 是回合装配时动态登记。）

**user：** V1 / V2 兼容没意义了，只保留最新的，不需要兼容。

**assistant：** 四处一起清：
- `model/tool/file-tool-names.ts`：删 `LEGACY_FILE_TOOL_HINTS` 与 `FileToolNames.normalizeAgentToolPolicyName`，只留 `FILE_TOOL_NAMES` / `FileToolName` / `MUTATING_FILE_TOOL_NAMES` / `FILE_OPEN_TOOL_NAMES`，注释改中文。
- `agent-tool-policy-validator`：不再归一前缀、不给旧名提示，报 `references unknown tool: X. Known tools: …`（之前会把 V1 / V2 黑话报给用户）。
- `tool-name-filter`：allow / deny 里的名字原样使用。
- `chat/vfs-tool-file-path-resolver`：不再剥 `vfs.` 前缀（工具卡片「打开文件」只认 read / write / edit）。
- 后果（负责人已拍板接受）：老版本存下的 agent 定义若写着旧名，保存校验直接报未知工具；旧聊天记录里叫 `vfs.read` 的工具卡片不再出现「打开文件」。
- 验证：9 个 workspace 类型检查通过，`nm-style check --changed` PASS；一次性脚本确认 `vfs.read` 被判未知、筛選不再归一（脚本未入库）。存量测试 `agent-tool-policy.test.ts`（`vfs.read` 用例）、`vfs-tool-file-path.test.ts`、`tools-registration.test.ts` T-M21 依赖旧兼容，归测试统一处理。

## 第 17 轮：MCP 适配器依赖改取值属性（2026-12-29）

**user：** MCP 工具也应该是 inFlight，整体统一；`this.container.get("toolRegistry").register(tool)` 改成 getter 风格。

**assistant：** 前一条澄清：MCP 工具的 `run` 已经交出在途请求（abort 经 `McpManager.callTool` 的信号停掉在途请求），私有 `call` 返回 Promise 与 curl / website / task 同一分层；要连私有一层也统一只有「执行体返回句柄（async 体要包 IIFE）」或「抽工具基类统一造控制器」两条路，倾向后者，待负责人定。后一条照做：`McpToolAdapter` 的 `toolRegistry` / `mcpManager` 改回私有取值属性，各带 `keep-public` 标注（nm-tmp-rule 3.11：依赖写成取值属性，单点使用也照写）。十个工具类的执行体里仍是就地 `this.container.get(...)`，未动。

**user：** 都统一，然后在 notice 上记一下。

**assistant：** 工具域全部改成取值属性：十个工具类 + `McpToolAdapter` + `SubagentSession`（后者顺带改成 `extends BaseManager`，`CoreContainer.get` → `this.container.get`），返回类型标成 `CoreSet["行名"]`（不标会因登记表类型循环推导成隐式 any）。每个取值属性带 keep-public 标注。脚本事故：批量替换把取值属性自己的方法体也替换成了 `return this.x`（自引用），类型检查抓到后修正。会话级约定已写进 Notice（取值属性、工具形态、不造封装壳、命名落位、不兼容旧名、测试最后处理、提交流程）。`OverflowSink` 是静态命名空间、仍就地 `CoreContainer.get`，`ToolRunner` 的取值属性走 `CoreContainer`，两者未动。验证：9 个 workspace 类型检查通过、`nm-style check --changed` PASS、builtin-tools 7 条与 vfs-edit-lock 6 条全绿。

## 第 18 轮：OverflowSink 改成托管的 manager；file_cache 回写不能直接删

**用户**：`OverflowSink` 写成正常函数 / 类，不要变量对象；`Path.join` 失败为什么是 assert，应该是 Either；`sink` 可以改造成 manager；`upsertFileCacheAfterWrite` 想移除，它是干嘛的。

**结论与改动**
- `overflow-sink.manager.ts` 从 `as const` 对象改成 `class OverflowSink extends BaseManager`（登记行 `overflowSink`），依赖走私有取值属性；`sink` 返回 `Result`，路径拼接失败与 `vfs.write` 失败都走 `Result.err`，两个 assert 删除；扩展名挑选用回 if / else（单点函数按门禁内联）。
- 调用方四处改经登记表取件：curl / website / MCP 适配器去掉 try / catch 降级分支，`sink` 不 ok 时回落字节截断或完整输出；write 工具的回写改调 `this.overflowSink`。curl 的 `log` 随之无人用，删除。
- `Path.join` 的真实语义（实测）：拦的是「逃出 base」的 `..`；`tmp` 段算 base 之上，一个 `..` 只是退到会话工作区根下，三个 `..` 才报 `VFS_INVALID_PATH`。调用方工具名是常量或已登记的 MCP 工具名，不会带 `..`。
- `upsertFileCacheAfterWrite` 没删：`file_cache` 是 workplace 提示词组装的加速缓存，`load-or-fill-file-cache` 命中**无条件返回、无 mtime 校验**；write 工具写完回写缓存，是为了同一会话里写完的文件在下一回合提示词里是新内容。直接删会让模型看到旧内容。
- 已知漏洞（未改）：edit / fs 工具改完文件不回写也不失效 file_cache，同一会话里这两类修改可能不体现在 workplace 提示词里。

**验证**：9 个 workspace 类型检查通过，nm-style PASS；一次性脚本（未入库）跑通「超长输出落盘 + 读回」「退一格仍在工作区」「三个 `..` 报 `VFS_INVALID_PATH`」。前两次脚本断言红是人家把 `..` 的深度数错，不是实现问题。

## 第 19 轮：删掉 upsertFileCacheAfterWrite（上一轮「不能删」的结论作废）

**用户**：写完文件给旧内容就是应该的，否则缓存命中率直接废了。

**结论与改动**
- 第 18 轮「读取侧加 mtime 校验」的建议是错的：workplace 是常驻前缀，逐回合逐字节一致才有服务商提示词缓存命中；写文件后换掉缓存内容正是打破前缀的那一下。
- 删除 `OverflowSink.upsertFileCacheAfterWrite` 与 write 工具里的回写调用（write 工具不再依赖 overflowSink）。`OverflowSink` 现在只有 `sink` 一件事，且不碰 session `file_cache`。
- 设计口径（记为长期规则）：工具改文件不回写、不失效 `file_cache`；模型要 看 改动后的内容用 read。`edit` / `fs` 不回写不是漏洞。

**验证**：9 个 workspace 类型检查通过，nm-style PASS；`upsertFileCacheAfterWrite` 源码与测试均无残留引用。

## 第 20 轮：删掉 agent-runner 的两个手写「窄切片」接口

**用户**：`AgentRunnerSkills` 为什么是接口？取出来的 `skillManager` 本来就是 manager。

**结论与改动**
- 来历：早期 runner 的依赖靠 bootstrap 注入，且 manager 层不引 api/service，于是把服务端口的两个方法照抄签名包成接口。现在 runner 自己从登记表取件，`skillManager` 与 runner 同层，照抄的签名只剩「隔一层类型」的作用。
- 删除 `AgentRunnerSkills` / `AgentRunnerPreferences`；两个取值属性改标 `CoreSet["skillManager"]` / `CoreSet["persistentPreferences"]`；悬空的「以下窄切片」说明一并删除。
- `agent-turn.port` 的 `skills?` 选项改标 `() => CoreSet["skillsService"]`（它一直是喂给服务层用的那一行），服务层端口不再引用 internal 里的类型。
- 六个 agent-runner 测试把这两个类型当假件结构用：原样挪到 `test/helpers/agent-runner-narrow-types.ts`，测试只改引用路径；按「测试最后搞」留待统一处理。
- 未动：`DefaultAgentRunner` 仍未继承 `BaseManager`（走静态 `CoreContainer.get`）；`this.preferences != null` 的永真判断还在；mobile bootstrap 仍手工传 `skills` / `preferences`。同年代的另两个窄切片：`HydratorSkillServiceSlice`、`AssembleWorkplaceDisplayDeps`。

**验证**：9 个 workspace 类型检查通过，nm-style PASS。

## 第 21 轮：偏好从服务层归位到仓储层

**用户**：`persistentPreferences` 这行其实应该放 repo 层，不应该放 Service 层。→「改」。

**现状（查实）**：三层叠着——`DefaultPersistentPreferences`（服务，十个方法全是原样转发）→ `PersistentPreferencesManager`（真正干活：按模块 / 键读写 KKV，读不到给默认值）→ `kkv` 仓储。core 内 agent-runner、prompt-preview 取服务那行，run-agent-turn 取 manager 那行（还手写了窄类型）。

**改动**
- 新建 `internal/domain/repository/persistent-preferences/`：`port/persistent-preferences.port.ts`（`PersistentPreferences` + `DesktopUiPreferences`）与 `impl/persistent-preferences.repository.ts`（合并原 manager 方法体，底座直接用 `kkvRepository`，「键不存在」= `entry == null`，不再经 KKV_NOT_FOUND 判定）。
- 删除 `api/service/persistent-preferences/`（端口 / 实现 / 索引）与 `internal/domain/manager/persistent-preferences/`；登记表两行合成一行 `persistentPreferences: () => new PersistentPreferencesRepository()`。
- run-agent-turn 的手写窄类型删除，改取 `persistentPreferences` 行。
- 手机端类型改用公开的 `CoreRows["persistentPreferences"]`（runtime.port.ts 与 chat-config-pref.test.ts）；`service/persistent-preferences` 子路径随目录消失（allowlist 两处同步）。

**走过的弯路（守卫抓出来的）**
- 契约先放 `api/model`：守卫「model 不得声明返回 Promise 的函数成员」拦下 → 改放仓储端口（先例 PersistentState）。
- 上一轮把 `agent-turn.port` 的 `skills?` 选项标成服务类型，被服务层边界守卫④记成跨服务调用；手机端又碰不到内部行 `skillManager`。查实该选项生产里已是死的（run-agent-turn 两个调用点早已改用自己的 skillManager，手机端无人读 runtime.skills 作此用途）→ 删除 `AgentTurnDeps.skills` 选项；`assembleSkillsToolContext` 的参数改文件内本地结构 `SkillReader`（守卫明说本地窄结构不算）。手机端 runtime 的 `skills()` 保留（容器把它映射成 coreSkills 条目）。
- `toolRegistry` 行体不是纯 new（之前「表出生即满」造成），构造守卫①拦下 → 改成 `() => new ToolRegistry()`，注册表自己在第一次读表时登记十个内置工具（内置在前、此前已登记的条目原序接后）。
- 取值属性上的 `CoreSet["x"]` 标注全部去掉：取件口按行名自带类型；且守卫②只许 internal 引 core-container。
- 边界守卫账本：删两条 persistent-preferences 的登记边；删已失效的 `createSubSession ×2`（run-agent-turn 早已不自己调它）。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；一次性脚本（未入库）跑通偏好仓储（默认值、读写往返、desktopUi 默认与往返、非法布尔报 PREFERENCES_INVALID_VALUE）；`builtin-tools.test.ts` 7 条全绿（含经运行器跑类形态工具）。test/architecture 105 条剩 2 红：#7 test 树 import 存在性（全是工具重构留下的旧测试路径）、#19 规则二指向 `internal/domain/model/tool/tool-context.ts` 的 `runChildAgent`（见下）。

**待负责人定**：`model/tool/tool-context.ts` 里 `BuiltinToolSubagentContext.runChildAgent` 是返回 Promise 的函数成员，与守卫「model 不声明异步函数成员」冲突。两条路：文件搬回 manager 目录；或把子代理执行收成管理器行、上下文里不再放闭包。
