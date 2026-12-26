---
date: 2026-12-24
topic: 协议层去 hack + 纯改名类型别名清理（37 个）
tags: [llm-protocol, openai, anthropic, gemini, type-alias, 分层, 守卫]
---

## user

逐段点评协议层代码：出站消息不能是 `Record<string, unknown>`、解析器收尾不该返回半成品、环境变量不该出现在请求体拼装里、`readPath` 这种通用工具要归位；随后要求把全仓「纯改名」的类型别名全部清掉，包括「同一个形状在两层各起一个名」的那一类——分层问题暂时没时间处理，但要提前暴露出来方便之后处理。

## assistant

### 协议层（提交 4c14acc38）
- OpenAI 出站消息改成按角色分四种形状的 `OpenaiChatMessage`（独立文件 `openai-chat-message.ts`）；`chatMessagesTo` 对块单次循环；出站请求体有逐字节对比测试守着，**键的顺序是契约的一部分**（助手消息里 `content: null` 排在最后）。
- 三家流式解析器：构造函数公开、`finish` / `finishPartial` 直接返回 `LlmChatResult`。`create(options = {})` 删掉后构造函数要补同样的默认值，否则 `new X()` 不传参会炸。
- `ToolArguments.parse` 返回 `Result`；`ThinkingBodyCodec` 每个协议一个写入函数；`tool_choice` 固定 `auto`。
- 门禁「导出名要带文件名里的词」：这个目录的既定拼写是 `Openai`（不是 `OpenAi`），映射器因此叫 `OpenaiContentMapper`。

### 别名清理（提交 fc78a241e，139 个文件）
- 判据沿用风格文档：只有「名字本身表达别的意思」或「隔开依赖方向」的才留。最终留 1 个 `TokenCounterKind = TokenizerFamily`（协议观测词汇），另 2 个是给 `string` 起语义名，不计。
- **同名的坑**：手机端 `TranscriptRow` 有两个——webview state 里的是 `MessageRow` 的别名，`ChatTranscriptBridge.ts` 里是独立类型；`StreamCheckpoint` 的类型在 state、同名的值在 stream-checkpoint。按名字全文替换会改坏，必须只动类型位置并逐标识符对照改动前的行。
- **值与类型同名**（手机端 6 个 `X = XContract`）：`XContract` 只是逻辑层文件里的局部导入别名，模型文件导出的类型名就是 `X`。只用到类型的消费方改成从模型文件导入；值和类型都用的文件写成 `import type { X as XContract } from 模型文件`。
- **暴露出来的分层点**：`AnnotateDraftService` 三处同名（核心包接口、手机端端口接口、手机端实现类）。仓储层引用核心包接口处用带前缀的局部导入别名 `CoreAnnotateDraftService`。
- **没动、留给负责人定**：架构守卫「存储暴露守卫」的黑名单按规范逐名写着 `SessionKkvService`。把它改成 `SessionKkvPort` 会让端口接口自己的声明变红（扫描面①包含 api/service 的 port），所以黑名单保持原名——该条现在对着一个已不存在的名字，等于空转。

### 工具与流程上的教训
- 用语法树按「类型引用节点」改名是安全的，按名字全文替换不是。
- 用编译器诊断找「导入不到」时，一条导入语句可能对应多条诊断，必须先按语句归并、每条语句只替换一次，否则两次替换叠加会把语句拼成乱码。
- 拆分 `import type { A, B }` 时，拆出来的那半边要保留 `type`，否则会造出「值导入」（手机端有守卫盯着服务实现层的值导入）。一共 11 处，扫描规则：不带 type 的单名字导入、名字是纯类型。
- 两端的类型检查读的是核心包**构建产物**里的声明文件，核心包每改一次都要先构建再查两端。
- 桌面端渲染层有独立的类型检查（`typecheck:renderer`）和棘轮守卫，不在 `npm run typecheck` 里；棘轮在提交版本上本来就是红的（115 条，基线 0），本次降到 113，零新增。
- 验证口径：核心包、桌面端、手机端全量测试各存一份失败名单，改动后逐条比对（新增 / 消失），不只看总数。本次三端新增 0、消失 0。

### 存量失败测试（两个子代理，并发 1；只改测试目录，生产代码零改动）
- 桌面端（6 个提交，0cc8fb761 … cdbe0d8b9）：747 / 655 / 52 / 取消 40 → 807 / 729 / 57 / 取消 21。根因是 `test/core-shim.ts` 三条死引用让 9 个文件加载即崩；`createBlank` 后端版已随「新建改前端草稿」移除，测试侧用夹具 `test/agent-blank-fixture.ts` 复刻。失败数看似 +5，是崩溃消除后原先没被计数的用例暴露出来的。
- 手机端（6 个提交，48cf9681d … 8996eb4a1）：3391 / 3018 / 373 → 3439 / 3187 / 252。删 4 个测试文件（search 三个屏幕、`mcp-request-adapter`，被测模块已不存在）。
- 独立复核方法：把测试目录临时换回旧版本带 `--json` 跑一遍基线，再和现在的 JSON 逐用例比——桌面端「原通过现失败」0 条；手机端修好 116、仍失败 252、另 5 条属于被删文件，回归 0 条。
- 教训：临时 `git checkout <旧提交> -- 目录` 之后，`git checkout HEAD -- 目录` **不会**删掉旧版本独有的文件（它们会以「已暂存新增」留下），要另外 `git rm --cached` 并删盘。子代理留下的未跟踪分析文件（脚本、`out-*`）用完要清。
- 待负责人定（子代理上报，未动）：桌面端剩 30 条顶层失败分六簇（agent-registry 契约、MCP 连接、Skills 重构、agentMeta 三态字段已删、prompt tokens / 会话输入、零散渲染层断言），删还是改写；桌面端 T-DA3「run 在途四层防护」探针不翻真，疑似生产埋点没触发；手机端 `session.service.copy` 没有重复点击拦截（T-M5 期望 `SESSION_COPYING`）；手机端界面层引用了约 112 行不在 `CORE_UI_TOOLS` 白名单里的核心包值符号（如 `MCP_ID_PATTERN`、`ErrorMessage`），是界面层越界还是白名单没跟上。

## user

「按你建议来吧，我只审核源码。」——授权按上一轮汇报的建议继续：`LlmHttpClient` 方法加 `start` 前缀；桌面端剩余 30 条失败测试按「功能还在就改写、已整体移除才删」处理并查清 T-DA3；手机端剩余 252 条同样口径；手机端两个生产问题直接改，负责人只审核生产代码改动。子代理仍然并发 1。

## assistant

### 已完成并提交（均未推送）
- `cdece68c1`：`LlmHttpClient` 四个方法加 `start` 前缀（`startGetJson / startPostJson / startPostSse / startFetchRaw`），19 处生产调用点跟随。改名的硬理由：驱动传输层的 `HttpTransport.postSse` 与它**同名不同义**（一个调用即发请求、返回在途句柄；一个返回 `Promise<void>`、等流结束）。传输层那组名字不动。测试里不带类型标注的替身对象编译器认不出来，必须跑全量测试才能发现。
- `7f9e2443f`（生产改动 1 行）：手机端 `session.service.copy` 的重复点击拦截早就有，但 `try` 里没有 `await`，`finally` 在请求刚发出时就清掉了标记，拦截等于不存在。补上 `await`。测试里断言 `resumeCopies` 的两条是过时断言（该方法已在 `326f5edf3` 随后台搬运收进核心包而移除）。
- `cebd5e3a0`：手机端界面层「越界引用核心包值符号」22 处，逐个核实 17 个符号全部住在模型层或通用工具层、无共享状态，结论是**白名单没跟上**（技能重写、网站搜索重写、智能体编辑器重写之后新进来的无状态符号），不是界面层越界。按白名单既有先例登记，守卫 194/1 → 195/0。
- `63ae0ab12`（子代理）：核心包共享夹具 `core.get("agentRegistryManager")` → `agentService`，播种改 `AgentService.insert(new Agent(...))`，21 个测试文件的陈旧导入归位。独立复核：核心包全量通过 2225 → 2726、取消 690 → 0，改动前通过的 2671 条现在失败 0 条；七道门禁、核心包类型检查全过。
- `f66a144c8`：夹具里的变量与上下文字段跟着改名 `agentService`（名实相符）。

### 新暴露：核心包测试债比预想大得多
夹具修好后原先被整文件取消的 690 条用例第一次真正跑起来，核心包全量失败 352 → 560。分类：与 agent 行名有关的约 61 条；messages / skills / rules / sessions / conn 服务接口腐化约 190 条；30 多个死模块导入 156 条；其它死行名（`repositoryManager`、`conn` 等）一批。**不在这次范围里，留负责人定**。

### 流程上的教训
- 续跑子代理（`SendMessage`）之后用阻塞等待，等待被打断时续跑会一起被掐掉，而且**不留任何痕迹**（无输出、无提交、工作区干净）。判断子代理是否真跑过要看它的输出文件修改时间和提交记录，不能只看「已续上」的回执。
- 进程重启后旧的子代理句柄失效，只能新派；新派的口径必须自包含（路径、命令、基线数字、红线、迁移套路、汇报格式都要写全）。
- 当前状态：桌面端剩余收尾已重新派出（后台运行中）；手机端剩余 252 条排在它之后。

### 待负责人定
- 核心包约 500 条跨子系统测试债：按簇排期修，还是先搁置。

## user

「应该把剩下的失败全部修好。」——范围扩大：核心包约 500 条跨子系统测试债也纳入修复。并发仍为 1。另问 `LlmHttpClient` 加 `start` 前缀的改名原因是不是测试失败。

## assistant

- 如实回答：改名**不是**因为测试失败，也没有任何缺陷。起因是负责人读 `this.http.getJson(...)` 时误以为拿到的是请求结果，人家提议加 `start` 前缀，负责人回「按你建议来吧」。`HttpTransport.postSse` 同名不同义是动手时查到的附带理由，只说明两个名字值得分开，不是触发原因。性质是可读性改动，可逆（一次机械替换）。
- 排队：桌面端剩余（后台进行中）→ 手机端剩余 252 条 → 核心包剩余约 560 条。子代理口径沿用「功能还在就改写、已整体移除才删、每条删除有依据、不许放宽断言」；核心包这一轮放开「只改测试目录」的限制前，涉及生产代码的改动仍要单列给负责人审核。

## user

「你还记得昨晚我给你的任务吗？就是 class 化那件事？……看起来你都没干啊？」——贴的是 OpenAI 仓储里 `withSystemMessage` 的字面量、非流式解析里 `blocks.push({ type: "tool_use", … })`。

## assistant

- 认账：出站消息只做到「`Record<string, unknown>` 换成按角色区分的类型」，构造仍是对象字面量，没有按临时准则 3.3（同一组数据要么裸值、要么只有构造的类）改成类，而且当时没把这个取舍说出来。
- `3af7112ec`：OpenAI 出站消息改成只有构造函数的类——`OpenaiSystemMessage / OpenaiUserMessage / OpenaiAssistantMessage / OpenaiToolMessage`、`OpenaiTextPart`、`OpenaiToolCall`，`OpenaiChatMessage` 是四者的联合。仓储的 `withSystemMessage`（一行、两个调用点）内联进 `chat`。
- 唯一的线上差异：无正文的助手消息序列化时 `content: null` 从最后一个键挪到 `role` 之后（JSON 键序无语义），出站样本对齐。两条拿类实例和普通对象严格比较的测试改成先展开再比。`if (!mapped.ok)` 那处提前返回外层是在途请求的壳、不是 `Result.err` 形态，脚本不认例外，现场写了 `keep-branch`。
- 验证：核心包整包 3286 / 2726 / 560，和改动前逐条一致；两端类型检查 0 错误；七道门禁全过。
- 教训：类实例与普通对象做严格比较会连原型一起比，改成类之后要把这类断言先展开；脚本用字符串替换时默认只换第一处，锚点要先数清楚。
- 没做的：入站内容块（`tool_use` / `tool_result` / `thinking`）仍是接口加字面量，生产代码 36 处、测试 333 处，属于落库模型，留负责人定。

### 桌面端第二轮（子代理做完，主代理复核并代为提交 `064d61438`）
- 结果：807 / 729 / 57 / 取消 21 → **840 / 840 / 0 / 0**；主进程与渲染层类型检查都是 0 错误（渲染层棘轮首次真绿，起因是 `agent-blank-fixture.ts` 把 `Result<Agent[], …>` 当 `Result<void, …>` 返回）；七道门禁全过；主代理独立重跑核对一致。
- 根因几乎都是「生产代码重构后测试桩还卡在旧接口」：消息 / 会话读写口改名、技能域重构、智能体服务迁移与 DTO 契约、agentMeta 已删字段、`search` 工具改 `website`。
- 删 2 个文件：`search-engines-view.test.tsx` 与替身 hook，被测页面已随 `dcc13bf74` 整页删除。
- T-DA3 根因：测试靠包住 `listBySession` 驱动「取可见历史」，读口在 `c902836ec` 改名 `queryByParams` 后包装拦不到，四个埋点探针因此不触发——测试过时，不是生产缺陷。
- 子代理报了「完工」却**一个提交都没做**，18 个文件留在工作区；复核时必须看 `git log` 和 `git status`，不能只信汇报里的数字。

### 手机端第三轮（子代理 7 个提交 `0d8f8c01c` … `0a3816f54`，主代理复核通过）
- 结果：3597 / 3470 通过 / 127 失败（24 个文件）；主代理独立重跑一致，与两份基线逐用例比对「基线通过、现在失败 = 0」；手机端类型检查 0 错误、两个网页图层构建和七道门禁全过。
- 33 个文件全在测试目录，无删除文件；消失的 35 个用例名里 33 个是改名，少掉的两条都有依据：`agent-yaml.service` 的「拒绝非 YAML 文件名」搬到了 `yamlDocumentManager`（`yaml-document-pick.test.ts` 有覆盖）；`agents-settings-screen` 的「新建失败只提示」依赖的 `createBlank` 已不在生产代码里。
- 复核方法沉淀：jest 用 `--json --outputFile=<完整路径>` 出逐用例结果再比；除零回归外还要比「用例名消失」，按文件看条数增减，条数减少的逐条追依据。Node 在 Windows 上把 `/tmp` 解析到 `D:\tmp`，给 Node 的路径要用完整形式。
- 第四轮已派出，范围是剩余 24 个文件（含需按新架构重写的 6 件和两个静态守卫；守卫只判断不中和）。

### 手机端第四轮（子代理 7 个提交 `bd18f54a4` … `72eb71d18`，主代理复核通过）
- 结果：127 条失败 → **28 条**（3592 / 3564 通过），主代理独立重跑一致，「动手前通过、现在失败 / 现在消失」都是 0；类型检查 0 错误、两个网页图层构建和七道门禁全过。21 个文件全在测试目录。
- 删 1 个文件 `mcp-servers-screen-connect-round.test.tsx`（进页自动发起一轮连接）：`connectUnconnected` 在全仓生产代码里已不存在（随 `7bcf7c3b4` 的 MCP 重构移除）。子代理汇报里漏了这条删除——复核时 `--diff-filter=D` 必查。
- 剩余 28 条 = `skill-form-screen` 25 条（屏幕重构后测试整体过时，需按现行架构重写）+ 两个静态守卫 3 条。
- 静态守卫的判断（主代理亲读核实）：
  - `constructor-form-static-guard` 判为生产违规：`session-stream-unit.ts` 的 `SessionStreamUnitOptions` 里，窄口 `SessionStreamMessageStore` 用 `Parameters<MessageRuntimeService['queryByParams']>[0]>` 从核心服务类型派生参数类型，被规则③「构造参数类型不许含服务依赖」抓到。是否算「管理器注入窄口」的例外，留负责人定。
  - `settings-copy-static-guard`：6 处编程期诊断（`SkillFormScreen` 5 处 `assert`、`WebsiteSiteDetailScreen` 1 处 `log.warn`）没登记进守卫自己的豁免清单，另 2 条豁免已过期。第五轮让子代理亲读核实后按守卫的机制登记 / 清理。
- 第五轮已派出：重写 `skill-form-screen.test.tsx` + 处理 `settings-copy` 守卫的登记缺口。

### 手机端第五轮（子代理提交 `621c839cc`，待主代理复核）
- `skill-form-screen.test.tsx` 整文件重写（33 用例 25 红→0）：旧端口替身（createSkillDoc / updateSkillInfo / moveSkill / deleteSkill / listSkills / skills.projects.list）全部换成现行取件面 `Container.get('skills')` 的 queryByLocation / insert / updateByParams / deleteByParams + 独立 `projectService.list` 槽；断言改成现行行为——提交入口统一 `insert({skill, files})`（查重住核心，端上只验转调实体）、改名/换域/描述都是 `updateByParams(location, 实体.with({…}))`、导入未改表单时实体 source 是包内 SKILL.md 原文、展示名与目录名等值时模板不写 displayName 字段。「保留名」分支随门拆除（error-codes.ts 107007 退役注释为据）不再断言，重名失败改断言现行 `SKILL_ALREADY_EXISTS` + descriptor 文案链。
- `settings-copy-static-guard.test.ts` 按守卫机制登记/清理：新增 `SkillFormScreen.tsx`（3 片段覆盖 5 处 assert 不变量）与 `WebsiteSiteDetailScreen.tsx`（网站站点创建意外中止 log.warn）两条豁免；删 2 条过期登记——`McpServersScreen.tsx` 的「意外中止」与 `lib/logic/mcp/mcp-request-adapter.ts` 整条，均随 MCP 重构 `7bcf7c3b4` 失效（前者文案已删、后者文件已不存在，全仓 grep 无该字符串）。守卫 2 红→0（5/5 绿）。
- 全量核对：mobile 全量 3592 用例 / 3591 通过 / 1 失败，唯一失败是 `constructor-form-static-guard`（第四轮留负责人裁定那条）；逐用例比对基线（HEAD 旧文件 25 红 / 8 绿）：8 绿全保留（1 条随接口退役改名），25 红全有着落，条数 33→33 无消失。比对产物在 `.zcode/mobile-b2-{baseline,after,full-after}.json`。
- 门禁：encoding / ci-gates / public-ownership / namespace / branch / tmp-rule / throw-audit / iife 八项全 PASS；nm-style check --include-tests 按「规则名+符号名」对齐 HEAD 零新增（旧文件 6 条 service.* 死账随重写消失）；mobile 官方 typecheck 0 错误、含测试目录的全量 tsc 下本次两文件 0 错误（仓库存量 190 条与本次无关）；webview 两层构建 GREEN。
- 工作区另有他人遗留的 `worktree` 文件改动（本次动手前就在），未纳入提交。

### 主代理复核第五轮（通过）
- 独立重跑一致：3592 / 3591 通过 / 1 失败，唯一失败是 `constructor-form-static-guard`；「动手前通过、现在失败 / 消失」都是 0（一条通过的旧用例随 `moveSkill` 退役改名为「不调 updateByParams」）。
- 守卫改动核过：登记的是 4 个具体的诊断文案片段，删 2 条过期登记，守卫的反向断言保留，没有中和规则。
- 手机端类型检查 0 错误、两个网页图层构建和七道门禁全过。提交只含两个测试文件（`621c839cc`）。
- 子代理附带的两个生产死导入（`SkillFormScreen.tsx` 的 `useTheme`、`format-error.ts` 的 `Container`）未动，留负责人审核时顺手清。

## user

`mapped` 先赋默认值再覆盖的写法看不懂；`userContent` 是干嘛的、和 `history` 冲突吗？→「真有没有 history 的情况吗？不是瞎掰的？」→「删除吧，纯粹的无效代码。子代理什么进度？要不要先停下？」

## assistant

- 两者二选一、`history` 优先：`userContent` 只在「没给历史」时用来拼单条 user 消息。OpenAI 仓储写成「先默认、有历史再覆盖」是为了让失败返回只写一遍，但比另外两家的 `if / else` 难读。
- 全仓查证（不是推测）：生产里构造 `LlmChatRequest` 只有 `agent-runner.manager.ts:639` 一处，恒为 `userContent: ""` + `history: llmMessages`；调协议层只有 `agent-runner.manager.ts:654` → `llm-protocol.manager.ts:23` 一条链；当前用户输入在运行前先写进会话消息表（`run-agent-turn.service.ts:1012`），再由提示构造器装进 `messages`，所以它本来就是历史的最后一条。**不存在「没有历史」的生产场景**，`userContent` 是无效字段。
- 如实更正：上一条说「那个分支根本走不到」下早了，历史要过导出归一、思考剥离、孤立工具结果归一三道处理，没有逐个证明不会清空；能确定的只是走到也是发一条空正文的 user 消息。
- 负责人拍板：删除 `userContent`。方案：`history` 改必填；运行器断言历史非空（为空应报错而不是发空请求）；三家仓储各去掉一个分支；测试里作为请求字段写的 `userContent:` 有 52 处、19 个文件，改成传 `history`。
- **注意同名异物**：`RunAgentTurnService.run(scope, userContent, options)` 的参数也叫 `userContent`，那是本轮用户输入，不删。
- 时机：核心包子代理正在跑（已交 4 簇、手头 7 个测试文件未提交，全在 `packages/core/test`），它的全量比对读构建产物，此时改源码会搅乱它的验证，所以等它这一轮回来、复核之后再做。

## user

终止了核心包子代理（「干成什么样是什么样，测试先不管了，之后再说。先搞 content」），要求先删 `userContent`。

## assistant

- `bf3e410bb`（25 个文件）：`LlmChatRequest` 删 `userContent`、`history` 改必填；三家仓储各去掉「没有历史就拼单条 user 消息」的分支；运行器在发请求前断言历史非空。OpenAI 那段「先默认再覆盖」的写法随之消失。
- 测试：新增 `packages/core/test/helpers/user-message.ts`（`userMessage(text)`，用 `ChatMessageData.builder()`）；把一句话当 `userContent` 传的 46 处请求改成 `history: [userMessage("…")]`，另有 2 处请求对象本来就带 `history`、只删该行。手机端 `llm-stream-timeout.test.ts` 一处同改（从核心包构建产物导入消息类——公开出口里的 `ChatMessageData` 只有类型，运行时没有 `builder`）。
- **同名异物、不要动**：`RunAgentTurnService.run(scope, userContent, options)` 的参数、桌面端测试里 `Agent.run({ userContent })` 的入参、`run-agent-turn-abort-registry.test.ts` 里旧式替身的参数名。
- 藏得最深的一处：`openai-content-mapper.test.ts` 的辅助函数用「强转两次」塞请求，编译器从不检查，跑测试才炸（`messages is not iterable`）。已改成正常类型并去掉强转。
- 顺手还了一笔自己的债：上一轮出站消息改成类后，`openai-content-mapper.test.ts` 里 6 处 `reasoning_content` 在联合类型上取不到（测试目录不在常规类型检查里所以没发现），加了 `reasoningOf` 收窄。
- Gemini 的提前返回挪到方法开头后被分支门禁点名，和 OpenAI 同样加了 `keep-branch` 标记。
- 验证：核心包整包 3532 / 3297 / 235，「动手前通过、现在失败」0 条；桌面端 840 全过、两层类型检查 0 错误；手机端 3592 / 3591 / 1 与之前逐条一致；七道门禁全过。
- 复核方法上的两个坑：`tsconfig.test.json` 是增量编译，第二次只报改过的文件，不能当总数用；关掉增量会被拒绝（composite），那条「唯一错误」就是拒绝信息。要看全量得按原配置完整跑，再按「文件 + 报错内容」比对（行号会因插行变化，不能带行号比）。
- 核心包子代理被终止时的现场：已提交 4 簇（`2c2e9e037`、`127d6aee9`、`6836a3202`、`a5ff71f58`），另有 13 个测试文件改了没提交，留在工作区里**未复核**；主代理这次提交按路径走，没带它们。

## user

「1 改；2 什么？看不懂；3 这又是什么？上下文呢？」——同意入站内容块改成类；指出主代理对两件待定事项的描述没有带上下文，读不懂。

## assistant

- 自我纠正：汇报「待负责人定」的事项时必须自带上下文（是哪条规则、哪段代码、为什么会被点名、有哪几条路），不能用「守卫第 N 条」这种只有主代理自己懂的指代。
- 入站内容块改成类：实际规模比先前报的大——生产代码约 100 处、29 个文件（横跨核心包、桌面主进程与渲染层、手机端），测试约 1000 处；先前说的「36 处」只数了三种块、漏了文本块。分两步派子代理：第一步只把五个块从接口改成类（只有公开只读字段，对象字面量仍可按结构赋值，零行为变化）；第二步用编译器按上下文类型判定，把调用处换成构造函数（正则会误伤 OpenAI 出站文本段、提示块等同名 `type` 字面量）。
- 设计要点（写进了任务）：可选字段用 `declare` 且只在传了时赋值（ES2022 类字段会把未赋值的可选字段定义成 `undefined` 自有属性，影响严格比较、`in`、展开）；构造函数按接口声明顺序赋值（保序列化键序）；落库格式读回来是普通对象，读块只能靠 `type` 判别、不许用 `instanceof`；两端的导入方式照 `TextBlocks` 先例。
- 两件待定事项的事实（已在答复里用代码讲清）：
  - `constructor-form` 守卫：`SessionStreamUnit` 由 `session-stream-unit-manager.service.ts` 构造，`messageStore: this.messages` 注入；窄口 `SessionStreamMessageStore` 的参数类型写成 `Parameters<MessageRuntimeService['queryByParams']>[0]>`，守卫按「构造参数类型的 import 来源」判定，看到核心包 service 就报。传的是窄口不是服务对象，但按规则字面算违规。待负责人在「改成取值属性取件」「参数类型写成显式形状」「给守卫加例外」里选。
  - 存储暴露守卫（`packages/core/test/architecture/store-not-exposed.test.ts` 等 4 个测试共用一份 `STORE_DENYLIST`）：黑名单里有 `SessionKkvService`，这个名字在生产代码里已不存在（0 处），现在叫 `SessionKkvPort`（`api/service/session-kkv/port/session-kkv.port.ts`）。黑名单对着一个不存在的名字等于不查；但 `SessionKkvPort` 是服务层自己的接口，加进黑名单会让它自己的声明命中。待负责人定黑名单该盯现在的哪个名字。
- 被终止的核心包子代理留下 13 个未提交、未复核的测试文件（`test/agent/` 7 个、`test/service/agent/` 6 个），新的子代理被告知不读不改不提交。

## user

「听不懂什么叫不管测试吗？我让你改源码，测试之后再说。」——终止了内容块子代理。负责人的口径是：**只改生产代码，一处测试都不要动**；「测试之后再说」对所有任务都适用，不是只针对某一批。

## assistant

- 认错：把「改测试」也排进了内容块改类的任务（先是在 userContent 那次改了 49 处测试，又给子代理写了批量改测试的步骤）。以后凡是负责人说「测试之后再说」，范围就是只动 `src`，测试变红只量不改、如实报数。
- `0a6e41009`（13 个源码文件，+123 −125）：`TextBlock / ThinkingBlock / RedactedThinkingBlock / ToolUseBlock / ToolResultBlock` 由接口改为类；核心包里造这五种块的 31 处改用构造函数。
  - 构造签名：必填按位置，可选收成对象放最后（`new TextBlock(text, { protocol }?)`、`new ThinkingBlock(text, { signature, protocol }?)`、`new ToolUseBlock(id, name, input, { signature, invalidArguments, protocol }?)`、`new ToolResultBlock(toolUseId, tool, result)`）。
  - 可选字段用 `declare` 且只在传入时赋值；赋值顺序为必填、可选、协议标记——**这一点是核对时纠正的**：旧代码是先造块再用展开补 `protocol`，`protocol` 实际排在最后，按接口声明顺序写会改变落库字节。运行时逐项核对 7 种形状的 `JSON.stringify` 与改动前一致。
  - 类只有公开只读字段、无方法：普通对象仍可按结构当块用，从库里读回的块照旧是普通对象，读块只能靠 `type` 判别。
  - **边界**：核心包对外出口只把这五种块当类型转出，两端（含渲染层经 `shared/ipc-types`）拿到的都是类型、经进程通信传的是普通对象，所以两端源码保持写对象字面量，不在本次范围。
  - 保持字面量不动的：数据库迁移脚本写的 JSON、厂商线格式、流式解析器的内部状态、界面视图构造器——它们都不是内容块。
- 改写方法：TypeScript 编译器 API 按「上下文类型」判定（`getContextualType`），正则会把 OpenAI 出站文本段、提示块等同名 `type` 字面量误伤；TS 6.0 没有 `getClassSymbols`。`map` 回调里 `return` 的字面量没有上下文类型（`agent-runner.manager.ts` 的工具结果块），要靠文字搜索兜底。
- 验证：核心包类型检查 0 错误、构建通过；七道门禁全过；桌面端两层类型检查 0 错误、840 全过；手机端类型检查 0 错误、两个网页图层构建通过、3592 / 3591 / 1 与之前逐条一致。
- **测试没动，如实报数**：核心包 3532 / 3297 / 235 → 3291 / 241，11 条由绿变红（6 个叶子用例加 5 个父用例），全部是严格比较把 `TextBlock { … }` 和 `{ … }` 判为不等，字段与值逐字相同，行为没变。等负责人说可以动测试时，把它们改成先展开成普通对象再比（和 `MessageUsage`、出站消息那两次一样）。
- 用 `sed` 改行把模型文件改坏过一次（构建失败），改回后核对无误；改源码文件优先用编辑工具，不用命令行正则。

## user

出站工具定义 `body.tools = req.tools.map((t) => ({ type: "function", function: {…} }))`「class 呢？怎么还是纯对象」；`SessionStreamMessageStore`「不知道是干嘛的，看起来设计有问题，怎么会依赖 service」；存储暴露守卫那件「先不管」。

## assistant

- `58597f32d`（5 个源码文件）：三家出站工具定义改成类——`OpenaiToolDefinition`（放在 `openai-chat-message.ts`）、`AnthropicToolDefinition`、`GeminiFunctionDeclaration`。Gemini 的 `toolsToFunctionDeclarations` 有测试在直接调用，负责人现在的口径是不动测试，所以方法保留、只换里面的写法（内联会让那条测试报方法不存在）。运行时核对三家的 `JSON.stringify` 与改动前一致。
- 验证：核心包 3532 / 3291 / 241，与这一步之前逐条一致；两端类型检查 0 错误，桌面端 840 全过；七道门禁全过。
- `SessionStreamMessageStore` 查清的事实：它是消息流单元回源读库用的窄口，管理器把 `this.messages` 交给单元；对「服务」的依赖只存在于类型写法——读口 `queryByParams` 的参数类型 `MessageQuery` 定义在核心包内部仓储端口（`internal/domain/repository/message/port/message.port.ts`），没有公开导出，手机端拿不到，只好用 `Parameters<MessageRuntimeService['queryByParams']>[0]` 借。手机端仓储层还有 30 多处用 `Parameters<XService[…]>` 写转调方法，那是有意为之（整条签名原样转发），不是同一个问题。
- 建议未执行：把 `MessageQuery` 挪到核心包模型层并公开导出，窄口直接写 `params: MessageQuery`，守卫自然通过。这会动核心包的公开面，等负责人点头。

## user

「挪吧」——同意把 `MessageQuery` 挪到核心包模型层并公开导出。

## assistant

- `372ac15e8`（13 个源码文件，+41 −31）：新建 `packages/core/src/api/model/message/message-query.ts`（仍是接口，纯查询条件，没有构造语义）；内部仓储端口 `message.port.ts` 删掉定义、改从模型层导入；`api/model/message/index.ts` 转出；核心包 8 处导入改到新路径；手机端 `session-stream-unit.ts` 的窄口与 `messages.port.ts` 直接写 `params: MessageQuery`，两处不再使用的 `MessageRuntimeService` 导入删掉。
- 结果：手机端 `constructor-form-static-guard` 自己变绿（4 / 4），守卫和测试都没动；手机端全量首次 3592 / 3592。
- 验证：核心包 3532 / 3291 / 241 与之前逐条一致；桌面端两层类型检查 0 错误、840 全过；手机端类型检查 0 错误、两个网页图层构建通过；七道门禁全过。
- 遗留（测试侧，按口径没动）：`packages/core/test/chat/message-query.test.ts` 仍按旧路径 `import type { MessageQuery }`，运行时无影响（类型导入会被擦除），测试目录的类型检查会报一条。
- 这条修的是「公开读接口的参数类型没有公开」这个分层问题；手机端仓储层其余 30 多处 `Parameters<XService[…]>` 是整条签名转调，有意为之，不在其列。

## user

「`ChatMessageData` 能不能直接改名 `ChatMessage`？感觉没必要非得带个 data」→「改吧」。

## assistant

- 查证：全仓没有现成的 `ChatMessage`，不撞名；它是核心包 `api/model` 里**唯一**带 `Data` 后缀的类，兄弟模型都不带；没有字符串里的用法；没有守卫钉这个名字。
- `0b49c18dd`（66 个源码文件，249 行对 249 行，只改三端 `src`）：`ChatMessageData` → `ChatMessage`（265 处），`ChatMessageDataBuilder` → `ChatMessageBuilder`，`ChatMessageDataFields` → `ChatMessageFields`。源码侧验证：三端类型检查 0 错误、核心包构建通过、七道门禁全过、手机端两个网页图层构建通过、桌面端 840 全过。
- **估错了测试影响，如实记下**：事先对负责人说「只有 11 处当值用的测试会变红，其余纯类型引用照常能跑」。实际核心包有 18 个测试文件整份加载失败、134 条之前通过的用例没被报出来（核心包 3532 / 3291 / 241 → 3436 / 3179 / 257）。原因：几处**测试辅助文件**里写着 `ChatMessageData.builder()`（例如主代理自己建的 `test/helpers/user-message.ts`），辅助文件加载失败，引用它的测试文件就全部起不来。按用例名比「之前通过、现在失败」是 0，是因为这些用例是「消失」而不是「变红」——**比对必须同时看总数和「消失」，不能只看变红**。手机端 1 条变红（`llm-stream-timeout.test.ts`，也是主代理改过的）。
- 用 `sed -i` 做整词替换把 `message.ts` 的 Windows 换行改成了 Unix 换行（只有它一个文件是 CRLF），差异显示整文件变化；已还原。批量替换后要按「文件 + 换行风格」和 HEAD 对一遍。
- 等可以动测试时：测试里 259 + 111 处 `ChatMessageData` 改名，重点是辅助文件。

## user

先质疑上一轮的说明（「你改干净没有？」），再改主意：「ChatMessage 改成 NovelMasterChatMessage，和外部协议区分开」。

## assistant

- 对「改干净没有」的直接回答：源码残留 0 处、全部已提交；测试里还有旧名字 357 处，其中真正让测试起不来的只有 3 个文件 10 行（`test/helpers/user-message.ts`、`test/chat/message-from-row.test.ts`、手机端 `llm-stream-timeout.test.ts`）。负责人问「改干净没有」时要先给一句结论，再给依据。
- 提交（66 个源码文件、249 行）：`ChatMessage` → `NovelMasterChatMessage`（265 处），`ChatMessageBuilder` / `ChatMessageFields` 加同样前缀。其余 `ChatMessage*`（`ChatMessageDto`、`ChatMessageDescriptor`、`ChatMessageKey`、`ChatMessageSql` 等）不在指示范围内，未动。
- 这次用 Node 脚本替换并逐文件比对换行风格（变化 0 个）。验证：三端类型检查 0 错误、核心包构建通过、桌面端 840 全过、手机端两个网页图层构建通过、七道门禁全过。
- 测试口径不变：没动测试。测试侧最终要一次性改到 `NovelMasterChatMessage`（现在测试里是 `ChatMessageData`）。

## user

贴 OpenAI 出站映射里「工具结果先发、再拼 content」那段问逻辑；听完让人家调整读着别扭的两处。

## assistant

- 逻辑：nm 一条消息里可混多种内容块，OpenAI 装不下混排，所以一条消息拆成——`tool_result` 各成一条 `role: tool` 消息、`tool_use` 进 `tool_calls`、assistant 的 thinking 进 `reasoning_content`、文本进 `content`；三者皆空的消息不发（兼容网关回 400）。
- 只改了空串哨兵（提交 `OpenAI 出站正文用 null 表示没有正文`）：`blocksToMessageContent` 无文本块返回 `null`，`chatMessagesTo` 去掉 `let content = ""` 再覆盖、以及两处 `content === "" ? null : content`。
- 思考块那处**没动**：`chatMessagesTo` 已把 thinking 收走，`blocksToMessageContent` 里「遇到 thinking 报错」只有直接调用才走得到；但有测试在断言这个报错（`openai-content-mapper.test.ts` 177 行），负责人要求不动测试，删掉会让它变红。留到可以动测试时再定。
- 验证上的教训：相关测试文件现在都因测试里的旧名字加载不起来，等于没有覆盖；自己写一次性脚本对九种消息形状做改动前后的字节比对（`git stash push -- <单文件>` 取改动前）。第一次脚本的样例数据写错，两份空输出比出「一致」——比对前要先确认两边输出行数非零。

## user

依次点评 OpenAI 仓储：系统消息那行三元改 if；质疑 `[...mapped.value]` 复制的意义；再要求把 `const body: Record<string, unknown>` 改成类。

## assistant

- 系统消息：`const messages = mapped.value;` 有系统提示就 `unshift`。那次数组复制是多余的性能开销（数组是上一步刚造出来的，没有别人持有），已去掉。
- 请求体（提交 `OpenAI 请求体改成 OpenaiChatRequestBody 类`）：新文件 `openai-chat-request-body.ts`。已知字段 `model / messages / stream / stream_options / tools / tool_choice / reasoning_effort` 逐个声明；采样参数与 `extraBody` 是开放透传，`toJSON()` 按「采样 → 思考 → 额外」的先后盖上去（额外字段可以盖掉任何已知字段，包括 `stream`——原有行为，照旧保留）。
- 连带后果：OpenAI 仓储不再调 `ThinkingBodyCodec.apply`，该组件的 openai 写入项在源码里已无调用方（测试仍在用）。Anthropic、Gemini 两家的请求体仍是 Record + 逐字段赋值，负责人未指示，未动。
- 验证：用假的 HTTP 客户端截真实仓储发出的请求体，五种请求（含覆盖先后、空工具数组、协议不匹配的思考参数）改动前后逐字节一致。脚本的假请求要先补 `baseUrl`、两种发送方法都要提供，否则两边同样报错、比出假的「一致」。

## user

问 `ThinkingBodyCodec` 里的 openai 项算不算死代码、ESLint 或编译器能不能查出来；同时指出 `new OpenaiChatRequestBody({ … })` 是「假构造函数」，要求用重载构造函数或 Builder。

## assistant

- 检测：查不出来。它是对象字面量里的一个属性，映射类型 `{ [P in LlmProtocolKind]: … }` 反而**要求**这个键存在；tsc、ESLint、knip 都只查没用到的导出符号，不查映射表里某一项有没有人点过。
- 死代码已删：映射的键收成 `Exclude<LlmProtocolKind, "openai">`，`apply` / `write` 的协议参数同收。这样以后有人对 openai 调 `apply` 会直接报类型错误。
- 请求体改用 Builder（照 `NovelMasterChatMessage.builder()` 的先例，可选项收在 Builder 的 `fields` 对象里）。选 Builder 不选重载：必填 3 项、可选 4 项且彼此独立，重载要列十几种组合。
- 踩的坑：Builder 里「字段名 = 方法名」（`private tools` 与 `tools()`）会被类字段定义盖掉原型方法，运行时报「不是函数」，tsc 不报——是真实字节比对抓到的。
- 测试：盯着这个 codec 的三个测试文件在动手前就加载不起来（`llm-http-client.ts` 的 `@/` 导入在 vitest 下解析不到），改动前后一致。等它们能跑时，`openai-thinking-body.test.ts` 里断言 `apply('openai')` 写入 `reasoning_effort` 的那条必然红，应随测试清理一起删。

## user

否掉了上一轮的 Builder：`builder()` 不该带入参；工具那一项应直接收 `req.tools`；入参基本都是 `req` 的字段，用重载构造函数更简单。

## assistant

改回构造函数，七个参数原样收 `req` 的同名字段：`new OpenaiChatRequestBody(req.vendorModelId, messages, stream, req.tools, req.thinking, req.sampling, req.extraBody)`。工具定义的映射、思考与采样参数的协议判断收进构造函数（与 `ThinkingBodyCodec.apply` 一样：协议不匹配就不发）。后四个是可选尾参，单独再列一条「只带前三样」的重载会被它完全覆盖，所以没有列重载签名。

## user

`new OpenaiChatRequestBody(req.vendorModelId, messages, stream, req.tools, …)` 七个参数几乎都是 `req` 的字段，问能不能把 `req` 整体作为一个参数。

## assistant

可以，已改：`new OpenaiChatRequestBody(req, messages)`。唯一不在请求上的是转换好的 `messages`。`stream` 原本就是 `req.stream === true`，也收进类内。结论：请求体这种「由一个来源对象逐字段映射出来」的线上模型，构造函数收**来源对象本身**，不逐字段转发。

## user

问 `OpenaiSseParser` 和 `streamAccumulatorsToPartialBlocks` 是干什么的；听完指出「`finishPartial()` 返回值被丢掉」那处别扭后说「改吧」。

## assistant

- `OpenaiSseParser`：把 OpenAI 流式回复的小片攒成一条结果。`feed` 攒正文 / 思考 / 工具调用（工具按 index 归堆、参数文本逐片相接），`finish` 严格收尾，`finishPartial` 宽松收尾。
- 纠正上一轮的错话：`finishPartial` 不是 OpenAI 独有，三家仓储都在**用户取消**的回调里调它（结果直接作为 CHAT:END 的内容）。上一轮只搜了带 `parser.` 前缀的写法，漏数了另外两家。
- 真正多余的只有 OpenAI 正常结束回调里「先 `parser.finishPartial()`（返回值丢弃）再 `parser.finish()`」这一次调用，已删。验证方式：假客户端驱动真实仓储，三种流 × 正常结束 / 用户取消，事件顺序与结果改动前后完全一致。
- 教训：数调用方要按方法名搜全形态，不能带调用者前缀。

## user

觉得 `OpenaiSseParser` 作为解析器却有状态、一堆 void 函数，看不懂。提出：循环外放一个状态对象，循环内部显式 `state.setXxx`，解析器只解析、不碰状态。说明这与现状完全不同（差别在「谁写状态」）。确认后说「对的，改」。

## assistant

- 先错答了一次「骨子里已经是这样」，被纠正：现状是解析函数收 `state` 进去自己改，写操作藏在四五个外部函数里；负责人要的是解析函数只返回认出的内容，写状态由循环显式做。教训：比较两种设计时要说清「谁持有、谁写」，不能只看「函数有没有实例字段」。
- 改法（仅 OpenAI 一家，`OpenaiReplyState` 新文件）：
  - `OpenaiSseParser` 变无状态 namespace：`feed(pendingLine, chunk)` 返回 `{ pieces, pendingLine }`，片段种类 `malformed_line / usage / finish_reason / refusal / text / thinking / tool_call`。
  - `OpenaiReplyState` 类：`getPendingLine / setPendingLine / recordMalformedLine / setUsage / setFinishReason / appendText / appendThinking / appendRefusal / setToolCall / appendToolArguments / finish / finishPartial`。
  - 仓储 `chat()` 流式分支里是循环体 `absorb`：`feed` → `setPendingLine` → `switch (piece.kind)` 逐个写状态并通知界面；收尾前有半行就补一个换行再 `absorb` 一次。
  - 映射器的 `streamDeltaToEvents / streamAccumulatorsToBlocks / streamAccumulatorsToPartialBlocks` 及两个状态类型删除。
- 验证：假客户端驱动真实仓储，九种流 × 正常结束 / 取消共 18 条，事件顺序与结果改动前后一致；typecheck 0、build、lint、七道门禁全过。
- 未处理：`nm-style check` 报 `OpenaiReplyState` 上 7 个写口方法 `INLINE_CANDIDATE`（各只有循环里一处调用）。这是负责人定的形状，不内联。注意 `nm-code-style` §9.4 信号①把「createXxxState + fn(state)」判为该收进闭包 / 类，与本次方向相反，技能文档待负责人定是否补注。
- 待办：Anthropic、Gemini 两家仍是旧的有状态解析器，要不要照此改待负责人定；三个测试文件（openai-partial-stream 3 条、openai-sse-parser 11 条、stream-inline-thinking-split-mode 5 条，共 62 处旧写法）要跟着重写，且目前因 `@/` 别名解析不到起不来。

## user

对上一轮的 OpenAI 流式改动提四点：① `new ToolUseBlock(tu.id, tu.name, tu.input, { signature: tu.signature })` 能不能直接传 `tu`；② `LlmStreamEvent` 改成类风格，但入参不能是对象反解（那是假构造函数）；③ `finish / finishPartial / toResult` 是状态加工，应从状态类剥离；④ 循环体没必要写成闭包，抽成入参带 `state` 的工具函数。

## assistant

四点都照做（`62dd2e94b`）：
- `LlmStreamEvent`：`TextDeltaStreamEvent(text)`、`ThinkingDeltaStreamEvent(text)`、`ToolUseStreamEvent(id, name, input)`、`UsageStreamEvent(usage)`、`EndStreamEvent(result)`，写法照 `Outcome` 的 `Completed / Failed`（只读 `type` 字段 + 构造参数属性）。类型名 `LlmStreamEvent` 保留为联合类型。核心包 23 处产出点全部改为 `new`；两端不直接造事件，消费侧按 `type` 判别不受影响。
- `ToolUseBlock`：新增导出类型 `ToolUseData`（id / name / input + protocol / signature / invalidArguments 可选），构造函数重载 `new ToolUseBlock(data)`；位置参数的重载保留。只改了被点名的 `stream-partial-blocks.builder.ts` 一处；`agent-runner.manager.ts` 里 `new ToolUseBlock(block.id, …, { protocol, … })` 是同一形状，未动。
- `OpenaiReplyState`：只剩字段 + 写口方法（`pendingLine`、`diagnostics`、`textParts` 等字段公开可读，写一律走 `setXxx / appendXxx`）。
- 新增 `OpenaiReplyAccumulator`（无状态 namespace）：`absorb(state, chunk, onStream)`、`finish(state, onStream)`、`finishPartial(state, onStream)`。仓储里只剩 `onChunk: (chunk) => OpenaiReplyAccumulator.absorb(state, chunk, req.onStream)`。
- 验证：三家协议 × 非流式 / 流式正常结束 / 流式取消共 9 条，事件顺序与结果改动前后一致；typecheck 0、build、lint、七道门禁、`nm-style check --changed` PASS。
- 注意：对象字面量 `{ type: "CHAT:…", … }` 在结构上仍能赋给事件类，类型检查不会拦回退到旧写法，要靠 `git grep 'type: "CHAT:'` 兜底。

## user

继续点评：`isDebugEnabled` 是不是没用了；`checkResult` 没有封装意义可内联；`blocksFromReplyStrings` 虽有多处使用但很短、抽方法反而怪；`new ToolUseStreamEvent(tu.id, tu.name, tu.input)` 应直接传 `tu`（上一轮只给了 ToolUseBlock，漏了事件类）；问 `finish` 和 `finishPartial` 区别是什么。

## assistant

- 四项照做（`17d7aa8e4`）。`isDebugEnabled` 不是没用，是只有一个调用方，已内联进 `recordMalformedLine`；`checkResult` 内联到三家收尾（分支门禁要求改成「主体进 if、错误返回留最后」的肯定条件写法）；`blocksFromReplyStrings` 生产调用实为两处（非流式一处、累积器一处），各自内联；`ToolUseStreamEvent` 加 `constructor(data: ToolUseData)` 重载。
- 教训：负责人说「X 能直接传整个对象」时，要把同一份数据的所有构造点一起看（块、事件），不要只改被点名的那一个类。
- `finish` 与 `finishPartial` 的差别（OpenAI 实测）：正常收尾会在「零内容且有坏行」时报 `PROVIDER_MALFORMED_SSE`、丢弃只有空白的正文、给解析失败的参数标 `invalidArguments`；取消时的宽松收尾不检查、保留空白正文、不标记。两者只差这三点，是否合并成一个带开关的函数待负责人定。
- 验证脚本踩坑：情形名带后缀（`cancel:blank-text`）时曾没被认成取消，实际跑的是正常结束，差点误判成产品问题；已修并重录 23 条基线。

## user

对「finish 与 finishPartial 是否合并」的答复：不合并。把校验和 toResult 拆开，校验没几行，正是两个函数的区别，直接内联更清晰。

## assistant

对照代码确认现状已是这个结构：`finish` 里直接写「零内容且有坏行就报错」，`toResult` 只负责组装；`finishPartial` 不做校验。本轮不改代码。两函数除校验外还有两处差别：正文组块方式（严格丢弃空白正文 / 宽松保留）和 `toResult` 的 `partial` 开关（决定是否标 `invalidArguments`），这两处保持原样。

## user

纠正：说的不是内联 toResult，而是把 `finish` 和 `finishPartial` 这两个函数本身内联掉。

## assistant

照做（`d1c4cbe54`）。`OpenaiReplyAccumulator` 只剩 `absorb` 和 `toResult`；仓储里正常结束的回调自己组正文 / 思考块、做「零内容且有坏行」校验、调 `toResult(…, false)`，取消的回调用 `StreamPartialBlocksBuilder` 组块后调 `toResult(…, true)`。23 条基线一致，门禁、构建、lint、风格检查全过。
- 教训：负责人说「把 X 内联」时，先确认 X 的调用点在哪、内联后哪些东西要跟着公开（这次是 `toResult` 要给仓储用），不要自己换成另一个理解；连续两次理解偏了，第三次先复述再动手。

## user

问 `OpenaiExtraMapper.build` 能不能内联（调用方总要传一堆三元，字段的判断逻辑被零散化，而且它本身就是 builder，没什么可节省的）；`fromResponse` 只有一处使用，可内联。另问为什么 `chat` 里有两个 `fromClient`，是不是两次网络调用。

## assistant

- 两个都内联（`19095fde4`），`openai-extra.mapper.ts` 删除。非流式回调里先取 `finishReason`、`refusal`、`usage`、`completion_tokens_details` 四个局部量，再接 `MessageExtra.builder()` 链，拒答用 `if` 决定要不要设；流式收尾 `toResult` 同样写法。用量里取 token 的五行在两处各写一遍（负责人认可）。
- `chat` 不是两次网络调用：`if (stream)` 分支发 SSE 请求后直接 `return`，非流式分支发普通 POST，一次请求只走其中一条；`LlmProtocolOutcomeMapper.fromClient` 只是把在途请求的结果包一层，不发请求。两条路挤在一个方法里、靠分支里的提前返回分开，所以看着像两次。
- 验证 28 条（新增 OpenAI 非流式的缺 `finish_reason`、带拒答、响应体不是对象、字段类型不对、空对象五种）前后一致。

## user

同意把 `chat` 拆成两个私有方法、用 `if (stream)` 路由。看到人家说「门禁规定两边各一条 return 必须写成三元」后指示：移除门禁。

## assistant

- 门禁（`9733d7d12`）：`tools/nm-style` 的 branch 规则去掉 `ternary` 形态（两边各只有一条 return、各不超过 3 行的单分支 if 直接放过；`guard`、`long-ternary` 不变），测试 T-BW3/5/7/8/12/16 同步，`scripts/branch-baseline.json` 与两份风格文档（nm-code-style §2 与表格、nm-tmp-rule §3.6）同步。
- 基线处理的坑：站点键只由「文件 + 条件」构成，`guard` 与 `ternary` 共用。旧基线里有 12 条键记成了 `ternary`、实际按 `guard` 报；一刀切删掉会让这 12 处变成「未登记」。正确做法是从提交版基线出发：现在仍扫得到的按当前形态保留，扫不到的才删。另有一次删过头（把「两边各一条 return」的识别也删了），导致 3 处「后面是一条折成 3 行的返回」被误报成 guard，已改回。
- 仓储拆分（`12479c3ce`）：`chat` 负责映射历史、组 `target = { url, headers, body }`，`if (req.stream === true) return this.chatStream(req, target); return this.chatJson(target);`。非流式方法不收 `req`（它的回调只看响应体）。两个私有方法各带 `nm-style: keep-local`（独立的请求管线）。
- 验证：三家协议 28 条（含发出的地址 / 请求头 / 请求体）前后一致；typecheck 0、build、lint、七道门禁、`nm-style check` 的阻断项全过。
- 原有欠账（非本轮引入，未动）：nm-style 自测 197 条里 2 条红（误报名单实际 150 条、测试写死 152；相关的命令行端到端 1 条）；`cli.ts` 第 206 行有一个原有的嵌套三元。

## user

问 `openai-sse-parser.ts` 与 `openai-reply-state.ts` 是不是放 model 层更合适。

## assistant

对照仓库现状给的判断（未改代码，等负责人定）：
- `internal/domain/model/` 全仓只有 3 个 class，没有一个引 component；规矩写的是「模型层只放数据」。
- `openai-sse-parser.ts` 是无状态纯解析，依赖 `component/llm` 的 `UsageParser`，按规矩归 `component/llm`（纯计算），比 model 合适；搬的话文件名要按组件命名改成 `openai-sse.parser.ts`。
- `openai-reply-state.ts` 是「数据 + 写口方法」，`appendToolArguments` 里有 JSON 解析；放进 model 会成为全仓第一个「model 引 component」的文件（它要用 `SseMalformedLineTracker`），不建议。留在仓储实现目录（只有 OpenAI 仓储用它）或留 component 待定。

## user

`openai-sse-parser.ts` 与 `openai-reply-state.ts` 搬 model 的事先不做。把 Anthropic、Gemini 两家也重构了，参考 OpenAI 这么多轮的改造思路。

## assistant

派两个子代理并行（一家一个），主代理做全量验证并抽查。三家提交：Anthropic `c7d2628d4`、Gemini `a1922e093`、收尾 `4a8e861c2`。

每家改成的形状（与 OpenAI 一致）：
- 解析器不持有状态：`feed(上一片剩下的半行, 这一片)` 返回「内容片段列表 + 新的半行」。Anthropic 多一个入参 `toolNames`（工具名线上映射，是配置不是状态）。
- 新增 `<vendor>-reply-state.ts`：只存数据 + 写口方法。
- 新增 `<vendor>-reply-accumulator.ts`：`absorb(state, chunk, onStream)` 里逐个片段 `switch`、显式 `state.xxx(...)`；`toResult` 组装结果。
- 仓储 `chat` 只负责映射与路由（`if (stream) return this.chatStream(...)`），两种收尾直接写在回调里。
- 请求体改成只有构造的 `AnthropicChatRequestBody(req, messages, toolNames)` / `GeminiChatRequestBody(req, contents)`。

和 OpenAI 不一样的地方：
- Anthropic 的累积器多一个 `flushActiveBlock`（活动块在流结束时可能还没收到 `content_block_stop`），`toResult` 不收 `blocks`（内容块本来就在状态里）。
- Anthropic 的 `AnthropicExtraMapper` 已删；Gemini 的 `build`（带安全评级聚合、两处共用）保留，只删了 `fromResponse`。
- Gemini 正常收尾的校验条件多一项 `state.functionCalls.size > 0`（旧判据里工具调用块也算内容）。
- 三家状态类的写口方法上都加了 `// nm-style: keep-public — 状态写口…`，理由是目标形状本身（循环里单点写入），不是漏处理。

抽查结论：
- 一度怀疑 Gemini 子代理搬丢了 `InlineThinkingParser.emitDirectTextDelta`（正文内嵌思考标签的处理）。核对后是虚惊：该组件只是直通壳（存列表 + 发正文事件，文件头写明不做标签切分），新代码等价。它和 `SseJsonEvents` 因此变成无生产消费方，已删。
- 子代理遗漏、主代理补的小处：Anthropic `toResult` 的多余参数与非流式里的冗余三元；Gemini `toResult` 里额外字段组装写了两遍、导入顺序、路由没用上已算好的 `stream`；OpenAI 状态类缺保留标记。

验证：三家协议 28 条（含实际发出的请求）一致；Gemini 深度快照 53 条、Gemini 请求体 19 种形状、Anthropic 请求体 15 种形状均与改动前逐字节一致；typecheck 0、build、lint、七道门禁、`nm-style check` PASS。

子代理指出、按约束保留的现有行为（未改）：用户取消时 `CHAT:TOOL_USE` 会重复发（Anthropic、Gemini 都有）；取消路径丢掉不完整参数的 `invalidArguments` 标记；Gemini 正常与取消两路的思考块判据、签名归属不一致；Anthropic 只要出现过一个内容块，有坏行也不算畸形流。

测试没动：`anthropic-partial-stream`、`anthropic-sse-parser`、`gemini-parallel-same-name`、`gemini-sse-parser`、`llm-result-extra`、`stream-partial-signature`、`inline-thinking-parser` 这些测试仍按旧形状写，待负责人允许后统一重写或删除。

## user

让子代理去修测试，全部修完。子代理已改回自部署模型，并发是 1。

## assistant

先摸清现状再派活（两个教训）：核心包**不用 vitest**，跑法是 `cd packages/core && node scripts/run-tests.mjs`（Node 测试器 + tsx，别名靠 tsconfig 解析）；直接 `npx vitest run` 会 480 个文件全部在导入阶段失败，那是工具用错。全量：3435 条用例、318 条失败，其中大部分与协议重构无关。

范围判断（只修这条线造成的）：全量失败按原因归类后，属于协议重构的只有三种——① 测试里旧名字 `ChatMessageData`（17 个文件因此整份起不来，另有能跑但用旧名字的）；② 三家解析器改成无状态后还在 `new XxxSseParser()`（52 条）；③ 被内联 / 删除的函数还有人调（`streamDeltaToEvents`、`isDebugEnabled`、`checkResult`，8 条）加一个测已删组件的文件。其余（智能排序规则缺 `listRules`、MCP 读不到属性、数据库缺列、`model-request.manager` 与 `file-based-agent-definition.repository` 不存在、`queryMergedByProjectId`、两个架构守卫各 10 / 3 处违规等）是工作区里别的未提交改动带来的，一个没碰，待负责人定。

两棒串行：
- 第一棒（\`5dc9ce30d\`，56 个文件）：改名 53 个文件 259 处（不是之前估的 370，那是子串重复计数）；期望值改用类来造保持严格比较；两个文件改走现存入口；删 \`inline-thinking-parser.test.ts\`；\`openai-thinking-body\` 删 2 条断言 \`ThinkingBodyCodec.apply('openai')\` 的用例（该项已删，同文件的仓储级用例仍覆盖）。
- 第二棒（\`32c73e7e4\`，9 个文件）：8 个文件 73 条按新形状重写。**返工一次**：它第一版在测试里写辅助函数「复刻」仓储收尾回调的组块逻辑（注释自称「同款」），测的不是产品跑的那条路；打回后，凡断言流结束后结果或事件的用例（正常结束、用户取消）一律驱动真实仓储（\`driveXxxStream(chunks, { cancel?, onStream? })\`），复刻用的辅助函数全删。它还指出第一棒写的 \`stream-inline-thinking-split-mode\` 有同款复刻，主代理自己改成驱动真实仓储，并做了一次变异检查（弄坏仓储收尾的正文组块，对应用例变红）。
- 留在累积器级、不驱动仓储的例外：只验证切行的（测 \`feed\`）、只验证「喂一片发出什么事件」的、以及 Gemini 的「非法参数 JSON 降级」——gemini 解析器只对对象 args 做 \`JSON.stringify\`，非法 argsJson 从线上造不出来，只能在累积器级直接置入状态。

结果：全量 3528 条（多出 193 条是原先起不来的文件现在真的在跑）、失败 238 条；这条线的原因在全量输出里为 0；\`test/infra/llm-protocol\` 209 条全绿；不归这条线的 17 个文件失败数前后不变（合计 70 条）。七道门禁全过。

没带进提交的：之前遗留的 13 个未复核测试文件（\`test/agent/\` 7 个、\`test/service/agent/\` 6 个）原样留在工作区，它们不含旧名字，这轮没碰。

原有欠账（未动）：\`gemini-partial-stream.test.ts\` 第 33 行 \`let inFlight\` 的 prefer-const（这几行这轮没改）；\`chat.services.test.ts\` 等的未使用导入警告。

## user

先这样吧，test 干到什么程度就什么程度。把前面要你优化 claude / gemini 的 class 那块干了，还有 model 迁移那个。

## assistant

两件事做完，源码已改、未提交。测试：全量 3665 条，失败 23 条，与动手前的基线逐条一致，这次没有带出新红。

一、搬进 model。三家的 `*-chat-message.ts` 与 `*-chat-request-body.ts` 从 `domain/repository/llm-protocol/impl/<厂商>/` 搬到 `domain/model/llm/`（用 `git mv`，历史保留）。解析器、累加器、映射器按负责人的指示留在仓储目录，没动。

二、补类。
- Anthropic 新建 `anthropic-chat-message.ts`：`AnthropicTextContent` / `AnthropicThinkingContent` / `AnthropicRedactedThinkingContent` / `AnthropicToolUseContent` / `AnthropicToolResultContent`、`AnthropicUserMessage` / `AnthropicAssistantMessage`，`AnthropicToolDefinition` 与 `AnthropicToolNameWire` 一并从映射器挪进来。请求体的 `messages` 从 `unknown[]` 改成 `AnthropicMessage[]`。
- Gemini 新建 `gemini-chat-message.ts`：`GeminiTextPart` / `GeminiThoughtPart` / `GeminiFunctionCallPart` / `GeminiFunctionResponsePart`、`GeminiContent`、`GeminiSystemInstruction`、`GeminiFunctionDeclaration` / `GeminiFunctionDeclarations`。请求体的 `contents`、`systemInstruction`、`tools` 都有了类型。
- 两家解析器的片段从对象字面量改成类（照 OpenAI 的写法），字段名一个没改，所以累加器只在 import 上变了。Anthropic 的块开始也分四个类。
- 映射器里「相邻 user 消息合并」原来靠改上一条的 `content` / `parts`，类的字段只读，改成合并后造一条新消息替换进去，发出的顺序不变。

顺带清掉的：`GeminiMapper.toolsToFunctionDeclarations` 生产上没人用了（请求体自己造工具声明），删掉，对应的测试用例一并删。

测试侧改了三处：都是「线上形状」的断言，原来拿普通对象和类实例做严格比较，改成比序列化后的 JSON；另有一个测试的 import 指着旧路径，跟着改。

验证：核心包类型检查 0 错误；改动文件 eslint 干净；`nm-style check --changed` 剩一条 `OpenaiContentMapper.blocksToMessageContent` 生产单点调用（是之前改正文形状时留下的，这次没碰）。

还红着的 23 条分三类：9 条是 OpenAI 出站正文改成零件数组后断言旧形状的用例；7 条是架构守卫，其中「impl 下只许 *.repository.ts」指着的就是留在仓储目录里的解析器那一批文件；其余 7 条是子代理没修完的行为测试。

存疑、没动：`src/internal/bootstrap/schema-migrations/chat-message-attachments-prune-v1.ts` 有一处未提交改动（给迁移加了 `attachments_json` 列探测），修改时间落在子代理运行期间，但口吻像负责人自己的在途工作，没法确认是谁改的，留给负责人确认。

## user

仓储里 `const target = { url, headers, body }` 看着费力，想用 class 加 builder 优化，而且这像是 net 通用的网络请求类。另外 `onStream: onStream == null ? undefined : (ev) => {...}` 这个回调除了发事件还有别的作用吗？只是发事件的话没必要当参数，走事件总线就好，污染输入签名不好。

## assistant

一、新增 `api/common/net/http-request.ts` 的 `HttpRequest`：地址、请求体、请求头三个只读字段，构造函数 `new HttpRequest(url, body?, headers?)`，设置请求头的方法 `header(name, value)` / `extraHeaders(extra)` / `json()` 每次返回新实例，同名请求头后设的覆盖先设的。三家的聊天请求、拉模型列表、MCP 客户端的原始请求都改用它拼，`OpenaiRequestTarget` / `GeminiRequestTarget` 两个本地类型删掉。HTTP 客户端 `LlmHttpClient` 四个方法改成收 `HttpRequest`；流式那个的 `providerId` 三家一直传空串、客户端再转成 `undefined`，从没起过作用，删掉。请求头的覆盖顺序和原来一致（已知请求头在前，用户额外填的在后）。

测试侧：11 个假客户端按新签名改（`(_request, onChunk) =>`）；新文件登记进 `test/architecture/common-surface.test.ts` 的 `net` 清单。

二、`onStream` 没改，回答如下。这个回调不只是发事件，运行器（`agent-runner.manager.ts` 约 597–650 行）靠它在同一个调用栈里同步做四件事：从 `CHAT:END` 事件上取这一步的结果；记首个内容到达的时刻；把增量写进流式落库那一行；记「这一次尝试有没有给用户吐过字」来决定失败后要不要重试。事件总线是广播，和某一次尝试对不上号，也不保证在下一行代码执行前送达，这四件事都做不了。发总线这件事现在已经做了，是这个回调最里层的那一层（`wrapStreamForBus`）。

验证：核心包类型检查 0 错误；全量 3665 条，失败回到 23 条，与基线一致。

## user

三家的解析器、回复状态、累加器、内容映射器是组件不是仓储，放 `component/llm-protocol/<厂商>` 是不是更好？（随后：做吧。）

## assistant

搬完了，源码已改、未提交。全量 3665 条，失败 23 条，与上一轮同一批。

落点定为 `component/llm/<厂商>/`，没有新开 `component/llm-protocol` 主题，原因：`component/llm` 已经是现成的主题，里面放着三家共用的协议零件（用量解析、坏流跟踪、半截回复组装、结果映射）；方向守卫把 component 下每个子目录算一个主题，另开主题会让这些引用变成八条「跨主题」的假欠账，也违反「一个功能住一个目录」。

每个厂商包四个文件：`<厂商>-content-mapper.ts`、`<厂商>-sse-parser.ts`、`<厂商>-reply-state.tracker.ts`（原 reply-state）、`<厂商>-reply.coalescer.ts`（原 reply-accumulator）。后两个改名是因为组件目录的文件名守卫要求功能后缀。Gemini 另有 `gemini-extra.mapper.ts` 一并搬过来——累加器引它，留在仓储目录就是组件向上引用仓储。类名没动。

仓储目录 `repo/llm-protocol/impl/<厂商>/` 现在只剩 `<厂商>-protocol.repository.ts`。

守卫的变化：「test import 目标必须存在」转绿；「impl 下只许 *.repository.ts」只剩 `backup/impl/backup-table.registry.ts` 一个与本次无关的文件；「方向欠账表」新登记四条跨主题引用（三家映射器引 component/tool 的工具结果格式化器、Gemini 映射器引 component/message 的正文格式化器），这些边原先从仓储发出不判层，收进 component 后显形，与已有的 message → tool 条同族；守卫自测的夹具换成名单里还在的条目。

遗留：`nm-style` 报 `AnthropicSseParser.feed` 生产单点调用（搬家前就是这个结构）；lint 那条 `gemini-partial-stream` 的 prefer-const 是旧欠账。

## user

分批提交吧。

## assistant

协议线按四批提交（未推送）：`73e92edd9` 零件归位（消息类与请求体进 model、解析与映射进 component/llm）、`5e03f2fbc` HttpRequest 类、`42b8446e6` 协议线测试同步、`8c36b7393` 记忆文档。

提交前顺手把 OpenAI 正文零件数组带来的 9 条旧形状断言改绿了（映射器 4 处、出站对等性 7 处期望体、服务商 2 处；工具结果消息的正文仍是字符串，没动）。协议线与服务商线现在只剩 7 条与本次无关的架构守卫。

只提交了协议这条线。工作区里其余改动没动：子代理改的其它测试、两端负责人的在途工作、存疑的迁移文件。前两批单独检出时仓储编译不过，要和测试批一起才构成完整状态，提交说明里写明了。

## user

test 有什么问题吗？为什么不提交呢？

## assistant

测试没问题，之前只是刻意只提交协议线。随后把子代理那轮改的 136 个测试文件分三批提交（未推送）：`63103952e` 架构守卫与公开面快照、`c611aa9aa` 智能体/会话/消息/工具线、`0bd60e592` 文件树/工作区/MCP/服务商等。提交时全量 3651 条，失败 15 条：7 条架构守卫（源码结构现状）加子代理没修完的几条行为测试，各批说明里写了具体是哪几条。

没提交、留给负责人定：迁移文件 `chat-message-attachments-prune-v1.ts` 的未提交改动（作者不明）；`packages/core/scripts/tmp-*` 九个临时脚本（子代理排查时留下的，未跟踪）；`worktree` 文件与 `.openidea/`（不是这条线的东西）。

## user

`chat-message-attachments-prune-v1.ts` 不是我改的。临时文件可以清空。

## assistant

清掉了 `packages/core/scripts/tmp-*` 九个临时脚本。

迁移文件确认是子代理越界改的，先按约束还原，结果启动相关测试立刻多红两条：还没有 `attachments_json` 列的老库在迁移里直接查该列，抛 `no such column` 并中断整个启动事务。说明那处改动修的是真 bug（子代理还配了 `chat-message-attachments-prune-migration.test.ts`），于是恢复，并把探测语句从内联 SQL 换成生成的 `BootstrapProbeSql.probeTableColumns`（列对齐那边就是这么用的）。启动相关 116 条全绿，内联 SQL 守卫随之转绿。提交为单独一条修复。

教训：子代理越过约束改的源码，不能只凭「越界」就还原，先看它的测试为什么绿。

---

## user

`MessageContent` 只有一个 `blocks` 属性，用起来还得取属性，改成 `type MessageContent = readonly ContentBlock[]`。另外消息仓储的 `queryByParams` 返回存储行、`queryById` 返回消息，两种都合理但不统一。

## assistant

两件都做了，源码已改、未提交。

`MessageContent` 改成块数组别名。替换不能靠正则（`{ blocks }` 和 `.blocks` 在别处有别的含义），写了一个基于 TypeScript 编译器的工具按类型判断，核心包 397 处、桌面端 13 处、手机端 3 处。落盘形状没动：`content_json` 仍是 `{"blocks":[...]}`，包装收在边界上——`NovelMasterChatMessage.fromRow` 读出时取 `.blocks`，`MessageRepository` 写入时重新包 `{ blocks: message.content }`，所以不需要迁移。`TextBlocks` 原是只为「实现接口」而存在的类，改成了工厂 `TextBlocks.fromText`。

`queryByParams` 统一成返回消息。全仓 9 个调用点只有一处（压缩前的编号清点）不想要消息，其余都要，管理器原本拿到行后自己逐行 `fromRow`。文件头曾写着「`queryByParams` 返回原始 Row，不做模型解析」是旧决定，这次反过来。要看存储行的只有测试，改走 SQL 直查。

测试侧的坑：没标类型的测试辅助函数是工具的盲区，核心包 129 条红基本都是它（`content: { blocks }`、`fromText(x).blocks`、按旧包装解析 JSON 的辅助函数），手机端还有冒号后不加空格和多行两种写法。另外上一轮改对等性测试时弄丢了一个逗号并已提交，这次 lint 才抓到，已补。

两端有和本次无关的既有阻塞：桌面端测试垫片导出的 `DefaultAgentDefinition` 已在智能体重构里改名 `AgentDefault`（8 个测试文件加载即失败）；手机端垫片是一串断链（`either.js`、`workplace-eval.js`）。这两处没动。

教训：类型检查过了不等于运行时对了——没标类型的测试代码不会被类型系统覆盖，每次改形状后要专门 grep 一遍字面量写法。lint 要在提交前跑，不能只看测试。

---

## user

`sessionNotFound` 这种只有一行 `new AppError(...)` 的小工厂直接内联，有什么好抽象复用的。另外会话复制为什么要做成后台的？数据库连接本来就是异步的，界面根本不会被阻塞，事件系统也是异步的，调用方从来不需要「等」。

## assistant

内联了 `session.manager.ts` 里那 4 处调用点，删掉小工厂（准则本来就写着只有一句错误构造的工厂不再包一层，没有「用了多次就留」的例外）。

后台复制整套删掉，`SessionManager.copy` 改成同步：事务外读边界内消息，事务内建会话行、复制工作区、复制消息，任一步失败整体回滚。Promise 兑现时副本已可用，`SESSION:COPY` 在完成后发。派了子代理执行，主代理抽查。

删掉的：`SessionCopyOps` 类及容器登记、`copyStatus` / `copySourceSessionId` / `copySourceSeq` 三个字段和三列、`append` 与分叉里的复制写入锁、手机端列表的复制中/失败展示与占位行禁入、`ui.chat.session_copying` / `session_copy_failed` / `session_not_ready` 三个文案键。迁移 `chat-session-drop-copy-columns-v1`（启动版本 33 → 34）：硬删 `copying` 占位行及其消息、检查点、VFS、版本并回收无引用 blob，`failed` 行保留成普通会话，再按仓库先例 `DROP COLUMN`（已有 `chat-message-drop-legacy-columns-v1` 等先例，依赖 SQLite 3.35+）。

子代理漏了一处：把手机端「同一会话复制在途」的防重也删了，而同步复制现在要等，连点会出两份。照项目复制的先例把拦截放回核心包 `SessionManager.copy`（内存 `copyingIds`），`SESSION_COPYING` 错误码与文案跟着恢复。

验证：核心包 3661 条、失败 14 条。比之前的 13 条多 1 条，是架构守卫「repo/*/impl 下只许 *.repository.ts」报 `backup/impl/backup-table.registry.ts`（12-20 提交的文件，未触碰，单跑稳定失败）。三端类型检查、改动文件 lint、生成物检查通过。手机端 7 个相关测试里 4 个因垫片断链没跑成。

教训：子代理「顺手删干净」时，被删的东西里可能有一项换了形态仍然需要（这里是防重）。删调用链上的每一项前先问它防的是什么，状态机没了不代表它防的坑也没了。另外基线对比要按用例名比，按文件归类的统计会骗人。

---

## user

`MessageManager.append(sessionId, role, content, options?)` 的签名很奇怪：`role`、`content` 单独拎出来，其余列塞进一个叫 `options` 的对象，而那里面每个字段都是消息自己的属性。`provider`、`modelName` 不该由调用方传，落库时从会话取快照；入参应该是 `sessionId` 和 `NovelMasterChatMessage`，实体允许缺字段。

## assistant

照需求改完，未提交（108 个文件）。`append` / `begin` 收 `(sessionId, message)`，`MessageAppendOptions` 删除。实体上 `id`、`sessionId`、`seq`、`createdAtMs`、`hidden`、`provider` 在类型上改为可选；读侧用 `StoredNovelMasterChatMessage`（实体 & 这几列必填）收口，`fromRow` 与各读口返回它，读的地方业务代码没动。助手消息的 `provider`（协议）与 `modelName`（`vendorModelId`）由 `MessageManager.resolveAssistantModelSnapshot` 从会话解析：`resolveDefinitionForSession` → `resolveApplicationModelIdForRun` → 已保存模型 → 服务商的协议；用户消息与工具结果留空。`MessageCompleteChanges` 去掉这两个字段，运行器不再传。附件校验改 `safeParse` 走 `Result.err`。

验证：核心包类型检查、构建通过；全量 3668 条、失败 14 条与基线逐条一致；两端类型检查通过。手机端测试未跑，桌面端一个测试因垫片缺模块未跑。

事实更正：助手消息分 `begin`（空行）与 `complete`（补正文、用量、模型）两步落库；`provider` 列存的是协议不是服务商。运行模型优先级是「智能体定义上钉的 > 会话 `agentConfig.modelId`」，工作区默认模型只在新建会话时当种子，不参与回退。

教训：负责人提的是需求，不是让人来砍范围的。人家两次把需求改成「最小改法」、一次自作主张不把实体字段改成可选，都被驳回。先复述需求再动手，范围由负责人定。另外查「有没有人在传某个字段」时筛选条件不能写窄，第一次漏掉了运行器。

---

## user

`append` 里的附件 zod 校验没必要，zod 的失败协议是抛，和 `Result` 不搭。另外复制和分叉的搬运太复杂：读出来在内存加工再写回，不如每张表一条 `INSERT … SELECT` 让数据库自己搬；「版本历史不复制」这类为了省空间的特判不值得，文件内容按哈希存在 blob 里，复制版本行并不复制正文。三条拍板：版本历史全搬；分叉保留来源序号，空洞可接受；`forkCopySeeder` 整个删除。测试这一轮先不管。

## assistant

照做，未提交。`append` / `begin` 去掉 `validateAttachments`。复制与分叉改成事务内 SQL 搬运：条目与版本按前缀复制（路径只替换前缀段，`parent_path` 按新路径派生），版本号从全库 `MAX(version)` 之后用 `ROW_NUMBER()` 连续发号，「旧号 → 新号」和「旧消息 id → 新 id」各存一张临时表（`temp.tmp_*_copy_map`，用完即删）；`head_version` 照映射回填；消息新 id 在 SQL 里用 `randomblob` 拼成与 `Random.uuid()` 同格式的 UUID；检查点记录仍是 JS 算 SHA-256 后作参数传给 SQL。完整性校验合成一条 SQL（文件缺哈希、版本行或条目的 blob 不存在）。派子代理执行，主代理逐条抽查 SQL。

验证：核心包类型检查、构建、生成物检查、lint、两端类型检查通过；子代理的一次性脚本核对了复制、分叉（保留序号、锚点外的消息不带走）、副本回滚到最老版本、blob 引用计数、临时表已清。全量新增 15 条失败，全是断言旧行为或直接调已删除的 `forkCopySeeder`，按约定没改测试。手机端 op-sqlite 上没实机跑过（用到了临时表、窗口函数、`UPDATE … FROM`）。

事实：`provider` 列存的是协议不是服务商；运行模型优先级是「智能体定义上钉的 > 会话 `agentConfig.modelId`」，工作区默认模型只在新建会话时当种子；助手消息分 `begin`（空行）与 `complete` 两步落库。

教训：负责人提的是需求，不是让人来砍范围的——两次把它改成「最小改法」、一次自作主张不把实体字段改成可选，都被驳回。先复述需求再动手。查「有没有人在传某个字段」时筛选条件不能写窄。

---

## user

复制前为什么要检查来源损坏？来源本来就是坏的，一起拷贝就行。`encodeRecord` 名字不对。检查点不应该也是查出来再插入吗？不能一条 SQL 吗？

## assistant

去掉复制/分叉前的完整性检查（`findContentIssueByPrefix` 及其 SQL、类型一起删）。`encodeRecord` 改名 `captureWorkplaceRecord`。

检查点此前照搬旧行为——给副本每条消息挂同一张「复制那一刻」的快照。版本历史全搬之后这是自相矛盾的：副本回滚到早期消息时文件回不到当时的状态。改成按消息复制：仓储 `queryCopySources` 按消息映射表取去重后的来源记录 → 管理器用 `CheckpointPayload` 解码、把版本号按「旧号 → 新号」映射换成副本的新号、重新编码算哈希 → `insertCopyRecords` 写记录行并登记「旧哈希 → 新哈希」→ 一条 SQL 搬锚点行。为此消息仓储的复制不再自己删映射表（留给检查点这步删），版本仓储的 `copyByPrefix` 改为返回映射。

不能纯一条 SQL 的原因只有一个：清单的主键是 payload 的 SHA-256，SQLite 没有这个函数。版本号替换本身 SQL 能做（递归拆分再拼回）但不值得。

验证（一次性脚本，已删）：来源四步「改文件 → 追加消息 → 捕获检查点」，复制与分叉后逐条消息核对清单文件集合、所指版本的内容哈希等于当时状态、版本号是副本新号；把分叉副本回滚到第 2 条消息的检查点后文件回到当时状态；临时表已清。注意测试夹具加载的是核心包构建产物，改源码后要先 `npm run build` 再跑脚本——第一遍跑出来还是旧行为就是这个原因。测试按约定没改。

教训：在别人的脚本上叠补丁会越改越乱，重写更快；断言里的预期值要先想清楚（文件状态去重数写成 3 实际是 4、不存在的文件当存在查）。

