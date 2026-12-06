---
date: 2026-12-06
---

# 核心层 domain 四层结构重构 技术规格（SPEC）

## 需求来源

用户口述（无 `prd.md`），基线 `refactor/mobile @ 999595fb0`。对话记忆见 `docs/apm/memory/20261206-core-domain-three-layer-refactor.md`。

用户原话要点：`packages/core/src/domain` 下 repo / logic / port 混乱，统一为 **repo → manager → service**，外加 **Component**（manager 使用的可复用逻辑组件）；service 对外，repo 是最底层的 IO 封装或外部调用封装，manager 是内部对 repo 的逻辑编排；变动最大的是 logic——它像一堆零散 Component，复用性差、抽象不好抽象。

逐条拍板（均为用户原话的归纳）：

| 编号 | 决定 |
|---|---|
| D1 | 目录和 mobile 一样反转：层在前、功能在后——`domain/model/<功能>`、`domain/repo/<功能>`、`domain/component/<…>`、`domain/manager/<功能>`。model 算一层 |
| D2 | infra = 基础组件 / 中间件。以 sqlite 为例：引擎注册归 infra，底表查询封装归 repo，不同底表的业务逻辑归 manager |
| D3 | 顶层 `src/service/` 不并入 domain，保持对外：编排多个 manager，可以是 manager 的薄封装 |
| D4 | 高层级可以随便引用低层级；同层级功能之间不能互相调用；manager 按情况判断是否需要引用其他 manager（一般不建议，容易循环依赖，但不完全禁止）；manager 与 service 之间不再加层 |
| D5 | service 可以直接用 repo；一般建议 manager 对 repo 做薄封装；service 里用 repo 的代码一旦复杂，就说明该下沉为 manager |
| D6 | 组件不按业务死板分类，按「它是什么」组织：`domain/component/abort`、`domain/component/command`；`domain/component/common/` 只收真正通用的 |
| D7 | core 里的 `component` 不与前端混淆（前端组件有 tsx） |
| D8 | `infra/` 不能说不动：可能有放错的，要审 |

## 设计目标

1. `domain` 下只剩四种层目录，每个文件按「它认识谁」唯一归层，同类文件不再归类漂移。
2. 依赖方向成为机器可验证的事实（守卫测试），而不是文档里的一句话。
3. `logic` 这个杂物筐消失：纯计算归 component，业务编排归 manager。
4. service 回到「编排 manager（+ 简单直用 repo）」；单功能业务逻辑住在该功能的 manager 里。
5. infra 只剩机制，对 domain / service 零引用。
6. 对外契约不变：`@novel-master/core/*` 入口与导出符号面不动，应用层代码零改动。
7. 零行为变更：不改任何运行时语义（唯一例外是解环时把「自建依赖」改成「注入依赖」，见 §变更点 3.4）。

## 总体方案

### 层与依赖方向

自下而上：

```
infra        机制：连接、驱动注册、协议传输、日志、SQL 模板引擎、原生加速槽。不认识任何业务概念
   ↑
domain/model/<功能>          类型、zod schema、常量、事件名、端口契约
   ↑
domain/component/<主题>      纯逻辑，零 IO。按「它是什么」分主题，不按业务功能
   ↑
domain/repo/<功能>           这个功能自己的底表查询 / 外部调用封装
   ↑
domain/manager/<功能>        这个功能内部的业务规则与编排
   ↑
service/<功能>               对外；编排多个 manager；可简单直用 repo
```

组件排在仓储之下：组件不碰 IO、只依赖 model；仓储会用到组件（如检查点仓储用 payload 编解码），所以仓储必须在组件之上。

引用规则（守卫按此实现）：

| 规则 | 内容 |
|---|---|
| R1 | 任何层可以引用比它低的任何层，不分功能 |
| R2 | 同一层内，不同功能 / 主题之间不互相引用。适用于 `component`、`repo`、`manager`。component 层的例外：共用纯件清单主题与 `common` 是公共主题，同层任意主题可引（见 §跨功能共用的纯件末段） |
| R3 | `manager` 是 R2 的唯一例外：按需引用其他功能的 manager，逐处登记 |
| R4 | `domain` 的任何层不引用 `service`；`infra` 不引用 `domain` / `service` |
| R5 | `service` 可以引用 `domain` 的全部层与 `infra` |
| R6 | `model` 层功能之间可以互相引用（用户拍板：类型就是 model，类型引用是中立的，不构成业务耦合） |

归层判据（出_specs 与实现都按这个判，不按文件现在在哪）：

| 问题 | 是 → 归层 |
|---|---|
| 它只认识「怎么和外部通话 / 怎么连库 / 怎么记日志」这类机制吗？ | infra |
| 它只有类型 / schema / 常量吗？ | model |
| 它零 IO，是纯计算吗？（IO 靠参数注入进来的接口、自己不 import 任何 IO 设施，也算） | 看下一条 |
| 它协调一个以上的仓储 / 服务、承载业务规则或事务边界吗？（哪怕 IO 全靠注入） | manager |
| 否则（纯函数、编解码、格式化、求值） | component |
| 它封装某张表的读写或某次外部调用吗？ | repo |

### 「功能环」怎么被层解决

现状有 4 个值级功能环，都是因为两边的东西堆在同一层。拆开看每一侧需要的层，方向自然单向，不需要改成事件或回调：

| 现状环 | 拆开后 |
|---|---|
| tool ↔ vfs | 工具的命令实现要 VFS 路径函数（VfsCopy/VfsMove）→ `manager/tool` 引 `component/vfs`（R1）。命令定义的纯段（parse/classify）→ `component/command`；突变分类 dispatch（classifyMutatingToolCall / classifySkillToolCall）与 extract-mutating-paths 收敛进 `manager/tool`（引 `component/command`、`component/skills` 的 skill-paths、`model/tool` 的工具名，全部 R1 向下）——VFS 侧不再直接要命令定义，唯一消费点 user-vfs-turn 在 service，改引 `manager/tool`（R1），环消失 |
| maintenance ↔ vfs | 维护任务清 VFS 旧版本 → `manager/maintenance` 引 `repo/vfs`（R1）。VFS 写完要安排维护 → `manager/vfs` 引 `manager/maintenance`（R3，登记） |
| tool ↔ mcp | MCP 工具适配要工具注册表类型 → `model`；工具装配要 MCP 快照 → `manager/tool` 引 `manager/mcp`（R3） |
| chat ↔ prompt | 提示词版式的 normalize / validate 是纯计算 → `component/prompt`；组装要聊天消息类型 → `model/chat` |

### 跨功能共用的纯件

被两个以上功能引用的纯件按主题独立成组件目录，不再属于任何一个功能：`abort`（被 5 个功能引）、`command`（文件命令定义，原 `tool/logic/fs-command` 的纯段：parse / classify / isMutating）、`skills`（skill-paths 路径纯件，被 `manager/tool` 与 `service/skills` 两处引）、`zip`（VFS 的 9 个 zip 解析文件，被 chat / skills 引）、`rule-snapshot-codec`（被 chat / tool / session-kkv 引）、`effective-skills`（被 tool / chat 引）。其余真正无业务词的通用纯件（字符预算、确定性切分、增量计数、速率滑窗，以及三方共用的 `zlib-codec` + `zlib-accelerator`——被 vfs content-store 与 session-kkv file_cache 共用、零静态 `node:` import）进 `component/common`。

R2 的配套细则：**共用纯件清单里的主题与 `common` 是 component 层的公共主题，可被同层任意主题引用，不构成跨主题违规**（守卫按这份白名单放行）；其余主题之间仍禁互引。没有这条细则，共用纯件机制自相矛盾——例如 component/session-kkv 的 file-cache-blob-codec 引 component/common 的 zlib-codec 与 component/rule-snapshot-codec，都是共用件被设计为公共依赖。

## 最终项目结构

```
packages/core/src/
  infra/                      只剩机制（见变更点 5）
    tdbc/  sql-template/（引擎 + 探针 mapper）  log/  nmtp/  sksp/  content-cache/
    cloud-sync/  llm-protocol/（仅传输 / SSE / 看门狗 / 注册表）  mcp/（仅协议客户端 / 传输 / OAuth 流程）
  domain/
    model/<功能>/             约 96 个文件
    component/<主题>/         abort  command  zip  common  chat  prompt  provider  workplace  …
    repo/<功能>/              含 *.port.ts 契约与 sqlite-*.repository.ts 实现
    manager/<功能>/
  service/<功能>/             对外编排；port 类型、工厂、薄门面、跨功能编排
  public/  errors/  common/  i18n/  bootstrap/   位置与职责不变
```

domain 下的功能清单（24 个现有目录全部落入四层，目录本身消失）：vfs、chat、provider、tool、agent、workplace、message-checkpoint、mcp、skills、smart-sort-rule、prompt、maintenance、compaction-conditions、session-kkv、usage、kkv、format、session-run-state、character-card、depth、settings、events、tokenizer（从 infra 迁入）、llm（从 infra/llm-protocol 迁入的适配器部分）。

不再属于 domain 的：`abort`（整体成为 `component/abort`）、`feature-flags`（进 `infra/config`，它读 `process.env`）。

## 变更点清单

### 1. domain 内归类（300 文件）

| 现状 | 去向 | 量 |
|---|---|---|
| `*/model/`、各处纯类型 / schema / 常量 / 事件名 / 端口契约 | `domain/model/<功能>/` | 约 96 |
| 17 个 `logic/` 中的纯计算（108 个）、`content/`、`presentation/`、`i18n/keys`、`triggers`、`stored-config-validity` 的纯判定 | `domain/component/<主题>/` | 约 121 |
| `repositories/*.port.ts` + `repositories/impl/sqlite-*.repository.ts`、`content-store`、`builtin/search/engines`（fetch 封装）、`overflow-sink`、`curl-tool` 的 HTTP 段 | `domain/repo/<功能>/` | 约 42 |
| `logic/` 里的端口编排（28 个）、`maintenance/tasks/*`、`fork-copy-seeder`、`file-history`、`tool-runner`、各 `builtin/*-tool` | `domain/manager/<功能>/` | 约 36 |
| `maintenance-registry.ts` | `infra/task-scheduler/`（调度机制）+ `manager/maintenance`（任务装配） | 1 |

需拆分的 5 个混写文件：`provider/logic/find-saved-model-references.ts`（纯解析段 → component，扫描段 → manager/provider）、`maintenance/tasks/version-cleanup.ts`（超限版本挑选算法 → component，IO 编排 → manager/maintenance）、`tool/builtin/vfs-tools.ts`（工具名常量 → model/tool，实现 → manager/tool）、`tool/builtin/curl-tool.ts`（入参校验 → component，HTTP 执行 → repo/tool）、`tool/logic/fs-command.ts`（三段拆：parse / classify / isMutating 纯段 → `component/command`；classifyMutatingToolCall / classifySkillToolCall 的 dispatch 与 skill 分类段 → `manager/tool`，引 `model/tool` 的 SKILL_TOOL_NAME 与 `component/skills` 的 skill-paths；`execute` 段（走注入的 VfsService）→ `manager/tool`。`vfs/logic/extract-mutating-paths.ts` 消费 dispatch，随之归 `manager/tool`，不再进 component/command）。

`prompt/logic/message-body.ts`（7 行跨功能转发桶）删除，消费方改引 chat 的源。

`chat/logic/chat-annotate-draft-store.ts`（进程内状态容器，零 IO）→ `manager/chat`（它是有状态的编排件，不是纯函数）。

### 2. model 层清理（model/port 文件对 logic 的反向引用，逐处清单）

model 只能向下引用（model/infra），归类后这些引用全部变成 model → component 向上违规，逐处改向。处置只有两种：被引**类型声明**下沉 model（logic 函数留 component 改引 model 类型）；被引**纯函数**若消费链含 model 文件则一并下沉 model，否则消费文件上移。

| 文件:行 | 现状 | 改法 |
|---|---|---|
| `session-kkv/model/session-kkv-domains.ts:126` | re-export workplace logic 的 `WorkplaceDisplayStatus` 类型 | 类型本体下沉 `model/workplace`（rule-snapshot-codec 改引 model 类型），本文件 re-export 改指 model/workplace |
| `workplace/model/workplace-rule-view.ts:13` | 引 `../logic/smart-sort.js` 的 `CompiledSmartSortRule` 类型 | 类型声明下沉 `model/workplace`，smart-sort 函数留 component/workplace |
| `agent/model/agent-definition-preprocess.ts:9` | 引 `prompt/logic/normalize-agent-prompt-layout`（值级） | prompt 版式四件（`agent-prompt-layout-wire`、`validate-agent-prompt-layout`、`normalize-agent-prompt-layout`、`validate-dynamic-macros`——schema→validate→{wire,normalize,dynamic-macros} 的闭合依赖集，全部零 IO）下沉 `model/prompt`，与 agent-prompt-layout 类型同居。理由：agent-definition.schema 被 `skills/model/skill.schema.ts` 与 `chat/model/project-agent-config.schema.ts` 跨功能引用、必须留 model，model 只能向下引 |
| `agent/model/agent-definition.schema.ts:10-11` | 引 prompt 版式 wire / validate（值级，zod transform 内） | 同上，随四件下沉改引 model/prompt |
| `provider/model/saved-model.ts:7` | 引 `../logic/format-saved-model-display-name`（值级，displayName helper） | SavedModelDisplayName（零依赖纯格式化）下沉 `model/provider` |
| `vfs/ports/vfs-service.port.ts:14,37` | 引 `../logic/vfs-grep.js` 的 `VfsGrepOptions` 类型并再导出 | 类型下沉 `model/vfs`，vfs-grep 函数留 component/vfs |
| `message-checkpoint/repositories/message-checkpoint.port.ts:12` | 引 `../logic/checkpoint-payload.js` 的 `CheckpointPayloadRecord` 类型 | 类型下沉 `model/message-checkpoint`，编解码函数留 component |
| `provider/model/default-saved-model-settings.ts:7` | 引 `infra/tokenizer/logic/seed-context-window-tokens`（值级） | 该文件上移 `manager/provider`（消费方实测仅 public/provider 与 provider-model.service；manager → component/tokenizer 走 R1） |
| `provider/model/saved-model-settings.schema.ts:8` | 引 `infra/tokenizer/logic/read-token-counter-mode-pref`（值级，zod transform） | TokenCounterModePref（纯枚举 parse）下沉 `model/tokenizer`（随变更点 5），schema 留 model/provider |
| `provider/model/token-counter-mode-options.ts:8` | 引 `infra/tokenizer/logic/resolve-tokenizer-family` 的 `TokenizerOverride` 类型 | 类型下沉 `model/tokenizer`（随变更点 5），常量表留 model/provider |

### 3. 解掉 domain → service 的反向依赖

| 文件 | 现状 | 改法 |
|---|---|---|
| `agent/repositories/impl/file-based-agent-definition.repository.ts:17-18,34` | 仓储里 `new` 两个 VFS 服务类 | 仓储只做 YAML 文件的读写，VFS 能力改为构造参数注入（接口类型取自 `model/vfs`）；编排部分上移到 `manager/agent` |
| `maintenance/tasks/purge-deleted.ts:30-33` | 引 4 个 service 工厂 | 改为引各功能的 manager / repo；装配（工厂）留在 service，由 service 把依赖传进任务 |
| `maintenance/tasks/version-cleanup.ts:23-24` | 引 `createPersistentPreferences` | 保留上限经任务参数传入（装配点在 service） |
| `provider/logic/find-saved-model-references.ts:14` | 引 service 常量 `workspace-state-keys` | 常量下沉到 `model`（或 `component/common`） |
| `tool/builtin/vfs-tools.ts:19` | 引 `service/vfs/logic/ensure-import-dir-rules` | 该函数是 VFS 的业务编排 → `manager/vfs`；`manager/tool` 引 `manager/vfs`（R3）。这条同时切断 agent / mcp / overflow-sink 的传递性污染 |
| 19 处 type-only（`builtin-tool-context.ts`、`attachment-hydrator`、`prompt-assembler`、`expand-dynamic-macros`、`prompt-render-context`、`compaction-condition-trigger.port` 等） | 引 service 的 port 类型 | manager 需要的「别的功能的能力」类型改为引 `domain/manager/<功能>` 的契约类型（R3 例外）；`IntegrityRepairOperation` 类型下沉到 model |

### 4. service 的单功能业务进 manager（约 33 文件 / 约 8000 行）

按 D5 的口径逐文件判：文件里的逻辑是单个功能的业务规则 / 事务体 → 搬进该功能 manager，service 只留门面与跨功能编排。清单（按功能）：

| 功能 | service 文件（行数） | 进 manager 的内容 |
|---|---|---|
| chat | project.service（231）、session.service（534）、message.service（451）、message-transcript-effects.service（145） | 项目事务与复制链、会话异步复制状态机与整树软删、消息与账本同事务、hide/show 补偿编排 |
| chat | usage-stats.service（359） | 新建 `repo/chat/usage-stats`：8 类统计 SQL 的封装（现状是全 core 唯一绕过仓储直连 SQL 的服务）；聚合规则进 manager |
| message-checkpoint | message-checkpoint.service（127）、message-rollback.service（531） | capture 事务、backfill 三段式、回滚状态机 |
| vfs | vfs.service（195）、revision-aware-vfs.service（385）、vfs-zip-io.service（358）、vfs-batch-io.service（498）、character-card-import.service（354）、logic/ensure-import-dir-rules（142） | 版本行契约、事务化导入导出、规则补写 |
| workplace | workplace.service（368）、assemble-workplace-display（236）、refresh-rule-snapshot | 规则 upsert、前缀拼装、快照刷新 |
| provider | provider.service（321）、provider-model.service（221）、model-request.service（239）、model-retry-policy.service（92） | CRUD + 密钥补偿写、请求执行与重试矩阵 |
| skills | skills.service（583） | 两域技能 CRUD |
| smart-sort-rule | smart-sort-rule.service（448） | CRUD / 排序 / 预览 / 重置 |
| agent | agent-registry.service（175） | 两层合并、general 规则 |
| prompt | render-prompt.ts（871）、apply-thinking-context-for-llm.ts、normalize-orphan-tool-results-for-llm.ts | `manager/prompt`：三件是跨主题取件的组装 / 注入编排（引 component/chat、component/prompt、model/prompt；component 落点会撞 R2 跨主题禁引，manager 是唯一合法层；消费方 agent-runner 与 public 再导出全在 service 层以上，R1 合法） |
| prompt | prompt-preview-turns.ts | `component/prompt`：零 import 的纯 JSON 格式化，无跨主题依赖 |
| prompt | resolve-preview-thinking-context.ts | **留 service/prompt**：入参是 service 偏好契约（PersistentPreferences）的 type-only 窄切片，上移会变 manager→service 违规、需连带下沉契约且收益为零；作为 public 出口的薄解析件留 service |
| template | template-pull.service、logic/initialize-session-workspace、push-session-workspace | 事务内 VFS 替换 + 规则复制 |
| 其余 | compaction-conditions-store.service、clear-session-prompt-caches、persistent-state.service | 存取与副作用挂点 |

留在 service 的：`agent-runner`、`run-agent-turn`、`user-vfs-turn`、`run-compaction`、`vfs-io` 门面、prompt 的 `resolve-preview-thinking-context`（依赖 service 偏好契约的薄解析件，见变更点 4 prompt 行）与各 port / 工厂。

manager 的事务形态：manager 方法接受外部传入的事务连接（沿用 `SessionWorkspaceInit.initialize(tx, …)` 与 `TruncateTail` 的 deps 注入两种现有范式）。service 在事务里直接现造仓储的做法（62 处）按 D5 判：简单的保留，复杂的随业务一起进 manager。事务纪律（回调内必须用 tx 现造仓储，用根连接会撞互斥锁死锁）随代码走，注释保留。

### 5. infra 去业务（156 文件）

| infra 现状 | 去向 |
|---|---|
| `tokenizer/`：两个 port 类型 `token-counter.port`（TokenCounter / TokenCounterKind / TokenizerFamily）、`token-counter-registry.port`，以及 `TokenizerOverride`、`TokenCounterModePref`、`TokenCounterModePref.parse` 依赖的枚举校验 | `domain/model/tokenizer`。**countMessages 方法保留、ChatMessageData 依赖保留**（model → model/chat 走 R6）：该方法生产代码零调用但有三处真实断言与 desktop 注入点，删除会破「不删断言」与「应用层零改动」，不采纳删除方案 |
| `tokenizer/`：家族解析（resolve-tokenizer-family 函数）、上下文窗口规则表查询与 seed、模式校验剩余部分、CJK 估算、消息计数公式（count-tokens、count-openai-style-message）、工具序列化（纯） | `domain/component/tokenizer` |
| `tokenizer/`：`prompt-whole-cache`、`token-chunk-cache`、`session-api-prompt-token-store`、`session-api-prompt-token-cache`（KKV 域读写 + 缓存编排） | `domain/repo/tokenizer` |
| `tokenizer/`：`CurrentPromptTokens`、`PromptTokens`、`PromptLlmInputCount`、`chat-token-estimate-memo`、`LastPromptUsage`、`HeuristicTokenCounter`（认识消息模型）、`DefaultTokenCounterRegistry`、`TokenizerRegistry` 实例（原 nmtp registry，见 nmtp 行） | `domain/manager/tokenizer`。`resolve-current-prompt-tokens.ts:28` 对 `@/service/session-kkv` port 的 type-only 引用改引 `model/session-kkv`（契约类型下沉，与变更点 3 同款处置） |
| `tokenizer/`：`EncodingRegistry`、`IncrementalTokenCounter`、`ChunkSplitter`、`TokenizerTextCount` | 留 infra（已核实四件对 model 契约类型零引用，IncrementalTokenCounter 仅引 infra/log） |
| `tokenizer/logic/serialize-prompt-input.ts` | 整文件是对 service 的转发别名 → 删除；`PromptBuilder.cliText` 是对象属性、`export…from` 转发不了，`./tokenizer` 入口（迁 `public/tokenizer.ts`，见变更点 6）改为 `import { PromptBuilder }` 后显式转发属性，导出名 `serializePromptLlmInput` 不变 |
| `nmtp/`：`ports/tokenizer-driver.port`（TokenizerDriver）、`count-prompt-llm-input` 的契约类型 `CountPromptLlmInputParams` / `PromptTokenCountResult`、`logic/registry`（TokenizerRegistry 实例化点） | 全部 → `domain/manager/tokenizer`（契约类型与 registry 实例同居）。理由：TokenizerDriver 的参数/返回类型成员实引 model 类型（AgentPromptLayout / PromptRenderContext / LlmToolDefinition，count-prompt-llm-input.ts:8,9,12）与 **repo 层端口**——`CountPromptLlmInputParams.savedModels?: Pick<SavedModelRepository, "findById">`（:28，:69 的方法签名同型；`repositories/saved-model.port.ts` 按变更点 1 归 `repo/provider`），所以「契约留 infra」必然 infra→domain 违规、「契约进 model」必然 model→repo 向上违规，manager 是两类引用都合法（R1 向下）的唯一落点；三个类型与实例的消费方（count-prompt-llm-input、resolve-current-prompt-tokens、resolve-prompt-tokens-with-backfill）实测全在 manager/tokenizer、无任何 model/component 消费方。驱动包仍经 `@novel-master/core/nmtp` / `./tokenizer` 入口拿类型与注册（键不动，值随新位置，见变更点 6） |
| `infra/create-driver-registry.ts`（泛型驱动注册机制，不认识任何具体驱动类型） | 留 infra（合 D2：机制归 infra，认识业务的契约与实例归 domain） |
| `llm-protocol/`：三家 adapter、content mapper、tool-definitions、apply-thinking、`adapter.port` | `domain/repo/llm`（认识聊天消息与采样参数，是外部调用封装）；`adapter.port` 的类型 → `domain/model/llm` |
| `llm-protocol/`：SSE / 传输 / 看门狗 / 调试抓包 / 解析器 / 注册表（约 12 文件） | 留 infra |
| `llm-protocol/logic/request-abort.ts:31` | 对 `AbortError` 的转发删除；`AbortError` 的类型与构造工厂下沉到 `infra/abort`（或 `common`），供 infra 与 domain 共用 |
| `mcp/impl/mcp-config-store.ts`、`mcp-oauth-provider.ts` | `domain/repo/mcp`（去掉对 `@/service/kkv` 的引用，改引 `model` 的 KKV 读契约） |
| `mcp/impl/create-mcp-connection-manager.ts` | `domain/manager/mcp`（端口已在 `domain/mcp/ports`，实现回到 domain） |
| `mcp/`：HTTP/SSE 传输、官方客户端、请求头构造、帧解析 | 留 infra |
| `db-backup/provider-tables.ts`、`provider-table-snapshot.ts`、`export-database-backup.ts` | `domain/repo/provider`（三表快照 / 清洗 / 还原 / 校验）+ `manager/provider`（备份编排）；`sqlite-backup-header.ts` 留 infra |
| `db-maintenance/impl/db-maintenance.service.ts` | 「缓存 GC → WAL checkpoint → VACUUM」是维护编排 → `domain/manager/maintenance`；port 留 infra |
| `content-cache/`、`cloud-sync/`、`sksp/`、`tdbc/`、`log/` | 留 infra（已确认零业务或只有自有表）。`cloud-sync-coordinator.ts:11` 对 `AbortError` 的引用随上一条 `AbortError` 下沉解决 |
| `sql-template/generated/` 里全部生成物 | 生成物不属于任何一层，提到核心层顶层 `src/generated/`，按「生成方式/功能」分两级（用户 2026-12-06 两轮纠正：生成物不许放进 `repo/`；也不该挂在 domain 下，将来 protobuf 等其他生成物同属此区）：业务表 mapper 落 `generated/sql/<功能>/*.mapper.generated.ts`（功能名见下表）；迁移机制相关的三个 mapper（`schema_migrations`、`bootstrap_probe`、`vfs_unified_path_migration`）统一收敛到 `generated/migration/`；建表语句数组落 `generated/schema/schema.generated.ts`。`infra/sql-template/generated` 目录最终删除。需改 `scripts/gen-sql-mapper.mjs` 的输出目录逻辑并重跑生成（用户已拍板本次做）。规则：任何层的目录里不允许出现 `*.generated.ts`；`generated/` 下只放生成物、不引用业务代码。下表「目标目录」里的 `domain/repo/` 一律读作 `generated/sql/`，功能名不变。 |

mapper namespace → 目标目录（generated/ 实有 20 业务表 + 4+1 机制生成物）：

| namespace | 目标 |
|---|---|
| `chat_message`、`chat_project`、`chat_session` | `domain/repo/chat` |
| `usage_stats` | `domain/repo/chat/usage-stats`（变更点 4 新建的统计仓储是唯一消费方） |
| `usage_record` | `domain/repo/usage`（消费方是 usage 功能自己的 sqlite-usage-record.repository） |
| `file_cache`、`session_kkv` | `domain/repo/session-kkv` |
| `kkv` | `domain/repo/kkv` |
| `llm_provider`、`llm_saved_model` | `domain/repo/provider` |
| `message_checkpoint` | `domain/repo/message-checkpoint` |
| `session_run_state` | `domain/repo/session-run-state` |
| `skill_disabled_rule` | `domain/repo/skills` |
| `smart_sort_rule` | `domain/repo/smart-sort-rule` |
| `vfs_content_store`、`vfs_entry`、`vfs_revision` | `domain/repo/vfs` |
| `workplace_dir_rule`、`workplace_file_rule` | `domain/repo/workplace` |
| `sksp`、`schema`、`schema_migrations`、`bootstrap_probe`、`vfs_unified_path_migration` | **留 `infra/sql-template/generated` 不动**（本行是 Step 12 阶段性口径；最终这四类与 sksp 一起由后续「生成物归位」节点搬走：三个迁移相关的收敛到 `src/generated/migration/`，建表语句落 `src/generated/schema/`，sksp 落 `src/generated/sql/sksp/`，以本表上方头段为准）：前四个是机制 / 探针生成物；`vfs_unified_path_migration` 的消费方全在 bootstrap/schema-migrations（迁移设施），不归 repo/vfs |

### 6. 对外契约保持不变
- `src/public/*.ts`（22 个入口）只改内部 import 指向，导出符号与名字不动。
- `package.json` exports 的键全部不动，值可随文件新位置（与 presentation、stored-config-validity 同一先例）。指向 infra 的入口共 **7 个**：`./tokenizer`、`./llm-protocol`、`./nmtp`、`./sksp`、`./sksp-node`、`./tdbc`、`./log`。其中三个的内部内容要搬去 domain，入口文件**迁出 infra、并入 `src/public/`**（不采用「留原位 re-export + 守卫豁免」方案——豁免会让 T-L5 永久带洞；`PromptBuilder.cliText` 是对象属性、`export…from` 也转发不了，必须 import 后显式转发）：
  - `./tokenizer`：`infra/tokenizer/index.ts` → `public/tokenizer.ts`，值改指 `dist/public/tokenizer.js`；内部 re-export 改指 model/component/repo/manager/tokenizer 与 infra 留任件，导出符号面逐一不变。
  - `./llm-protocol`：`infra/llm-protocol/index.ts` → `public/llm-protocol.ts`，值改指 `dist/public/llm-protocol.js`；同文件既 re-export 搬去 domain 的 adapter.port 类型与 ToolDefinitions，也 re-export 留 infra 的 SSE / 注册表 / 调试抓包件（public 对两者都可引）。
  - `./nmtp`：`infra/nmtp/index.ts` → `public/nmtp.ts`，值改指 `dist/public/nmtp.js`；re-export 改指 manager/tokenizer 的 TokenizerDriver 契约（含 CountPromptLlmInputParams / PromptTokenCountResult）与 TokenizerRegistry。
  - 另四个入口原地不动：`./tdbc`、`./log`、`./sksp`、`./sksp-node` 的 index 与目标文件全部留在 infra（实测其 index 均为 infra 内部转发、零 domain/service 引用），值不变。
  - 7 个入口全部纳入导出快照测试（现状没有）。
- `./domain/chat/presentation/*` 这个通配入口：键不动，目标改指 `dist/domain/component/chat/presentation/*`；`apps/mobile/jest.config.js` 的对应映射同步。应用层 4 处引用不改。
- `./stored-config-validity` 入口：键不动，目标随文件新位置。

### 7. 门禁、守卫、配置同步（改名会静默失效的全部清单）

| 项 | 现状 | 改法 |
|---|---|---|
| `test/infra/sql-template/no-dollar-in-repository-sql.test.ts:24-36` | 按字面 `/repositories/` + 文件名 `sqlite-*` 收集文件 | 改为收集 `src/domain/repo/**/*.ts`（契约与实现都查），去掉对文件名前缀的依赖 |
| 新增 `test/architecture/domain-layer-direction.test.ts` | core 现无任何方向守卫 | 实现 R1–R5：读源码解析 import，按层目录前缀判定；守卫范围是 `domain/`、`infra/`、`service/` 三棵子树，`public/`、`bootstrap/`、`errors/`、`common/`、`i18n/` 是对外桶与横向支撑、不参与分层守卫；R2 的 component 层按共用主题白名单放行。违规进显式的 `MIGRATION_DEBT` 集合（带理由），清一项删一项。范本：`apps/mobile/__tests__/lib/placement-rules.test.ts` |
| `tools/nm-style/known-false-positives.json` | 实测活跃 entries=51 条（core 内 21：domain 15、infra 3、service 1、bootstrap 1、errors 1；其余 30 条为 apps 路径），另有独立 retired 段 22 条留档（不参与匹配） | 需改路径 17 条：domain 15 + `service/workplace/impl/workplace.service.ts` 1 + `infra/sql-template/generated/vfs_entry.mapper.generated.ts` 1（mapper 随 Step 12 同一提交改）；不动 4 条：infra 的 llm-sse-transport 与 vfs_unified_path_migration.mapper（迁移生成物留 infra）、bootstrap 的 migration-test-hooks、errors/either；apps 30 条与 retired 留档不动；符号已不存在的删除 |
| `scripts/throw-audit-baseline.json`、`scripts/dup-signatures-baseline.json`、`scripts/bare-exports-baseline.json` | 键含文件路径 | 按新路径重建 |
| `tools/nm-style/src/rules/throw-audit.ts:106` | 按 `packages/core/src/infra/tdbc/` 前缀豁免原生 throw | tdbc 不动则不受影响；若新增 `infra/abort` 等需要豁免的目录，同一次改动登记 |
| `packages/core/tsconfig.test.json` | `@novel-master/core/stored-config-validity → ./src/domain/agent/stored-config-validity/index.ts` 等映射；另有三条入口映射指向将要迁移的入口——:27 `./nmtp → ./src/infra/nmtp/index.ts`、:28 `./tokenizer → ./src/infra/tokenizer/index.ts`、:29 `./llm-protocol → ./src/infra/llm-protocol/index.ts` | 全部同步新路径：stored-config-validity 随文件归层，三条入口映射随入口迁 `public/` 改指 `./src/public/nmtp.ts`、`./src/public/tokenizer.ts`、`./src/public/llm-protocol.ts`（漏改会静默吃 dist 旧产物） |
| `apps/mobile/metro.config.js:13-26` | 冒烟清单点了 3 个 core 内部文件 | 同步路径（文件缺失 Metro 直接起不来） |
| `apps/mobile/jest.config.js:91-106` | 4 条映射到 `packages/core/dist/...` | 同步 |
| `apps/mobile/test-utils/core-shim.ts` | 全文件 32 处 dist 深引（:14-:59）；其中 :18（infra/tdbc/errors）、:20（infra/db-backup/sqlite-backup-header）等 12 处恰好不动（errors/*、public/*、infra/tdbc、infra/db-backup、infra/cloud-sync、service/kkv、service/agent 4 处） | 其余 **20 处**按新落位逐条同步（vfs-zip-build/parse、depth-slice、workplace 三件、chat 的 content/text-blocks 与 vfs-turn 三件、tool 族 5 件、agent 族 4 件、builtin/search 两件、feature-flags、agent model 两件），漏一处 mobile jest 一跑即 module not found；12 处不动项列入回归核对 |
| `apps/desktop/scripts/generate-desktop-events.mjs:18` | 硬编码 `src/domain/events/model/event-types.ts` | 同步 |
| `packages/core/test/dist-artifacts.test.ts:10-13` | 断言 `dist/domain/compaction-conditions/model/…schema.js` 存在 | 同步 |
| `test/infra/tokenizer/token-counter-mode-no-public-path.test.ts` | :10-:12 三处深引：`src/infra/tokenizer/index.js`、`logic/read-token-counter-mode-pref.js`、`domain/provider/model/token-counter-mode-options.js` | 三处全部随迁移失效（入口迁 public/tokenizer、read-pref 与 TokenizerOverride 下沉 model/tokenizer、options 归 model/provider），逐条同步新路径；断言本体不动 |
| core 测试的 import（246 个文件引 domain、94 个引 service，相对路径约 1248 处 + 别名 396 处） | — | 只改路径；测试目录结构本次不重组 |

### 8. 文档同步
- `packages/core/ARCHITECTURE.md`：Domain 模块模板、命名表、例外清单、infra 形态表整体改写为本规格的层与规则；依赖方向表保留并补 infra → domain/service = 0。
- `docs/monorepo.md:40`（「仓储实现应逐步迁 infra」）与 ARCHITECTURE.md 的矛盾：按 D2 裁决为「仓储实现跟着功能走，放 `domain/repo/<功能>`」，删除该条。
- `.agents/skills/nm-code-style/SKILL.md`：§4 的 `domain/agent/logic` 示例改新路径；§9.2 给 `Manager` 补角色定义（单个功能内部的业务编排：调用 repo、组合 component、承载事务边界——对齐 §9.1 的 Application Service）；§4.1 注明 service 对 manager 的薄门面属「跨层唯一入口」可保留。
- `docs/README.md:15` 的结构索引。

## 详细实现步骤

一个任务、一次做完；下面是实现内部的推进顺序，每段结束必须是全绿并单独提交（可二分定位），全部完成才算任务完成。排在手机端目录归位之后、分词器收敛之前。

- Step 1 — phase-rules — blocking: yes — qa: auto：落层与引用规则：先写 `test/architecture/domain-layer-direction.test.ts`（R1–R5）并在 MIGRATION_DEBT 里登记现状全部违规（此时测试绿但账目完整），作为后续每一步的进度尺
- Step 2 — phase-rules — blocking: yes — qa: auto：改 `no-dollar-in-repository-sql.test.ts` 的收集规则（同时认旧 `/repositories/` 与新 `repo/`，迁移完成后删旧分支）；补 infra 7 个入口的导出快照
- Step 3 — phase-domain-move — blocking: yes — qa: auto：`git mv` 把 domain 300 文件迁到 `domain/{model,component,repo,manager}/<…>`，共用纯件按主题独立（abort / command / zip / skills / rule-snapshot-codec / effective-skills / common，含 zlib-codec + zlib-accelerator 进 common）；修全部 import（src + test + public 再导出）
- Step 4 — phase-domain-move — blocking: yes — qa: auto：拆 5 个混写文件（含 fs-command 三段拆，extract-mutating-paths 随 dispatch 归 manager/tool）；删 `prompt/logic/message-body.ts` 转发桶；model 层反向引用按变更点 2 的逐处清单改向（类型下沉 model / prompt 版式四件下沉 model/prompt / default-saved-model-settings 上移 manager/provider）
- Step 5 — phase-domain-move — blocking: yes — qa: auto：解 domain → service 反向依赖（变更点 3 全表：3 个运行时违规改注入、19 处 type-only 改引 manager 契约或下沉到 model）；`feature-flags` 进 `infra/config`，`maintenance-registry` 进 `infra/task-scheduler`
- Step 6 — phase-domain-move — blocking: yes — qa: auto：从 MIGRATION_DEBT 清掉 Step 3–5 已解决的条目；核对 4 个功能环按「层解决」表落位
- Step 7 — phase-service-manager — blocking: yes — qa: auto：按变更点 4 的清单，把约 33 个 service 文件里的单功能业务搬进对应 manager（含 prompt 行的三个 manager 件与一个 component 件）；service 保留 port / 工厂 / 薄门面 / 跨功能编排；manager 方法支持接受事务连接；事务纪律注释随代码走
- Step 8 — phase-service-manager — blocking: yes — qa: auto：新建 `repo/chat/usage-stats` 承接 8 类统计 SQL，`usage-stats.service` 改为编排
- Step 9 — phase-infra — blocking: yes — qa: auto：按变更点 5 迁 tokenizer 的 model / component / repo / manager 四部分到 domain（token-counter 两个 port 与 countMessages 迁 model/tokenizer，断言零删除）；nmtp 契约类型与 registry 实例进 manager/tokenizer（其参数含 repo 层端口 Pick，落 model 会 model→repo 向上违规，见变更点 5 nmtp 行），infra 只留泛型 create-driver-registry；`./tokenizer`、`./nmtp` 入口迁 `public/`、package.json 值同步；`resolve-current-prompt-tokens` 对 session-kkv 的 type-only 引用改引 model；删 `serialize-prompt-input.ts` 别名（入口显式转发 `PromptBuilder.cliText` 属性）
- Step 10 — phase-infra — blocking: yes — qa: auto：迁 llm-protocol 的 adapter / mapper / tool-definitions / `adapter.port` 到 `domain/repo/llm` 与 `domain/model/llm`；`AbortError` 下沉到 `infra/abort`，删两处转发
- Step 11 — phase-infra — blocking: yes — qa: auto：迁 mcp 的配置存取 / OAuth / 连接管理、db-backup 的服务商三表、db-maintenance 的维护编排到 domain 对应层
- Step 12 — phase-infra — blocking: yes — qa: auto：mapper 生成物跟随功能仓储（用户已拍板）：改 `gen-sql-mapper.mjs` 输出逻辑（按变更点 5 的 namespace → 目标目录映射表，未知 namespace 报错）+ 20 个业务表 mapper 重跑生成 + 全部消费方 import + 生成物 `@module` 头注释随目录改 + `--check` 通过；sksp / schema / schema_migrations / bootstrap_probe / vfs_unified_path_migration 五个生成物留 infra 不动；KFP 的 vfs_entry.mapper 条目同一提交改路径
- Step 13 — phase-infra — blocking: yes — qa: auto：守卫断言 `infra` 对 `domain` / `service` 零引用（现约 60 处）
- Step 14 — phase-gates-docs — blocking: yes — qa: auto：同步变更点 7 的全部门禁 / 配置 / 基线（KFP 需改 17 条路径、三份基线重建、tsconfig.test 映射、metro 冒烟清单、jest 映射、core-shim 20 处深引、桌面事件生成脚本、dist-artifacts 测试）
- Step 15 — phase-gates-docs — blocking: yes — qa: auto：改写 ARCHITECTURE.md、monorepo.md、nm-code-style SKILL.md、docs/README.md
- Step 16 — phase-verify — blocking: yes — qa: auto：核心层全量测试（`node scripts/run-tests.mjs`，按目录分批跑后跑一次全量；性能测试单独点名）、`tsc --noEmit -p packages/core/tsconfig.json`、`npm run build`、手机端与桌面端类型检查、`nm-style check` 以 PASS 结束
- Step 17 — phase-verify — blocking: yes — qa: manual_user：手机真机冷启动冒烟（Metro 加载、会话列表、进入工作区、发一条消息）与桌面端启动冒烟——应用层代码零改动的前提下确认公开入口没漏符号

## 测试策略

原则：这是结构重构，行为由现有测试兜底——**不删不弱化任何现有断言**，测试只改 import 路径；新增的只有方向守卫与入口快照。全量测试扩面可能暴露「从未跑过」的存量红，出现即单列报告，不在本任务内修。

### 测试用例

- T-L1 — blocking: yes — `domain/<层>/` 下只存在 model / component / repo / manager 四种层目录，不存在 `logic`、`repositories`、`impl`、`ports`、`content` 等旧目录名；禁的是 `domain/<功能>/<旧层>` 旧布局——`presentation` 作为 `component/chat` 下的主题子目录保留（attachment-chip 等现有 4 文件，`./domain/chat/presentation/*` 通配入口目标所指），不在禁用清单内
- T-L2 — blocking: yes — R1：任一 `domain` 文件 import 比它低的层（任意功能）合法，守卫不报
- T-L3 — blocking: yes — R2：`component`、`repo` 内跨功能 / 主题引用被守卫报违规；引用共用主题（共用纯件清单主题 + `common`）不报；夹具里非共用主题互引要被报出（验证「守卫有牙」）
- T-L4 — blocking: yes — R3：`manager` 跨功能引用只在登记表内的条目放行，未登记的报违规
- T-L5 — blocking: yes — R4：`domain` 任一层 import `@/service/` 报违规；`infra` import `@/domain/` 或 `@/service/` 报违规；当前源码树两项均为 0
- T-L6 — blocking: yes — `domain/component/**` 不出现 `TdbcConnection`、`TdbcTemplate`、`*.mapper.generated`、`node:` 内置模块、`fetch(` 的 import / 调用
- T-L7 — blocking: yes — `no-dollar-in-repository-sql`：新 `repo` 目录下全部 `.ts` 被纳入扫描，且夹具里一处在仓储 SQL 中使用 `${}` 的文件会被报出
- T-L8 — blocking: yes — `@novel-master/core` 全部 exports 入口（含 infra 7 个与 `./domain/chat/presentation/*` 通配）的导出符号快照与重构前逐符号一致
- T-L9 — blocking: yes — `packages/core/test/package-exports/snapshots/*.json` 不变（public 符号面不动）
- T-L10 — blocking: yes — 核心层全量测试零失败，用例数不少于重构前
- T-L11 — blocking: yes — 事务纪律回归：会话删除、项目删除、消息回滚、版本清理、压缩包导入的事务类测试（`test/vfs`、`test/chat`、`test/message-checkpoint`、`test/bootstrap`）全绿——这些路径在 service → manager 搬动中风险最高
- T-L12 — blocking: yes — 迁移验证不回归：`test/bootstrap/vfs-unified-path-migration.test.ts` 与 `vfs-migration-verify.perf.ts` 的步骤通知与失败注入仍可用（`bootstrap(conn, hooks?)` 契约不变）
- T-L13 — blocking: yes — `apps/mobile/metro.config.js` 冒烟清单全部文件存在；`apps/mobile` jest 全量零失败；`apps/desktop` 主进程与渲染进程类型检查不劣于基线
- T-L14 — blocking: no — qa: manual_user — 真机与桌面端启动冒烟

## 风险与回滚方案

| 风险 | 应对 |
|---|---|
| 门禁静默失效（`/repositories/` 字面匹配、KFP 路径失配） | Step 2 先改守卫再搬文件；Step 14 重建基线；完成后跑一次 `nm-style check --all` 对比重构前的发现数，只减不增 |
| 改名让守卫「看起来绿」 | 守卫自带夹具用例（T-L3、T-L7 的「有牙」断言） |
| service → manager 搬动破坏事务边界（6900 行，风险最高） | 独立成段（Step 7–8），与纯移动段分开提交；manager 沿用现有两种事务范式；T-L11 专项 |
| 解反向依赖时把「自建」改「注入」引入行为差异 | 只改依赖获取方式，不改调用顺序与错误边界；对应测试文件逐一对照 |
| 测试扩面暴露存量红 | 单列，不在本任务修；核心层 `tsconfig.test.json` 现有 1 条既有错误（`agent-definition-io.test.ts`）照旧不阻断 |
| Metro 被打包器直连 dist 路径 | 冒烟清单与 jest 映射同步后，真机冷启动冒烟（Step 17）作为合并后验收 |
| 回滚 | 每段单独提交，可按段 revert；重构前打标签 `core-domain-pre`；数据库 schema 不涉及（无迁移） |

## 已拍板（原「待确认」）

1. **model 层功能之间可以互相引用**：类型就是 model，类型引用是中立的（R6）。
2. **20 个业务表 mapper 本次跟随功能仓储搬迁**（Step 12，blocking）。
3. **组件层的目录名**：按「它是什么」分主题（D6），初定的主题清单为 abort、command、zip、common、skills（skill-paths）加上仍以功能名出现的 chat、prompt、provider、workplace 等。实现时可按实际合并调整，不视为范围变更。

## 后续任务（不在本规格范围）

**分词器抽象与解耦**，紧接本任务之后做，是套用本规格骨架的第一块功能。本规格 Step 9 只把分词器现有的代码按层搬到 `domain/{model,component,repo,manager}/tokenizer`，不改接口；收敛本身在那个任务里做：
- 计数器只做一件事——给文本和模型，返回数字（repo）。一个家族一个实现，注册进 core 的契约；实现放驱动包（`tokenizer-driver-node` / `-rn`），手机驱动包再决定哪些转给 Kotlin。
- 模型 → 家族的解析、消息拼成服务商实际收到的文本、缓存与取消，是编排（manager）。gpt 系内部「用哪张编码表」的查表是 tiktoken 计数器的内部细节，收成 core 里一份，调用方不再可见。
- 用量读口（服务商返回的真实用量优先、本地计数兜底、落盘）是 service。
- 精度只分两种：匹配到模型自己的分词器是精确；否则一律用默认 gpt 分词器近似、界面显示「gpt ≈」。每个计数器实现自带「是不是本族的」标记，由 manager 解析时给出。
- 现状要清的账：两套互不相通的计数接口合一；五份家族清单收成一份；两端服务直接伸手进驱动包拿缓存类的写法删除；流式速率估算器自己抄的那份编码表删除；过时注释清理。
