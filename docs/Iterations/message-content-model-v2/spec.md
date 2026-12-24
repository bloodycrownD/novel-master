---
date: 2026-12-23
---

# 消息内容块模型重设计（content blocks v2）技术规格（SPEC）

## 需求来源

非标准 PRD：负责人 2026-12-23 多轮口述拍板（对话记忆见 `docs/apm/memory/20261223-message-repo-streaming.md`）。已拍板的结论：

1. **外部块用方案 A**：`chat_message.content_json` 里模型产生的块只存 nm 自己的格式。厂商格式转 nm 格式只在「收到模型响应」时发生一次；之后查询、更新、分叉、复制、压缩、组装提示词都只做一次 `JSON.parse`。
2. **工具结果用方案 B**：工具输出是内部格式，原样存，不做二次转换。理由：有些工具给模型看的文本是带行号这类「加过工」的文本，存了加工后的文本就丢了原始内容。
3. **删除 `MessageContentParser`**：读写各校验一遍、每遍重建对象、夹带历史修补规则，全部去掉。内存模型与存储模型一对一。
4. **删除 `ChatMessageClassifier` 包装类**：读出来就是纯对象，查询方法改成普通函数。
5. **块打平**：`{ type, protocol?, ...属性 }`；协议私货靠 `type + protocol` 区分，签名统一叫 `signature`。
6. **移除 `image` 块**。
7. **工具结果块**：`{ toolUseId, tool, result }`，`result` 就是项目现有的 `Result`。不要 `success` / `message` / `data` 三个字段。给模型看的文本、界面的一行短话都在读取时从 `result` 实时计算。
8. **存量数据不做读取兼容**：用迁移一次性改成新形状。
9. **消息行加一列 `extra_json`**：存厂商响应里「跟着消息走」的非内容字段，留哪些见「九」。

## 设计目标

- 读路径：一行 → `JSON.parse` → 可用对象。没有校验、没有重建、没有包装类。
- 每个字段只有一个来源：模型给的（适配器写）、工具给的（原样存）、用户给的（文本块）。
- 存储、组装提示词、界面展示都不需要知道三家协议的区别。

## 总体方案

### 一、数据流（改后）

```
厂商响应 ──(适配器：唯一一次转换)──▶ nm 块 ──JSON.stringify──▶ content_json
工具输出 ──(原样，不转换)──────────────▶ nm 块 ──┘

content_json ──JSON.parse──▶ nm 块 ──┬─▶ 界面展示（实时算：一行短话、完整文本）
                                     ├─▶ 组装提示词（适配器：nm 块 ─▶ 厂商请求体；工具结果文本实时算）
                                     └─▶ 分叉 / 复制 / 压缩（原样搬运）
```

### 二、块模型（定稿）

```ts
/** 复用现有 LlmProtocolKind（api/model/llm/index.ts:12）。 */
type LlmProtocol = "openai" | "anthropic" | "gemini";

type ContentBlock =
  | { type: "text";              protocol?: LlmProtocol; text: string }
  | { type: "thinking";          protocol?: LlmProtocol; text: string; signature?: string }
  | { type: "redacted_thinking"; protocol?: LlmProtocol; data: string }
  | { type: "tool_use";          protocol?: LlmProtocol; id: string; name: string; input: Record<string, unknown>; signature?: string }
  | { type: "tool_result";       toolUseId: string; tool: string; result: Result<unknown, AppError> };

type MessageContent = { blocks: ContentBlock[] };
```

字段规则：

| 规则 | 说明 |
|---|---|
| `protocol` | 模型回复那一行里的每个块都带；用户发的消息、工具结果那一行不带。值取自当次请求的协议（运行循环在落库时统一打上，流式插行时也打） |
| `signature` | 原样带回给厂商的签名。`thinking` 上是 Anthropic / Gemini 的思考签名，`tool_use` 上是 Gemini 函数调用的签名。原字段名 `thinkingSignature` 改名 |
| `redacted_thinking` | 只有 Anthropic 产生，`data` 是不解读的密文。原 `thinkingSignature` 从回读后就没再带出去过，删掉 |
| `tool_result.tool` | 工具名。工具结果和工具调用存在两行里，带上工具名前端才能不配对直接渲染，Gemini 出站也不用再回查 |
| `tool_result.result` | 工具 `run()` 返回的那个 `Result`，原样存。成功时 `value` 是工具的原始输出；失败时 `error` 是错误。序列化走现有的 `toJSON()`（`{ ok: true, value }` / `{ ok: false, error }`），读回后 `JSON.parse` 出来就是线上形态 |
| 约束 | 工具的输出必须能 `JSON.stringify`（现有 10 个工具都满足） |
| 不认识的块类型 | 读路径原样透传；界面和适配器跳过 |

### 三、工具结果：存原始输出，读取时实时算

每个工具的解析器是两个纯函数：`forLlm(原始输出)` 生成给模型看的文本（带行号那些），`summarize(原始输出)` 生成界面的一行短话。它们按工具名登记在一张表里：

```ts
/** internal/domain/component/tool/tool-result-formats.registry.ts */
interface ToolResultFormat<Output> {
    forLlm(value: Output): string;
    summarize(value: Output): string | undefined;   // 该输出形态没有短话时为空
}

export const ToolResultFormats = {
    read:  { forLlm, summarize },   // 每个内置工具一项，函数体就在这个文件里
    write: { … }, edit: { … }, fs: { … }, glob: { … }, grep: { … },
    task:  { … }, skill: { … }, curl: { … }, website: { … },
} as const;

/** internal/domain/component/tool/tool-result.formatter.ts */
export const ToolResultFormatter = {
    forLlm(block: ToolResultBlock): string,      // 给模型看的文本
    summarize(block: ToolResultBlock): string | undefined,   // 界面的一行短话；取消时不出
    error(error: unknown): string,               // 错误 → 文本（原 formatErrorForLlm）
} as const;
```

- **为什么登记表放在 component 而不是挂在工具定义上**：要用这张表的有三家适配器（仓储层）、提示词组装和两端。组件层不许引用管理器层，而工具定义住在管理器层；放成按工具名查的表，各层都取得到，适配器也不需要额外注入工具登记处。块上的 `tool` 字段就是查表的键。
- **不在 `Tool` 接口上加成员**：解析器按工具名取，加一个没人读的 `result` 字段是摆设。

| | 成功（`result.ok`） | 失败（`!result.ok`） |
|---|---|---|
| 给模型看的文本 | `value` 是字符串 → 原样；否则 `ToolResultFormats[block.tool].forLlm(value)` | `ToolResultFormatter.error(error)` |
| 界面的一行短话 | `ToolResultFormats[block.tool].summarize(value)`；`value` 是字符串或没登记时不出短话（界面用完整文本） | 由给模型看的错误文本去掉 `Error:` 前缀得到（工具失败是包了一层的，真正原因在内层，不能直接取 `message`）；取消不出短话 |
| 表里没有这个工具名 | 把 `value` 序列化成文本 | — |

- 给模型的文本「`value` 是字符串就原样」同时覆盖 MCP 工具、网站抓取和迁移来的老行，所以各工具的解析器不用处理字符串。这类输出不出短话：它本身就是一段可能很长的正文，拿整段当短话没有意义（改动前这类结果也没有摘要）。
- 成败只看 `result.ok`。原来的 `resolveOk`（按正文是否以 `Error:` 开头猜）删除。唯一的例外是被用户停掉的子代理：`task` 返回的是成功结果（输出里带 `stopped: true` 和 `failureReason`），界面上照改动前的样子按失败显示，短话取 `failureReason`，仍然能点进子会话；给模型看的文本不受影响。
- **两端唯一的展示入口**：`api/model/chat/presentation/tool-result-view.ts` 里的 `ToolResultViews.from(block)`，一次返回 `ok`、`summary`、`text`、可选的 `subagentSessionId` 和 `skillRef`。它单独成文件、单独一个子路径，是因为手机端 WebView 只能用轻量的核心模块；`tool-summary-format.ts`（WebView 在用）不能依赖工具结果格式化。
- 技能跳转的来源是结果：`skill` 工具的输入只有一个名字，靠输入解析不出来。`skill` 的成功输出里带 `action` / `domain` / `name` / `projectId`，`ToolResultViews.from` 从这里取 `skillRef`；输入侧的解析只作为兜底保留。`SkillToolRef` 类型在 `api/model/chat/skill-tool-ref.ts` 公开导出。
- 子代理被用户停掉：`task` 的原始输出里本来就有 `stopped` / `failureReason`，不再需要 `meta`。
- 构造块的代码只剩「把 `run()` 的返回值放进块」一句话，直接写在运行循环里。原 `build-tool-result-block.manager.ts`（221 行）和 `format-tool-output.manager.ts`（271 行，按输出形状猜是哪个工具）删除，有用的分支搬进上面两个文件。

### 四、读路径

```ts
/** internal/domain/component/message/message-content.codec.ts */
MessageContentCodec.parse(json)      // try { JSON.parse } → 必须是 { blocks: 数组 }，否则「数据损坏」
MessageContentCodec.stringify(content)
```

- `MessageRowCodec.fromRow` 改调它；`usage-stats.manager.ts:320` 也改调它。
- `MessageManager` 的 `append` / `begin` / `updateContent` 去掉写入前的 `parseValue`。
- 内容的序列化只留这一处（现在 `message-row.codec.ts:29` 和 `message.repository.ts:86` 各写了一遍）。

### 五、原包装类的方法改成一组查询函数

包装类删掉，文件 `chat-message.classifier.ts` 留着，里面是一个对象命名空间 `ChatMessageClassifier`，不再造实例：

| 函数 | 原方法 |
|---|---|
| `isUserInput(message)` | `isUserInput()` |
| `hasToolResult(message)` | `hasToolResult()` |
| `isPlainUserText(message)` | `isPlainUserText()` |
| `isUndoSendEligible(message)` | `isUndoSendEligible()` |
| `editableText(message)` | `editableText()` |
| `toolUseCount(message)` | `toolUseCount()` |

`applyTextEdit` 只有一个调用方，直接并进 `ChatPartsService.applyTextEdit`。`ChatPartsService`（两端在用）保留，内部改调这些函数。`ChatMessageLike` 联合类型收成 `ChatMessageData`。

### 六、协议适配器

适配器是「厂商格式 ⇄ nm 块」唯一的转换点，结构不变（每家三个文件），只做收敛：

- 出站读新字段：`signature`、工具结果的 `toolUseId` + `tool` + 实时算出的文本。三家都不再读 `content` 字段。
- 进站删掉永远走不到的分支：厂商响应里的 `tool_result`（Anthropic、Gemini）和图片（OpenAI、Anthropic）。
- 修一个现成缺陷：Gemini 流式解析把用量解析出来只发了事件，没赋给最终结果（`gemini-sse-parser.ts:117`）。

### 七、存量迁移（一次性，JS 改写行）

有先例：`vfs-unified-path-v1/agent-materializer.ts`。新迁移 `chat-message-content-blocks-v2`，登记到迁移名单末尾，逐行处理 `chat_message`：

| 块 | 处理 |
|---|---|
| `tool_result` 成功 | `{ toolUseId, tool: 按调用编号在同一会话的 `tool_use` 块里回查（查不到填空串）, result: { ok: true, value: 原来的 `content` 文本 } }` |
| `tool_result` 失败 | `result: { ok: false, error: { message: 去掉 `Error:` 前缀后的正文 } }`。成败看原来的 `ok`，没有就按前缀判。正文恰好是「工具调用已取消」的，错误里多带一个 `key: "TOOL_CANCELLED"`，这样读回时还认得出是取消 |
| `thinking` / `tool_use` | `thinkingSignature` 改名 `signature` |
| `redacted_thinking` | 去掉 `thinkingSignature` |
| `image` | 丢弃 |
| `text` | 去掉首尾空白后没有内容的文本块丢弃 |
| 模型回复的块 | 三个条件同时成立才补 `protocol`：块类型是 `text` / `thinking` / `redacted_thinking` / `tool_use`；该行的 `provider` 列是协议名（`openai` / `anthropic` / `gemini`）；块上本来没有 `protocol`。未知块原样保留，不补 |

老行的 `value` 是当时加工好的文本，不是原始输出，这是迁移做不到保真的部分；靠「字符串原样给模型」保证发给模型的内容和以前一致。迁移幂等：`tool_result` 已有 `result` 字段的行跳过。迁移分批读行时只取六个迭代前就有的列（`id, session_id, seq, role, provider, content_json`）：启动顺序是建表、跑迁移、补列，迁移跑的时候 `extra_json` 这一列还不存在。

迁移后老行会少三样东西，这是已经接受的做法：子会话卡片的跳转、技能卡片的跳转、成功结果的短话（这三样原来存在 `meta` 和 `summary` 里，现在要从原始输出算，而老行里存的不是原始输出）。

### 八、消息行加 `extra_json` 列

放厂商响应里「跟着消息走」的非内容字段。它们不是块，所以不进 `content_json`。

```ts
/** api/model/message/message-extra.ts */
interface MessageExtra {
    stopReason?: "stop" | "max_tokens" | "blocked" | "tool_use";   // 归一后的停止原因
    stopRaw?: string;                                              // 厂商原值 + 补充说明（Gemini finishMessage、Anthropic stop_sequence）
    refusal?: string;                                              // OpenAI 的拒绝说明
    safety?: { category: string; probability: string }[];          // Gemini 的安全评分
    reasoningTokens?: number;                                      // OpenAI reasoning_tokens / Gemini thoughtsTokenCount
    cacheHitTokens?: number;                                       // DeepSeek 等兼容接口 prompt_cache_hit_tokens
    cacheMissTokens?: number;                                      // DeepSeek 等兼容接口 prompt_cache_miss_tokens
}

// ChatMessageData 加一个字段
readonly extra?: MessageExtra;
```

| 字段 | 来源（进站，流式与非流式都要取） |
|---|---|
| `stopReason` | OpenAI `choices[0].finish_reason`；Anthropic `stop_reason`（流式在 `message_delta.delta.stop_reason`）；Gemini `candidates[0].finishReason`。映射：`stop` / `end_turn` / `STOP` → `stop`；`length` / `max_tokens` / `MAX_TOKENS` → `max_tokens`；`content_filter` / `refusal` / `SAFETY` 及有 `blockReason` 时 → `blocked`；`tool_calls` / `tool_use` → `tool_use`；其余不写 `stopReason`，只留 `stopRaw` |
| `stopRaw` | 厂商原值；Gemini 的 `finishMessage`、Anthropic 的 `stop_sequence` 拼在后面 |
| `refusal` | OpenAI `message.refusal` / 流式 `delta.refusal`（累加） |
| `safety` | Gemini `safetyRatings`、`promptFeedback.safetyRatings` |
| `reasoningTokens` | OpenAI `usage.completion_tokens_details.reasoning_tokens`；Gemini `usageMetadata.thoughtsTokenCount` |
| `cacheHitTokens` / `cacheMissTokens` | OpenAI 兼容接口 `usage.prompt_cache_hit_tokens` / `prompt_cache_miss_tokens` |

- 适配器把它放进 `LlmChatResult.extra`；运行循环落库时和 `usage` 一起写入（正常落库、空回复占位、用户中止三处都带），经仓储现有的 `insert` / `updateByParams`，不开新方法。
- 取不到的字段不写；整列没有内容时为空。当前只有模型回复的写入方会传它（仓储不按角色拦截）。
- **本次只存不展示**：统计页、界面提示（比如「输出被截断」「被安全策略拦截」）另起需求。

### 九、不在本次范围

- 厂商响应里跟块走的字段（Anthropic 引用、OpenAI 批注和日志概率）：不留。
- 三个 `*-protocol.repository.ts` 改名成适配器。
- 两端界面自己的聊天目录、手机端的 transcript 行模型。
- `extra` 的展示与统计。

## 最终项目结构

只列有增删的目录。`+` 新增，`-` 删除，`~` 修改。

```
packages/core/src/
├─ api/
│  ├─ model/message/
│  │  ~ content-block.ts                 # 块模型：打平、加 protocol、signature 改名、删 image、tool_result 只剩 result
│  │  ~ chat-message.ts                  # 删（只剩对包装类的类型引用）
│  │  ~ index.ts                         # 去掉 ChatMessageClassifier 出口
│  │  + message-extra.ts                 # MessageExtra
│  │  ~ message.ts                        # ChatMessageData 加 extra
│  └─ service/chat/
│     ~ port/chat-parts.port.ts          # ChatMessageLike 收成 ChatMessageData
│     ~ port/presentation.port.ts        # 删 resolveOk
│     ~ impl/chat-parts.service.ts       # 改调普通函数
│     ~ impl/presentation.service.ts     # 删 resolveOk
├─ internal/
│  ├─ domain/component/message/
│  │  + message-content.codec.ts         # parse / stringify（JSON.parse + 损坏兜底）
│  │  - message-content.parser.ts        # 删
│  │  ~ chat-message.classifier.ts      # 包装类删掉，文件留：改成一组查询函数
│  │  ~ message-row.codec.ts             # fromRow 直接返回 ChatMessageData；extra 列 ↔ 字段
│  │  ~ message-body-text-formatter.ts   # 工具结果的文本走 ToolResultText
│  ├─ domain/component/tool/
│  │  + tool-result-formats.registry.ts  # 每个内置工具的解析器，按工具名登记
│  │  + tool-result.formatter.ts         # 三个入口：给模型的文本、界面短话、错误文本
│  ├─ domain/component/chat/
│  │  - skill-tool-ref-resolver.ts       # 留：fromInput 兜底，新增 fromBlock 从结果取
│  ├─ domain/manager/tool/
│  │  ├─ core/
│  │  │  - build-tool-result-block.manager.ts        # 删，一句话并进运行循环
│  │  │  - format-tool-output.manager.ts         # 删
│  ├─ domain/manager/message/message.manager.ts          # 去掉三处 parseValue
│  ├─ domain/manager/agent/agent-runner.manager.ts       # 落库时给块打 protocol、写 extra；工具结果块在这里构造
│  ├─ domain/component/agent/agent-stream-row.coalescer.ts
│  ├─ domain/manager/prompt/{render-prompt, normalize-orphan-tool-results-for-llm}.manager.ts
│  ├─ domain/manager/chat/usage-stats.manager.ts
│  ├─ domain/manager/tokenizer/prompt-usage.manager.ts
│  ├─ domain/component/prompt/thinking-context.filter.ts
│  ├─ domain/repository/llm-protocol/impl/{openai,anthropic,gemini}/*-content-mapper.ts、*-sse-parser.ts
│  └─ bootstrap/schema-migrations/
│     + chat-message-content-blocks-v2/index.ts
│     ~ index.ts
│     ~ schema-align/schema-column-alignments.ts      # 登记 extra_json 列（加列走现有机制）
packages/core/src/internal/domain/repository/message/
├─ port/message.port.ts                 # 方法不增不减：queryByParams / insert / insertBatch / updateByParams
└─ impl/message.repository.ts          # insert / updateByParams 的参数带上 extra；序列化只经 MessageRowCodec 一处
packages/core/resources/sql/
├─ schema/chat.sql                       # chat_message 加 extra_json TEXT NULL
└─ mapper/chat-message.mapper.xml      # 同一条语句的列清单和 <set> 带上 extra_json，重新生成映射
apps/desktop/
├─ shared/ipc-types.ts                   # ContentBlockDto 的 tool_result：{ toolUseId, tool, ok, summary, text, subagentSessionId, skillRef }
├─ src/main/ipc/handlers/messages.ts     # 三个文本字段由核心实时算出
└─ renderer/features/chat/{composer-send-state, message-blocks}.ts、ToolCallCard.tsx、ToolResultViewer.tsx、ToolCallGroupCard.tsx
apps/mobile/src/
├─ lib/logic/chat/message-blocks.ts
├─ lib/model/chat/{message-blocks.ts, ChatTranscriptBridge.ts}
├─ lib/repository/chat/impl/chat.repository.ts       # 去掉 resolveOk 转手
├─ lib/service/chat/impl/chat.service.ts
├─ components/chat/{ToolCallCard.tsx, ToolCallGroupCard.tsx, ChatConversationWebView.tsx}
└─ web/chat-transcript/webview/{runtime/render/tool-logic.ts, ui/render/ToolGroup.tsx}
packages/core/src/api/model/chat/presentation/tool-summary-format.ts
packages/core/src/api/model/chat/presentation/tool-result-view.ts   # 新增：ToolResultViews.from
packages/core/src/api/model/chat/skill-tool-ref.ts                  # 新增：SkillToolRef
```

设计思路对应关系：

| 顾虑 | 落点 |
|---|---|
| 厂商格式只转一次 | 只在 `repository/llm-protocol/impl/*/` 的进站方向 |
| 工具输出不加工 | 运行循环里一句话「把 `run()` 的返回值放进块」，没有专门的构造器 |
| 给模型看的文本随时能重算 | `tool-result.formatter.ts` 一个入口，按工具名查 `tool-result-formats.registry.ts` |
| 解析器各层都取得到 | 登记表住组件层，适配器不用拿工具登记处 |
| 读出来就能用 | `message-content.codec.ts` 里只有 `JSON.parse` |
| 块是纯数据 | `content-block.ts` 没有行为；查询是一组不包对象的函数 |
| 协议私货不渗进通用字段 | `signature` + `protocol`，`redacted_thinking` 自成一种 |

## 变更点清单

| # | 文件 | 改动 |
|---|---|---|
| 1 | `api/model/message/content-block.ts` | 按定稿重写；删 `ImageBlock` / `ImageSource` / `SkillToolRef` |
| 2 | `api/model/message/chat-message.ts`、`index.ts` | 删包装类类型出口 |
| 3 | `api/service/chat/port/chat-parts.port.ts`、`presentation.port.ts` 及两个实现 | 去包装类联合类型、去 `resolveOk` |
| 4 | `component/tool/tool-result-formats.registry.ts` | 新增：10 个内置工具的 `forLlm` / `summarize`，函数体从 `format-tool-output.manager.ts`、`build-tool-result-block.manager.ts` 搬来 |
| 5 | `component/tool/tool-result.formatter.ts` | 新增：`forLlm` / `summarize` / `error` 三个入口 |
| 6 | `manager/tool/core/build-tool-result-block.manager.ts`、`format-tool-output.manager.ts` | 删除 |
| 7 | `manager/agent/agent-runner.manager.ts` | 工具结果块在这里构造：原样放 `Result` |
| 8 | `component/message/message-content.codec.ts` | 新增 |
| 9 | `component/message/message-content.parser.ts` | 删除。`component/chat/skill-tool-ref-resolver.ts` 留下并新增从结果取引用的函数 |
| 10 | `component/message/chat-message.classifier.ts`、`api/service/chat/impl/chat-parts.service.ts` | 包装类改成一组查询函数；`applyTextEdit` 只有一个调用方，并进 `ChatPartsService` |
| 11 | `component/message/message-row.codec.ts`、`message-body-text-formatter.ts`、`component/chat/vfs-turn/user-vfs-turn-view.builder.ts` | 改调新入口 |
| 12 | `manager/message/message.manager.ts` | 去掉三处 `parseValue` |
| 13 | `repository/message/impl/message.repository.ts`、`port/message.port.ts` | 方法不增不减：`extra` 经现有的 `queryByParams` / `insert` / `insertBatch` / `updateByParams` 读写；序列化只经 `MessageRowCodec` 一处 |
| 14 | `manager/agent/agent-runner.manager.ts`、`component/agent/agent-stream-row.coalescer.ts` | 打 `protocol` |
| 15 | 三个适配器的 `*-content-mapper.ts`、`*-sse-parser.ts` | 出站读新字段、进站删死分支、Gemini 用量修复 |
| 16 | `manager/prompt/*`、`thinking-context.filter.ts`、`usage-stats.manager.ts`、`prompt-usage.manager.ts` | 字段跟随 |
| 17 | `bootstrap/schema-migrations/chat-message-content-blocks-v2/*`、`index.ts` | 迁移 + 登记 |
| 18 | `apps/desktop/shared/ipc-types.ts`、`src/main/ipc/handlers/messages.ts`、渲染层 6 个文件 | DTO 读新字段：主进程用 `ToolResultViews.from` 算出成败、短话、文本和两个跳转字段，DTO 透传给渲染层 |
| 19 | `apps/mobile/src/**`（约 12 个文件） | 同上 |
| 20 | `api/model/chat/presentation/tool-result-view.ts`（新）、`tool-summary-format.ts` | 展示入口 `ToolResultViews.from`；`tool-summary-format.ts` 保持轻量 |
| 21 | 测试：核心约 44 个、桌面 6 个、手机 17 个涉及 `tool_result` | 改写或删除 |
| 22 | `api/model/message/message-extra.ts`、`message.ts` | 新增 `MessageExtra`；`ChatMessageData.extra` |
| 23 | `resources/sql/schema/chat.sql`、`mapper/chat-message.mapper.xml`、`schema-column-alignments.ts`、生成物 | 加 `extra_json` 列；重新生成映射与表结构 |
| 24 | `message-row.codec.ts`、`message.repository.ts`、`agent-runner.manager.ts` | `extra` 的读写 |
| 25 | 三个适配器（`*-sse-parser.ts`、`*-content-mapper.ts`、`*-protocol.repository.ts`）、`api/model/llm/index.ts` | 流式与非流式都产出 `LlmChatResult.extra` |
| 26 | `docs/apm/RULE.md`「消息正文存储」一节 | 改写读写规则 |

## 详细实现步骤

### 阶段一：工具结果解析器（行为不变，先把结构搭好）

- Step 1 — phase-tool-result-spec — blocking: yes — qa: auto：新增 `tool-result-formats.registry.ts`，把 `format-tool-output.manager.ts` 的成功分支和 `build-tool-result-block.manager.ts` 的 `summarizeToolSuccess` 对应分支搬成 10 个内置工具的 `forLlm` / `summarize`。
- Step 2 — phase-tool-result-spec — blocking: yes — qa: auto：新增 `tool-result.formatter.ts`（三个入口）；`build-tool-result-block.manager.ts` 改为调它，仍产出旧形状的块。此步结束时行为与改动前一致，现有测试全绿。

### 阶段二：块模型切换（一个提交内完成，中间状态不可编译）

- Step 4 — phase-content-model — blocking: yes — qa: auto：按定稿重写 `content-block.ts`。
- Step 5 — phase-content-model — blocking: yes — qa: auto：新增 `message-content.codec.ts`；删 `message-content.parser.ts`；`chat-message.classifier.ts` 的包装类改成一组查询函数，`applyTextEdit` 并进 `ChatPartsService`；`message-row.codec.ts` 直接返回 `ChatMessageData`；`MessageManager` 去掉 `parseValue`；`resolveOk` 全链路删除。
- Step 6 — phase-content-model — blocking: yes — qa: auto：删 `build-tool-result-block.manager.ts`、`format-tool-output.manager.ts`；运行循环直接构造工具结果块（原样放 `Result`）；运行循环和流式插行给块打 `protocol`。
- Step 7 — phase-content-model — blocking: yes — qa: auto：三个适配器出站读 `signature` 和实时算出的工具结果文本；`thinking-context.filter`、`render-prompt`、`normalize-orphan`、`usage-stats`、`prompt-usage`、`message-body-text-formatter`、`rollback-anchor-resolver`、`user-vfs-turn-view.builder` 字段跟随。
- Step 8 — phase-content-model — blocking: yes — qa: auto：桌面端 DTO 的工具结果改成 `{ toolUseId, tool, ok, summary, text, subagentSessionId, skillRef }`，全部在主进程由 `ToolResultViews.from` 算出；`toDto` 保留 `redacted_thinking`；渲染层的跳转信息来自 DTO。
- Step 9 — phase-content-model — blocking: yes — qa: auto：手机端同上。
- Step 10 — phase-content-model — blocking: yes — qa: auto：新增迁移 `chat-message-content-blocks-v2` 并登记。
- Step 11 — phase-content-model — blocking: yes — qa: auto：三家适配器在流式和非流式两条路上都产出 `LlmChatResult.extra`（字段与映射见「八」）。
- Step 12 — phase-content-model — blocking: yes — qa: auto：`chat.sql` 加 `extra_json` 列并登记到列对齐名单；改 `chat-message.mapper.xml`，重新生成映射与表结构；行转换、仓储、运行循环读写 `extra`。
- Step 13 — phase-content-model — blocking: yes — qa: auto：改写 / 删除受影响的测试；核心构建、三端类型检查、八项门禁全绿。

### 阶段三：适配器收敛

- Step 14 — phase-adapter-cleanup — blocking: yes — qa: auto：修 Gemini 流式最终用量（`gemini-sse-parser.ts:117`），补测试。
- Step 15 — phase-adapter-cleanup — blocking: no — qa: auto：删进站的死分支。

### 阶段四：验证与收尾

- Step 18 — phase-verify — blocking: yes — qa: auto：重跑读取性能基线（`message-content-perf-threshold.test.ts`）；记录库体积对比（原始输出比加工后的文本多出键名）。
- Step 19 — phase-verify — blocking: yes — qa: auto：更新 `docs/apm/RULE.md`「消息正文存储」一节。
- Step 20 — phase-verify — blocking: yes — qa: auto：真实 SQLite 跑迁移：新库、只有老形状行的库、中断后重跑（幂等）。
- Step 21 — phase-verify — blocking: yes — qa: manual_user：负责人真机走一遍：正常对话、带工具调用的对话、工具失败卡片、点卡片跳子会话 / 跳技能、编辑消息、撤销发送、分叉、回滚、提示词预览、切换协议后继续对话。

## 测试策略

### 测试用例

模块缩写：`CB` 块模型、`TR` 工具结果、`AD` 适配器、`MG` 迁移、`UI` 两端界面。

- T-CB1 — blocking: yes — `MessageContentCodec.parse`：合法内容返回对象；非 JSON、非对象、缺 `blocks` → 数据损坏（Step 5）
- T-CB2 — blocking: yes — 含未知块类型的内容能正常读出，未知块原样保留（Step 5）
- T-CB3 — blocking: yes — 查询函数与原包装类方法逐一对等；`applyTextEdit` 并进 `ChatPartsService` 后行为不变（Step 5）
- T-CB4 — blocking: yes — `append` / `begin` / `updateContent` 不再改动传入的块对象（Step 5）
- T-CB5 — blocking: yes — assistant 行每个块带当次 `protocol`；流式 `begin` 的行同样带（Step 6）
- T-TR1 — blocking: yes — 10 个内置工具的 `result.value` 等于 `run()` 的原始输出，未被改写（Step 6）
- T-TR2 — blocking: yes — 10 个内置工具的 `forLlm(value)` 与原 `formatForLlm` 文本逐字节一致（Step 1）
- T-TR3 — blocking: yes — 10 个内置工具的 `summarize(value)` 与原 `summary` 逐一对等（Step 1）
- T-TR7 — blocking: yes — `BuiltinTools.names()` 里每个内置工具在登记表里都有一项（Step 1）
- T-TR4 — blocking: yes — 失败 / 取消：`result.ok` 为 false，给模型看的文本与原 `formatErrorForLlm` 一致（Step 6）
- T-TR5 — blocking: yes — `value` 是字符串 → 给模型的文本是原样，不出短话（Step 6）
- T-TR6 — blocking: yes — 子会话跳转、技能跳转从 `result.value` 取到（Step 6）
- T-AD1 — blocking: yes — 三家出站请求体与改动前逐字节一致（Step 7）
- T-AD2 — blocking: yes — Gemini 流式最终结果带 `usage`（Step 12）
- T-AD3 — blocking: yes — 删除的进站分支有对应「忽略」测试（Step 13）
- T-MG1 — blocking: yes — 老形状库迁移后各字段正确：工具名回查、成败判定、失败正文去前缀、`signature` 改名、`image` 消失、空文本块消失、assistant 行带 `protocol`（Step 10）
- T-MG2 — blocking: yes — 迁移幂等（Step 10、20）
- T-MG3 — blocking: yes — 真实 SQLite 上跑真正的迁移模块（Step 20）
- T-UI1 — blocking: yes — 桌面 DTO 的 `text` / `summary` 等于核心实时算出的值；`redacted_thinking` 不丢（Step 8）
- T-UI2 — blocking: yes — 两端卡片：成败来自 `ToolResultViews.from` 的 `ok`（被用户停掉的子代理算失败）；跳转可用（Step 8、9）
- T-UI3 — blocking: yes — 提示词预览卡片与聊天界面显示一致（Step 7）
- T-EX1 — blocking: yes — 三家 × 流式/非流式：停止原因归一映射、拒绝说明、安全评分、推理 token、缓存命中/未命中 token 都落进 `extra`；取不到的字段不出现（Step 11）
- T-EX2 — blocking: yes — 撞长度上限、被安全策略拦截的真实响应样本：`stopReason` 分别为 `max_tokens`、`blocked`（Step 11）
- T-EX3 — blocking: yes — `extra` 落库再读回逐字段相等；没有 `extra` 的行读回不带该字段；旧库启动后自动补上 `extra_json` 列（Step 12、20）
- T-UI4 — blocking: no — manual_user：Step 21 的人工清单

## 代码风格约束

本次实现全程照 `nm-tmp-rule` 和 `nm-code-style`。落到这份 spec 上的具体几条：

| 规矩 | 在本次的体现 |
|---|---|
| 组件文件名是「对象.功能」，后缀要在表里 | `message-content.codec.ts`、`tool-result.formatter.ts`、`tool-result-formats.registry.ts`；`chat-message.classifier.ts` 沿用原名。不起 `tool-result-text.ts`、`message-content-queries.ts`、`tool-error-text.ts` 这种看不出功能的名字 |
| 纯函数收进 object namespace，不写顶层裸函数 | `MessageContentCodec`、`ToolResultFormatter`、`ChatMessageClassifier` 都是 `export const X = { … } as const` |
| 组件层不许引用管理器层 | 解析器登记表住 `component/tool`；需要它的适配器、提示词组装、两端都取得到 |
| 只有一个调用方的代码先内联 | `build-tool-result-block.manager.ts`（只剩一句话）删掉；`applyTextEdit` 并进 `ChatPartsService` |
| 没有第二个消费者的东西不造 | `Tool` 接口不加 `result` 成员；不为 `extra` 开专门的读写方法 |
| 仓储是通用表操作，方法名是动词 + 条件 | 消息仓储方法不增不减：`queryByParams` / `insert` / `insertBatch` / `updateByParams`。`extra_json` 进同一条语句的列清单和 `<set>`，不另开语句。不给 `updateByParams` 加「不传保持、传 null 清除」的三态，`extra` 按整列覆盖 |
| 模型层只放数据 | `MessageExtra` 是纯接口；停止原因的归一映射在适配器里 |
| 分支按长短放；签名、调用、错误构造写一行；不写链式三元 | 实现时照做 |
| 事务、事件 | 迁移在一个事务里；本次不新增领域事件 |

每批改动跑完要过的门：`nm-style check --changed`（收尾一次 `--all`）、`nm-style branch --gate`、`nm-style gate dup`、`nm-style gate bare`、`npm run check:tmp-rule`、`npm run check:public-ownership`，加三端类型检查。交付时按规矩附「未处理项报告」，hygiene 段没改掉的 `DEAD` / `FAKE_PUBLIC` / `TEST_ONLY` / `INLINE_CANDIDATE` / `PASS_THROUGH` 逐条列理由。

**记下不顺手改的相邻问题**：消息仓储的 `queryById`（按主键点查）和 `updateHiddenBySeqRange`、用量统计里专门只取 `id, content_json` 两列的那条语句，都不合「一条语句、可选条件、列取全」；这次不碰，轮到消息服务时清。

## 风险与回滚方案

| 风险 | 应对 |
|---|---|
| 阶段二中间状态不可编译 | 阶段二在一个提交内完成 |
| 读路径不再校验 | 坏 JSON 在 `MessageContentCodec` 拦下；未知块类型各处跳过。写入侧只有两个生产点（适配器、工具返回值） |
| 库变大 | 原始输出比加工后的文本多出键名；各工具输出在进消息前已受限（50 KB / 2000 行）。Step 18 记录对比 |
| 迁移改坏老数据 | 一个事务内完成、幂等、上线前用真实老库副本验证 |
| 回滚 | 迁移不可逆。回滚代码需同时回滚数据库到迁移前备份，发版前必须留备份 |

## 已定的取舍

- **跟着消息走的**非内容字段 → `extra_json` 列，见「八」。
- **跟着块走的**（Anthropic `citations`、OpenAI `annotations` / `logprobs`、Gemini `groundingMetadata` / `logprobsResult`）→ 不留。
- **其余**（`system_fingerprint`、`service_tier`、`reasoning_details`、Anthropic `cache_creation.ephemeral_*`）→ 不留。
- 用量细分只进 `extra`，不进统计账本；统计页要用它时另起需求。

## 实施记录（2026-12-24）

三轮功能小检后放行。实施过程中定下来、并已回写到上面各节的有：失败短话的口径、被停掉的子代理按失败展示、展示入口单独成文件、技能跳转改从结果取、迁移分批读取只取稳定列、旧取消结果带标识、补 `protocol` 的三个条件、`extra` 的写入位置。

实施中顺手修掉的存量问题：Gemini 流式用量没赋给最终结果；手机端 WebView 构建白名单里三条路径早就和产物对不上；`AppError` 序列化时普通 `Error` 会变成空对象。

读取性能实测（独立脚本，5000 行、24.8 MB）：`MessageContentCodec.parse` 33.9 ms，纯 `JSON.parse` 34.1 ms，也就是读路径没有额外开销。

已知但没有处理的：

- 核心包有一批测试跑不起来，原因是共享夹具缺登记（`LazyRegistry 未登记：agentRegistryManager`），其中就包括读取性能的基线测试。这些测试在这次改动之前就是这样，这次只把断言改成了新形状，没法运行验证。
- 提示词预览里技能、子会话的跳转与结果阅读的兜底，仍只有输入侧的解析。
- 桌面端 `messages/bodyText` 端点改了转换逻辑，但没有测试也没有渲染层调用方。
- 手机端有 11 个测试文件还在用已经不存在的消息读口 `listBySessionTail` 做桩。

## CR 后续（负责人点评后，2026-12-24）

- 删除 `MessageContentCodec`、`MessageRowCodec` 两个编解码器：`stringify` 是 `JSON.stringify` 的单行转手，`parse` 二次封装了现成的 `Json` 工具。
- 解析与读行挂到类型自身（同名常量声明合并）：`MessageContent.parse(json): Result<MessageContent, AppError>`、`MessageUsage.fromRow(row): MessageUsage | undefined`、`MessageExtra.fromJson(raw): MessageExtra | undefined`、`ChatMessageData.fromRow(row): Result<ChatMessageData, AppError>`。写入留在仓储内直接 `JSON.stringify`。用量统计复用 `MessageContent.parse`。
- 消息查询 `queryByParams(params): InFlightRequest<ChatMessageData[]>`，去掉 `LongTaskHooks`：输入只剩查询参数，中止由调用方调句柄上的 `abort()`，片间检查点、让步、不返回半份结果的语义不变。分叉链各级 `fork` 去掉 `hooks`；运行循环前奏读末条消息处改为 `rootScope.onCancel(() => request.abort())`。`insertBatch` 的 `LongTaskHooks` 不在本次范围。

### CR 后续二：消息模型改成类（2026-12-24）

- `ChatMessageData`、`MessageUsage`、`MessageExtra` 由「接口 + 同名常量」改成只有公开字段的类：构造函数收字段对象，`fromRow` / `fromJson` 是静态方法。`MessageUsage` 的构造函数重载：新建收字段对象，读回收存储行。
- 可选字段用 `declare readonly x?: T` 声明：ES2022 的类字段定义语义会给未赋值的字段建出值为 `undefined` 的键，`declare` 只声明类型、不建键，保住「没有用量就不带 `usage` 键」。
- 只有公开字段的类在类型上仍接受对象字面量，三端其余直接写字面量的调用点未改。
- 正文解析改用 `Json.parseAs` 加一个内联守卫（根是对象且 `blocks` 是数组），一次调用同时完成解析和形状判定；`CHAT_MESSAGE_CORRUPT` 的文案不再区分「不是 JSON」和「缺 blocks」。附件解析改用 `Json.parseArray`，去掉手写的 `try/catch`。
- 测试里对类实例做 `deepEqual` 要先展开成普通对象（`deepStrictEqual` 比较原型）。

### CR 后续三：三个模型改成 builder（2026-12-24）

- 构造函数收 builder 实例（builder 类不导出，外部只能经 `X.builder()` 得到），不再收一大包字段对象。`ChatMessageData.builder().id(..).sessionId(..)….build()`；`MessageUsage`、`MessageExtra` 同形态。
- `fromRow` / `fromJson` 内部走 builder。`ChatMessageData.builder().merge(已有消息)` 以一条消息为底再用链上调用覆盖，消息管理器收口时的合并改用它。
- 可选字段的设置器收到 `undefined` 等于没给；`content`、`provider` 的设置器同样接受 `undefined`（合并时「没改」就是不改）。

### CR 后续三：记账拆开、删 `assistantText`、请求体拼装内联（2026-12-24）

- **记账与写消息拆开**：`append` / `complete` 只写消息，不再写 `usage_record`；新增 `MessageManager.recordUsage(messageId, providerId)`，运行循环在消息落库后自己调。`MessageAppendOptions` / `MessageCompleteChanges` 去掉 `providerId`（它只服务于记账）。`AgentSession` 的三种实现（落库、临时覆盖、纯内存）都有 `recordUsage`，后两种不落库、恒成功。
  - 行为变化：账本行不再和消息同事务。进程若在两步之间退出，会留下一条有用量、没有账本行的消息（统计页少计一次请求），消息本身不受影响。
- **删 `LlmChatResult.assistantText`**：只有写入、没有读取。要取正文文字用 `MessageBodyText.fromBlocks(result.blocks)`。
- **三家协议仓储**：`buildBody` / `buildRequestBody` / `modelUrl` 内联进 `chat`（上一轮内联后各只剩一处调用），拼装失败直接早返回。Gemini 地址的查询参数顺序保持原样（`?key=` 在前、`&alt=sse` 在后）。
- 读取 `append` 的定位澄清：流式是 `begin` 插行、过程中更新、`complete` 收口；`append` 只在没有流式行时收尾，主场是非流式消息（用户输入、工具结果）。
- 验证：核心包整包测试改动前后五组逐组相同、失败名单零差异；三端类型检查 0 错误；仓库各道门禁全过。桌面端分叉处理器改了分支形状但没有测试覆盖。

### CR 后续四：账本独立管理器、通用错误转换（2026-12-24）

- **账本有自己的管理器**：新增 `UsageRecordManager`（`internal/domain/manager/usage/usage-record.manager.ts`），登记为内部行 `usageRecordManager`，只有一个方法 `record(messageId, providerId)`：读这条消息、有 token 真值就往 `usage_record` 记一行。消息管理器、消息服务门面、三种会话上的 `recordUsage` 全部撤掉，消息侧不再引用账本仓储。运行循环在 `persistMessages` 时直接取账本管理器记账；不落库的会话查不到消息，不记。
- **通用错误转换**：`AppErrorOps.fromUnknown(抛出值)`——已是 `AppError` 原样返回，否则包成 `INFRA_UNEXPECTED_ERROR` 并挂 `cause`。原地抄这段逻辑的 9 个文件 17 处换成它，`llm-protocol.outcome.mapper.ts` 里的本地函数 `toAppError` 删除。其中 5 处原来只判 `Error` 不判 `AppError`，遇到 `AppError` 会被二次包一层，现在不会了。
- 测试：运行循环的测试夹具把容器每一行置空，走到记账那步的测试要自己登记 `usageRecordManager`（目前只有 `agent-runner-protocol-tagging` 需要）。
- 验证同上一轮：核心包整包测试与基线逐组相同、失败名单零差异；三端类型检查 0 错误；各道门禁全过。
- **协议结果映射收敛**：`fromClientResult` + `fromClientOutcome` 收成 `LlmProtocolOutcomeMapper.fromClient(request, onValue, onCancelled?)`。`onValue` 返回 `Result`；`onCancelled` 只交出半截结果，「已取消」分支由映射器返回。三家流式分支不再各写「请求没发成就失败」。

### CR 后续五：坏参数标记并进工具调用块、`LlmChatResult` 改成类（2026-12-24）

- `ToolUseBlock` 新增可选字段 `invalidArguments`：参数不是合法 JSON 时的原文，有它表示 `input` 是空占位、这次调用不执行。删除 `DegradedToolCall`、`LlmChatResult.degradedToolCalls` 与运行循环里按 id 对名单的映射表。
- 非流式 OpenAI 的坏参数原来被悄悄当成空参数执行，现在同样打标记（`protocol-openai` O4c）。
- `LlmChatResult` 由接口改成类，构造函数直接收流式收尾结果或同形状对象；`LlmProtocolOutcomeMapper.chatResult` 删除。
