---
date: 2026-12-29
title: 工具上下文按组重划，静态服务改为工具自取登记表
keywords: BuiltinToolContext, ToolRunScope, AgentToolContext, 工具托管, assembleToolContext, subagentSession, fetchFn, ModelSettings, saved-model-settings-flatten-v1, PersistentPreferencesRepository, UsageRecord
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

## 第 22 轮（12-30）：用量账本重写——record 收消息本体，最近请求改构造函数

**用户**：`record(messageId, source)` 为什么只传 id？`UsageRecordSource` 有什么用？`lastRequest` 里逐字段拼装为什么不用构造函数、入参一个 row？→「重写吧」。

**查实**
- 运行器两条落库路径手里都有完整消息：追加路径 `session.append` 返回落库后的消息；流式路径建行时 `session.append` 的返回值被 `AgentStreamRowCoalescer` 只留了 id。按 id 回读是每个模型步白跑一次数据库。
- `UsageRecordSource`（服务商协议 / 服务商 id / 模型名）是本轮运行解析出的快照：消息的 usage 只有 token 与耗时，`chat_message.provider` 列已删，事后凭会话查不回「这条消息是哪个服务商出的」。
- `SessionUsageLastRequest` 是接口，manager 拿原始数据库行逐列 `Number(row.x ?? 0)` 拼——行转模型是仓储的活。

**改动**
- `UsageRecordManager.record(message, source)`：直接收消息，删 `messageRepository` 依赖与按 id 回读；`lastRequest` 转手方法删除，用量统计服务改取仓储行 `usageRecordRepository.queryLatestBySessionId`。
- `SessionUsageLastRequest` 改成类，`constructor(row: Row)` 做全部列的收口，并带 `usage`（`MessageUsage.fromRow`）；`usageRecordRepository` 两条查询直接返回该模型；`session-usage.manager` 的锚点读取改按模型字段（`anchor.seq > 0` 等价于原 `message_seq != null`，消息 seq 从 1 起）。
- `AgentStreamRowCoalescer` 增加 `message` 取值属性，留下建行时落库的消息；运行器流式路径用 builder 把本轮用量补到这条消息上再交账本。
- `usage-stats` 仓储里没有调用方的 `lastRequest`（端口 + 实现）删除。
- `source` 保留三项未收成两项：消息上的 `modelName` 由消息管理器按「会话当前保存的模型」解析，运行器的 `savedModel` 是本轮实际跑的模型（子代理可被钉住），两者可能不同，账本以运行器快照为准。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；一次性脚本（未入库）跑通：`record` 收消息落账、无 token 的消息不记、`queryLatestBySessionId` 返回模型且字段与 `usage` 正确、无行回 null、`queryLatestWithModel` 命中。test/architecture 105 条剩 2 红，均为已知（#7 旧测试路径、#19 tool-context 的 runChildAgent 待负责人定）。

## 第 23 轮：账本行改模型类、contextUsage 收签名、build 的可空只跟 shouldBail 走

**用户**：`UsageRecordInsert` 名字对吗？构建应改构造函数（usage / message / source 三个入参）；`sessionSummary` 和注释对得上吗、为什么不是查消息再算、assert 乱用；`contextUsage(sessionId, savedModelId, prompt?)` 莫名其妙。口径选「前者」= 与真实请求同源。

**查实**
- `UsageRecordInsert` 是接口、全仓唯一 `*Insert` 命名；`UsageRecord` 是 component 里只有一个方法的命名空间，返回字面量。
- `sessionSummary` 逐条与注释一致；走完整提示词组装是有意的（占用与真实请求同源，系统提示词 / workplace 前缀计入，压缩阈值同口径）。
- `SessionPromptInputManager.build` 因可选 `shouldBail` 对所有调用方返回 `Bundle | null`，全仓只有一个调用方真的传它；其余两处各写一句 assert。
- `contextUsage` 四个调用方全都传 `prompt`：「缺省重建」分支是死代码；`savedModelId` 可空只为服务层「会话行已删」时用空视图换出 `tokenCount = 1`。

**改动**
- `model/usage/usage-record.ts`：`UsageRecord` 类，`constructor(usage, message, source)`；`UsageRecordSource = Pick<…>` 同文件；入账条件（assistant 且 prompt / completion 至少一侧非空）挪进 `UsageRecordManager.record` 两行守卫；component/usage/usage-record-builder.ts 删除（目录已空）。
- `SessionUsageManager.contextUsage(sessionId, view, model: Model | null)`：删死分支、两处 assert、`sessionPromptInputManager` / `modelRepository` 在该方法的依赖；`sessionSummary` 改为 build → 解析模型 → 拼视图 → 调用。
- `build` 改重载：`(scope, definition?)` 返回非空；`(scope, definition, { shouldBail })` 返回可空。prompt-usage 按有无 shouldBail 选重载。
- 压缩触发器：评估上下文只有模型 id，触发器自己 `modelManager.queryById` 后传模型对象。
- 用量统计服务「会话行已删」直接返回占用为零（`tokenCount: 0`，原为 1）。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；一次性脚本（未入库）跑通：构造函数取值、四类入账条件（有用量记 / 无用量不记 / 非 assistant 不记 / 只有耗时不记）、`contextUsage` 无模型落 heuristic、`sessionSummary` 空会话、`build()` 非空。test/architecture 105 条剩 2 红（#7 旧测试路径，本轮新增 `usage-stats.service.test.ts` 引用已删的 usage-record-builder；#19 tool-context 待定）。
**留给测试轮**：`test/usage/session-usage.test.ts` 用 `UsageRecordInsert` 字面量、`test/chat/usage-stats.service.test.ts` 用 `UsageRecord.buildFromMessage`。

## 第 24 轮（12-30）：ModelSettings 改成类，设置文档的版本号 / 嵌套 / 旧形态兼容全部清掉

**用户**：`ModelSettings` 这个对象是干嘛的，取个字段要抽方法吗；「合并 patch」不就是构造函数吗；哪来的 v2，没有迁移的事情了 → 全部清理掉。

**查实**
- `ModelSettings.contextWindowTokens / sampling / thinkingLevel` 三个方法是纯取字段，core 自己都直接读字段不用它们（agent-runner、prompt-preview、解析处）；只有手机端两个界面和 session-usage 在用。
- 「v2」背后是一整套读兼容：`model-settings.schema.ts` 接受 v1 扁平文档（`schemaVersion: 1`）和 v2 嵌套文档，另有 `ModelPreprocess.migrateLegacyThinkingShape`（dev-only）和 `stripLegacyTokenCounterMode` 两个预处理；`schemaVersion` 全仓无人读。
- 备份导入是整库文件替换，之后开库时 `runPending` 照常补跑迁移，老备份导入后也会被这条迁移改写，导入侧不需要额外代码。
- 测试在 `tsconfig.test.json` 单独的项目里，不影响 `npm run typecheck`。

**改动**
- `api/model/provider/model-settings.ts`：`ModelSettings` 由接口 + 四个方法改成类，`constructor(contextWindowTokens, sampling, thinkingLevel)`，实例方法 `with(patch)` 合并部分更新；`ModelSamplingSettings` 从 index 导出。
- `model-settings.schema.ts`：只剩一个扁平 `.strict()` schema；v1 / v2 两套 schema 与 transform 删除。`model-preprocess.ts` 整个删除。`ModelSettingsJson.fromJson / toJson / assertPersistable` 改成与类互转。
- 新增迁移 `saved-model-settings-flatten-v1`（排在 `SCHEMA_MIGRATIONS` 末尾）：对原始 JSON 改写，认嵌套文档、`schemaVersion: 1` 扁平文档、已是目标形态三种；丢弃 `tokenCounterMode`，`generation.thinking.enabled` 折成 `thinkingLevel`（enabled 为 medium / off）；非对象跳过；字节相同不写库。用现成的 `LlmSavedModelSql.queryByParams / updateByParams`，没有新增 mapper SQL。
- 消费者：`model.manager` 用 `existing.settings.with(patch)`；agent-runner / prompt-preview / session-usage / 默认设置工厂 / 手机端 `ModelSamplingScreen` 与 `ProviderDetailScreen` 全部直接读扁平字段。

**验证**：9 个 workspace 类型检查通过；nm-style PASS（手机端 227 / 231 两条 PASS_THROUGH 是既有界面回调，只是所在行被改到）；test/bootstrap 新增 `saved-model-settings-flatten-migration.test.ts` 3 条全绿（各代形态改写并可读、目标形态与非对象行字节不变、幂等）；一次性冒烟（未入库）跑通 `with` / round-trip / 默认值 / 严格读取拒绝旧文档与旧键。test/architecture 105 条剩 2 红，均为已知（#7 旧测试路径，本轮又有 16 个测试文件按旧嵌套形状写字面量；#19 tool-context 待定）。

**注意**：这是本会话第一条新增迁移，之后这条路径不再有任何版本号与兼容分支；存量数据只经它改写一次。

## 第 25 轮（12-30）：contextUsage 直接收逻辑输入，估算视图的投影收进方法里

**用户**：`TokenEstimateRequestView` 这个 view 对吗？消息是拼好的吗、包含 workplace 吗 → 改。

**查实**
- view 来自 `bundle.input`（`PromptLlmInput` = system + messages），是走完「可见消息 → workplace 组装 → 附件水合 → 提示词构建」之后的逻辑请求：workplace 在 system 的常驻前缀里，messages 是水合后的可见历史。
- 逻辑输入不带工具定义（工具每回合按名单另拼）。三处调用里只有压缩触发器把 `tools` 传进视图，用量弹窗与预览没传；「从逻辑输入拼视图」三处各写一遍。

**改动**
- `SessionUsageManager.contextUsage(sessionId, input: PromptLlmInput, model, tools?: readonly LlmToolDefinition[])`：方法内部 `TokenFeatureBuckets.requestView(...)` 投影；注释写明不传 `tools` 的读数不含工具段。
- 三处调用不再各自拼：`sessionSummary` / `prompt-usage` 传 `bundle.input`；`token-ratio-trigger` 传 `evaluation.promptInput, evaluation.tools`。两个调用方的 `TokenFeatureBuckets` import 删除。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；test/architecture 105 条剩 2 红（已知）。纯签名搬运、无行为变化，没有另写测试。

## 第 26 轮（12-30）：请求内容立成一个东西（LlmRequestContent），估算与服务商请求同源

**用户**：contextUsage 的入参很眼熟——发给服务商的和发给统计引擎的是一个东西吧 → 可以。

**查实**
- 运行器每 step 把同一份三件套（system / messages / tools）手拼了三遍：`LlmChatRequest`（发服务商）、`estimateView`（权重拟合）、`compactionEvaluation.promptInput + tools`（压缩评估）；展示侧再从 `bundle.input` 拼第四遍。类型有三套（`LlmChatRequest` 的一部分、`TokenEstimateRequestView`、`PromptLlmInput` + 散装 tools）。
- 口径偏差：压缩评估拿到的是处理**前**的消息（未经导出归一 / 思考剥离 / 孤儿归一），比实际发送的略大。顺序无法换（先评估才知是否压缩，压缩会改消息，然后才建请求），只能写明。
- 第 25 轮的 `(input, model, tools?)` 签名是横挪，没有解决「同一东西被拼多遍」。

**改动**
- `api/model/llm/index.ts` 新增 `LlmRequestContent { system?, messages, tools? }`：请求的内容部分，不带传输字段。
- `TokenFeatureBuckets.extractFeatures(content: LlmRequestContent)`；`requestView` 拼装函数、`TokenEstimateToolView`、`TokenEstimateRequestView` 删除，`core/common` 入口少导出两个类型。
- `SessionUsageManager.contextUsage(sessionId, content: LlmRequestContent, model)`；`TokenEstimatorStateManager.observe(savedModel, content, inputTokens)`。
- 运行器：消息处理完后建 `requestContent` 一次，`LlmChatRequest` 由它加传输字段构成，权重拟合读同一个对象；压缩评估上下文用 `request`（处理前版本，注释写明）替掉 `promptInput + tools`。
- `CompactionEvaluationContext.request: LlmRequestContent`。展示侧（用量弹窗 / 预览）照旧传 `bundle.input`（天然是该形状，无工具）。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；一次性冒烟（未入库）跑通 `extractFeatures` 直接吃请求内容且 tools 计入；test/architecture 105 条剩 2 红（已知 #7、#19）。导出符号快照（#15）因撤出两个类型更新过。
**留给测试轮**：`token-estimator-state.manager.test.ts`、`token-ratio-trigger.test.ts`、`session-usage.test.ts` 引用已删的 `TokenEstimateRequestView` 与 `evaluation.promptInput / tools`。

## 第 27 轮（12-30）：contextUsage 的模型改必填，「没模型」交上层处理

**用户**：`model: Model | null` 为什么可以不传模型 → 模型就不应该为空，对空的处理应该在上层（app 层自己查模型、自己判空）。

**查实**
- 空模型来自两处：展示侧（`sessionSummary` / `estimateSession`）吞掉 `AGENT_MODEL_NOT_SET` 传 null；压缩触发器只拿到模型 id、回查不到传 null（运行器手里本就有模型对象）。
- null 的后果是三样一起降级（无窗口、起点权重、不查账本基线）。预览没模型时有意义；触发器那条是绕路凭空造出来的可空。
- 上层接得住：手机端占用标签 `loadResilient` 读口报错即清标签并记 warn；用量弹窗 `MetricDetailSheet` 把错误文案显示出来。

**改动**
- `SessionUsageManager.contextUsage(sessionId, content, model: Model)`：必填；去掉 `model?.` / `model == null` 分支与 `TOKEN_ESTIMATE_START_RATES` 直用（权重统一经 `tokenEstimatorStateManager.rates`，它自己兜底起点值）。窗口直接取 `model.settings.contextWindowTokens`。
- `sessionSummary` / `estimateSession`：`queryBySession` 失败原样上行，不再吞 `AGENT_MODEL_NOT_SET`；`savedModelId` 恒有。
- `CompactionEvaluationContext`：`modelContext: { workspaceModelId, savedModelId }` 换成 `model: Model`（runner 填 `savedModel`）；`token-ratio-trigger` 删掉 `modelManager` 回查。`workspaceModelId` 无人读，随之消失。
- 手机端 `ChatPromptTokensService.loadResilient`：`AGENT_MODEL_NOT_SET` 是正常状态，照旧清标签但不再记 warn。

**行为变化**：没配模型的会话，用量弹窗（`MetricDetailSheet`）现在显示「未设置模型」的错误文案，原来是给一个没有窗口的粗略 token 数；占用标签照旧为空。
**验证**：9 个 workspace 类型检查通过；nm-style PASS；test/architecture 105 条剩 2 红（已知）。一次性冒烟（未入库，真实内存库 + freshCore）跑通必填模型下 `contextUsage` 落估算档、窗口取模型设置。第一次冒烟红是夹具没起库，非实现问题。
**留给测试轮**：`token-ratio-trigger.test.ts` 还在填 `modelContext`。

## 第 28 轮（12-30）：解释占用来源两档，顺手改正两处过时注释

**用户**：`ContextUsageSource` 的 provider / heuristic 是什么？

**答复要点**：`provider`（界面记号「服务商 =」）= 账本里该会话该模型最近一次请求的真实归一输入 token 作基线，其后追加的消息按权重估增量；`heuristic`（「启发式 ≈」）= 没有可用基线（该模型没发过请求、换了模型、基线消息已不在可见历史），整个可见上下文按权重估。两档用的都是按模型拟合的九桶权重（没学过用 gpt 起点值），差别只在有没有真实基线。压缩触发器对 heuristic 档再乘 0.85 的保守系数。

**改动**：`usage-stats.ts` 与 `token-format.ts` 的注释还写着基线来自「消息表最新带 usage 的助手消息」，自第 22 轮起基线来自账本（usage_record），两处改正。纯注释，未跑类型检查。
**可跟进**：`ContextUsage.contextWindow` 仍是 `number | null`，模型必填后 null 分支已死，可收成 `number`（牵动 prompt-usage / 触发器 / 标签三处判空）。

## 第 29 轮（12-30）：占用来源两档改名 measured / estimated，界面标签去文字只留 📖 与 =/≈

**用户**：枚举名很奇怪（一个说来源、一个说方法）→ 代码改成「真实 / 估算」对应的英文枚举；界面不用文字，等号 / 约等号已足够，用 `📖= 100k`、`📖≈100k`。

**改动**
- `ContextUsageSource = "measured" | "estimated"`；占用计算两处返回、用量统计服务「会话已删」兜底、压缩触发器判档同步。
- 触发器选项 `heuristicSafetyFactor` → `estimatedSafetyFactor`，常量与注释同步。
- `TokenFormat.sourceBadge(source)` 现在只返回连接符 `"=" | "≈"`；`contextUsageLabel(count, contextWindow?, connector?)` 前缀为 `📖 {connector} `（`📖 = 78k / 128k (78%)`、`📖 ≈ 2.3k tokens`）；`TokenSourceBadge` 接口删除。「服务商」「启发式」两个写死的词不再出现。
- `SessionTokenStats.savedModelId` 收成必填 `string`（模型必填后不再有 undefined）；手机端 `loadResilient` 去掉对应的判空。
- 更正第 28 轮的「contextWindow 的 null 分支已死」：用量统计服务在「会话行已删」兜底里仍给 `contextWindow: null`（此时没有模型），所以 `number | null` 仍有真实取值，不收。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；test/architecture 105 条剩 2 红（已知）。一次性冒烟（未入库）跑通两种标签与连接符映射。
**留给测试轮**：`token-format.test.ts`、`format-token-source-badge.test.ts`、`token-ratio-trigger.test.ts`、`usage-stats.service.test.ts`、`prompt-usage.service.test.ts` 仍用旧档位名 / 旧 badge 形状 / `heuristicSafetyFactor`。
**可跟进**：流式指标条有个同族的 `StreamTokenSource = "usage" | "heuristic"`，同样是一个说来源、一个说方法，可按同一口径改。

## 第 30 轮（12-30）：删掉「会话已删」的用量兜底，contextWindow 收成必填数字

**用户**：会话都删了，哪里来的用量统计？

**查实**
- 账本只写不删，会话删除后账本行还在：`queryLatestBySessionId` 查得到、`sessionSummary` 报 `CHAT_NOT_FOUND`，兜底就是为这个组合写的（给读数归零、窗口为空的占位）。
- 但用量详情弹窗只有一个入口——聊天界面指标条（`ChatStreamMetricsBarLive` → `MetricDetailSheet`），传的是正在看的会话 id；会话删了界面就不在了。兜底实际只有测试在走。第 29 轮「null 仍有真实取值」的说法只在类型上成立，业务上到不了。

**改动**
- `usage-stats.service.getSessionUsageDetail`：会话累计失败原样上行，兜底删除，`AppErrorOps` import 删除。
- `ContextUsage.contextWindow: number`；`SessionTokenStats.contextWindow: number`；压缩触发器去掉 `contextWindow != null` 分支；`estimateSession` 去掉 `?? undefined`；手机端 `MetricDetailSheet` 同步去掉 `?? undefined`，头注释的旧标签词改为 📖。

**行为变化**：无（兜底路径不可达）。若真撞上「弹窗开着时会话被删」，弹窗显示「会话不存在」的错误文案，而不是一份归零的读数。
**验证**：9 个 workspace 类型检查通过；nm-style PASS；test/architecture 105 条剩 2 红（已知）。
**留给测试轮**：`usage-stats.service.test.ts` 里「会话已删」的用例将不再成立。
**提交**：第 22–30 轮合为 `196264c94`（39 个文件）推送；负责人自改的 `docs/Iterations/implementation-simplification/spec.md` 与 `.openidea/` 照旧未带。

## 第 31 轮（12-30）：提示词输入引擎——SessionPromptInputManager 重写，运行器那份手抄并入

**用户**：重写这个类；getter 乱引用 Service，命名风格也不对；这个类本质是提示词引擎吗？

**查实**
- 是提示词引擎：workplace 组装 → 附件水合（promptAssembler.prepare）→ 渲染（promptBuilder.llmInput）。头注释写「与 agent-runner 同源」，实际是两份手抄（本类一份、agent-runner 回合循环 371–464 一份），差别只是几个参数。
- `messageRuntimeService` 行是服务：底下「服务 → messageManager → messageRepository」两层纯转手。`skillManager` 取值属性标的是手写窄切片 `HydratorSkillServiceSlice`，`workplaceManager` 标的是 `Pick<…>`。
- 本地命名 `wt` / `wtRootPath` / `ctx` / `prepareRuntime`；产物字段 `ctx`。头注释满是历史考古（R7、error-matrix-final R3、2026-09-30…）。
- `handleAbort(_branch)` 的分支标签没人读；`PromptRenderContext` 没有 `vfs` 字段（运行器往渲染上下文里塞的 vfs 是惰性的）。

**改动**
- `SessionPromptInputManager extends BaseManager`，八个依赖全是私有取值属性（含 keep-public 标注），读消息改 `messageRepository`，去掉两个手写窄类型标注。
- 新增 `assemble(params: PromptInputParams)`：调用方自带可见消息与回合快照（工作区根、路径白名单、now / filetree / skillsIndex、步序号、checkpoint），返回 `Result<SessionPromptInput, AppError> | null`（null = 中止）。`build(scope, definition?, options?)` = 解析 agent + 读可见消息 + assemble。
- agent-runner 回合循环 94 行手抄换成一次 `this.sessionPromptInput.assemble({...})`（41 行）；删掉运行器里不再用的 `sessionKkv` / `skillManager` 取值属性与三处引入。
- 产物字段 `ctx` → `renderContext`（core 的 bundle 模型、手机端手抄的同形端口、session-usage / prompt-preview 两处读方）。
- 预览里「未传 shouldBail 不该为空」的 AssertionError 分支（上一轮起已是死代码）删除。
- `AbortScopeFactory` 本类改从 `@/api/common/cancel/abort-scope-factory.js` 引（component 下那个壳文件还有 6 个消费方，未动）。

**自查抓到的回归**：引擎首版给附件水合漏传 `allowedPaths`（可选字段，类型检查抓不到），逐字段对照旧代码时发现并补上——不补的话子代理能读白名单之外的附件。

**验证**：9 个 workspace 类型检查通过；nm-style PASS；test/architecture 剩 2 条已知红；新写 `test/chat/session-prompt-input.test.ts` 4 条（build 按会话解析并水合、弃权返回 null、assemble 与 build 同链、检查点命中返回 null）连跑三遍全绿；builtin-tools 7 条、vfs-edit-lock 6 条全绿。
**验证缺口**：agent-runner 跑完整回合的那批测试（agent-runner-*）在改动前后都是红的（工具契约那一刀留下），所以「回合循环调引擎」这条路目前只有类型检查 + 逐字段对照 + 引擎自身测试做保证，没有跑通的端到端测试。建议测试轮先修 agent-runner-*。

## 第 32 轮（12-30）：token 读口改为在途请求，build 的重载与弃权判据删除

**用户**：build 怎么这么多重载？「弃权」是 abort 吗？提示词计算是耗时任务吗，inflight 不能实现这个功能吗？→「改吧」。

**查实**
- 两个重载是第 31 轮为删三处「不该为空」断言加的类型承诺（不传 shouldBail → 非空）；运行时只有第二个签名存在。四个调用方里只有 prompt-usage 传回调，且它还得写三元去选重载。
- `shouldBail` 不是 abort：手机端页签 hook 传来的布尔判据（视图切走 / run 在途），`build` 用 `AbortScopeFactory.bailedInterrupt` 包成 `Replaced` 中断喂给引擎检查点。预览与读口这条路上没有 AbortSignal。
- 计时（桌面 Node + 内存库，一次性脚本，已删）：300 条消息 / 逻辑输入 14 万字符，`build` 5–17ms（稳定约 6ms，大头是读消息），`assemble` ≤1ms。手机上约慢一个量级；未含 token 估算与真机 SQLite。结论：不是长任务，是一小块同步主线程活，卡顿只来自与发送链抢线程。
- `chatSubviewRef` 只服务于弃权判据，判据删后一并删除。

**改动**
- `SessionPromptInputManager.build(scope, definition?)`：单签名、产物一定非空；`SessionPromptBuildOptions` / `SessionPromptInputResult` 删除；检查点恒「不中止」，assemble 返回 null 走 `[invariant]` 断言。引擎的 checkpoint 只剩 run 侧（agent-runner）在用。
- `PromptUsageManager.estimateSession(params): InFlightRequest<Result<SessionTokenStats, AppError>>`：`abort()` 让结果立刻落 `Replaced`（Promise.race），计算体是私有 `read`，没有中途检查点。`EstimateSessionParams.shouldBail` 删除。
- 服务端口 / 实现 `PromptUsageService.estimateSession` 同步改为返回在途请求。
- `AbortScopeFactory.bailedInterrupt` 删除（唯一消费者没了）；index.ts 注释同步。
- 手机端：`ChatPromptTokenLabel.loadResilient(scope): InFlightRequest<Result<string, AppError>>`；`TokenLabelOptions` / `BailCheck` 删除；空串「保留旧标签」哨兵删除。`chat-prompt-tokens.service` 只把完成分支的读数加工成标签（`toLabel`）。
- `useChatTabScope`：单槽 `chatTokenLabelRequestRef`，三个时机按停——视图离开 conversation（useLayoutEffect on chatSubview）、防抖槽换 key（换会话）、卸载。结果非完成分支即「没有新读数」，保留旧标签、不写 meta、不置 hasLabel。
- **口径变化（需知）**：旧判据的第二个子句「run 起步后让路」没有保留——读数只有几毫秒，hook 里没有 run 起步的事件可挂，落地闸（frozen）本来就不在 run 期间写标签。
- 注释同步：prompt-preview 头注释与 ② 行、RealPromptScreen、mobile prompt-preview.service 头注释里的 shouldBail 字样清除。

**自查**：第一版给 build 走不到的 null 分支随手编了错误码 `PROMPT_ASSEMBLY_ABORTED`，改为 `[invariant]` 断言；新测试首版假设「没配模型 → AGENT_MODEL_NOT_SET」，实测测试库有默认模型、读数成功，改成断言读数形状。

**验证**：9 个 workspace 类型检查通过；nm-style PASS（两条 AMBIGUOUS 为提示：estimateSession 在端口/实现/管理器同名）；test/architecture 103 过 2 红（已知两条：测试树旧路径、tool-context.ts 规则冲突；repo-as-parameter 在 HEAD 状态下同样红，已对照）；新写 `test/tokenizer/prompt-usage.test.ts` 3 条连跑三遍全绿（正常读数、发起后立刻按停落 Replaced、落定后按停无效）；session-prompt-input 3 条、builtin-tools 7 条、vfs-edit-lock 6 条全绿。
**验证缺口**：手机端 hook 的三个按停时机没有自动化测试（现有 jest 用例按旧签名写）。
**留给测试轮**：引用 `shouldBail` / `TokenLabelOptions` / `loadResilient` 旧签名 / `bailedInterrupt` 的旧测试。

## 第 33 轮（12-30）：会话定位形状收成一个 SessionScope

**用户**：`scope: { projectId: string; sessionId: string }` 这个形状眼熟，搜一下有没有对应接口 →「收」。

**查实**：同一形状有五个名字——core `AgentTurnScope`（服务端口，8 文件）、`SessionRef`（事件载荷，字段序相反，语义是数据不是定位参数）；mobile `SessionPromptScope` / `PromptPreviewScope` / `SessionWorkplaceBlockScope`（三个端口各一份）。另有 9 处内联字面量（7 文件）。

**改动**
- 新建 `api/model/session/session-scope.ts`：`SessionScope { readonly projectId; readonly sessionId }`，经 `api/model/session/index.ts` 导出（`@novel-master/core/model/session`）。
- 四个旧名字（除 `SessionRef`）与 9 处内联全部换成 `SessionScope`，共 21 个文件；core 内引 `@/api/model/session/session-scope.js`，mobile 引 `@novel-master/core/model/session`。
- 公开入口变化：`@novel-master/core/service/agent` 撤出 `AgentTurnScope`（mobile `lib/service/agents/index.ts` 的同名再导出一起删）。
- `SessionRef` 留在事件模型不动。

**过程**：一次性脚本（已删）跑了两遍都在末尾前抛错——第一遍语法错（未动文件），第二遍摘名字的正则没覆盖「排在列表第一位且 `{` 后带空格」，第三遍（可重入版）跑完除一个没有任何 import 的端口文件；模型文件因此没被脚本建出来，手工补的。教训：脚本抛错前已写入的文件要靠「可重入 + 类型检查」兜底，不能默认「抛错 = 没动」。

**验证**：9 个 workspace 类型检查通过；nm-style PASS（补了 `WorkplaceBlockManager.clearSessionKkv` 的端口实现保留标注）；test/architecture 103 过 2 红（已知两条）；公开入口快照 66 条 65 过，1 红（duplicate-export-consistency：registry 包路径 vs 相对路径的实例一致性，在 HEAD 状态下同样红，与本轮无关）；prompt-usage 3 / session-prompt-input 3 / builtin-tools 7 / vfs-edit-lock 6 全绿。
**留给测试轮**：旧测试里引用 `AgentTurnScope` / `SessionPromptScope` / `PromptPreviewScope` / `SessionWorkplaceBlockScope` 的用例。

## 第 34 轮（12-30）：重复模型盘点（只探索，未改代码）

**用户**：`PromptLlmInput` 缺工具定义有问题；prompt / model / agent / session 域的 interface / class / type 很多重复相似，探索一下能否收敛。

**方法**：三个 Explore 子代理分域并行（prompt+llm / agent+tool+mcp+skills / session+run-state+kkv+usage），主代理逐条抽查关键结论。

**抽查属实**
- `PromptLlmInput`（api/model/prompt/prompt-render-context.ts:61）= `LlmRequestContent`（api/model/llm/index.ts:38）去掉 `tools?`，严格子集；后者注释已写「两边永远是同一个东西」。
- 同形状多名字：`{projectId, sessionId}` 还有 `EstimateSessionParams`（prompt-usage.manager.ts，即本轮自己写的入参）、`SessionRunAcceptInput`（session-run-unit.manager.ts:51，字段序相反）、`SessionRef`（事件载荷）；`ToolRunScope.session` 是内联字面量（tool-context.ts:40）。
- 手机端手抄（根因：核心 `api/model/chat/index.ts` 不导出这些类型，手机端只能自己声明）：`SessionPromptInputBundle`、`ComposerSendIntent` / `ComposerSendIntentInput` / `ComposerSendScanOutcome`（chat.port.ts）、`RunStateWritethrough`（对应核心 internal 的 `RunStateWritethroughCoalescer`）、`AgentMode`（lib/model/agents/agent-editor-form.ts:11，与核心同名并存）。
- 手机端手写子集：`AgentRunOptions` = 核心 `RunAgentTurnOptions` 去掉 4 个字段；`SessionStreamStartOptions` = 它 + `onSettled`。
- 核心内部重复：`ComposerSendIntent(Input)` 在 api/model/chat 与 component/chat/composer-send-policy.ts 各一份；`PersistentStateService`（服务端口）与 `PersistentState`（仓储端口）13 个方法逐字一致；`SessionRunStateStore`（manager）是 `SessionRunStateService` 的窄复述；`SessionFinalRateInput` 与未导出的 `StreamFinalRateSnapshot` 同 4 字段。
- `SessionAgentMeta`（核心 api/model/agent）只有桶导出、零真实消费者；手机端 `ChatAgentMeta` 是它的形状 + `tokenLabel`。
- 近似但应保留：`AgentDefinition` vs zod wire 文档、`ToolDefinition` vs `McpToolDefinition`、`McpStoredTool`（库内行）、`ParsedSkillFrontMatter` vs 写回 patch、各 SQL 聚合行、`PromptPreviewSegment` vs `PromptTextCardData`、`PersistTextPromptBlock` vs `DynamicPromptBlock`、`MobileScopeSnapshot`（字段可空）。
- 子代理互相矛盾处已核实：agent 域报告称 `ChatAgentMeta` 是 `SessionAgentMeta` 的复制、session 域报告称无核心对应——前者对（核心那份是死的）。

**自我更正**：第 33 轮称「9 处内联全部换掉」不完整——漏了带 `readonly` 的写法：核心 `ToolRunScope.session` 1 处、手机端手动压缩链 4 处（manual-compaction.manager / service / port、messages.port）。`hooks/common/types.ts:24` 的可空路由参数不是同一形状，不算。

**建议收敛顺序（待负责人点头）**：① `PromptLlmInput` 并入 `LlmRequestContent`；② `SessionScope` 收编 `EstimateSessionParams` / `SessionRunAcceptInput` / `ToolRunScope.session` / 手机端 4 处内联，`SessionRef` 改别名；③ 核心 chat 桶补导出 → 删手机端 4 组手抄；④ `ComposerSendIntent` 两份合一、`PersistentStateService` 改再导出、`SessionAgentMeta` 删或并；⑤ 手机端 `AgentRunOptions` / `SessionStreamStartOptions` 用 `Pick` 从核心派生。

## 第 35 轮（12-30）：重复模型收敛落地（第 34 轮五批）

**用户**：「全做吧」。

**已落地**
- 批 1：`PromptLlmInput` 删除，全部改用 `LlmRequestContent`（构建器产物 / 引擎产物 / 核心与手机的组装产物类型）。`api/model/prompt` 出口撤出该类型。
- 批 2：`SessionScope` 收编 `EstimateSessionParams`（读口入参直接用 SessionScope）、`SessionRunAcceptInput`、`ToolRunScope.session`、手机端手动压缩链 4 处内联；`SessionRef` 改为 `SessionScope` 的别名（事件载荷保留名字）。
- 批 3：核心 `api/model/chat` 桶补导出 `SessionPromptInputBundle` / `ComposerSendIntent` / `ComposerSendIntentInput` / `ComposerSendScanOutcome` / `StreamFinalRateSnapshot`；手机端四组手抄删除（组装产物、composer 三型、`AgentMode`）；核心提示词服务端口与实现的产物类型改从模型引，管理器不再转出。
- 批 4：composer 三型归 `api/model/chat/composer-send-intent.ts`（组件层副本、管理器里的扫描产物类型删除）；`SessionFinalRateInput` 删除、改用导出的 `StreamFinalRateSnapshot`；死的 `SessionAgentMeta` 连文件删除（两个桶出口同步）。
- 批 5：手机端 `AgentRunOptions = Pick<RunAgentTurnOptions, 六项>`，`SessionStreamStartOptions = AgentRunOptions & { onSettled? }`。
- 公开入口变化：`model/prompt` 撤 `PromptLlmInput`；`model/chat` 增 5 个类型；`model/agent` 与 `service/agent` 撤 `SessionAgentMeta`。

**没做 / 撤回（有依据）**
- `PersistentStateService` 改「仓储端口再导出」被 `service-no-storage` 守卫拦下（规则①：api/service 不得 import internal/domain/repository）——已撤回原样。它仍是 13 个方法的逐字副本；真要收，得像偏好那次一样退役这层服务壳（登记表行 + 手机端消费者），需负责人单独拍板。
- `SessionRunStateStore`（manager）不并 `SessionRunStateService`：核心里没有任何 manager 引 api/service 类型的先例，层规则是真的。
- 手机端 `RunStateWritethrough` 手抄保留：核心那份在 internal 组件里、不在公开面；为一个手机本地契约去扩公开面不划算。
- 顺手发现但未动：手机端 `SessionPromptInputService.build` 仍声明可能返回 null（核心已非空），注释里的「分段弃权」已过时——留给后续。

**过程**：第 34 轮的自我更正属实——带 `readonly` 的 5 处内联这次才清掉。批 1–2 脚本漏删 `PromptLlmInput` 定义块（文档注释文字与预设不符），被类型检查抓到后手工修；批 3–5 改用「全部内存计算 + 每处核对命中 + 统一写盘」的脚本，四次被核对拦在写盘之前（锚点差异：模型层类型没写 readonly、类型别名以 `};` 结尾、一个类型是引入而非声明），均未产生半途写入。写盘后类型检查又抓到两处：扫描服务实现仍从管理器引扫描产物类型；手机端 `AgentMode` 只转出未引入。

**验证**：9 个 workspace 类型检查通过；nm-style PASS（补了 `PromptBuilder.llmInput` 的保留标注）；test/architecture 103 过 2 红（已知两条）；公开入口快照 65/66（已知那条实例一致性）；prompt-usage 3 / session-prompt-input 3 / builtin-tools 7 / vfs-edit-lock 6 全绿。
**留给测试轮**：引用 `PromptLlmInput` / `EstimateSessionParams` / `SessionRunAcceptInput` / `SessionFinalRateInput` / `SessionAgentMeta` 的旧测试，以及手机端按旧的手写类型写的 jest 用例。

**提交（第 31–35 轮）**：`342bfe48e`，已推送；负责人自改的 `docs/Iterations/implementation-simplification/spec.md` 与 `.openidea/` 照旧未带。
