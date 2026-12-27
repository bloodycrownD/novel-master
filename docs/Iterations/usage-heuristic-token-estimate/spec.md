---
date: 2026-12-26
---

# 用量估算重构：启发式公式替代分词器 技术规格（SPEC）

## 需求来源

负责人口述（2026-12-26），无 `prd.md`。对话记录见 `docs/apm/memory/20261226-usage-metrics-heuristic-formula.md`，探索报告见 `cache/context-bundle.md`。

**这是重构，不是增量改动。** 凡与本次决定冲突的旧拍板一律推翻，被推翻项在「兼容性与被推翻的旧决定」逐条列出，并同步修订 `docs/apm/RULE.md`。

### 负责人拍板清单

1. 移除 tokenizer（真实分词器），只保留 gpt 权重作为兜底；算法替代 tokenizer。
2. 算法：按字符类别线性拟合。每次 API 返回的 usage 是准确的上下文 token 量，配合上次发送的完整上下文，在线学出各类别的权重；次数越多越准。
3. 权重按模型存在模型底表的新字段里，存累加器而不是系数。
4. 字符类别之外加「每条消息固定开销」一桶；图片作为一种算子单独一桶（占位也行，必须要有）。
5. 上下文怎么变成文本：照 tokenizer 现在的输入装配方式。
6. 用量弹层的 API 占用、指标条的上下文占比，都和账本指标走同一条链路。
7. 标签两档：`服务商 =`（原「远程 =」改名，以服务商返回的真实 usage 为基线）、`启发式 ≈`（按公式估；权重从这个模型的累加器解出，gpt 的权重是所有模型的起点，越用越准，gpt 不单独成档）。
8. 用量统计结构：两个实体（会话累计、最近一次请求）各一个管理器，一个业务服务分别调用后返回整合实体。
9. 工具调用数缓存删除，改现算（实测 2500 条助手消息 / 4.1MB 正文现算 29ms）。
10. 算法参考 zlogic-labs/token-calibrator（MIT），算法照搬、库自己写，不引入依赖。

## 设计目标

- 上下文占用读数与账本指标同源：`服务商 =` 的基线就是账本里「最近一次请求」那一行的输入 token 数。
- 运行循环里每次成功的 API 返回都产生一次观测，模型越用越准；观测失败不影响运行。
- 删除全部真实分词器及其依赖、词表资产、原生模块、缓存体系。
- 压缩触发判定的读数与界面读数出自同一个计算。

## 总体方案

### 一、算法（infra 层，纯计算）

九个特征桶：`han`、`latin`、`digit`、`hangul`、`cyrillic`、`emoji`、`other`（按 UTF-8 字节计）、`message`（消息条数）、`image`（图片张数）。

模型：`token ≈ Σ 桶权重 × 桶计数`。在线岭回归：

- 累加器只存数据：`A = Σ x·xᵀ`（9×9）、`g = Σ x·y`（9 维），外加观测次数、`vendorModelId` 与协议指纹、结构版本号。
- 系数在读取时解出：`rates = solve(A + λI, g + λ·prior)`。先验不进存储，遗忘因子只衰减数据，先验永远不会被磨掉，之后可调。
- 求解用带主元选择的高斯消元，九元方程组，微秒级。
- 遗忘因子 0.97（约跟踪最近 30 轮）。先验力度取 `1_000_000`（约一轮千字符量级的样本才能把某桶权重拉离先验）。
- 先验（起点权重）：所有模型统一用 token-calibrator `BUILTIN_TOKEN_RATES` 里的 gpt 条目，`message` 与 `image` 两桶它没有，取 `message 4`、`image 1000`。
- 估算时权重下限截到 0，结果至少为 1。

### 二、特征提取（输入装配）

统一一个纯函数 `extractFeatures`，输入是逻辑请求视图 `{ system?: string; messages: readonly { role, blocks, attachments? }[]; tools?: readonly { name, description, inputSchema }[] }`：

- 遍历全部文本：system、每条消息的 text / tool_use 的 input / tool_result 的内容 / thinking 块、工具定义的 `name + description + inputSchema` 序列化文本。
- `message` 桶 = 消息条数（system 不计）。
- `image` 桶 = `attachments` 中 `type === "image"` 的数量。

拟合侧的输入是**运行循环里实际发出的逻辑请求** `LlmChatRequest`（`history + system + tools`），不是现在给分词器用的 `cliText` 文本投影——那份投影缺工具定义、思考块和每条消息开销，拿它拟合会让权重随工具数漂移。

**已知限制（接受）**：当前数据模型没有图片消息块，图片进提示词时只留文件名和一句说明文字，所以 `image` 桶现在没有真实样本，权重停在先验，等支持真正的图片输入后才起作用。

### 三、写入：观测与持久化

挂点：`agent-runner.manager.ts` 中 `requested = await inFlight.result` 之后、重试分类之前（现第 656 行）。这是唯一同时拿得到实际请求、模型身份和本次 usage 的位置。

规则：

- 只在 `requested.kind === "completed"` 且归一后的输入 token 为正整数时观测；失败、重试失败的那次、中止、空回复都不观测；流式只取最终 `LlmChatResult.usage`，不取流中累计事件。
- 目标值按协议归一：anthropic 取 `promptTokens + cacheReadTokens + cacheCreationTokens`；openai / gemini 取 `promptTokens`（已含缓存读，不再加）。不用 `totalTokens`。
- 离群过滤：观测值与先验估算之比不在 `[0.25, 4]` 内时丢弃，防网关返回占位 0 或异常大值污染矩阵。
- 每个成功的 API 返回恰好一次观测，含子代理运行；`persistMessages=false` 的运行同样贡献样本。
- 持久化是旁路：失败只记日志，不让一次成功的模型响应变成运行失败。
- 并发：进程内按 `savedModelId` 串行（一个 `Map<id, Promise>` 链），每次写回前重读最新累加器再叠加，避免同一次运行多步之间或主运行与子代理之间互相覆盖。
- 指纹不符（模型行被改了 `vendor_model_id` 或协议）时丢弃旧累加器从空开始。

存储：`llm_saved_model` 新增独立列 `token_estimator_json TEXT NULL`。不进 `settings_json`（那是用户设置，严格 schema，整包替换会抹掉训练状态）。读侧解析失败按空累加器处理并记日志，不能让模型不可用。

### 四、读取：一条链路

上下文占用（`ContextUsage`）的计算顺序：

1. 找基线：消息表里该会话最新一条可见、带 `prompt_tokens`、`model_name` 等于当前模型的助手消息。
2. 有基线 → `服务商 =`：`tokenCount = 该消息归一输入 token + Σ(seq ≥ 基线消息 seq 且可见的消息) 按当前权重估的增量`。
3. 无基线 → `启发式 ≈`：对当前全部可见上下文按当前权重估。权重由这个模型的累加器解出，没有观测数据时就是 gpt 起点权重。
4. `contextWindow` 取模型设置的 `contextWindowTokens`，缺失为 `null`。

**基线直接查消息表，不用任何缓存。** `chat_message` 每条助手消息上本来就存着那次响应的 `prompt_tokens`、两个缓存列、`model_name`、`seq`、`hidden`。基线 = 该会话最新一条「可见、带 `prompt_tokens`、`model_name` 等于当前模型」的助手消息；增量 = 序号不小于它的可见消息按权重估。不需要缓存，不需要失效挂点，也不给账本加列：删消息、回滚、截断、压缩隐藏之后，那条消息不在了或不可见，查询自然查不到；换了模型，`model_name` 对不上，自然不沿用。现有 17 处「上次 API 值」失效挂点连同那份会话 KKV 条目全部删除。

已知缺口（接受）：编辑会话中间的某条消息不会让基线失效，因为消息表没有「最后修改时间」列。下次请求返回后基线自然更新。

**压缩触发**：`TokenRatioConditionTrigger` 改读同一个 `ContextUsage`。安全系数：来源为 `服务商 =` 时不打折；`启发式 ≈` 乘 0.85。有基线的读数在任一次运行之后都占主导，打折只影响新会话首轮和基线不可用后的那一轮。

**单相读数**：公式无 IO、同步可算，原「首帧估算、后台精确、再推送升级」的两阶段机制整体删除。运行结束后的刷新推送保留。

### 五、实时输出 token 估算（流式指标条）

语义不变：读值 = `max(0, 基线 + 增量估算)`，usage 到达时重锚基线。只把 `IncrementalTokenCounter` 的 `encode` 换成 `text => 按权重估(text)`，`js-tiktoken` 随之删除。权重取当前会话模型的累加器解出的权重，没学过时就是 gpt 起点权重。

### 六、用量统计结构

| 角色 | 落点 | 职责 |
| --- | --- | --- |
| 实体「最近一次请求」 | `UsageRecordManager`（已有，扩展） | 写账本；读该会话最新一行（弹窗「最近请求」段） |
| 实体「会话累计」 | `SessionUsageManager`（新） | 可见消息数、工具调用数（现算）、上下文占用；可调 `usageRecordManager` |
| 业务服务 | `DefaultUsageStatsService.getSessionUsageDetail` | 分别调两个管理器，返回整合实体 |

`UsageStatsAggregator.queryStats` 去掉 `sessionDetail` 分支，只留统计页聚合。桌面端走 `kind: "sessionDetail"` 的现有请求形态不变。

整合实体 `SessionUsageDetail`：`last`、`visibleMessageCount`、`toolUseCount`、新增 `contextUsage: { tokenCount, contextWindow: number | null, source: "provider" | "heuristic" }`。弹窗的上下文占用行改从这个字段渲染，不再由界面另行取数。指标条的占用读数走 `PromptUsageService.estimateSession`，它转调 `SessionUsageManager`，同样出自一处计算。

### 七、删除面

- `packages/tokenizer-driver-node`、`packages/tokenizer-driver-rn` 两个包（含 Android Kotlin 模块、DJL 依赖、约 64MB 词表资产、parity 金样与脚本）。
- 依赖：`tiktoken`、`@agnai/sentencepiece-js`、`@agnai/web-tokenizers`、`js-tiktoken`（core 的 devDependencies 与两端 dependencies）。
- core：`internal/domain/manager/tokenizer/` 下除 `prompt-usage.manager.ts` 收窄外的全部（`count-prompt-llm-input`、`prompt-usage-approx`、`prompt-whole-cache`、`token-chunk-cache`、`chat-token-estimate-memo`、`session-api-prompt-token-cache`）；`api/common/tokenizer/` 的 `encoding-registry`、`chunk-count`、`chunk-splitter`、`tokenizer-text-count`、`chat-token-count`、`chat-message`、`open-ai-style-message-count`、`tokenizer-family-resolver`、`heuristic-token-count`、`heuristic-token-counter`；`api/driver/nmtp.ts` 的分词器契约与 `TokenizerRegistry`；`TokenCounterMode` 偏好、`read-token-counter-mode-pref`、模型采样界面的「Token 计数器」选项与 i18n；`TokenCountCancelledError` 与取消链路。
- 构建配置：`electron-builder.yml` 的词表 `extraResources`、`metro.config.js` 的分词器 dist 冒烟清单与 blockList、`jest.config.js` 的驱动映射、`MainApplication.kt` 的 `TokenizerPackage`、两端 `package.json` 的 pre 脚本、`knip.json`、`ci.yml` / `release.yml` / `android-nightly.yml` 三份清单、`scripts/*-baseline.json` 中指向已删文件的条目。
- 会话 KKV：`usage_stats` 域（工具调用数缓存）及其 8 处失效写入；`token_chunks` 域两个键；`prompt_tokens` 域的 `lastPromptUsage` 键、进程内热层 `SessionApiPromptTokenCache`，以及它们全部 17 处失效挂点。旧行不迁移，随会话删除清理。

## 最终项目结构

```
packages/core/src/
  internal/infra/token-estimator/
    logic/token-estimator-accumulator.ts      累加器：叠加观测、遗忘、结构校验
    logic/token-estimator-solver.ts           岭回归求解、起点权重、来源判定
    logic/token-estimator-json.ts             累加器 JSON 编解码（含版本与指纹）
    index.ts
  api/common/token-estimate/
    token-feature-buckets.ts                  字符分桶 + 特征提取 + 无状态估算（两端可用）
  internal/domain/model/usage/
    （类型落在 internal/domain/model/chat/usage-stats.ts）SessionUsageDetail / ContextUsage / 请求视图类型
  internal/domain/manager/usage/
    usage-record.manager.ts                   最近一次请求（扩展）
    session-usage.manager.ts                  会话累计（新）
    token-estimator-state.manager.ts          按模型读写累加器、串行叠加
  internal/domain/repository/model/           累加器列的专用读写方法
  internal/domain/repository/message/         新增「最新带 usage 的可见助手消息」查询
apps/desktop/
  shared/ipc-types.ts                         DTO 增 contextUsage 与 rates
  shared/logic/token-estimate.ts              估算镜像（渲染层不能引 core）
  src/main/services/chat-prompt-tokens.service.ts   收窄为单相
apps/mobile/
  src/lib/service/usage-stats/                窄口同步
  src/lib/logic/chat/stream-token-estimator.ts      encode 换实现
```

## 变更点清单

### 算法与估算件

| 文件 | 改动 |
| --- | --- |
| `internal/infra/token-estimator/logic/*`（新） | 见上 |
| `api/common/token-estimate/token-feature-buckets.ts`（新） | `extractFeatures(request)`、`estimateTokens(text, rates)` |
| `api/common/index.ts` | 导出估算件；删分词器件导出，保留 `IncrementalTokenCounter`、`SlidingTokenRate`、`TokenFormat` |
| `api/common/tokenizer/token-format.ts` | `sourceBadge` 改两档；`contextUsageLabel` 不变 |
| `test/package-exports/snapshots/public-common-allowlist.json` 等 | 随导出增删同步 |
| `test/architecture/common-surface.test.ts` | 钉样加 `token-estimate`、删 `tokenizer` |

### 模型表与账本

| 文件 | 改动 |
| --- | --- |
| `resources/sql/schema/provider.sql` | `llm_saved_model` 加 `token_estimator_json TEXT NULL` |
| `resources/sql/mapper/message.mapper.xml` | 新增 `queryLatestWithUsage` 读口（可见、`prompt_tokens` 非空、`model_name` 匹配，按 `seq` 倒序取一条） |
| `internal/bootstrap/schema-align/schema-column-alignments.ts` | 一条 align |
| `internal/domain/model/provider/model-settings.schema.ts`、`model-settings.ts`、`model-settings-from-json.ts`、`api/model/provider/model-settings.ts` | 删 `tokenCounterMode`：读取时把旧行里这个键丢掉再校验，写出时不再带它 |
| `internal/bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION` 34 → 35 |
| `resources/sql/mapper/model.mapper.xml` | 读口 `queryEstimatorById`（只读 `token_estimator_json` 一列）；写走存量 `updateByParams`（`ModelChanges.tokenEstimatorJson`），不另开写口 |
| `scripts/gen-sql-mapper.mjs` 重新生成 | schema 与 model、message 两个 mapper 生成物 |

### 运行循环与压缩

| 文件 | 改动 |
| --- | --- |
| `internal/domain/manager/agent/agent-runner.manager.ts` | 构造请求时算一次特征；成功返回后观测；`anchorStepUsage` 与终值写入删除 |
| `api/service/compaction-conditions/impl/token-ratio-trigger.ts` | 改读 `ContextUsage` |
| `internal/domain/manager/tokenizer/prompt-usage.manager.ts` | 收窄为转调 `SessionUsageManager`；删 `resolve`、`recordUsage`、各缓存编排 |
| 17 处「上次 API 值」失效挂点（`message.manager`、`message-rollback`、`message-floor-compensation`、`message-transcript-effects`、`session.manager`、`run-compaction`、`clear-session-prompt-caches`、`persistent-state.repository`） | 整段删除（基线直接查消息表，不需要失效） |

### 用量统计

| 文件 | 改动 |
| --- | --- |
| `internal/domain/manager/usage/session-usage.manager.ts`（新） | 会话累计 |
| `internal/domain/manager/usage/usage-record.manager.ts` | 加 `lastRequest` |
| `internal/domain/repository/message/{port,impl}`、`resources/sql/mapper/message.mapper.xml` | 加「最新带 usage 的可见助手消息」查询 |
| `internal/domain/manager/chat/usage-stats.manager.ts` | 删 `getSessionUsageDetail` 与 `sessionDetail` 分支；删缓存读写 |
| `api/service/chat/port/usage-stats.port.ts`、`impl/usage-stats.service.ts` | 服务编排两个管理器 |
| `api/model/session-kkv/session-kkv-domains.ts` | 删 `usage_stats`、`token_chunks`、`prompt_tokens` 三个域（若无其他读者） |
| `message.manager.ts` 等 | 删 `invalidateToolUseCount` 及 6 处调用、2 处直写哨兵；`ChatMessageClassifier.toolUseCount` 无生产引用则删 |

### 两端

| 文件 | 改动 |
| --- | --- |
| `apps/desktop/shared/ipc-types.ts`、`src/main/ipc/handlers/usage-stats.ts` | DTO 与映射加 `contextUsage` |
| `apps/desktop/src/main/services/chat-prompt-tokens.service.ts`、`handlers/prompt.ts`、`forward-prompt-chat-token-updated.ts` | 删两阶段调度、暖机、在途去重、fallback 链 |
| `apps/desktop/renderer/features/chat/{ConversationPanel,MetricsDetailPopover,SessionDetailDrawer}.tsx` | 占用行读 DTO；删弹窗打开前的单独取数 |
| `apps/desktop/renderer/hooks/stream-token-estimator.ts`、`shared/logic/token-estimate.ts` | encode 换实现，权重由主进程随统计响应下发 |
| `apps/desktop/renderer/features/settings/ModelSamplingView.tsx` | 删「Token 计数器」选项 |
| `apps/mobile/src/lib/service/chat/impl/chat-prompt-tokens.service.ts` | 删 `PreciseUpgrade`、延迟升级、取消；单相 |
| `apps/mobile/src/lib/hooks/chat/useChatTabScope.ts` | 删 `onPreciseUpgrade` 相关状态；保留运行在途冻结 |
| `apps/mobile/src/lib/logic/chat/stream-token-estimator.ts` | 不再引驱动包 `encoding` |
| `apps/mobile/src/components/usage-stats/MetricDetailSheet.tsx`、`ChatConversationPanel.tsx`、`ChatStreamMetricsBarLive.tsx`、`SubagentSessionScreen.tsx` | 占用行读 DTO（子会话随之能显示） |
| `apps/mobile/src/lib/service/usage-stats/{port,impl}/*`、`lib/repository/prompt-usage/*` | 窄口与透传同步 |
| `apps/mobile/src/screens/models/ModelSamplingScreen.tsx` | 删「Token 计数器」选项 |
| i18n `generated-catalog.ts` | 删 `token_counter` 相关键（`服务商` / `启发式` 两档标签在 `TokenFormat.sourceBadge` 代码内，未加 i18n 键） |
| `apps/mobile/android/app/src/main/java/com/novelmaster/MainApplication.kt` | 删 `TokenizerPackage` |

### 构建与依赖

`electron-builder.yml`、`metro.config.js`、`jest.config.js`、`knip.json`、`.github/workflows/{ci,release,android-nightly}.yml`、三处 `package.json`、`packages/core/tsconfig.test.json` 的 paths、`scripts/*-baseline.json`，按「删除面」逐项清理。

## 详细实现步骤

实现一律在独立 worktree 进行（`git worktree add D:\Dev\nm-worktree\ute -b feat/usage-heuristic-token-estimate <base>`），不直接改主仓工作区。每步完成跑 `npm run check:tmp-rule`、`nm-style check --changed`。

### 阶段一：算法库

- Step 1 — phase-token-estimator-lib — blocking: yes — qa: auto：`api/common/token-estimate/token-feature-buckets.ts`：九桶分类、`extractFeatures`、`estimateTokens`；单测覆盖各 Unicode 区段、代理对、`other` 按字节计、消息与图片计数、工具定义入特征（T-TE1、T-TE2）。
- Step 2 — phase-token-estimator-lib — blocking: yes — qa: auto：`internal/infra/token-estimator/logic/`：累加器叠加与遗忘、岭回归求解、先验、来源判定、JSON 编解码（版本、指纹、有限数校验、`NaN` 拒写）；单测含「合成真权重 → 多轮观测 → 收敛」「零样本等于先验」「坏 JSON 回空」「含 message 桶的拟合」（T-TE3 ~ T-TE6）。
- Step 3 — phase-token-estimator-lib — blocking: yes — qa: auto：公共出口与快照：`api/common/index.ts` 导出估算件，更新 `public-common-allowlist.json`、`common-surface.test.ts` 钉样（T-TE7）。

### 阶段二：存储

- Step 4 — phase-storage — blocking: yes — qa: auto：`llm_saved_model` 加一列：DDL + 一条 align + `SCHEMA_BOOT_VERSION` 35 + 重新生成；仿 `saved-model-enabled-schema.test.ts` 写新库建列、老库补列、重入幂等；删 `tokenCounterMode` 字段，带旧键的存量 `settings_json` 能正常读、保存后不再带该键（T-SH1 ~ T-SH5）。
- Step 5 — phase-storage — blocking: yes — qa: auto：模型仓储 `queryEstimatorById` 读口 + `updateByParams` 的 `ModelChanges.tokenEstimatorJson`（不进 `Model` 实体）；消息仓储新增 `queryLatestWithUsage`「最新带 usage 的可见助手消息」查询；同步 `noopModelRepository` 等桩（T-SH4、T-UR1）。

### 阶段三：写入

- Step 6 — phase-observe-write — blocking: yes — qa: auto：`TokenEstimatorStateManager`：按模型读累加器、校验指纹、叠加观测、进程内串行写回；写失败只记日志（T-RN1）。
- Step 7 — phase-observe-write — blocking: yes — qa: auto：运行循环挂观测：请求构造时算特征，成功返回后归一输入 token、离群过滤、叠加；删 `anchorStepUsage` 与终值写入（T-RN2 ~ T-RN5）。

### 阶段四：读取

- Step 8 — phase-read-chain — blocking: yes — qa: auto：`SessionUsageManager`：基线查询、增量估算、两档来源判定、`contextWindow`；工具调用数现算；可见消息数（T-SU1 ~ T-SU5）。
- Step 9 — phase-read-chain — blocking: yes — qa: auto：删 17 处「上次 API 值」失效挂点；删 `usage_stats`、`token_chunks`、`prompt_tokens` 三个域的读写与 8 处缓存失效（T-SU6、T-SU7）。
- Step 10 — phase-read-chain — blocking: yes — qa: auto：`UsageRecordManager.lastRequest`；`DefaultUsageStatsService.getSessionUsageDetail` 编排两个管理器返回整合实体；`UsageStatsAggregator` 去掉详情分支（T-SU8）。
- Step 11 — phase-read-chain — blocking: yes — qa: auto：`PromptUsageManager` / `PromptUsageService` 收窄为转调；压缩触发改读 `ContextUsage` 与安全系数规则（T-CT1 ~ T-CT3）。
- Step 12 — phase-read-chain — blocking: yes — qa: auto：`TokenFormat.sourceBadge` 两档标签：`服务商 =` / `启发式 ≈`（T-LB1、T-LB2）。

### 阶段五：两端

- Step 13 — phase-apps-desktop — blocking: yes — qa: auto：DTO 与 handler 映射加 `contextUsage` 与 `rates`；`chat-prompt-tokens.service` 收窄单相；渲染层组件改读 DTO；删弹窗打开前单独取数；删模型采样页计数器选项（T-DS1 ~ T-DS4）。
- Step 14 — phase-apps-desktop — blocking: yes — qa: auto：`shared/logic/token-estimate.ts` 镜像估算件 + 与 core 的一致性测试；流式估算器换 encode（T-DS5、T-DS6）。
- Step 15 — phase-apps-mobile — blocking: yes — qa: auto：`chat-prompt-tokens.service` 删 `PreciseUpgrade`；`useChatTabScope` 同步；详情 sheet 与子会话读 DTO；窄口与仓储透传同步；流式估算器不再引驱动包；删采样页计数器选项与 i18n（T-MS1 ~ T-MS4）。

### 阶段六：删除与收尾

- Step 16 — phase-remove-tokenizer — blocking: yes — qa: auto：删两个驱动包、core 内分词器管理器与缓存、公共契约、`TokenCounterMode` 偏好；同步导出快照、架构守卫账本中失效条目、`tsconfig.test.json` paths（T-CL1）。
- Step 17 — phase-remove-tokenizer — blocking: yes — qa: auto：构建配置清理（`electron-builder`、metro、jest、`knip`、三份 workflow、三处 `package.json` pre 脚本与依赖、`MainApplication.kt`、`nm-style` 基线）；`npm install` 刷新 lockfile（T-CL2）。
- Step 18 — phase-remove-tokenizer — blocking: yes — qa: auto：测试改写与删除：按 `cache/context-bundle.md` 的清单逐文件处理，旧缓存断言换成「现算正确」回归锁，不留恒真断言（T-CL3）。
- Step 19 — phase-verify — blocking: yes — qa: auto：全量门：根 `npm run build`；core `node scripts/run-tests.mjs`；desktop 三个 glob + `--test-concurrency=2`；mobile `npx jest --maxWorkers=2`；三端 typecheck 与 lint；`nm-style check --all`；`npm run check:ci-gates`（T-V1）。
- Step 20 — phase-verify — blocking: no — qa: manual_user：真机与桌面手动验收：新会话首轮显示 `启发式 ≈`，发送一轮后变 `服务商 =`；回滚后标签回到估算档；弹窗占用行与指标条一致；子会话弹窗能显示占用；流式指标条数值与速率正常；切模型无卡顿（合并后负责人执行）。
- Step 21 — phase-docs — blocking: no — qa: auto：`docs/apm/RULE.md` 两份副本同步修订；`docs/Iterations/iterations.yaml` 登记 supersedes；`CHANGELOG.md` Unreleased。

## 测试策略

新算法用「计数式假实现 + 合成数据」验证，不卡墙钟。存储与链路用共享内存库。三端全量按 RULE 的降并发口径跑。

### 测试用例

**算法**

- T-TE1 — blocking: yes — 九桶分类：中/英/数字/韩文/西里尔/表情（含代理对）/假名按字节；`message`、`image` 计数正确（Step 1）。
- T-TE2 — blocking: yes — 特征提取覆盖 system、各内容块、工具定义；空请求全零（Step 1）。
- T-TE3 — blocking: yes — 零样本时系数等于先验；估算 = 先验加权（Step 2）。
- T-TE4 — blocking: yes — 合成一组真权重，喂 ≥9 条线性无关观测后，各桶系数相对误差 < 5%（Step 2）。
- T-TE5 — blocking: yes — 遗忘：同样观测重复喂，旧样本权重按 0.97 衰减；先验始终参与求解（Step 2）。
- T-TE6 — blocking: yes — JSON 往返；坏结构、`NaN`/`Infinity`、版本不符、指纹不符各自回空（Step 2）。
- T-TE7 — blocking: yes — 公共出口快照与 `common-surface` 钉样通过（Step 3）。

**存储与账本**

- T-SH1 — blocking: yes — 新库 `token_estimator_json` 列存在且可空（Step 4）。
- T-SH2 — blocking: yes — 老库（`user_version = 34`）启动后补列、原数据保留（Step 4）。
- T-SH3 — blocking: yes — 重入幂等，`user_version` 升到 35（Step 4）。
- T-SH4 — blocking: yes — 累加器列读写往返；传 `undefined` 不覆盖；`Model` 实体与列表查询不带该列（Step 5）。
- T-SH5 — blocking: yes — `settings_json` 里带旧键 `tokenCounterMode`（auto / tiktoken / claude / gemma / heuristic 任意值）的模型能读出来；保存一次后该键消失；别的未知键仍报错（Step 4）。
- T-UR1 — blocking: yes — 基线查询只取可见、带 `prompt_tokens`、`model_name` 匹配的最新助手消息；hidden 的不取；`lastRequest` 行为不变（Step 5）。

**写入**

- T-RN1 — blocking: yes — 同模型两次观测串行叠加，结果与一次性叠加相同；写失败不抛（Step 6）。
- T-RN2 — blocking: yes — anthropic 目标 = prompt + cacheRead + cacheCreation；openai / gemini 目标 = prompt（不加 cached）（Step 7）。
- T-RN3 — blocking: yes — 失败尝试、最终失败、中止、空回复、无 usage 均不观测；重试成功只观测一次（Step 7）。
- T-RN4 — blocking: yes — 离群观测被丢弃，累加器不变（Step 7）。
- T-RN5 — blocking: yes — 特征取自实际请求（含 tools 与 system），一次运行多步各观测一次；`persistMessages=false` 仍观测但不写账本（Step 7）。

**读取与压缩**

- T-SU1 — blocking: yes — 有基线：`服务商 =`，值 = 该消息输入 + 序号不小于它的可见消息增量；hidden 消息不计入增量（Step 8）。
- T-SU2 — blocking: yes — 无基线：`启发式 ≈`；该模型没有观测数据时权重等于 gpt 起点权重（Step 8）。
- T-SU3 — blocking: yes — 基线按 `model_name` 匹配，换模型后不沿用（Step 8）。
- T-SU4 — blocking: yes — 工具调用数每次现算且正确（只数可见消息，不含 hidden 行——负责人 2026-12-27 拍板）；读口不再读写 KKV（Step 8）。
- T-SU5 — blocking: yes — 空会话：`contextUsage` 为估算、`last` 为 null、两计数为 0（Step 8）。
- T-SU6 — blocking: yes — 删消息 / 回滚 / 截断 / 置位隐藏 / 压缩后，基线消息不存在或不可见，读数回到估算档，全程没有失效调用（Step 9）。
- T-SU7 — blocking: yes — `session_kkv_entry` 不再出现 `usage_stats` 域写入（Step 9）。
- T-SU8 — blocking: yes — 整合实体四项齐全；`queryStats` 不再有详情分支（Step 10）。
- T-CT1 — blocking: yes — `服务商 =` 超阈值即触发；估算档阈值乘 0.85（Step 11）。
- T-CT2 — blocking: yes — 无 `contextWindow` 不触发（Step 11）。
- T-CT3 — blocking: yes — 压缩判定与界面读数对同一会话给出同一来源（Step 11）。
- T-LB1 — blocking: yes — 两档标签文字与连接符（Step 12）。
- T-LB2 — blocking: yes — 无 `contextWindow` 时只显示 token 数（Step 12）。

**两端**

- T-DS1 — blocking: yes — DTO 映射含 `contextUsage`，无 undefined 字段（Step 13）。
- T-DS2 — blocking: yes — 弹窗占用行渲染值等于 DTO 的 `contextUsage`，不再单独请求（Step 13）。
- T-DS3 — blocking: yes — 单相：一次读口一次返回，无暖机与二次推送；运行结束后仍推一拍（Step 13）。
- T-DS4 — blocking: yes — 模型采样页无「Token 计数器」选项；旧 settings 里的 `tokenCounterMode` 读取不报错（Step 13）。
- T-DS5 — blocking: yes — 镜像估算件与 core 对同一输入结果逐字相同（Step 14）。
- T-DS6 — blocking: yes — 流式估算：usage 到达重锚基线，读值不为负；不依赖 `js-tiktoken`（Step 14）。
- T-MS1 — blocking: yes — 详情 sheet 读 DTO 的 `contextUsage`；子会话 sheet 能显示占用（Step 15）。
- T-MS2 — blocking: yes — 无 `PreciseUpgrade`、无 800ms 延迟升级；运行在途仍冻结旧标签（Step 15）。
- T-MS3 — blocking: yes — 流式估算器不再 import 驱动包；性能护栏按数量级回归线（Step 15）。
- T-MS4 — blocking: yes — 窄口与透传编译通过；旧 mock 里残留的 `totals` 字段清除（Step 15）。

**清理与总验**

- T-CL1 — blocking: yes — 全仓无 `TokenizerRegistry`、`tokenizer-driver-*`、`js-tiktoken`、`tiktoken` 的生产引用；导出快照与架构守卫账本无失效条目（Step 16）。
- T-CL2 — blocking: yes — workflow 构建清单、`electron-builder`、metro、jest 配置不含已删包；`check:ci-gates` 通过（Step 17）。
- T-CL3 — blocking: yes — 受影响测试文件逐个处理完毕，无跳过、无恒真断言（Step 18）。
- T-V1 — blocking: yes — 三端全量、typecheck、lint、`nm-style check --all` 全绿（Step 19）。

## 兼容性与被推翻的旧决定

### 数据兼容

- 新列可空，旧数据无需回填；旧版备份恢复到新版时新列为空，新版备份恢复到旧版时旧版按列交集忽略新列。
- 会话 KKV 旧行（`usage_stats`、`token_chunks`、`prompt_tokens.lastPromptUsage`）无读写方后无害，随会话删除清理，不做迁移。
- 采样设置里的「Token 计数方式」字段 `tokenCounterMode` 删除。坑：`settings_json` 的校验是严格的，直接从校验规则里拿掉这个键，存量模型会因为多出一个未知键而整行读不出来。做法是读取时先丢掉这个键再校验，保存一次后行里就干净了，不需要数据迁移。

### 行为变化（有意为之）

| 方面 | 之前 | 之后 |
| --- | --- | --- |
| 占用标签 | `远程 =` / `家族 =` / `gpt ≈` | `服务商 =` / `启发式 ≈` |
| 读数阶段 | 首帧估算 → 后台真分词 → 推送升级 | 单相，一次返回 |
| 压缩阈值（无基线） | 本地真分词视为精确，不打折 | 估算档乘 0.85，略早触发 |
| 弹窗占用 | 界面另取，读分词缓存 | 与其余指标同一次返回 |
| 子会话弹窗占用 | 显示「—」 | 能显示 |
| 实时输出估算 | js-tiktoken 逐段编码 | 类别权重 |
| 切模型卡顿 | 冷装分词器 1~8 秒 | 无分词器，无此问题 |
| 安装包 | 携带约 64MB 词表 | 不携带 |

### 被推翻的旧拍板（同步修订 `docs/apm/RULE.md`，两份副本都改）

1. 2026-09-29 工具调用数走会话 KKV 缓存 → 删除，现算。
2. 2026-09-29 弹窗上下文占用不落 core、复用指标条读数 → 并入 core 整合实体。
3. 2026-09-28 兜底统一走 gpt 分词器 → 改为 gpt 权重兜底。
4. 2026-09-28 标签五档映射 → 两档。
5. 2026-09-28 分词结果消息级缓存（L1/L2）→ 随分词器退役。
6. 2026-11-06 SentencePiece 原生降级与「只冻结旧标签」→ 随分词器退役。
7. 2026-12-06 分词器收敛契约 D1–D6 → 整体退役。
8. 2026-09-30 两阶段读数必须有第二相投递通道 → 两阶段机制删除；运行结束后的推送保留。
9. 2026-09-26 实时 token 指标语义条目中「js-tiktoken 绑定」「未注入时 `ceil(chars/3.35)`」的实现描述 → 改为类别权重；「基线 + 增量、usage 重锚」的读值规则不变。
10. 2026-09-30 `@ReactMethod` 长耗时须切线程条目中的分词器案例 → 案例随模块删除，规则本身保留。

## 风险与回滚方案

| 风险 | 应对 |
| --- | --- |
| 新模型前几轮估算偏差大 | 先验兜底 + 估算档压缩阈值乘 0.85；首轮发送后即有基线 |
| 网关 usage 不可信 | 离群过滤；非正整数不观测 |
| 并发写覆盖 | 进程内按模型串行 + 写前重读 |
| 累加器 JSON 损坏 | 解析失败回空累加器并记日志，模型照常可用 |
| 加列漏 bump 版本 | 三件套同改，老库升级测试 T-SH2 锁定 |
| 删除面广，漏改构建配置 | Step 17 逐项清单 + T-CL2 |
| 架构守卫账本失效条目、导出快照红灯 | Step 16 同步，T-CL1 |
| 手机端 op-sqlite 新列与查询未实机验证 | Step 20 手动验收覆盖 |

回滚：整体在 `feat/usage-heuristic-token-estimate` 分支，未合并前直接弃分支即可，主仓不受影响。合并后如需回退，新列可空、无数据迁移，revert 提交即可还原；观测期间写入的累加器数据随列保留、无读写方时无害。
