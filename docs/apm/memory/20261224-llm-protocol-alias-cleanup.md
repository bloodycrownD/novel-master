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
