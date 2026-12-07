# core 包 api/internal 重组搬迁方案

> 迭代：core-api-internal ｜ 分支：refactor/2.0-core ｜ 工作目录：D:/worktree/core
> 性质：**纯路径与导出面的重组**。不改任何函数逻辑、不改任何签名、不改任何测试断言意图；守卫与快照随新结构改写但强度不降。
> 本方案的全部数字来自 2026-12-07 对工作区的实测盘点（方法与命令见 §2.3）。

## §1 目标结构（负责人已定，不再讨论）

```
packages/core/src/
  api/            唯一对外面；package.json 的 exports 只指向这里
    index.ts          根出口，尽量小
    service/          对外的业务服务，一域一个子目录：<域>/port.ts（接口）、<域>/impl/（实现，编排各管理器）
    model/            对外的数据类型，一域一个子目录（从内部转出类型）
    factory/          装配工厂
    driver/           给驱动包用的契约（数据库、密钥存储、分词器、云同步）
    common/           类型与工具：错误通道、路径、时间、格式化、事件、日志、文案
  internal/       应用不可引用
    domain/           model / component / repo / manager 四层原样不动
    infra/            引擎与协议适配
    bootstrap/        默认装配链、数据库迁移、内置数据
    generated/        生成物
    common/ errors/ i18n/  这些的源码放这里，api/common 只做转出
```

规则：api 是声明面，不写业务逻辑，只能从 internal 转出类型、工厂和工具；internal 可以引 api（实现要实现接口）；对外的子路径名字保持不变（`@novel-master/core/skills`、`/chat`、`/errors` 等）；只被核心包自己用的符号不再对外导出，东西留在 internal 原处。

## §2 现状盘点

### §2.1 src 文件分布（679 个 .ts）

| 子树 | 文件数 | 去向 |
|---|---|---|
| domain/（model 97 · component 140 · repo 85 · manager 93） | 415 | internal/domain/（四层原样） |
| infra/ | 67 | internal/infra/ |
| service/ | 62 | api/service/<域>/（见 §9） |
| bootstrap/ | 39 | internal/bootstrap/ |
| generated/ | 25 | internal/generated/ |
| common/ | 29 | internal/common/（api/common 转出） |
| errors/ | 6 | internal/errors/（api/common/errors.ts 转出） |
| i18n/ | 8 | internal/i18n/（api/common/i18n.ts 转出） |
| public/ | 27 | api/<同名>.ts（27 个薄桶） |
| index.ts | 1 | api/index.ts（重写为对外保留面） |

例外落点（这些文件从 domain 树里摘出来直接进 api）：
- `src/domain/component/chat/presentation/*.ts`（4 个：tool-summary / attachment-chip / chip-keys / rollback-confirm）→ `src/api/model/chat/presentation/*.ts`——通配出口 `./domain/chat/presentation/*` 的落点，4 个文件内容原样；
- `src/domain/component/agent/stored-config-validity/`（5 个文件含 index.ts）→ `src/api/model/agent/stored-config-validity/`——`./stored-config-validity` 出口的落点，目录整体平移。

### §2.2 出口面现状

- `packages/core/package.json` 的 exports 共 **36 个键**：根 `.`、27 个 `dist/public/<name>.js` 桶、`./common`（→ dist/common）、`./tdbc`（→ dist/infra/tdbc）、`./log`（→ dist/infra/log）、`./i18n` + `./i18n/catalog/chat` + `./i18n/catalog/settings`（→ dist/i18n）、`./stored-config-validity`（→ dist/domain/component/agent/stored-config-validity）、`./domain/chat/presentation/*` 通配（→ dist/domain/component/chat/presentation/*）。
- 35 个出口面（27 桶 + 根 + 7 个特殊出口）共解析出 **730 个导出符号**（含类型与值）。
- 外部消费方（apps/mobile 全量含 `__tests__`/`e2e`、apps/desktop 的 src/main / src/preload / renderer / shared / test、11 个兄弟包）实际用到 **416 个**；**仅核心包自己用（含 core 自己的测试）314 个** → 「不再导出」清单。逐桶明细见 §3。
- tsconfig：base 是 NodeNext（desktop main、兄弟包按 exports map 解析）、mobile 覆写为 bundler、desktop renderer 为 bundler——全部走 exports map，**只要 exports 值改对，两个应用和兄弟包一行引用都不用改**。
- 分层事实（架构守卫与 grep 双重确认）：`src/domain`、`src/infra` 对 `src/service` 的真实 import 为 **0**（`domain/model/session-kkv/session-kkv.ts:4` 与 `repo/persistent-state/port/persistent-state.port.ts:41` 仅注释/JSDoc 提及，非依赖）；引 service 的只有 public 桶、bootstrap 与 test。所以 service 平移进 api 不破坏任何分层方向。

### §2.3 盘点方法（可复核）

1. 导出面：逐字解析 `src/public/*.ts`、`src/index.ts` 与 7 个特殊出口的 export 语句（含 `export *` 递归展开、`as` 改名、内联 `type` 修饰）。
2. 消费面：扫描上述外部目录全部 .ts/.tsx/.mjs 的 `import|export ... from "@novel-master/core[/<sub>]"`（含动态 import 与 `import * as X` 后的 `X.prop` 用法），按符号归组。
3. 交叉验证：解析结果与 `test/package-exports/snapshots/*.json`（runtime allowlist 快照）逐名比对——**每个快照名都在解析集内（零漏报）**，差集恰好是快照看不见的纯类型导出。
4. 结构核查：`grep` 确认 domain/infra 对 service 的真实 import 为 0、`@/` 别名在 src 内 2164 处、test/ 树含内部路径引用（相对与 `@/` 两态并集）的文件 467 个（§8）。

## §3 出口面逐桶清单

图例——外部消费方组代码：**AP**=apps/mobile 生产代码，**AT**=apps/mobile `__tests__`/e2e，**DM**=apps/desktop/src/main，**DP**=preload，**DR**=renderer，**DS**=shared，**DT**=apps/desktop/test，**drv:\<pkg\>**=packages/\<pkg\>。「保留」= 新 api 桶继续导出；「不再导出」= 只删桶内导出行，源文件随所在子树平移进 internal 原处。

#### @novel-master/core/abort（src/public/abort.ts） —— 导出 8，对外保留 7，不再导出 1

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| AbortScope | type | domain/component/abort/abort-scope.ts | DM+DT |
| LongTaskHooks | type | domain/component/abort/abort-scope.ts | DM |
| ABORT_KEY | value | domain/component/abort/abort-key.ts | AP+AT+DM+DT |
| AbortScopeFactory | value | domain/component/abort/create-abort-scope.ts | AP+DM+DT |
| AbortError | value | infra/abort/create-abort-error.ts | AP+AT+DM+DT |
| AbortRegistryFactory | value | domain/component/abort/abort-registry.ts | AP+AT+DM+DT |
| AbortRegistry | value | domain/component/abort/abort-registry.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `AbortSignalView`（type）← domain/component/abort/abort-scope.ts

#### @novel-master/core/agent（src/public/agent.ts） —— 导出 40，对外保留 21，不再导出 19

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| AgentDefinition | type | domain/model/agent/agent-definition.ts | AP+DM+DS |
| AgentDefinitionPatch | type | domain/model/agent/agent-definition.ts | DS |
| AgentDefinitionValidator | value | domain/component/agent/validate-agent-definition.ts | AP+DM |
| AgentYamlCodec | value | domain/component/agent/agent-yaml-codec.ts | AP+AT+DM+DT |
| AgentTools | value | domain/manager/agent/resolve-agent-tools.manager.ts | AP+DM |
| AgentToolPolicy | type | domain/model/agent/agent-definition.ts | AP+DS |
| AgentRunResult | type | domain/model/agent/agent-run-result.ts | AP+DM |
| AgentServiceFactory | value | bootstrap/agent/agent-service-factory.ts | AP+DM |
| AgentRegistryService | type | service/agent/port/agent-registry.port.ts | AP+DM |
| AgentAbortRegistry | type | service/agent/port/agent-abort-registry.port.ts | AP+DM |
| AgentStreamRegistry | type | service/agent/port/agent-stream-registry.port.ts | AP+DM |
| AgentRunShared | value | domain/manager/agent/agent-run-shared.manager.ts | AP+DM |
| AGENT_RUN_RESOLVE_KEYS | value | domain/manager/agent/agent-run-shared.manager.ts | AP+DM |
| AgentProjectResolver | value | service/agent/impl/resolve-agent-for-project.service.ts | AP+DM |
| AgentTurnRunner | value | service/agent/impl/run-agent-turn.service.ts | AP+DM |
| AgentActivityTracker | value | domain/manager/agent/agent-activity-tracker.manager.ts | AP+DM |
| AgentTurnScope | type | service/agent/impl/run-agent-turn.service.ts | AP+DM |
| PENDING_RUN_ID | value | domain/component/agent/agent-run-lifecycle-helpers.ts | DS |
| RunLifecycle | value | domain/component/agent/agent-run-lifecycle-helpers.ts | DS |
| DEFAULT_SUBAGENT_DEFINITION | value | domain/model/agent/general-agent.ts | AP+AT+DS+DT |
| GENERAL_AGENT_ID | value | domain/model/agent/general-agent.ts | DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `agentDefinitionSchema`（value）← domain/model/agent/agent-definition.schema.ts
- `promptsDocumentSchema`（value）← domain/model/agent/agent-definition.schema.ts
- `ValidateAgentDefinitionOptions`（value）← domain/component/agent/validate-agent-definition.ts
- `AgentToolPolicyValidator`（value）← domain/component/agent/validate-agent-tool-policy.ts
- `AgentSession`（type）← domain/model/agent/agent-session.ts
- `ModelRoundSummary`（type）← domain/model/agent/agent-run-result.ts
- `DoomLoopDetector`（value）← domain/component/agent/doom-loop.ts
- `DoomLoopConfig`（value）← domain/component/agent/doom-loop.ts
- `ChatAgentSession`（value）← service/agent/impl/chat-agent-session.service.ts
- `AgentRunner`（type）← service/agent/port/agent.port.ts
- `AgentRunOptions`（type）← service/agent/port/agent.port.ts
- `CreateAgentRunnerDeps`（type）← bootstrap/agent/agent-service-factory.ts
- `AgentRunRuntimePort`（type）← domain/manager/agent/agent-run-shared.manager.ts
- `ResolvedAgentForProject`（type）← service/agent/impl/resolve-agent-for-project.service.ts
- `AgentTurnRuntimePort`（type）← service/agent/impl/run-agent-turn.service.ts
- `ShouldApplyTranscriptReloadOptions`（type）← domain/component/agent/agent-run-lifecycle-helpers.ts
- `AgentRunnerDepsAssembler`（value）← bootstrap/agent/assemble-agent-runner-deps.ts
- `AssembleAgentRunnerDepsInput`（value）← bootstrap/agent/assemble-agent-runner-deps.ts
- `DEFAULT_AGENT_MAX_STEPS`（value）← domain/component/agent/agent-run-max-steps.ts

#### @novel-master/core/chat（src/public/chat.ts） —— 导出 87，对外保留 52，不再导出 35

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| ChatProject | type | domain/model/chat/project.ts | AP+AT |
| ChatSession | type | domain/model/chat/session.ts | AP+AT |
| ChatMessageData | type | domain/model/chat/message.ts | AP+AT+DM+DS |
| MessageAttachment | type | domain/model/chat/message.ts | AP+AT+DM+DS |
| MessageContent | type | domain/model/chat/message.ts | AP |
| MessageAttachmentSchema | value | domain/model/chat/message-attachment.schema.ts | AP+AT |
| AnnotateDraft | type | domain/model/chat/annotate-draft.schema.ts | AP+DM+DS |
| SendAnnotateDraft | type | domain/model/chat/annotate-draft.schema.ts | AP |
| ComposerDraftSchema | value | domain/model/chat/composer-draft.schema.ts | AP+AT+DS |
| ComposerDraftTokenRange | type | domain/model/chat/composer-draft.schema.ts | AP+DS |
| ATTACH_PROMPT_CHAR_BUDGET | value | domain/component/chat/attachment/attach-budget.ts | AP+AT+DT |
| PromptAssembler | value | domain/manager/chat/prompt-assembler.manager.ts | AP+DM |
| AttachmentXmlCodec | value | domain/component/chat/attachment/attachment-xml-codec.ts | AP+AT+DS |
| AttachmentScanner | value | domain/component/chat/attachment/attachment-scanner.ts | AP+AT+DS |
| ContentBlock | type | domain/model/chat/content-block.ts | AP+DM+DS |
| ToolUseBlock | type | domain/model/chat/content-block.ts | AP |
| ToolResultBlock | type | domain/model/chat/content-block.ts | AP |
| TextBlocks | value | domain/component/chat/content/text-blocks.ts | AP+AT+DM+DS+DT |
| MessageMetadata | value | domain/model/chat/message-metadata.ts | DM+DS |
| ChatLinkResolver | value | domain/component/chat/resolve-chat-link-target.ts | AP+DM+DS |
| ComposerSendPolicy | value | domain/component/chat/composer/composer-send-policy.ts | AP+AT+DS |
| composerChips | value | domain/component/chat/composer/composer-chips.ts | AP+AT+DS |
| composerAtPath | value | domain/component/chat/composer/composer-at-path.ts | AP+DS |
| AtPathRef | type | domain/component/chat/composer/composer-at-path.ts | AP+DS |
| chatAnnotateDraftStore | value | domain/manager/chat/chat-annotate-draft-store.manager.ts | AP+AT+DM+DS+DT |
| USER_VFS_TURN_ACK_TEXT | value | domain/component/chat/vfs-turn/user-vfs-turn-constants.ts | AP+AT+DS |
| userVfsTurnStorage | value | domain/component/chat/vfs-turn/user-vfs-turn-constants.ts | AP+AT+DS |
| ChatMessage | value | domain/component/chat/message/chat-message.ts | AP+DS drv:tokenizer-driver-node |
| ChatMessageKey | type | domain/component/chat/i18n/keys.ts | DS |
| ChatServiceFactory | value | bootstrap/chat/chat-service-factory.ts | AP+DM |
| ChatServicesSessionDeps | type | bootstrap/chat/chat-service-factory.ts | DM |
| VfsToolFilePath | value | domain/component/tool/vfs-tool-file-path.ts | AP+DS |
| SkillToolRefResolver | value | domain/component/chat/skill-tool-ref.ts | AP+DS |
| SkillToolRef | type | domain/model/chat/content-block.ts | AP |
| UserVfsTurnService | type | service/chat/port/user-vfs-turn.port.ts | AP+DM |
| UserVfsTurnOp | type | service/chat/port/user-vfs-turn.port.ts | AP+AT+DM |
| SessionService | type | service/chat/port/chat.port.ts | AP+DM |
| MessageService | type | service/chat/port/chat.port.ts | AP+DM |
| ProjectService | type | service/chat/port/project.port.ts | AP+DM |
| UsageStatsService | type | service/chat/port/usage-stats.port.ts | AP+DM |
| UsageStatsRange | type | service/chat/port/usage-stats.port.ts | AP |
| UsageStatsFilter | type | service/chat/port/usage-stats.port.ts | AP+DM |
| UsageStatsSummary | type | service/chat/port/usage-stats.port.ts | AP |
| UsageStatsBucket | type | service/chat/port/usage-stats.port.ts | AP+DM |
| UsageStatsModelRow | type | service/chat/port/usage-stats.port.ts | AP |
| UsageStatsRequestRow | type | service/chat/port/usage-stats.port.ts | AP |
| SessionUsageDetail | type | service/chat/port/usage-stats.port.ts | AP+AT |
| MessageTranscriptEffectsService | type | service/chat/port/message-transcript-effects.port.ts | AP+DM |
| ToolSummary | value | domain/component/chat/presentation/tool-summary.ts | AP+DS |
| AttachmentChip | value | domain/component/chat/presentation/attachment-chip.ts | AP+AT+DS |
| RollbackConfirmView | value | domain/component/chat/presentation/rollback-confirm.ts | AP+AT+DS |
| RollbackMode | type | domain/component/chat/presentation/rollback-confirm.ts | DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `ProjectAgentConfig`（type）← domain/model/chat/project-agent-config.ts
- `ProjectAgentConfigPatch`（type）← domain/model/chat/project-agent-config.ts
- `ProjectAgentMode`（type）← domain/model/chat/project-agent-config.ts
- `ChatSessionCopyStatus`（type）← domain/model/chat/session.ts
- `SessionAgentConfig`（type）← domain/model/chat/session-agent-config.ts
- `SessionAgentConfigPatch`（type）← domain/model/chat/session-agent-config.ts
- `sessionAgentConfigSchema`（value）← domain/model/chat/session-agent-config.schema.ts
- `messageAttachmentSchema`（value）← domain/model/chat/message-attachment.schema.ts
- `messageAttachmentsSchema`（value）← domain/model/chat/message-attachment.schema.ts
- `MessageAttachmentAction`（type）← domain/model/chat/message-attachment.schema.ts
- `AnnotateDraftSchema`（value）← domain/model/chat/annotate-draft.schema.ts
- `ComposerDraft`（type）← domain/model/chat/composer-draft.schema.ts
- `UserMessageFormatter`（value）← domain/component/chat/prompt/user-message-formatter.ts
- `attachmentPath`（value）← domain/component/chat/message/attachment-path.ts
- `promptPathSeen`（value）← domain/component/chat/attachment/prompt-path-seen.ts
- `TextBlock`（type）← domain/model/chat/content-block.ts
- `ImageBlock`（type）← domain/model/chat/content-block.ts
- `ImageSource`（type）← domain/model/chat/content-block.ts
- `ThinkingBlock`（type）← domain/model/chat/content-block.ts
- `RedactedThinkingBlock`（type）← domain/model/chat/content-block.ts
- `MessageContentParse`（value）← domain/component/chat/content/parse-message-content.ts
- `MessageCliFormat`（value）← domain/component/chat/content/format-message-cli.ts
- `ChatMessageDescriptor`（type）← domain/component/chat/i18n/keys.ts
- `UserVfsTurnToolSpec`（type）← service/chat/port/user-vfs-turn.port.ts
- `UserVfsTurnExecuteResult`（type）← service/chat/port/user-vfs-turn.port.ts
- `UsageStatsRequestPage`（type）← service/chat/port/usage-stats.port.ts
- `UsageStatsRequestPageQuery`（type）← service/chat/port/usage-stats.port.ts
- `SessionUsageLastRequest`（type）← service/chat/port/usage-stats.port.ts
- `SetMessageFloorResult`（type）← service/chat/port/message-transcript-effects.port.ts
- `StatusChipLabelOptions`（type）← domain/component/chat/presentation/attachment-chip.ts
- `AttachmentChipDescriptor`（type）← domain/component/chat/presentation/attachment-chip.ts
- `CHIP_TEMPLATE_KEY`（value）← domain/component/chat/presentation/chip-keys.ts
- `CHIP_BARE_KEY`（value）← domain/component/chat/presentation/chip-keys.ts
- `RollbackConfirmKind`（type）← domain/component/chat/presentation/rollback-confirm.ts
- `RollbackConfirmDescriptor`（type）← domain/component/chat/presentation/rollback-confirm.ts

#### @novel-master/core/compaction（src/public/compaction.ts） —— 导出 10，对外保留 7，不再导出 3

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| CompactionConditions | type | domain/model/compaction-conditions/compaction-conditions.ts | AP |
| DEFAULT_HIDE_START_DEPTH | value | domain/model/compaction-conditions/compaction-conditions.ts | AP |
| CompactionConditionsStore | type | domain/repo/compaction-conditions/port/compaction-conditions-store.port.ts | AP+AT+DM |
| CompactionFactory | value | bootstrap/compaction-conditions/compaction-factory.ts | AP+DM |
| CompactionConditionEvaluator | value | bootstrap/compaction-conditions/compaction-factory.ts | AP+DM |
| Compaction | value | service/compaction-conditions/impl/run-compaction.service.ts | AP+DM |
| RunCompactionDeps | value | service/compaction-conditions/impl/run-compaction.service.ts | DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `DepthSlice`（value）← domain/component/depth/depth-slice.ts
- `HideMessageRange`（value）← domain/manager/depth/resolve-hide-message-range.manager.ts
- `compactionConditionsSchema`（value）← domain/model/compaction-conditions/compaction-conditions.schema.ts

#### @novel-master/core/errors（src/public/errors.ts） —— 导出 14，对外保留 8，不再导出 6

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| Result | value | errors/either.ts | AP+AT+DM+DS+DT drv:cloud-sync-driver-s3 |
| Outcome | value | errors/outcome.ts | AP+DM |
| Interrupt | value | errors/outcome.ts | AP+DM |
| AppError | value | errors/app-error.ts | AP+AT+DM+DS+DT drv:cloud-sync-driver-s3 |
| AppErrorOps | value | errors/app-error.ts | AP+AT+DM drv:cloud-sync-driver-s3 |
| ErrorGuards | value | errors/guards.ts | AP+DM |
| ErrorCodes | value | errors/error-codes.ts | AP+AT |
| ErrorKey | value | errors/error-codes.ts | DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `Ok`（value）← errors/either.ts
- `Err`（value）← errors/either.ts
- `ResultWire`（value）← errors/either.ts
- `AbortReason`（value）← errors/outcome.ts
- `ErrorDomain`（type）← errors/domain.ts
- `ErrorNumber`（value）← errors/error-codes.ts

#### @novel-master/core/events（src/public/events.ts） —— 导出 22，对外保留 21，不再导出 1

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SimpleEventBus | value | common/events.ts | AP+AT+DM+DT |
| EventSubscription | type | common/events.ts | AP |
| EVENT_AGENT_RUN_STARTED | value | domain/model/events/event-types.ts | AP+AT+DM+DS+DT |
| EVENT_AGENT_RUN_FINISHED | value | domain/model/events/event-types.ts | AP+AT+DM+DS+DT |
| EVENT_AGENT_RUN_FAILED | value | domain/model/events/event-types.ts | AP+AT+DM+DS+DT |
| EVENT_AGENT_STREAM_TEXT_DELTA | value | domain/model/events/event-types.ts | AP+AT+DM+DS+DT |
| EVENT_AGENT_STREAM_THINKING_DELTA | value | domain/model/events/event-types.ts | AP+AT+DM+DS |
| EVENT_AGENT_STREAM_TOOL_USE | value | domain/model/events/event-types.ts | AP+AT+DM+DS |
| EVENT_AGENT_STREAM_USAGE | value | domain/model/events/event-types.ts | AP+AT+DM+DS+DT |
| EVENT_AGENT_STEP_COMMITTED | value | domain/model/events/event-types.ts | AP+AT+DM+DS |
| EVENT_SUBAGENT_CHILD_SESSION_CREATED | value | domain/model/events/event-types.ts | AP+AT |
| AgentRunStartedPayload | type | domain/model/events/event-types.ts | AP+DM+DS |
| AgentRunFinishedPayload | type | domain/model/events/event-types.ts | AP+DM+DS |
| AgentRunFailedPayload | type | domain/model/events/event-types.ts | AP+DM+DS |
| AgentStreamTextDeltaPayload | type | domain/model/events/event-types.ts | AP+DS |
| AgentStreamThinkingDeltaPayload | type | domain/model/events/event-types.ts | AP+DS |
| AgentStreamToolUsePayload | type | domain/model/events/event-types.ts | AP+DS |
| AgentStreamUsagePayload | type | domain/model/events/event-types.ts | AP+DS |
| AgentStepCommittedPayload | type | domain/model/events/event-types.ts | AP+DS |
| AgentStepCommittedPhase | type | domain/model/events/event-types.ts | AP |
| SubagentChildSessionCreatedPayload | type | domain/model/events/event-types.ts | AP |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `EventBus`（type）← common/events.ts

#### @novel-master/core/feature-flags（src/public/feature-flags.ts） —— 导出 2，对外保留 1，不再导出 1

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| userVfsUnifiedToolTurnFlag | value | infra/config/user-vfs-unified-tool-turn.ts | AP+DM+DT |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `DEFAULT_USER_VFS_UNIFIED_TOOL_TURN`（value）← infra/config/user-vfs-unified-tool-turn.ts

#### @novel-master/core/format（src/public/format.ts） —— 导出 8，对外保留 8，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| StreamMetricsLine | value | domain/component/format/format-stream-metrics-line.ts | AP+DS |
| StreamMetricsLineInput | type | domain/component/format/format-stream-metrics-line.ts | DS |
| StreamMetricsLineParts | type | domain/component/format/format-stream-metrics-line.ts | DS |
| SLIDING_TOKEN_RATE_WINDOW_MS | value | domain/component/common/sliding-token-rate.ts | DS |
| SlidingTokenRate | value | domain/component/common/sliding-token-rate.ts | AP+DS |
| TokenRateSampler | value | domain/component/common/sliding-token-rate.ts | AP+DS |
| StreamFinalRate | value | domain/component/format/stream-final-rate.ts | AP+AT |
| StreamTokenAnchor | value | domain/component/format/stream-token-anchor.ts | AP+DS |

#### @novel-master/core/kkv（src/public/kkv.ts） —— 导出 2，对外保留 2，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| createKkvService | value | bootstrap/kkv/create-kkv-service.ts | AP+DM |
| KkvService | type | domain/model/kkv/kkv.ts | AP+AT+DM |

#### @novel-master/core/llm-protocol（src/public/llm-protocol.ts） —— 导出 11，对外保留 5，不再导出 6

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| LlmProtocolKind | type | domain/model/llm/llm-protocol-types.ts | AP+DS |
| Registry | value | domain/repo/llm/registry.ts | AP+DM |
| DebugFetch | value | infra/llm-protocol/logic/debug-fetch.ts | AP+DM |
| LlmSseTransport | value | infra/llm-protocol/logic/llm-sse-transport.ts | AP |
| RequestAbort | value | infra/llm-protocol/logic/request-abort.ts | AP+AT+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `LlmToolDefinition`（type）← domain/model/llm/llm-protocol-types.ts
- `LlmStreamEvent`（type）← domain/model/llm/llm-protocol-types.ts
- `LlmTokenUsage`（type）← domain/model/llm/llm-protocol-types.ts
- `LlmChatResult`（type）← domain/model/llm/llm-protocol-types.ts
- `ToolDefinitions`（value）← domain/repo/llm/tool-definitions.ts
- `SseTransport`（value）← infra/llm-protocol/logic/llm-sse-transport.ts

#### @novel-master/core/log —— 导出 10，对外保留 5，不再导出 5

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| LogFactory | value |  | AP+AT+DM+DT |
| LogFilePolicy | value |  | AP+DM |
| LogFileEntry | type |  | DM |
| LogLevel | type |  | AP+DM |
| LogRecord | type |  | AP+AT+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `Logger`（type）← 
- `LogSanitize`（value）← 
- `LogFilePlan`（type）← 
- `LogDetail`（type）← 
- `LogSink`（type）← 

#### @novel-master/core/mcp（src/public/mcp.ts） —— 导出 30，对外保留 23，不再导出 7

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| McpConnectionManager | type | domain/repo/mcp/port/mcp-connection.port.ts | AP+DM |
| McpOAuth | type | domain/repo/mcp/port/mcp-connection.port.ts | AP+DM |
| McpToolSnapshot | type | domain/model/mcp/mcp-tool-snapshot.ts | AP+AT+DT |
| McpServerStatus | type | domain/model/mcp/mcp-tool-snapshot.ts | AP+AT+DM+DS+DT |
| McpServerConfig | type | domain/model/mcp/mcp-server-config.ts | AP+AT+DM+DS+DT |
| McpTransportType | type | domain/model/mcp/mcp-server-config.ts | DS |
| McpAuthType | type | domain/model/mcp/mcp-server-config.ts | DS |
| McpAuthConfig | type | domain/model/mcp/mcp-server-config.ts | AP+DM |
| McpTransportConfig | type | domain/model/mcp/mcp-server-config.ts | DM |
| McpServerConfigOps | value | domain/model/mcp/mcp-server-config.ts | AP+DM |
| MCP_DEFAULT_TIMEOUT_MS | value | domain/model/mcp/mcp-server-config.ts | AP+DM |
| MCP_MIN_TIMEOUT_MS | value | domain/model/mcp/mcp-server-config.ts | AP+DM |
| McpServerRename | value | domain/manager/mcp/rename-mcp-server.manager.ts | AP+DM |
| McpConnectionManagerFactory | value | domain/manager/mcp/create-mcp-connection-manager.manager.ts | AP+AT+DM |
| McpConnectionManagerDeps | value | domain/manager/mcp/create-mcp-connection-manager.manager.ts | AP+AT |
| McpHttpRequest | type | infra/mcp/ports/mcp-transport.port.ts | AP |
| McpHttpResponse | type | infra/mcp/ports/mcp-transport.port.ts | AP |
| McpRequestFn | type | infra/mcp/ports/mcp-transport.port.ts | AP+AT+DM |
| McpConfigStoreFactory | value | domain/repo/mcp/impl/mcp-config-store.repository.ts | AP+AT+DM |
| McpSecretRefs | value | domain/repo/mcp/port/mcp-config-store.port.ts | AP+AT+DM |
| McpConfigStore | value | domain/repo/mcp/port/mcp-config-store.port.ts | DM |
| McpDisabledTools | value | domain/repo/mcp/port/mcp-config-store.port.ts | DM |
| McpOAuthFactory | value | domain/repo/mcp/mcp-oauth-provider.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `McpServerState`（type）← domain/model/mcp/mcp-tool-snapshot.ts
- `McpFailure`（type）← domain/model/mcp/mcp-failure.ts
- `McpFailureKind`（type）← domain/model/mcp/mcp-failure.ts
- `McpFailureAction`（type）← domain/model/mcp/mcp-failure.ts
- `McpConfigParser`（value）← domain/component/mcp/parse-mcp-server-config.ts
- `McpRenameOutcome`（value）← domain/repo/mcp/port/mcp-config-store.port.ts
- `McpToolSlug`（value）← domain/component/mcp/slugify-mcp-tool-name.ts

#### @novel-master/core/message-checkpoint（src/public/message-checkpoint.ts） —— 导出 5，对外保留 4，不再导出 1

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| RollbackErrorGuards | value | domain/component/message-checkpoint/rollback-error-guards.ts | AP |
| MessageCheckpointFactory | value | bootstrap/message-checkpoint/message-checkpoint-factory.ts | AP+DM |
| MessageCheckpointService | type | service/message-checkpoint/port/message-checkpoint.port.ts | AP+DM |
| RollbackOptions | type | service/message-checkpoint/port/message-rollback.port.ts | AP |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `MessageRollbackService`（type）← service/message-checkpoint/port/message-rollback.port.ts

#### @novel-master/core/nmtp（src/public/nmtp.ts） —— 导出 7，对外保留 4，不再导出 3

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| TokenizerFamilyRegistry | value | domain/manager/tokenizer/family-registry.manager.ts | AP+AT+DM drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenCounterFactory | type | domain/repo/tokenizer/port/tokenizer-family-registry.port.ts | drv:tokenizer-driver-node |
| TokenCounterFactoryDeps | type | domain/repo/tokenizer/port/tokenizer-family-registry.port.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenChunkCachePort | type | domain/repo/tokenizer/port/token-chunk-cache.port.ts | drv:tokenizer-driver-node |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `TokenCounter`（type）← domain/repo/tokenizer/port/token-counter.port.ts
- `TokenCountReading`（type）← domain/repo/tokenizer/port/token-counter.port.ts
- `TokenCounterModelContext`（type）← domain/repo/tokenizer/port/tokenizer-family-registry.port.ts

#### @novel-master/core/preferences（src/public/preferences.ts） —— 导出 3，对外保留 3，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| PREF_KEY_VFS_VERSION_RETENTION_LIMIT | value | domain/model/persistent-preferences/preference-keys.ts | AP+AT+DM+DS+DT |
| VFS_VERSION_RETENTION_DEFAULT | value | domain/model/persistent-preferences/preference-keys.ts | AP+AT+DS+DT |
| VfsVersionRetention | value | domain/model/persistent-preferences/preference-keys.ts | AP+DM+DS |

#### @novel-master/core/prompt（src/public/prompt.ts） —— 导出 31，对外保留 21，不再导出 10

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| AgentPromptLayout | value | domain/model/prompt/agent-prompt-layout.ts | AP+DM+DS drv:tokenizer-driver-node |
| DEFAULT_SKILLS_INDEX_PREFIX | value | domain/model/prompt/agent-prompt-layout.ts | AP+DS |
| DEFAULT_WORKPLACE_ASSISTANT_TEXT | value | domain/model/prompt/agent-prompt-layout.ts | AP+AT+DS+DT |
| PersistPromptBlock | type | domain/model/prompt/agent-prompt-layout.ts | AP+DS |
| DynamicPromptBlock | type | domain/model/prompt/agent-prompt-layout.ts | AP+DS |
| PersistTextPromptBlock | type | domain/model/prompt/agent-prompt-layout.ts | AP+DS |
| MessageBodyText | value | domain/component/chat/content/message-body-text.ts | AP+DM |
| AgentPromptLayoutValidate | value | domain/model/prompt/validate-agent-prompt-layout.ts | AP+AT+DS+DT |
| ThinkingContext | value | domain/manager/prompt/apply-thinking-context-for-llm.manager.ts | AP+DM |
| PreviewThinkingContext | value | service/prompt/impl/resolve-preview-thinking-context.service.ts | AP+DM |
| ALLOWED_DYNAMIC_ROOT_MACROS | value | domain/model/prompt/validate-dynamic-macros.ts | AP+AT+DS |
| PromptBuilder | value | domain/manager/prompt/render-prompt.manager.ts | AP+DM |
| PromptPreviewTurn | type | domain/manager/prompt/render-prompt.manager.ts | AP+AT+DM |
| PromptTextCardData | type | domain/manager/prompt/render-prompt.manager.ts | AP+AT+DM |
| PromptToolGroupCardData | type | domain/manager/prompt/render-prompt.manager.ts | AP+AT+DM |
| PromptWorkplaceCardData | type | domain/manager/prompt/render-prompt.manager.ts | AP+AT+DM |
| PromptWorkplaceFileCardData | type | domain/manager/prompt/render-prompt.manager.ts | DM |
| PromptPreviewTurns | value | domain/component/prompt/prompt-preview-turns.ts | AP+DM |
| PromptRenderContext | type | domain/model/prompt/prompt-render-context.ts | AP+DM drv:tokenizer-driver-node |
| PromptSkillIndexEntry | type | domain/model/prompt/prompt-render-context.ts | AP+DM |
| PromptLlmInput | type | domain/model/prompt/prompt-render-context.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `WORKPLACE_TRUE_COMPAT_ASSISTANT_TEXT`（value）← domain/model/prompt/agent-prompt-layout.ts
- `AgentPromptLayoutNormalize`（value）← domain/model/prompt/normalize-agent-prompt-layout.ts
- `LlmExport`（value）← domain/manager/prompt/normalize-for-llm-export.manager.ts
- `LlmExportZones`（type）← domain/manager/prompt/normalize-for-llm-export.manager.ts
- `ThinkingContextOptions`（type）← domain/manager/prompt/apply-thinking-context-for-llm.manager.ts
- `ResolvePreviewThinkingContextInput`（type）← service/prompt/impl/resolve-preview-thinking-context.service.ts
- `DynamicMacros`（value）← domain/model/prompt/validate-dynamic-macros.ts
- `DynamicMacrosExpansion`（value）← domain/manager/prompt/expand-dynamic-macros.manager.ts
- `PromptAssemblyOptions`（type）← domain/manager/prompt/render-prompt.manager.ts
- `PromptTurnCardData`（type）← domain/manager/prompt/render-prompt.manager.ts

#### @novel-master/core/provider（src/public/provider.ts） —— 导出 43，对外保留 22，不再导出 21

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SavedModelUuid | value | domain/manager/provider/assert-saved-model-uuid.manager.ts | AP+DM+DS |
| SavedModelDisplayName | value | domain/model/provider/format-saved-model-display-name.ts | AP+DM |
| LlmProvider | type | domain/model/provider/provider.ts | AP |
| ModelSamplingParams | type | domain/model/provider/model-sampling-params.ts | AP+DS |
| ProtocolSamplingDefaults | value | domain/model/provider/protocol-sampling-defaults.ts | AP+DS |
| OPENAI_SAMPLING_DEFAULTS | value | domain/model/provider/protocol-sampling-defaults.ts | AP |
| ANTHROPIC_SAMPLING_DEFAULTS | value | domain/model/provider/protocol-sampling-defaults.ts | AP |
| GEMINI_SAMPLING_DEFAULTS | value | domain/model/provider/protocol-sampling-defaults.ts | AP |
| SavedModel | value | domain/model/provider/saved-model.ts | AP+DM |
| ThinkingLevel | type | domain/model/provider/saved-model-settings.ts | DS |
| SavedModelSettingsPatch | type | domain/model/provider/saved-model-settings.ts | AP |
| SavedModelSettings | value | domain/model/provider/saved-model-settings.ts | AP |
| THINKING_LEVEL_SELECT_OPTIONS | value | domain/model/provider/thinking-level-options.ts | AP+DS |
| TOKEN_COUNTER_MODE_SELECT_OPTIONS | value | domain/model/provider/token-counter-mode-options.ts | AP+DS |
| TokenCounterMode | value | service/provider/impl/resolve-token-counter-mode-for-model.service.ts | AP+DM |
| ProviderServiceFactory | value | bootstrap/provider/provider-service-factory.ts | AP+DM |
| ProviderServiceBundle | type | bootstrap/provider/provider-service-factory.ts | AP+DM |
| ProviderService | type | service/provider/port/provider.port.ts | AP+DM |
| ProviderListItem | type | service/provider/port/provider.port.ts | AP |
| EditProviderPatch | type | service/provider/port/provider.port.ts | AP |
| ProviderModelService | type | service/provider/port/provider-model.port.ts | AP+DM |
| ModelRequestService | type | service/provider/port/model-request.port.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `ApplicationModelId`（value）← domain/component/provider/application-model-id.ts
- `LlmProtocol`（value）← domain/manager/provider/infer-llm-protocol-from-model-id.manager.ts
- `ProviderModel`（value）← domain/model/provider/provider.ts
- `OpenAiSamplingParams`（type）← domain/model/provider/model-sampling-params.ts
- `AnthropicSamplingParams`（type）← domain/model/provider/model-sampling-params.ts
- `GeminiSamplingParams`（type）← domain/model/provider/model-sampling-params.ts
- `SavedModelSamplingSettings`（type）← domain/model/provider/saved-model-settings.ts
- `ModelThinkingParams`（type）← domain/model/provider/model-thinking-params.ts
- `AnthropicThinkingParams`（type）← domain/model/provider/model-thinking-params.ts
- `OpenAiThinkingParams`（type）← domain/model/provider/model-thinking-params.ts
- `GeminiThinkingParams`（type）← domain/model/provider/model-thinking-params.ts
- `GeminiThinkingConfig`（type）← domain/model/provider/model-thinking-params.ts
- `ThinkingWire`（value）← domain/model/provider/resolve-thinking-wire.ts
- `ThinkingLevelPresets`（value）← domain/model/provider/thinking-level-presets.ts
- `DefaultSavedModelSettings`（value）← domain/manager/provider/default-saved-model-settings.manager.ts
- `SavedModelSettingsJson`（value）← domain/model/provider/saved-model-settings-from-json.ts
- `ModelRetryPolicy`（type）← service/provider/port/model-retry-policy.port.ts
- `ModelRetryPolicyService`（type）← service/provider/port/model-retry-policy.port.ts
- `CreateProviderInput`（type）← service/provider/port/provider.port.ts
- `ModelRequestOptions`（type）← service/provider/port/model-request.port.ts
- `SerializationZodToJsonSchema`（value）← common/serialization/zod-to-json-schema.ts

#### @novel-master/core/session-fs（src/public/session-fs.ts） —— 导出 2，对外保留 2，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SessionFsServiceFactory | value | bootstrap/session-fs/create-session-fs-service.ts | AP+DM |
| SessionFsService | type | service/session-fs/port/session-fs.port.ts | AP+DM |

#### @novel-master/core/session-kkv（src/public/session-kkv.ts） —— 导出 12，对外保留 4，不再导出 8

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SessionKkvServiceFactory | value | bootstrap/session-kkv/create-session-kkv-service.ts | AP+DM |
| SessionKkvService | type | domain/model/session-kkv/session-kkv.ts | AP+DM |
| SESSION_KKV_DOMAIN_STREAM_METRICS | value | domain/model/session-kkv/session-kkv-domains.ts | AP+AT |
| STREAM_METRICS_FINAL_RATE_KEY | value | domain/model/session-kkv/session-kkv-domains.ts | AP+AT |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SESSION_KKV_DOMAIN_FILE_CACHE`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `SESSION_KKV_DOMAIN_PROMPT_TOKENS`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `SESSION_KKV_DOMAIN_RULE_SNAPSHOT`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `SESSION_KKV_DOMAIN_USER_VFS_PENDING`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `SESSION_KKV_COMPOSER_STATUS_DOMAINS`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `PROMPT_TOKENS_LAST_USAGE_KEY`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `RULE_SNAPSHOT_CANON_KEY`（value）← domain/model/session-kkv/session-kkv-domains.ts
- `USER_VFS_PENDING_QUEUE_KEY`（value）← domain/model/session-kkv/session-kkv-domains.ts

#### @novel-master/core/session-run-state（src/public/session-run-state.ts） —— 导出 7，对外保留 5，不再导出 2

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| createSessionRunStateService | value | bootstrap/session-run-state/create-session-run-state-service.ts | AP |
| SessionRunStateSettleInput | type | service/session-run-state/port/session-run-state.port.ts | AP+AT |
| SessionRunState | type | domain/model/session-run-state/session-run-state.ts | AP+AT |
| SessionRunStatus | type | domain/model/session-run-state/session-run-state.ts | AP+AT |
| StreamTokenSource | type | domain/model/session-run-state/session-run-state.ts | AP+DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SessionRunStateService`（type）← service/session-run-state/port/session-run-state.port.ts
- `SessionRunStateTokenSource`（type）← domain/model/session-run-state/session-run-state.ts

#### @novel-master/core/settings（src/public/settings.ts） —— 导出 1，对外保留 1，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SettingsMessageKey | type | domain/component/settings/i18n/keys.ts | AP+DS |

#### @novel-master/core/skills（src/public/skills.ts） —— 导出 22，对外保留 15，不再导出 7

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SkillsServiceFactory | value | bootstrap/skills/create-skills-service.ts | AP+DM |
| SkillService | type | service/skills/port/skills.port.ts | AP+DM |
| SkillListScope | type | service/skills/port/skills.port.ts | DM |
| SkillListItem | type | service/skills/port/skills.port.ts | AP+AT+DM |
| SkillLocation | type | service/skills/port/skills.port.ts | DM |
| EffectiveSkill | type | domain/component/effective-skills/effective-skills.ts | AP+AT |
| SkillFrontMatterValues | value | domain/component/skills/with-skill-front-matter-values.ts | AP+DS |
| NewSkillDoc | value | domain/component/skills/build-new-skill-doc.ts | AP+DS |
| SkillZip | value | domain/component/skills/preview-skill-zip.ts | AP+DS |
| SkillZipPreview | type | domain/component/skills/preview-skill-zip.ts | AP+DS |
| SKILL_ENTRY_FILE | value | domain/component/skills/skill-paths.ts | AP |
| SkillDomain | type | domain/model/skills/skill.schema.ts | AP |
| BUILTIN_SKILL_NAMES | value | bootstrap/skills/seed-builtin-skills.ts | DS |
| SKILL_NAME_PATTERN | value | domain/model/skills/skill-name.ts | DS |
| SkillName | value | domain/model/skills/skill-name.ts | AP+DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SkillFileContent`（type）← service/skills/port/skills.port.ts
- `SkillMoveTarget`（type）← service/skills/port/skills.port.ts
- `EffectiveSkills`（value）← domain/component/effective-skills/effective-skills.ts
- `EffectiveSkillsInput`（type）← domain/component/effective-skills/effective-skills.ts
- `SkillFrontMatter`（value）← domain/component/skills/parse-skill-front-matter.ts
- `SkillSummary`（type）← domain/model/skills/skill.schema.ts
- `skillFrontMatterSchema`（value）← domain/model/skills/skill.schema.ts

#### @novel-master/core/sksp（src/public/sksp.ts） —— 导出 14，对外保留 8，不再导出 6

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SecretStore | type | domain/model/sksp/secret-store.ts | AP+AT+DM drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| SkspError | value | domain/model/sksp/sksp-error.ts | drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| SkspRegistry | value | domain/component/sksp/registry.ts | AP+DM drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| SkspFactory | value | domain/manager/sksp/sksp-factory.manager.ts | AP+DM |
| BaseSqliteSecretStore | value | domain/repo/sksp/base-sqlite-secret-store.ts | drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| SkspCryptoStrategy | type | domain/model/sksp/sksp-strategy.ts | drv:sksp-android+sksp-windows |
| SkspPlatform | value | domain/component/sksp/platform.ts | DM |
| PlatformSkspName | type | domain/component/sksp/platform.ts | DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SkspRefAssert`（value）← domain/model/sksp/sksp-error.ts
- `SkspErrorCode`（type）← domain/model/sksp/sksp-error.ts
- `SkspDriver`（type）← domain/component/sksp/registry.ts
- `EnvSecretStoreLike`（type）← domain/manager/sksp/sksp-factory.manager.ts
- `SkspRefToEnv`（value）← domain/component/sksp/ref-to-env.ts
- `SkspEnvOverride`（value）← domain/component/sksp/env-override.ts

#### @novel-master/core/sksp-node（src/public/sksp-node.ts） —— 导出 3，对外保留 2，不再导出 1

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SkspRowBinary | value | domain/component/sksp/row-binary.ts | drv:sksp-windows |
| SkspNodeFactory | value | domain/manager/sksp/sksp-node-factory.manager.ts | drv:sksp-linux+sksp-mac |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `AesGcm`（value）← domain/manager/sksp/aes-gcm.manager.ts

#### @novel-master/core/smart-sort-rule（src/public/smart-sort-rule.ts） —— 导出 22，对外保留 10，不再导出 12

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SmartSortRule | value | domain/model/smart-sort-rule/smart-sort-rule.ts | AP+AT |
| SmartSortCaptureKind | type | domain/model/smart-sort-rule/smart-sort-rule.ts | AP |
| SmartSortRuleCompiler | value | domain/component/smart-sort-rule/compile-smart-sort-rule.ts | AP |
| SmartSortPattern | value | domain/component/smart-sort-rule/match-smart-sort-pattern.ts | AP+DM |
| MatchSmartSortPatternResult | type | domain/component/smart-sort-rule/match-smart-sort-pattern.ts | AP |
| SmartSortHighlight | value | domain/component/smart-sort-rule/split-smart-sort-highlight-segments.ts | AP+DS |
| PatternInput | value | domain/component/smart-sort-rule/parse-pattern-input.ts | AP+DS |
| CompiledSmartSortRule | type | domain/component/workplace/smart-sort.ts | AP+AT |
| SmartSortRuleServiceFactory | value | bootstrap/smart-sort-rule/create-smart-sort-rule.service.ts | AP+DM |
| SmartSortRuleService | type | service/smart-sort-rule/port/smart-sort-rule.port.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SMART_SORT_CAPTURE_KINDS`（value）← domain/model/smart-sort-rule/smart-sort-rule.ts
- `CreateSmartSortRuleInput`（type）← domain/model/smart-sort-rule/smart-sort-rule.schema.ts
- `UpdateSmartSortRuleInput`（type）← domain/model/smart-sort-rule/smart-sort-rule.schema.ts
- `SmartSortRuleIo`（value）← domain/model/smart-sort-rule/smart-sort-rule-io.ts
- `SmartSortRuleBundleDocument`（type）← domain/model/smart-sort-rule/smart-sort-rule-io.ts
- `SmartSortPatternMatch`（type）← domain/component/smart-sort-rule/match-smart-sort-pattern.ts
- `SmartSortHighlightMatchInput`（type）← domain/component/smart-sort-rule/split-smart-sort-highlight-segments.ts
- `ParsedPatternInput`（type）← domain/component/smart-sort-rule/parse-pattern-input.ts
- `SmartSortRuleMoveTarget`（type）← service/smart-sort-rule/port/smart-sort-rule.port.ts
- `SmartSortRulePreviewDraft`（type）← service/smart-sort-rule/port/smart-sort-rule.port.ts
- `SmartSortRulePreviewLine`（type）← service/smart-sort-rule/port/smart-sort-rule.port.ts
- `SmartSortRulePreviewResult`（type）← service/smart-sort-rule/port/smart-sort-rule.port.ts

#### @novel-master/core/stored-config-validity —— 导出 7，对外保留 7，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| StoredConfigInvalidCode | type |  | AP |
| StoredConfigHealth | type |  | DM+DS |
| StoredConfigLabels | value |  | AP+DS |
| STORED_CONFIG_LABELS | value |  | AP+AT+DS |
| AGENT_LIST_LABELS | value |  | AP+AT+DS |
| AgentDefinitionWire | value |  | AP+DM |
| DefaultAgentDefinition | value |  | AP+AT+DS+DT |

#### @novel-master/core/tdbc —— 导出 16，对外保留 6，不再导出 10

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| TdbcConnection | type |  | drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| TdbcError | value |  | drv:tdbc-driver-better-sqlite3 |
| AsyncMutex | value |  | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| TdbcBindings | value |  | drv:tdbc-driver-better-sqlite3 |
| TdbcRegistry | value |  | drv:tdbc-conformance+tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| Row | type |  | drv:sksp-android+sksp-windows |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `TdbcDriver`（type）← 
- `TdbcErrorCode`（type）← 
- `TdbcOpen`（value）← 
- `ParsedTdbcUrl`（type）← 
- `TdbcTemplate`（value）← 
- `TdbcTransaction`（value）← 
- `BatchResult`（type）← 
- `ExecuteResult`（type）← 
- `OpenOptions`（type）← 
- `SqlValue`（type）← 

#### @novel-master/core/tokenizer（src/public/tokenizer.ts） —— 导出 41，对外保留 27，不再导出 14

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| TokenizerFamily | type | domain/model/tokenizer/tokenizer-family.ts | AP+AT drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenCounter | type | domain/repo/tokenizer/port/token-counter.port.ts | AP+AT drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenCountReading | type | domain/repo/tokenizer/port/token-counter.port.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenizerFamilyRegistry | type | domain/repo/tokenizer/port/tokenizer-family-registry.port.ts | AP+DM |
| TokenCountCancelledError | value | domain/repo/tokenizer/port/token-cancel.port.ts | AP+AT drv:tokenizer-driver-rn |
| TokenizerOverride | type | domain/model/tokenizer/tokenizer-override.ts | AP+AT+DS |
| HeuristicTokenCounter | value | domain/component/tokenizer/heuristic-token-counter.ts | AP+AT |
| CHARACTERS_PER_TOKEN_RATIO | value | domain/component/tokenizer/heuristic-token-counter.ts | AP+DS+DT drv:tokenizer-driver-node |
| TokenizerFamilyResolver | value | domain/component/tokenizer/resolve-tokenizer-family.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| TokenizerTextCount | value | infra/tokenizer/logic/count-text-with-tokenizer.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| IncrementalTokenCounter | value | infra/tokenizer/logic/incremental-token-counter.ts | AP+AT+DS |
| ContextWindow | value | domain/component/tokenizer/resolve-context-window.ts | drv:tokenizer-driver-node |
| PromptLlmInputCount | value | domain/manager/tokenizer/count-prompt-llm-input.manager.ts | AP+AT+DM drv:tokenizer-driver-node |
| CountPromptLlmInputParams | type | domain/repo/tokenizer/port/count-prompt-llm-input.port.ts | AP |
| sessionApiPromptTokenCache | value | domain/repo/tokenizer/session-api-prompt-token-cache.ts | DT |
| promptWholeCache | value | domain/repo/tokenizer/prompt-whole-cache.ts | AP+AT+DT drv:tokenizer-driver-node |
| tokenChunkCache | value | domain/repo/tokenizer/token-chunk-cache.ts | AP+AT drv:tokenizer-driver-node |
| TokenChunkCache | value | domain/repo/tokenizer/token-chunk-cache.ts | AP+AT drv:tokenizer-driver-node |
| ChunkSplitter | value | infra/tokenizer/logic/chunk-splitter.ts | AP+AT drv:tokenizer-driver-node |
| ChunkCount | value | domain/component/tokenizer/chunk-count.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| CurrentPromptTokens | value | service/tokenizer/prompt-usage.service.ts | AP+DM |
| serializePromptLlmInput | value | domain/manager/prompt/serialize-prompt-llm-input.manager.ts | AP+DM drv:tokenizer-driver-node |
| TokenCountTools | value | domain/component/tokenizer/serialize-tools-for-token-count.ts | drv:tokenizer-driver-node |
| ChatTokenMessage | value | domain/component/tokenizer/count-tokens.ts | drv:tokenizer-driver-node |
| OpenAiStyleMessageCount | value | domain/component/tokenizer/count-openai-style-message.ts | drv:tokenizer-driver-node+tokenizer-driver-rn |
| EncodingRegistry | value | infra/tokenizer/encoding-registry.ts | DS drv:tokenizer-driver-node+tokenizer-driver-rn |
| EncodingHandle | value | infra/tokenizer/encoding-registry.ts | DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `TokenCounterKind`（type）← domain/model/tokenizer/tokenizer-family.ts
- `ContextWindowSeed`（value）← domain/component/tokenizer/seed-context-window-tokens.ts
- `CONTEXT_WINDOW_RULES`（value）← domain/component/tokenizer/context-window-map.ts
- `DEFAULT_CONTEXT_WINDOW_TOKENS`（value）← domain/component/tokenizer/context-window-map.ts
- `PromptTokenCountResult`（type）← domain/repo/tokenizer/port/count-prompt-llm-input.port.ts
- `SessionApiPromptTokenEntry`（value）← domain/repo/tokenizer/session-api-prompt-token-store.ts
- `LastPromptUsage`（value）← service/tokenizer/last-prompt-usage.service.ts
- `PromptWholeCacheEntry`（value）← domain/repo/tokenizer/prompt-whole-cache.ts
- `ChunkCountStats`（value）← domain/component/tokenizer/chunk-count.ts
- `ResolvedPromptTokens`（value）← service/tokenizer/prompt-usage.service.ts
- `ResolveCurrentPromptTokensOptions`（value）← service/tokenizer/prompt-usage.service.ts
- `ChatTokenCount`（value）← domain/component/tokenizer/count-tokens.ts
- `ChatTokenEncoder`（value）← domain/component/tokenizer/count-tokens.ts
- `TokenCounterModePref`（value）← domain/model/tokenizer/read-token-counter-mode-pref.ts

#### @novel-master/core/vfs（src/public/vfs.ts） —— 导出 50，对外保留 28，不再导出 22

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| VfsListEntry | type | domain/model/vfs/vfs-list-entry.ts | AP+AT |
| DefaultVfsService | value | service/vfs/impl/vfs.service.ts | AP+DM |
| RevisionAwareVfsService | value | service/vfs/impl/revision-aware-vfs.service.ts | AP+DM |
| FileHistory | value | domain/manager/vfs/file-history.manager.ts | AP+DM |
| FileHistoryEntry | type | domain/manager/vfs/file-history.manager.ts | AP+AT |
| CHARACTER_CARD_MAX_INPUT_BYTES | value | domain/model/character-card/character-card-limits.ts | AP |
| UserVfsTurnOps | value | service/vfs/impl/build-user-vfs-turn-op.service.ts | AP+DM |
| VfsZipBuild | value | domain/component/zip/vfs-zip-build.ts | DT |
| VfsZipParse | value | domain/component/zip/vfs-zip-parse.ts | DT |
| VfsZipPath | value | domain/component/zip/vfs-zip-path.ts | AP+DM |
| VfsZipArchive | value | domain/component/zip/vfs-zip-archive.ts | AP+DM+DT |
| VfsIoService | type | domain/repo/vfs/port/vfs-io.port.ts | AP+AT+DM |
| VfsImportFormat | type | domain/repo/vfs/port/vfs-io.port.ts | AP |
| VfsImportOutcome | type | domain/repo/vfs/port/vfs-io.port.ts | AP |
| VfsExportRequest | type | domain/repo/vfs/port/vfs-io.port.ts | AP |
| BatchIngestRawEntry | type | domain/repo/vfs/port/vfs-io.port.ts | DM |
| BatchApplyReport | type | domain/repo/vfs/port/vfs-io.port.ts | DM |
| BatchExportSkip | type | domain/repo/vfs/port/vfs-io.port.ts | DM |
| BatchIngestWriter | type | domain/repo/vfs/port/vfs-io.port.ts | DM |
| VfsService | type | domain/model/vfs/vfs-service.ts | AP+AT+DM |
| SqliteVfsEntryRepository | value | domain/repo/vfs/impl/sqlite-vfs-entry.repository.ts | AP+DM |
| DefaultVfsIoService | value | service/vfs/impl/vfs-io.service.ts | AP+DM |
| VfsRoots | value | domain/component/vfs/vfs-roots.ts | AP+DM |
| VfsEntryOps | value | domain/component/vfs/vfs-entry-ops.ts | AP+DM |
| VfsMove | value | domain/component/vfs/vfs-move.ts | AP+AT+DM |
| UserVfsSaveBaseline | value | domain/manager/vfs/read-user-vfs-save-baseline.manager.ts | AP+DM |
| VfsErrorForUser | value | domain/component/vfs/format-vfs-error-for-user.ts | AP+DS |
| EntryNameValidator | value | domain/component/vfs/validate-entry-name.ts | AP+DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `VfsEntry`（type）← domain/model/vfs/vfs-entry.ts
- `VfsEntryKind`（type）← domain/model/vfs/vfs-entry.ts
- `VfsImportRequest`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `VfsExportZipOfPathsRequest`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `BatchIngestPlanEntry`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `BatchIngestPlan`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `BatchConflict`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `BatchApplyOptions`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `BatchExportPlan`（type）← domain/repo/vfs/port/vfs-io.port.ts
- `VfsBatchPath`（value）← domain/component/vfs/vfs-batch-path.ts
- `VfsReadResult`（type）← domain/model/vfs/vfs-service.ts
- `VfsGrepMatch`（type）← domain/model/vfs/vfs-service.ts
- `VfsContentSize`（type）← domain/model/vfs/vfs-service.ts
- `SqliteVfsRevisionRepository`（value）← domain/repo/vfs/impl/sqlite-vfs-revision.repository.ts
- `VfsRevisionRepository`（type）← domain/repo/vfs/port/vfs-revision.port.ts
- `VfsCopy`（value）← domain/component/vfs/vfs-copy.ts
- `CopyVfsPathOptions`（type）← domain/component/vfs/vfs-copy.ts
- `VfsTreeCopy`（value）← domain/manager/vfs/vfs-tree-copy.manager.ts
- `UserVfsSaveMapping`（value）← domain/component/vfs/user-vfs-save-mapping.ts
- `UserVfsActionXml`（value）← domain/component/vfs/user-vfs-action-xml.ts
- `ActionXmlToolUses`（value）← domain/component/vfs/action-xml-to-tool-uses.ts
- `DerivedToolUseInput`（type）← domain/component/vfs/action-xml-to-tool-uses.ts

#### @novel-master/core/workplace（src/public/workplace.ts） —— 导出 35，对外保留 16，不再导出 19

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| InclusionMode | type | domain/model/workplace/workplace-types.ts | AP |
| SortField | type | domain/model/workplace/workplace-types.ts | AP |
| SortOrder | type | domain/model/workplace/workplace-types.ts | AP |
| FillPolicy | type | domain/model/workplace/workplace-types.ts | AP |
| WorkplaceListRow | type | domain/model/workplace/workplace-types.ts | AP+AT |
| WorkplaceDirEntry | type | domain/model/workplace/workplace-types.ts | AP+AT |
| WorkplaceDirRule | type | domain/model/workplace/workplace-types.ts | AP+AT |
| SetDirRuleInput | type | domain/model/workplace/workplace-types.ts | AP |
| WorkplaceEval | value | domain/component/workplace/workplace-eval.ts | AP |
| DEFAULT_WORKPLACE_DIR_RULE | value | domain/model/workplace/default-dir-rule.ts | AP+AT+DS |
| WorkplaceLabels | value | domain/component/workplace/workplace-labels.ts | AP+DS |
| WorkplaceServiceFactory | value | bootstrap/workplace/create-workplace-service.ts | AP+DM |
| WorkplaceService | type | domain/model/workplace/workplace.ts | AP+DM+DT |
| WorkplaceDisplayAssembler | value | domain/manager/workplace/assemble-workplace-display.manager.ts | AP+DM |
| RuleSnapshot | value | domain/manager/workplace/refresh-rule-snapshot.manager.ts | AP+DM |
| RuleSnapshotCodec | value | domain/component/rule-snapshot-codec/rule-snapshot-codec.ts | DT |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `RuleState`（type）← domain/model/workplace/workplace-types.ts
- `DisplayState`（type）← domain/model/workplace/workplace-types.ts
- `WorkplaceRuleRow`（type）← domain/model/workplace/workplace-types.ts
- `SetFileRuleInput`（type）← domain/model/workplace/workplace-types.ts
- `WorkplaceRuleContext`（type）← domain/model/workplace/workplace-rule-view.ts
- `WorkplaceRuleView`（type）← domain/model/workplace/workplace-rule-view.ts
- `WorkplaceRuleEngine`（value）← domain/manager/workplace/workplace-rule-engine.manager.ts
- `WorkplaceDisplay`（value）← domain/component/workplace/workplace-display.ts
- `WorkplaceFileTree`（value）← domain/component/workplace/workplace-file-tree.ts
- `FrontMatter`（value）← domain/component/workplace/front-matter.ts
- `WorkplaceMaterialized`（type）← domain/model/workplace/workplace.ts
- `WorkplaceLiveView`（type）← domain/model/workplace/workplace.ts
- `WorkplacePersistBlock`（type）← domain/model/workplace/workplace.ts
- `AssembleWorkplaceDisplayDeps`（value）← domain/manager/workplace/assemble-workplace-display.manager.ts
- `AssembleWorkplaceDisplayResult`（value）← domain/manager/workplace/assemble-workplace-display.manager.ts
- `AssembleWorkplaceDisplayOptions`（value）← domain/manager/workplace/assemble-workplace-display.manager.ts
- `RefreshRuleSnapshotDeps`（value）← domain/manager/workplace/refresh-rule-snapshot.manager.ts
- `RuleSnapshotEntry`（value）← domain/component/rule-snapshot-codec/rule-snapshot-codec.ts
- `WorkplacePaths`（value）← domain/component/workplace/diff-workplace-paths.ts

#### 根出口（src/index.ts） —— 导出 117，对外保留 42，不再导出 75

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SqlTemplateParser | value | infra/sql-template/index.ts | drv:tdbc-conformance |
| TdbcError | value | infra/tdbc/index.ts | AP+AT drv:tdbc-conformance+tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| TdbcOpen | value | infra/tdbc/index.ts | AP+DM+DT drv:sksp-android+sksp-linux+sksp-mac+sksp-windows+tdbc-conformance+tdbc-driver-better-sqlite3 |
| TdbcRegistry | value | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| TdbcConnection | type | infra/tdbc/index.ts | AP+DM drv:tdbc-conformance+tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| TdbcDriver | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| SqlValue | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| Row | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| ExecuteResult | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| BatchResult | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| OpenOptions | type | infra/tdbc/index.ts | drv:tdbc-driver-better-sqlite3+tdbc-driver-op-sqlite |
| NovelMasterBootstrap | value | bootstrap/novel-master-bootstrap.ts | AP+DM drv:sksp-android+sksp-linux+sksp-mac+sksp-windows |
| ZlibAccelerator | value | domain/component/common/zlib-accelerator.ts | DM |
| Maintenance | value | domain/manager/maintenance/index.ts | AP |
| ProviderTableSnapshot | type | domain/repo/provider/provider-tables.ts | DM |
| ProviderTableSnapshotIo | value | domain/repo/provider/provider-table-snapshot.ts | AP+DM |
| DatabaseBackupExport | value | domain/manager/provider/export-database-backup.manager.ts | AP+DM |
| SqliteBackupHeader | value | infra/db-backup/index.ts | AP+DM |
| DbMaintenance | value | domain/manager/maintenance/db-maintenance.manager.ts | AP+DM |
| CloudSyncCoordinator | value | infra/cloud-sync/index.ts | AP+AT+DM |
| CloudSyncStatusParser | value | infra/cloud-sync/index.ts | AP+DM |
| CloudSyncPaths | value | infra/cloud-sync/index.ts | AP+DM+DT |
| ObjectStorageHeadResult | type | infra/cloud-sync/index.ts | drv:cloud-sync-driver-s3 |
| ObjectStoragePort | type | infra/cloud-sync/index.ts | AP+DM+DT drv:cloud-sync-driver-s3 |
| CloudSyncConfigInput | type | infra/cloud-sync/index.ts | AP+AT+DM |
| PersistentStateFactory | value | bootstrap/persistent-state/create-persistent-state.ts | AP+DM |
| PersistentState | type | domain/repo/persistent-state/port/persistent-state.port.ts | AP+DM |
| createPersistentPreferences | value | bootstrap/persistent-preferences/create-persistent-preferences.ts | AP+DM |
| PersistentPreferences | type | service/persistent-preferences/port/persistent-preferences.port.ts | AP+AT+DM |
| ToolRegistry | value | domain/component/tool/tool-registry.ts | AP+DM |
| ToolResultBlock | value | domain/manager/tool/build-tool-result-block.manager.ts | AP+DS |
| BuiltinTools | value | domain/manager/tool/register-builtin-tools.manager.ts | AP+DM |
| SearchEngineTemplate | type | domain/component/tool/search/types.ts | AP+DS |
| CustomEngineDef | type | domain/component/tool/search/types.ts | DS |
| SearchEngine | value | domain/component/tool/search/types.ts | AP+DS |
| SearchConfigPublic | type | domain/manager/tool/search/search-config.manager.ts | AP+AT |
| SearchConfigStore | type | domain/manager/tool/search/search-config.manager.ts | AP+DM |
| SearchConfig | value | domain/manager/tool/search/search-config.manager.ts | AP+DM |
| PRESET_ENGINE_TEMPLATES | value | domain/component/tool/search/preset-templates.ts | AP+DS |
| CurlImport | value | domain/component/tool/search/curl-import.ts | DS |
| SerializationParseText | value | common/serialization/parse-text.ts | AP+DM |
| SerializationStringifyText | value | common/serialization/stringify-text.ts | AP+DM |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `SqlTemplateError`（value）← infra/sql-template/index.ts
- `SqlTemplateExpression`（value）← infra/sql-template/index.ts
- `EvaluateTestOptions`（type）← infra/sql-template/index.ts
- `SqlParseResult`（type）← infra/sql-template/index.ts
- `ParseOptions`（type）← infra/sql-template/index.ts
- `SqlTemplateErrorCode`（type）← infra/sql-template/index.ts
- `AstNode`（type）← infra/sql-template/index.ts
- `TdbcBindings`（value）← infra/tdbc/index.ts
- `TdbcTemplate`（value）← infra/tdbc/index.ts
- `TdbcErrorCode`（type）← infra/tdbc/index.ts
- `ParsedTdbcUrl`（type）← infra/tdbc/index.ts
- `ZlibCodecAccelerator`（type）← domain/component/common/zlib-accelerator.ts
- `MaintenanceProgress`（type）← domain/manager/maintenance/index.ts
- `MaintenanceRunContext`（type）← domain/manager/maintenance/index.ts
- `MaintenanceTask`（type）← domain/manager/maintenance/index.ts
- `MaintenanceTaskId`（type）← domain/manager/maintenance/index.ts
- `DB_BACKUP_PROVIDER_TABLES`（value）← domain/repo/provider/provider-tables.ts
- `ProviderBackupTableName`（type）← domain/repo/provider/provider-tables.ts
- `DatabaseMaintenanceResult`（type）← infra/db-maintenance/index.ts
- `DbMaintenanceService`（type）← infra/db-maintenance/index.ts
- `StorageStats`（type）← infra/db-maintenance/index.ts
- `DefaultPushAgentMutex`（value）← infra/cloud-sync/index.ts
- `EMPTY_CLOUD_SYNC_STATUS`（value）← infra/cloud-sync/index.ts
- `CloudSyncLease`（value）← infra/cloud-sync/index.ts
- `DEFAULT_LEASE_SECONDS`（value）← infra/cloud-sync/index.ts
- `DbSyncPort`（type）← infra/cloud-sync/index.ts
- `CloudSyncLock`（type）← infra/cloud-sync/index.ts
- `CloudSyncStatus`（type）← infra/cloud-sync/index.ts
- `CloudSyncCoordinatorDeps`（type）← infra/cloud-sync/index.ts
- `PullOptions`（type）← infra/cloud-sync/index.ts
- `PullResult`（type）← infra/cloud-sync/index.ts
- `PushOptions`（type）← infra/cloud-sync/index.ts
- `PushResult`（type）← infra/cloud-sync/index.ts
- `PREFERENCES_MODULE`（value）← domain/model/persistent-preferences/preference-keys.ts
- `PREF_KEY_CHAT_LLM_STREAM`（value）← domain/model/persistent-preferences/preference-keys.ts
- `PREF_KEY_CHAT_SUBAGENT_STREAM`（value）← domain/model/persistent-preferences/preference-keys.ts
- `PREF_KEY_CHAT_THINKING_CONTEXT`（value）← domain/model/persistent-preferences/preference-keys.ts
- `PREF_KEY_VFS_USER_VFS_UNIFIED_TOOL_TURN`（value）← domain/model/persistent-preferences/preference-keys.ts
- `WORKSPACE_STATE_MODULE`（value）← domain/model/kkv/workspace-state-keys.ts
- `KEY_CURRENT_PROJECT_ID`（value）← domain/model/kkv/workspace-state-keys.ts
- `KEY_CURRENT_SESSION_ID`（value）← domain/model/kkv/workspace-state-keys.ts
- `KEY_CURRENT_PROVIDER_ID`（value）← domain/model/kkv/workspace-state-keys.ts
- `KEY_CURRENT_MODEL_ID`（value）← domain/model/kkv/workspace-state-keys.ts
- `KEY_CURRENT_AGENT_ID`（value）← domain/model/kkv/workspace-state-keys.ts
- `Tool`（type）← domain/model/tool/tool.ts
- `ExternalTool`（type）← domain/model/tool/tool.ts
- `RegisteredTool`（type）← domain/model/tool/tool.ts
- `ToolRunner`（value）← domain/manager/tool/tool-runner.manager.ts
- `ToolCall`（type）← domain/manager/tool/tool-runner.manager.ts
- `ParallelToolOutcome`（type）← domain/manager/tool/tool-runner.manager.ts
- `BuildToolResultBlockMeta`（type）← domain/manager/tool/build-tool-result-block.manager.ts
- `FileTools`（value）← domain/manager/tool/vfs-tools.manager.ts
- `FILE_TOOL_NAMES`（value）← domain/model/tool/file-tool-names.ts
- `FILE_OPEN_TOOL_NAMES`（value）← domain/model/tool/file-tool-names.ts
- `MUTATING_FILE_TOOL_NAMES`（value）← domain/model/tool/file-tool-names.ts
- `ToolUseMutation`（value）← domain/component/tool/tool-use-mutates-workspace.ts
- `TOOL_OUTPUT_MAX_LINES`（value）← domain/component/tool/tool-output-limits.ts
- `TOOL_OUTPUT_MAX_BYTES`（value）← domain/component/tool/tool-output-limits.ts
- `TOOL_OUTPUT_MAX_MATCHES`（value）← domain/component/tool/tool-output-limits.ts
- `FileToolName`（type）← domain/model/tool/file-tool-names.ts
- `BuiltinToolContext`（type）← domain/manager/tool/builtin-tool-context.manager.ts
- `VfsToolContext`（type）← domain/manager/tool/builtin-tool-context.manager.ts
- `SearchResponse`（type）← domain/component/tool/search/types.ts
- `SearchResult`（type）← domain/component/tool/search/types.ts
- `SearchToolOptions`（type）← domain/component/tool/search/types.ts
- `SearchOversizeOutput`（type）← domain/component/tool/search/types.ts
- `ResolvedEngineConfig`（type）← domain/component/tool/search/types.ts
- `SEARCH_KKV_MODULE`（value）← domain/manager/tool/search/search-config.manager.ts
- `CurlCommandDraft`（type）← domain/component/tool/search/curl-import.ts
- `CurlParseError`（type）← domain/component/tool/search/curl-import.ts
- `TextFormat`（value）← common/serialization/parse-text.ts
- `SerializationDecode`（value）← common/serialization/decode.ts
- `SerializationEncode`（value）← common/serialization/encode.ts
- `EncodableSchema`（value）← common/serialization/encode.ts
- `PACKAGE_NAME`（value）← (桶内声明)

> 外部还有 import 但不在桶解析面里的名字：KkvService、AppError、Result（均 [mobile,mobileTest]）——经 `apps/mobile/test-utils/core-shim.ts` 从**深路径文件**直接转出（jest 把 `@novel-master/core` 映射到 shim，不经真根桶），见 §11.1；**api/index.ts 不补这三个名字**。

#### @novel-master/core/common（src/common/index.ts） —— 导出 31，对外保留 21，不再导出 10

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| Coerce | value |  | AP+DM |
| Guards | value |  | AP |
| Concurrency | value |  | AP+DM |
| Text | value |  | AP+AT+DS |
| Number | value |  | AP+DM+DT |
| STORAGE_BYTES | value |  | AP |
| DateTime | value |  | AP+AT |
| Path | value |  | AP+AT+DM+DT |
| Encoding | value |  | AP+AT drv:sksp-android |
| Errors | value |  | AP+DM |
| Kkv | value |  | AP+DM |
| Release | value |  | AP+AT+DT |
| UpdateCheck | value |  | AP+DM+DT |
| FetchFn | value |  | AP |
| UpdateCheckData | value |  | AP+DM |
| TokenFormat | value |  | AP+AT+DM+DT |
| FrontMatter | value |  | AP+AT |
| assert | value |  | AP+DM drv:tdbc-driver-op-sqlite+tokenizer-driver-node |
| AssertionError | value |  | AP+DM |
| createTranslator | value |  | AP+DS |
| MessageCatalog | value |  | DS |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `Arrays`（value）← 
- `Json`（value）← 
- `DecodeHtmlEntitiesOptions`（type）← 
- `Xml`（value）← 
- `Hash`（value）← 
- `Random`（value）← 
- `TokenSourceBadge`（value）← 
- `MessageDescriptor`（value）← 
- `MessageLike`（value）← 
- `MessageParams`（value）← 

#### @novel-master/core/i18n（src/i18n/index.ts） —— 导出 15，对外保留 6，不再导出 9

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| createTranslator | value | common/i18n.ts | AP+AT+DS |
| MessageLike | value | common/i18n.ts | AP+AT+DS |
| LABEL_KEY_DOMAINS | value |  | AP+AT |
| CORE_MESSAGE_KEYS | value |  | AP+AT |
| CORE_CATALOGS | value |  | AP+AT+DS |
| ErrorMessage | value |  | AP+AT+DS+DT |

**不再导出**（符号留在现源模块原处，仅删桶内导出行）：

- `MessageCatalog`（value）← common/i18n.ts
- `MessageDescriptor`（value）← common/i18n.ts
- `MessageParams`（value）← common/i18n.ts
- `CORE_MESSAGE_KEY_PATTERN`（value）← 
- `ERROR_KEY_DOMAINS`（value）← 
- `UI_KEY_DOMAINS`（value）← 
- `CoreMessageKey`（value）← 
- `CoreMessageDescriptor`（value）← 
- `LocalizedMessage`（value）← 

#### @novel-master/core/i18n/catalog/chat —— 导出 1，对外保留 1，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| CHAT_CATALOGS | value | (桶内声明) | AP+DS |

#### @novel-master/core/i18n/catalog/settings —— 导出 1，对外保留 1，不再导出 0

| 保留符号 | 类 | 现源模块 | 外部消费方 |
|---|---|---|---|
| SETTINGS_CATALOGS | value | (桶内声明) | AP+DS |

## §4 api/driver 判定（题面第 3 点）

判定依据 = §3 表格中带 `drv:` 标记的消费方（`packages/tdbc-driver-*`、`packages/sksp-*`、`packages/tokenizer-driver-*`、`packages/cloud-sync-driver-s3`、`packages/tdbc-conformance` 的真实 import）。落点约定：**驱动契约源文件全部留在 internal 原处，api/driver 下放转出面**。

| 驱动包 | 取用通道 | 用到的符号 | api/driver 落点 |
|---|---|---|---|
| tdbc-driver-better-sqlite3、tdbc-driver-op-sqlite | 根 `.` | TdbcError、TdbcOpen、TdbcRegistry、TdbcConnection、TdbcDriver、SqlValue、Row、ExecuteResult、BatchResult、OpenOptions | `api/driver/tdbc.ts`（转出 internal/infra/tdbc），根出口继续转出这 10 个 |
| tdbc-conformance | 根 `.` + `/tdbc` | 根：SqlTemplateParser、TdbcError、TdbcOpen、TdbcConnection（`src/nested-batch.ts:14`、`src/suite.ts:12-14`）；/tdbc：仅 TdbcRegistry（`src/suite.ts:15`） | SqlTemplateParser/TdbcError/TdbcOpen/TdbcConnection 留根面；`api/driver/tdbc.ts` 按 §3 /tdbc 面「保留」清单 6 个符号执行（TdbcConnection、TdbcError、AsyncMutex、TdbcBindings、TdbcRegistry、Row）——**注意含 TdbcError**：better-sqlite3 从 /tdbc 引它（`packages/tdbc-driver-better-sqlite3/src/connection.ts`） |
| sksp-android | `/sksp`、`/tdbc`、`/common` | SecretStore、SkspError、SkspRegistry、BaseSqliteSecretStore、SkspCryptoStrategy；TdbcConnection、Row；Encoding | `api/sksp.ts` + `api/driver/tdbc.ts` + `api/common/index.ts` |
| sksp-linux / sksp-mac | `/sksp-node`、`/sksp`、`/tdbc` | SkspNodeFactory（linux/mac）；SecretStore、SkspRegistry 等 | `api/driver/sksp-node.ts`（保留 SkspNodeFactory、SkspRowBinary；**AesGcm 无任何外部引用 → 不再导出**，源文件在 internal 原处） |
| sksp-windows | `/sksp`、`/sksp-node`、`/tdbc` | SkspRowBinary + /sksp 面 5 个 | 同上 |
| tokenizer-driver-node / tokenizer-driver-rn | `/nmtp`、`/tokenizer`、`/common` | nmtp：TokenizerFamilyRegistry、TokenCounterFactory、TokenCounterFactoryDeps、TokenChunkCachePort（4 个全部驱动用，全保留）；tokenizer：TokenizerFamily、TokenCounter、TokenCountReading、TokenCountCancelledError、CHARACTERS_PER_TOKEN_RATIO、TokenizerFamilyResolver、TokenizerTextCount、ContextWindow、PromptLlmInputCount、promptWholeCache、tokenChunkCache、TokenChunkCache、ChunkSplitter、ChunkCount、serializePromptLlmInput、TokenCountTools、ChatTokenMessage、OpenAiStyleMessageCount、EncodingRegistry；assert（common） | `api/driver/nmtp.ts`（nmtp 面原样 7→4 保留）；`api/tokenizer.ts` 面保留全部 27 个外部使用符号（含驱动用的 19 个） |
| cloud-sync-driver-s3 | 根 `.` | ObjectStorageHeadResult、ObjectStoragePort | `api/driver/cloud-sync.ts`（转出 internal/infra/cloud-sync 两个端口类型），根出口继续转出 |
| llm-sse-native | — | **无任何 core 引用**（grep 0 命中，其 jest 映射不涉 core） | 不涉及 |

## §5 package.json exports 目标值

36 键全表（`types` 条件与 `import` 同名替换，下表只写 import；顶层 `main`/`types` 改 `./dist/api/index.js` / `./dist/api/index.d.ts`）：

| 键 | 现值 | 新值 |
|---|---|---|
| `.` | ./dist/index.js | ./dist/api/index.js |
| 27 个桶键（./abort ./agent ./chat ./compaction ./errors ./events ./feature-flags ./format ./kkv ./llm-protocol ./mcp ./message-checkpoint ./nmtp ./preferences ./prompt ./provider ./session-fs ./session-kkv ./session-run-state ./settings ./skills ./sksp ./sksp-node ./smart-sort-rule ./tokenizer ./vfs ./workplace） | ./dist/public/\<name\>.js | ./dist/api/\<name\>.js；其中 **./errors → ./dist/api/common/errors.js**、**./sksp-node → ./dist/api/driver/sksp-node.js**、**./nmtp → ./dist/api/driver/nmtp.js** |
| ./common | ./dist/common/index.js | ./dist/api/common/index.js |
| ./log | ./dist/infra/log/index.js | ./dist/api/common/log.js |
| ./i18n | ./dist/i18n/index.js | ./dist/api/common/i18n.js |
| ./i18n/catalog/chat | ./dist/i18n/generated-chat-catalog.js | ./dist/api/common/i18n/catalog/chat.js |
| ./i18n/catalog/settings | ./dist/i18n/generated-settings-catalog.js | ./dist/api/common/i18n/catalog/settings.js |
| ./tdbc | ./dist/infra/tdbc/index.js | ./dist/api/driver/tdbc.js |
| ./stored-config-validity | ./dist/domain/component/agent/stored-config-validity/index.js | ./dist/api/model/agent/stored-config-validity/index.js |
| ./domain/chat/presentation/* | ./dist/domain/component/chat/presentation/* | ./dist/api/model/chat/presentation/* |

api 下的新薄桶（全部只含 re-export，无逻辑）：

| api 文件 | 内容 |
|---|---|
| api/abort.ts、api/agent.ts、api/chat.ts、api/compaction.ts、api/events.ts、api/feature-flags.ts、api/format.ts、api/kkv.ts、api/llm-protocol.ts、api/mcp.ts、api/message-checkpoint.ts、api/preferences.ts、api/prompt.ts、api/provider.ts、api/session-fs.ts、api/session-kkv.ts、api/session-run-state.ts、api/settings.ts、api/skills.ts、api/sksp.ts、api/smart-sort-rule.ts、api/tokenizer.ts、api/vfs.ts、api/workplace.ts | 原 src/public/<同名>.ts 收窄后的桶（§3「保留」列） |
| api/index.ts | 根面：§3 根出口表「保留」的 42 个符号 + api/factory 转出 |
| api/common/index.ts | ./common 面：21 个外部使用符号（Path、DateTime、Text、Guards、Coerce、Concurrency、Number、Encoding、Errors、Kkv、Release、UpdateCheck、TokenFormat、FrontMatter、assert、createTranslator、MessageCatalog、STORAGE_BYTES、FetchFn、AssertionError、Serialization* 4 件等，以 §3 表为准），转出 internal/common |
| api/common/errors.ts | ./errors 面：Result、Ok、Err、ResultWire、Outcome、AbortReason、Interrupt、AppError、AppErrorOps、ErrorGuards、ErrorDomain、ErrorCodes、ErrorKey、ErrorNumber 中外部使用的 8 个，转出 internal/errors |
| api/common/log.ts | ./log 面：LogFactory、LogFilePolicy、LogFileEntry、LogLevel、LogRecord，转出 internal/infra/log |
| api/common/i18n.ts + api/common/i18n/catalog/chat.ts + api/common/i18n/catalog/settings.ts | ./i18n 与两个 catalog 面，转出 internal/i18n |
| api/driver/tdbc.ts、api/driver/sksp-node.ts、api/driver/nmtp.ts、api/driver/cloud-sync.ts | §4 的四个驱动契约面，转出 internal/infra/{tdbc,sksp?}（sksp-node 的 manager 件在 internal/domain/manager/sksp）、internal/domain/manager/tokenizer、internal/infra/cloud-sync |
| api/factory/index.ts | 根面装配工厂转出：NovelMasterBootstrap、PersistentStateFactory、createPersistentPreferences 等（= §3 根出口表中工厂类的 api 归置点） |
| api/model/chat/presentation/*.ts | 4 个展示件**整文件平移**（非薄桶） |
| api/model/agent/stored-config-validity/** | 5 个文件**整目录平移**（非薄桶） |

## §6 import 改写算法（python 脚本，字节原样读写）

**算法**（对 src/** 与 test/** 的每个 .ts 文件）：
1. 二进制读入（保留原换行符与 BOM 与否的现状）。
2. 找出全部 import/export 语句的模块说明符；跳过裸包名（如 `zod`、`@modelcontextprotocol/client`）。
3. `@/` 开头：按 §6.1 前缀表映射 `@/` 后的路径。
4. `./`、`../` 开头：以**该文件搬迁前的位置**解析出目标绝对路径 → 查 §9/§2.1 的搬迁映射得新绝对路径 → 按**搬迁后的位置**重新计算相对说明符（保持 `.js` 后缀书写约定不变）。
5. 二进制写回。单文件的非机械改动（port 合并、桶收窄的注释清理）用 Edit 工具做。

**§6.1 `@/` 前缀表**（src 内共 2164 处 `@/` import，test 内另有 `@/` 与 `../../src/` 两态）：

| 旧前缀 | 新前缀 |
|---|---|
| `@/common/` | `@/internal/common/` |
| `@/errors/` | `@/internal/errors/` |
| `@/i18n/` | `@/internal/i18n/` |
| `@/generated/` | `@/internal/generated/` |
| `@/infra/` | `@/internal/infra/` |
| `@/bootstrap/` | `@/internal/bootstrap/` |
| `@/domain/` | `@/internal/domain/` |
| `@/service/` | `@/api/service/` |
| `@/public/<n>` | `@/api/<n>`（现无命中，防御性保留） |

test/ 里 `../../src/<x>` 与 `@/<x>` 同表处理（`src/` 根下的子路径部分走同一映射）。`tsconfig.json` 的 `paths: { "@/*": ["./*"] }` **不动**（baseUrl 仍是 src，别名语义不变）。

## §7 出口守卫测试改写（题面第 4 点）

现状与改写逐文件；原则：**锁的东西不减少、锚点换新结构、断言意图逐条保留**。

| 文件 | 现在锁什么 | 改成什么 |
|---|---|---|
| `test/package-exports/main-entry-allowlist.test.ts` | 根出口 runtime named exports 与快照逐名一致（`collectNamedExports`；现快照 58 个是 117 个静态面里 runtime 可见的子集） | 测试代码不动；重生成 `snapshots/main-entry-allowlist.json` 为新 api/index.ts 的 runtime named exports——42 个保留符号中 runtime 可见的子集（机制不变） |
| `test/package-exports/public-subpath-allowlist.test.ts` | 18 个子入口 runtime 面与快照一致 + T-WEC18 workplace 负面断言（禁 markDirty 等 4 名回潮） | **SUBPATHS 扩到全部 27 个桶键**（现缺 abort/tokenizer/sksp/sksp-node/nmtp/mcp/llm-protocol/session-kkv/session-run-state/format 等，扩列是加强不是放松）；重生成对应快照；T-WEC18 负面断言逐条保留 |
| `test/package-exports/public-kkv-dist-resolution.test.ts` | `./kkv` 经纯 node 子进程 `import.meta.resolve` 必须解析到公共桶 dist 文件、不得进 src（绕开 tsx paths 接管，D-207 背景注释全部保留） | 泛化为**遍历 exports 全部 36 键**断言解析结果落在 `dist/api/` 下且不含 `/src/`；纯 node 子进程技术原样保留（这是守卫的牙）；文件名可改 `exports-resolve-api.test.ts` |
| `test/package-exports/public-no-config-forms.test.ts` | public/* 不得 import config-forms；src/config-forms 目录不得复活 | `PUBLIC_DIR` 从 `src/public` 改 `src/api`；其余断言原样 |
| `test/package-exports/duplicate-export-consistency.test.ts` | `/compaction` 子入口与 depth-slice 源模块 `assert.equal(compaction.DepthSlice, DepthSlice)` 同源 | **必须改写，照抄必红**：DepthSlice 已按 §3 从 /compaction 桶收窄删除，「重复 re-export 同源」命题消失。改写为对**保留符号**做同源断言：`assert.equal(compaction.Compaction, Compaction)`（源改引 `../../src/api/service/compaction-conditions/impl/run-compaction.service.js`），守卫意图（子入口与内部实现同一对象）不变；若负责人倾向直接删用例也可，默认取改写 |
| `test/package-exports-t0.test.ts` | 子入口行为冒烟（createKkvService 可用、AgentServiceFactory.createRegistry 等存在、根出口不漏子入口符号） | **必须改写，「零改动」是错的**：`:7` 从 /agent 引 `type ResolvedAgentForProject`、`:8-11` 从 /chat 引 `sessionAgentConfigSchema`+`SessionAgentConfig`+`SessionAgentConfigPatch`——四个名字都在 §3 收窄清单里，照抄会 TS2305 编译失败。改写：这 4 个 import 改指源模块（**SessionAgentConfig、SessionAgentConfigPatch → `../../src/internal/domain/model/chat/session-agent-config.js`**（:18/:35）；**sessionAgentConfigSchema → `../../src/internal/domain/model/chat/session-agent-config.schema.js`**（:18，与两个 type 不同文件——照搬同一路径两个 type 仍 TS2305）；ResolvedAgentForProject → `../../src/api/service/agent/impl/resolve-agent-for-project.service.js`（:21）），行为断言（sessionAgentConfigSchema.toWire/parse、类型占位）逐条保留；其余 import（createKkvService、六组 Factory、PromptBuilder 等均在保留清单）与「根出口不漏子入口符号」断言不动 |
| `test/architecture/domain-layer-direction.test.ts` | 层序 infra→model→component→repo→manager→service；R3 跨 manager 放行账（21 条）；MIGRATION_DEBT 现状违规账（清一项删一项、修好不删键也红）；T-L1 旧层目录名禁令；T-L6 component 纯度 | `layerOf` 在前缀解包后按原规则判定：`internal/infra/`→infra、`internal/domain/{model,component,repo,manager}/`→四层、`api/service/`→service（规则与 `src/service` 时代逐条一致）；`api/` 其余文件（桶/factory/model 出口）视为声明面，不参与分层、且**新增一条**：api 文件不得引用 api 之外的兄弟出口（只许引 internal）；R3 账、MIGRATION_DEBT 账**逐条保留**，账键里的路径按 §6 前缀表同步改写（`domain/...`→`internal/domain/...`、`service/...`→`api/service/...`），账目规模与语义不变；T-L1/T-L6 的扫描根改 `internal/domain`；夹具用例（临时目录自证有牙）原样保留。**总则：本文件内全部 `SRC_ROOT` 派生扫描根与账键路径一律随 §6 前缀表改写**，点名易漏五处：①结构①–④（:455-493，扫 `join(SRC_ROOT,'domain',layer)` 与 `SRC_ROOT/service`——后者改 `SRC_ROOT/api/service`，不改会 readdirSync ENOENT 硬错）；②命名①–③（:495-528，同上）；③生成物专区 `collectGeneratedZoneViolations`（:578-616，扫 `SRC_ROOT/generated` 与 domain/infra/service 三树——**对缺失目录 existsSync-continue，不改就是静默 no-op，等于守卫被拔牙**，改 `SRC_ROOT/internal/generated` 与 `SRC_ROOT/internal/{domain,infra}` + `SRC_ROOT/api/service`）；④T-L5 R4 硬断言（:329-338）；⑤test 树 import 存在性守卫（:531-568，SRC_ROOT 派生） |
| `test/architecture/infra-entry-export-snapshot.test.ts` | 7 个 infra 入口导出面：5 个对 git 标签 `core-domain-pre` 逐符号一致（llm-protocol/sksp/sksp-node/tdbc/log），tokenizer/nmtp 对收敛后契约快照；presentation 通配入口对标签逐文件逐符号一致 | tokenizer/nmtp/presentation 部分：机制全保留，`PRESENTATION_CURRENT_FALLBACK_DIR` 改 `src/api/model/chat/presentation`（文件清单与逐文件符号面不变，因为文件整文件平移）；tokenizer 快照按新面（41→27）重生成；**5 个标签锚点改挂新契约快照**（`INFRA_ENTRY_PRE_PATHS` → `INFRA_ENTRY_CONTRACT_SNAPSHOT` 形态）：因为收窄后面不再等于标签面，但守卫形态不变——仍是逐符号列死、多导出/漏导出都红、`export *` 递归展开由同一解析器跑。这是「收窄」与「守卫不削弱」唯一的实质交叉点，处置见 §11.2-4 |
| `test/dist-artifacts.test.ts` | dist 里必须存在 `domain/model/compaction-conditions/compaction-conditions.schema.js`、`common/events.js`（Metro/CLI 按文件路径迭代 event-bus 的依赖） | 两个路径改 `internal/domain/...`、`internal/common/events.js`；**同时**在 step 4 核对 mobile/CLI 侧是否有按旧 dist 路径读文件的代码（§11-1） |

## §8 test/ 内部路径改写（题面第 5 点）

- 现状：test 树含内部路径引用（相对与 `@/` 两态、import/from/require 任意形态）的文件实测 **467 个**（`from` 形态子集：相对 394 + 别名 121 = 461；467 为含 from 外形态的并集）。高频点：`src/errors/app-error.js` 83 处、`src/errors/either.js` 74 处、`src/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js` 53 处、`src/infra/tdbc/ports/connection.port.js` 35 处、`src/bootstrap/novel-master-bootstrap.js` 26 处、`src/service/chat/port/chat.port.js` 11 处（`@/`）等。改写规则不变：全部走 §6 算法与 §6.1 前缀表，**不按计数抽查**。
- 改法：全部走 §6 算法与前缀表，**断言、夹具、行为一概不动**；`test/` 目录结构本身不搬。
- `test/helpers/**`（14 个文件，被各域测试相对引用）归 S8 wiring 片统一改写，避免与各域片抢文件。
- `tsconfig.test.json` 的 paths（28 条子路径映射）由 S8 改指 `./src/api/...`（如 `"@novel-master/core/chat": ["./src/api/chat.ts"]`、`"@novel-master/core": ["./src/api/index.ts"]`、`"@novel-master/core/common": ["./src/api/common/index.ts"]`）。
- mobile/desktop 的 jest 配置不在 core 仓内改——见 §11-1（step 4 唯一例外）。


## §9 逐文件去向（题面第 2 点：service 62 个、bootstrap 39 个逐个列出）

### service/ 62 个文件 → api/service/<域>

| 现文件 | 去向 | 备注 |
|---|---|---|
| src/service/agent/impl/agent-registry.service.ts | src/api/service/agent/impl/agent-registry.service.ts | 原名平移 |
| src/service/agent/impl/agent-runner.service.ts | src/api/service/agent/impl/agent-runner.service.ts | 原名平移 |
| src/service/agent/impl/chat-agent-session.service.ts | src/api/service/agent/impl/chat-agent-session.service.ts | 原名平移 |
| src/service/agent/impl/ephemeral-overlay-agent-session.service.ts | src/api/service/agent/impl/ephemeral-overlay-agent-session.service.ts | 原名平移 |
| src/service/agent/impl/resolve-agent-for-project.service.ts | src/api/service/agent/impl/resolve-agent-for-project.service.ts | 原名平移 |
| src/service/agent/impl/run-agent-turn.service.ts | src/api/service/agent/impl/run-agent-turn.service.ts | 原名平移 |
| src/service/chat/impl/message-transcript-effects.service.ts | src/api/service/chat/impl/message-transcript-effects.service.ts | 原名平移 |
| src/service/chat/impl/message.service.ts | src/api/service/chat/impl/message.service.ts | 原名平移 |
| src/service/chat/impl/project.service.ts | src/api/service/chat/impl/project.service.ts | 原名平移 |
| src/service/chat/impl/session.service.ts | src/api/service/chat/impl/session.service.ts | 原名平移 |
| src/service/chat/impl/usage-stats.service.ts | src/api/service/chat/impl/usage-stats.service.ts | 原名平移 |
| src/service/chat/impl/user-vfs-turn.service.ts | src/api/service/chat/impl/user-vfs-turn.service.ts | 原名平移 |
| src/service/compaction-conditions/impl/run-compaction.service.ts | src/api/service/compaction-conditions/impl/run-compaction.service.ts | 原名平移 |
| src/service/kkv/impl/kkv.service.ts | src/api/service/kkv/impl/kkv.service.ts | 原名平移 |
| src/service/message-checkpoint/impl/integrity-repair.service.ts | src/api/service/message-checkpoint/impl/integrity-repair.service.ts | 原名平移 |
| src/service/message-checkpoint/impl/message-checkpoint.service.ts | src/api/service/message-checkpoint/impl/message-checkpoint.service.ts | 原名平移 |
| src/service/message-checkpoint/impl/message-rollback.service.ts | src/api/service/message-checkpoint/impl/message-rollback.service.ts | 原名平移 |
| src/service/persistent-preferences/impl/persistent-preferences.service.ts | src/api/service/persistent-preferences/impl/persistent-preferences.service.ts | 原名平移 |
| src/service/prompt/impl/resolve-preview-thinking-context.service.ts | src/api/service/prompt/impl/resolve-preview-thinking-context.service.ts | 原名平移 |
| src/service/provider/impl/model-request.service.ts | src/api/service/provider/impl/model-request.service.ts | 原名平移 |
| src/service/provider/impl/model-retry-policy.service.ts | src/api/service/provider/impl/model-retry-policy.service.ts | 原名平移 |
| src/service/provider/impl/provider-model.service.ts | src/api/service/provider/impl/provider-model.service.ts | 原名平移 |
| src/service/provider/impl/provider.service.ts | src/api/service/provider/impl/provider.service.ts | 原名平移 |
| src/service/provider/impl/resolve-token-counter-mode-for-model.service.ts | src/api/service/provider/impl/resolve-token-counter-mode-for-model.service.ts | 原名平移 |
| src/service/session-fs/impl/session-fs.service.ts | src/api/service/session-fs/impl/session-fs.service.ts | 原名平移 |
| src/service/session-kkv/index.ts | src/api/service/session-kkv/port.ts | 原 index.ts 内容原样（工厂+端口+域常量） |
| src/service/skills/impl/skills.service.ts | src/api/service/skills/impl/skills.service.ts | 原名平移 |
| src/service/smart-sort-rule/impl/smart-sort-rule.service.ts | src/api/service/smart-sort-rule/impl/smart-sort-rule.service.ts | 原名平移 |
| src/service/template/impl/template-pull.service.ts | src/api/service/template/impl/template-pull.service.ts | 原名平移 |
| src/service/tokenizer/last-prompt-usage.service.ts | src/api/service/tokenizer/impl/last-prompt-usage.service.ts | 散文件归入 impl/ |
| src/service/tokenizer/prompt-usage.service.ts | src/api/service/tokenizer/impl/prompt-usage.service.ts | 散文件归入 impl/ |
| src/service/vfs/impl/build-user-vfs-turn-op.service.ts | src/api/service/vfs/impl/build-user-vfs-turn-op.service.ts | 原名平移 |
| src/service/vfs/impl/character-card-import.service.ts | src/api/service/vfs/impl/character-card-import.service.ts | 原名平移 |
| src/service/vfs/impl/filtering-vfs.service.ts | src/api/service/vfs/impl/filtering-vfs.service.ts | 原名平移 |
| src/service/vfs/impl/revision-aware-vfs.service.ts | src/api/service/vfs/impl/revision-aware-vfs.service.ts | 原名平移 |
| src/service/vfs/impl/vfs-batch-io.service.ts | src/api/service/vfs/impl/vfs-batch-io.service.ts | 原名平移 |
| src/service/vfs/impl/vfs-io.service.ts | src/api/service/vfs/impl/vfs-io.service.ts | 原名平移 |
| src/service/vfs/impl/vfs-zip-io.service.ts | src/api/service/vfs/impl/vfs-zip-io.service.ts | 原名平移 |
| src/service/vfs/impl/vfs.service.ts | src/api/service/vfs/impl/vfs.service.ts | 原名平移 |
| src/service/workplace/impl/workplace.service.ts | src/api/service/workplace/impl/workplace.service.ts | 原名平移 |
| src/service/agent/port/agent-abort-registry.port.ts | src/api/service/agent/port.ts | 域内 4 个 port 文件合并为一个 port.ts（声明拼接，签名不变） |
| src/service/agent/port/agent-registry.port.ts | src/api/service/agent/port.ts | ↑ 同上（合并） |
| src/service/agent/port/agent-stream-registry.port.ts | src/api/service/agent/port.ts | ↑ 同上（合并） |
| src/service/agent/port/agent.port.ts | src/api/service/agent/port.ts | ↑ 同上（合并） |
| src/service/chat/port/chat.port.ts | src/api/service/chat/port.ts | 域内 5 个 port 文件合并为一个 port.ts（声明拼接，签名不变） |
| src/service/chat/port/message-transcript-effects.port.ts | src/api/service/chat/port.ts | ↑ 同上（合并） |
| src/service/chat/port/project.port.ts | src/api/service/chat/port.ts | ↑ 同上（合并） |
| src/service/chat/port/usage-stats.port.ts | src/api/service/chat/port.ts | ↑ 同上（合并） |
| src/service/chat/port/user-vfs-turn.port.ts | src/api/service/chat/port.ts | ↑ 同上（合并） |
| src/service/message-checkpoint/port/message-checkpoint.port.ts | src/api/service/message-checkpoint/port.ts | 域内 2 个 port 文件合并为一个 port.ts（声明拼接，签名不变） |
| src/service/message-checkpoint/port/message-rollback.port.ts | src/api/service/message-checkpoint/port.ts | ↑ 同上（合并） |
| src/service/persistent-preferences/port/persistent-preferences.port.ts | src/api/service/persistent-preferences/port.ts | 改名 port.ts（域内唯一 port 文件） |
| src/service/provider/port/model-request-options.ts | src/api/service/provider/port.ts | 域内 5 个 port 文件合并为一个 port.ts（声明拼接，签名不变） |
| src/service/provider/port/model-request.port.ts | src/api/service/provider/port.ts | ↑ 同上（合并） |
| src/service/provider/port/model-retry-policy.port.ts | src/api/service/provider/port.ts | ↑ 同上（合并） |
| src/service/provider/port/provider-model.port.ts | src/api/service/provider/port.ts | ↑ 同上（合并） |
| src/service/provider/port/provider.port.ts | src/api/service/provider/port.ts | ↑ 同上（合并） |
| src/service/session-fs/port/session-fs.port.ts | src/api/service/session-fs/port.ts | 改名 port.ts（域内唯一 port 文件） |
| src/service/session-run-state/port/session-run-state.port.ts | src/api/service/session-run-state/port.ts | 改名 port.ts（域内唯一 port 文件） |
| src/service/skills/port/skills.port.ts | src/api/service/skills/port.ts | 改名 port.ts（域内唯一 port 文件） |
| src/service/smart-sort-rule/port/smart-sort-rule.port.ts | src/api/service/smart-sort-rule/port.ts | 改名 port.ts（域内唯一 port 文件） |
| src/service/template/port/template-pull.port.ts | src/api/service/template/port.ts | 改名 port.ts（域内唯一 port 文件） |

### bootstrap/ 39 个文件 → internal/bootstrap/（子树平移，文件名全部不变）

逐文件 = `src/<现路径>` → `src/internal/<现路径>`（`src/bootstrap/` 前缀换成 `src/internal/bootstrap/`），完整清单：

```
bootstrap/agent/agent-service-factory.ts
bootstrap/agent/assemble-agent-runner-deps.ts
bootstrap/agent/seed-general-agent.ts
bootstrap/chat/chat-service-factory.ts
bootstrap/compaction-conditions/compaction-factory.ts
bootstrap/kkv/create-kkv-service.ts
bootstrap/message-checkpoint/checkpoint-repo-wiring.ts
bootstrap/message-checkpoint/message-checkpoint-factory.ts
bootstrap/novel-master-bootstrap.ts
bootstrap/persistent-preferences/create-persistent-preferences.ts
bootstrap/persistent-state/create-persistent-state.ts
bootstrap/provider/provider-service-factory.ts
bootstrap/provider/seed-builtin-providers.ts
bootstrap/schema-align/align-schema-columns.ts
bootstrap/schema-align/schema-column-alignments.ts
bootstrap/schema-migrations/index.ts
bootstrap/schema-migrations/schema-migration.types.ts
bootstrap/schema-migrations/schema-migrations-table.ts
bootstrap/schema-migrations/skill-register-v1.ts
bootstrap/schema-migrations/vfs-unified-path-v1/agent-materializer.ts
bootstrap/schema-migrations/vfs-unified-path-v1/consistency-verifier.ts
bootstrap/schema-migrations/vfs-unified-path-v1/content-reconciler.ts
bootstrap/schema-migrations/vfs-unified-path-v1/index.ts
bootstrap/schema-migrations/vfs-unified-path-v1/legacy-pack-codec.ts
bootstrap/schema-migrations/vfs-unified-path-v1/legacy-path-mapping.ts
bootstrap/schema-migrations/vfs-unified-path-v1/legacy-reader.ts
bootstrap/schema-migrations/vfs-unified-path-v1/legacy-table-rebuild.ts
bootstrap/schema-migrations/vfs-unified-path-v1/migration-ddl.ts
bootstrap/schema-migrations/vfs-unified-path-v1/migration-stats.ts
bootstrap/schema-migrations/vfs-unified-path-v1/skill-renamer.ts
bootstrap/session-fs/create-session-fs-service.ts
bootstrap/session-kkv/create-session-kkv-service.ts
bootstrap/session-run-state/create-session-run-state-service.ts
bootstrap/skills/create-skills-service.ts
bootstrap/skills/seed-builtin-skills.ts
bootstrap/smart-sort-rule/builtin-smart-sort-rules.ts
bootstrap/smart-sort-rule/create-smart-sort-rule.service.ts
bootstrap/template/create-template-pull-service.ts
bootstrap/workplace/create-workplace-service.ts
```

### 其余子树（前缀平移，不逐文件改名）

| 现子树 | 去向 | 文件数 |
|---|---|---|
| src/domain/**（四层 model/component/repo/manager） | src/internal/domain/**（层结构原样） | 415 |
| src/infra/** | src/internal/infra/** | 67 |
| src/common/** | src/internal/common/** | 29 |
| src/errors/** | src/internal/errors/** | 6 |
| src/i18n/** | src/internal/i18n/** | 8 |
| src/generated/** | src/internal/generated/** | 25 |
| src/public/*.ts（27 个桶） | src/api/<同名>.ts（27 个薄桶，仅保留对外符号） | 27 |
| src/index.ts | src/api/index.ts（重写为对外保留面） | 1 |
| src/domain/component/chat/presentation/*.ts | src/api/model/chat/presentation/*.ts（通配出口落点） | 4 |
| src/domain/component/agent/stored-config-validity/** | src/api/model/agent/stored-config-validity/**（含 index.ts） | 5 |

## §10 并行片（题面第 6 点）

### 并行片（第 3 步：一片一个子代理，wave 1 同时跑；S8 在 wave 2 收口）

片与片之间**源文件零交集**（脚本已按下方规则枚举全树校验：每个 src 文件恰好归属一片）。每片拿着 §6 的全局改写表，只改自己片内文件的 import；跨片引用一律通过改写表解析，不依赖其它片先行完成。

#### S1 · chat（src 内 76 个文件）

owns：
- `src/bootstrap/chat/**`（1）
- `src/domain/component/chat/**`（24）
- `src/domain/component/usage/**`（1）
- `src/domain/manager/chat/**`（12）
- `src/domain/model/chat/**`（14）
- `src/domain/model/usage/**`（1）
- `src/domain/repo/chat/**`（9）
- `src/domain/repo/usage/**`（2）
- `src/public/chat.ts`（1）
- `src/service/chat/**`（11）
- test：`test/chat/**`、`test/service/chat/**`（4 文件）（import 按 §6 表改写；断言一律不动）

#### S2 · agent-prompt-template（src 内 57 个文件）

owns：
- `src/bootstrap/agent/**`（3）
- `src/bootstrap/template/**`（1）
- `src/domain/component/agent/**`（12）
- `src/domain/component/prompt/**`（1）
- `src/domain/manager/agent/**`（3）
- `src/domain/manager/prompt/**`（6）
- `src/domain/manager/template/**`（2）
- `src/domain/model/agent/**`（6）
- `src/domain/model/prompt/**`（6）
- `src/domain/repo/agent/**`（2）
- `src/public/agent.ts`（1）
- `src/public/prompt.ts`（1）
- `src/service/agent/**`（10）
- `src/service/prompt/**`（1）
- `src/service/template/**`（2）
- test：`test/agent/**`、`test/prompt/**`、`test/service/agent/**`（15 文件）、`test/service/prompt/**`（3 文件）、`test/service/template/**`（2 文件）（import 按 §6 表改写；断言一律不动）

#### S3 · vfs-skills-card（src 内 87 个文件）

owns：
- `src/bootstrap/skills/**`（2）
- `src/domain/component/character-card/**`（1）
- `src/domain/component/effective-skills/**`（1）
- `src/domain/component/skills/**`（5）
- `src/domain/component/vfs/**`（24）
- `src/domain/component/zip/**`（8）
- `src/domain/manager/vfs/**`（12）
- `src/domain/model/character-card/**`（2）
- `src/domain/model/skills/**`（3）
- `src/domain/model/vfs/**`（7）
- `src/domain/repo/skills/**`（2）
- `src/domain/repo/vfs/**`（8）
- `src/public/skills.ts`（1）
- `src/public/vfs.ts`（1）
- `src/service/skills/**`（2）
- `src/service/vfs/**`（8）
- test：`test/character-card/**`、`test/skills/**`、`test/vfs/**`、`test/vfs-migration-verify.perf.ts`（:25-36 引 `@/infra`、`@/domain`、`@/bootstrap`、`@/common`，一并按 §6 改写）（import 按 §6 表改写；断言一律不动）

#### S4 · provider-tokenizer-llm-mcp（src 内 116 个文件）

owns：
- `src/bootstrap/provider/**`（2）
- `src/domain/component/mcp/**`（4）
- `src/domain/component/provider/**`（1）
- `src/domain/component/tokenizer/**`（10）
- `src/domain/manager/mcp/**`（3）
- `src/domain/manager/provider/**`（6）
- `src/domain/manager/tokenizer/**`（3）
- `src/domain/model/llm/**`（1）
- `src/domain/model/mcp/**`（3）
- `src/domain/model/provider/**`（22）
- `src/domain/model/tokenizer/**`（4）
- `src/domain/repo/llm/**`（19）
- `src/domain/repo/mcp/**`（4）
- `src/domain/repo/provider/**`（8）
- `src/domain/repo/tokenizer/**`（9）
- `src/public/llm-protocol.ts`（1）
- `src/public/mcp.ts`（1）
- `src/public/nmtp.ts`（1）
- `src/public/provider.ts`（1）
- `src/public/tokenizer.ts`（1）
- `src/service/provider/**`（10）
- `src/service/tokenizer/**`（2）
- test：`test/mcp/**`、`test/provider/**`、`test/service/tokenizer/**`（1 文件）、`test/domain/tokenizer/**`（import 按 §6 表改写；断言一律不动）

#### S5 · state-prefs（src 内 74 个文件）

owns：
- `src/bootstrap/kkv/**`（1）
- `src/bootstrap/persistent-preferences/**`（1）
- `src/bootstrap/persistent-state/**`（1）
- `src/bootstrap/session-kkv/**`（1）
- `src/bootstrap/session-run-state/**`（1）
- `src/bootstrap/smart-sort-rule/**`（2）
- `src/bootstrap/workplace/**`（1）
- `src/domain/component/rule-snapshot-codec/**`（1）
- `src/domain/component/session-kkv/**`（1）
- `src/domain/component/settings/**`（1）
- `src/domain/component/smart-sort-rule/**`（4）
- `src/domain/component/workplace/**`（8）
- `src/domain/manager/workplace/**`（6）
- `src/domain/model/kkv/**`（4）
- `src/domain/model/persistent-preferences/**`（1）
- `src/domain/model/session-kkv/**`（3）
- `src/domain/model/session-run-state/**`（1）
- `src/domain/model/smart-sort-rule/**`（4）
- `src/domain/model/workplace/**`（4）
- `src/domain/repo/kkv/**`（2）
- `src/domain/repo/persistent-state/**`（2）
- `src/domain/repo/session-kkv/**`（2）
- `src/domain/repo/session-run-state/**`（2）
- `src/domain/repo/smart-sort-rule/**`（2）
- `src/domain/repo/workplace/**`（2）
- `src/public/feature-flags.ts`（1）
- `src/public/kkv.ts`（1）
- `src/public/preferences.ts`（1）
- `src/public/session-kkv.ts`（1）
- `src/public/session-run-state.ts`（1）
- `src/public/settings.ts`（1）
- `src/public/smart-sort-rule.ts`（1）
- `src/public/workplace.ts`（1）
- `src/service/kkv/**`（1）
- `src/service/persistent-preferences/**`（2）
- `src/service/session-kkv/**`（1）
- `src/service/session-run-state/**`（1）
- `src/service/smart-sort-rule/**`（2）
- `src/service/workplace/**`（1）
- test：`test/kkv/**`、`test/persistent*/**`、`test/session-kkv/**`、`test/session-run-state/**`、`test/smart-sort*/**`、`test/workplace/**`、`test/domain/feature-flags/**`（import 按 §6 表改写；断言一律不动）

#### S6 · session-msg-tool（src 内 86 个文件）

owns：
- `src/bootstrap/compaction-conditions/**`（1）
- `src/bootstrap/message-checkpoint/**`（2）
- `src/bootstrap/session-fs/**`（1）
- `src/domain/component/abort/**`（4）
- `src/domain/component/compaction-conditions/**`（2）
- `src/domain/component/depth/**`（1）
- `src/domain/component/format/**`（3）
- `src/domain/component/message-checkpoint/**`（3）
- `src/domain/component/tool/**`（10）
- `src/domain/manager/compaction-conditions/**`（1）
- `src/domain/manager/depth/**`（1）
- `src/domain/manager/message-checkpoint/**`（14）
- `src/domain/manager/tool/**`（12）
- `src/domain/model/compaction-conditions/**`（3）
- `src/domain/model/events/**`（1）
- `src/domain/model/message-checkpoint/**`（2）
- `src/domain/model/tool/**`（2）
- `src/domain/repo/compaction-conditions/**`（2）
- `src/domain/repo/message-checkpoint/**`（2）
- `src/domain/repo/tool/**`（5）
- `src/public/abort.ts`（1）
- `src/public/compaction.ts`（1）
- `src/public/events.ts`（1）
- `src/public/format.ts`（1）
- `src/public/message-checkpoint.ts`（1）
- `src/public/session-fs.ts`（1）
- `src/service/compaction-conditions/**`（1）
- `src/service/message-checkpoint/**`（5）
- `src/service/session-fs/**`（2）
- test：`test/abort/**`、`test/compaction-conditions/**`、`test/depth/**`、`test/message-checkpoint/**`、`test/session-fs/**`、`test/tool/**`、`test/domain/format/**`、`test/service/integrity-repair.test.ts`（import 按 §6 表改写；断言一律不动）

#### S7 · platform-driver（src 内 182 个文件）

owns：
- `src/bootstrap/novel-master-bootstrap.ts`（1）
- `src/bootstrap/schema-align/**`（2）
- `src/bootstrap/schema-migrations/**`（15）
- `src/common/arrays.ts`（1）
- `src/common/assert.ts`（1）
- `src/common/coerce.ts`（1）
- `src/common/concurrency.ts`（1）
- `src/common/datetime.ts`（1）
- `src/common/encoding.ts`（1）
- `src/common/errors.ts`（1）
- `src/common/events.ts`（1）
- `src/common/front-matter.ts`（1）
- `src/common/guards.ts`（1）
- `src/common/hash.ts`（1）
- `src/common/i18n.ts`（1）
- `src/common/index.ts`（1）
- `src/common/json.ts`（1）
- `src/common/kkv.ts`（1）
- `src/common/macro.ts`（1）
- `src/common/number.ts`（1）
- `src/common/path.ts`（1）
- `src/common/random.ts`（1）
- `src/common/release.ts`（1）
- `src/common/serialization/**`（5）
- `src/common/text.ts`（1）
- `src/common/token-format.ts`（1）
- `src/common/update-check.ts`（1）
- `src/common/xml.ts`（1）
- `src/domain/component/command/**`（1）
- `src/domain/component/common/**`（4）
- `src/domain/component/sksp/**`（5）
- `src/domain/manager/maintenance/**`（9）
- `src/domain/manager/sksp/**`（3）
- `src/domain/model/sksp/**`（3）
- `src/domain/repo/sksp/**`（1）
- `src/errors/app-error.ts`（1）
- `src/errors/domain.ts`（1）
- `src/errors/either.ts`（1）
- `src/errors/error-codes.ts`（1）
- `src/errors/guards.ts`（1）
- `src/errors/outcome.ts`（1）
- `src/generated/migration/**`（4）
- `src/generated/schema/**`（1）
- `src/generated/sql/**`（20）
- `src/i18n/catalog.ts`（1）
- `src/i18n/error-message.ts`（1）
- `src/i18n/generated-catalog.ts`（1）
- `src/i18n/generated-chat-catalog.ts`（1）
- `src/i18n/generated-settings-catalog.ts`（1）
- `src/i18n/index.ts`（1）
- `src/i18n/keys.ts`（1）
- `src/i18n/localized-message.ts`（1）
- `src/infra/abort/**`（1）
- `src/infra/cloud-sync/**`（9）
- `src/infra/config/**`（1）
- `src/infra/content-cache/**`（1）
- `src/infra/create-driver-registry.ts`（1）
- `src/infra/db-backup/**`（2）
- `src/infra/db-maintenance/**`（2）
- `src/infra/llm-protocol/**`（12）
- `src/infra/log/**`（5）
- `src/infra/mcp/**`（5）
- `src/infra/sql-template/**`（12）
- `src/infra/task-scheduler/**`（1）
- `src/infra/tdbc/**`（11）
- `src/infra/tokenizer/**`（4）
- `src/public/errors.ts`（1）
- `src/public/sksp-node.ts`（1）
- `src/public/sksp.ts`（1）
- test：`test/cloud-sync/**`、`test/common/**`、`test/db-backup/**`、`test/errors/**`、`test/i18n/**`、`test/infra/**`、`test/maintenance/**`、`test/sksp/**`、`test/bootstrap/**`、`test/service/coordinated-write.test.ts`（测 `domain/component/common/coordinated-write`，归本片）（import 按 §6 表改写；断言一律不动）

> test 树归属总则：`test/<feature>/**` 跟随该 feature 的片；`test/domain/{feature-flags,format,tokenizer}` 与 `test/service/**` 按 feature 映射进各域片（见上各片 test 行），`test/helpers`、`test/package-exports/**`、`test/architecture/**`、`test/dist-artifacts.test.ts`、`test/package-exports-t0.test.ts` 归 S8。§10 末尾的「679 全分配」校验只覆盖 src，**test 树以本总则为准逐片核对，分配后无残片**。

#### S8 · wiring（src 内 1 个文件）

wave 2 收口片，依赖全部 wave 1 片完成。负责：

- `src/index.ts` → `src/api/index.ts` 重写（只保留 §3.31 根出口表里「保留」的 42 个符号 + api/driver 转出）；
- `package.json`：exports 37 键全部改指 `dist/api/...`（值见 §5），顶层 `main`/`types` 改 `./dist/api/index.js`/`.d.ts`；
- `tsconfig.test.json`：paths 里的子路径映射改指 `./src/api/...`；
- `test/package-exports/**`、`test/architecture/**`、`test/dist-artifacts.test.ts`、`test/package-exports-t0.test.ts`、`test/helpers/**` 按 §7/§8 改写；
- `scripts/gen-i18n-catalog.mjs`、`scripts/gen-sql-mapper.mjs` 输出路径与生成物内 import 模板改指新树（`src/internal/i18n/`、`src/internal/generated/`、`@/internal/domain/...`）；
- 全树审计：`grep -r "src/public\|dist/public\|@/service/\|@/domain/"` 等确认无残留旧前缀（apps 与兄弟包只读核对，发现问题记录上报，不代改）。

> 校验：src 全部 679 个文件已分配；重复分配 0 个；漏分配 0 个。

## §11 外部协步（step 4 的 core-shim 清单）与上报事项

### §11.1 step 4 必须同步修改的 apps 侧文件（core 仓只读，本方案不代改）

mobile 的 jest、metro 与少数测试**按文件硬路径**引 core dist，dist 布局一变它们必红。题面把 step 4 定为「core-shim 唯一例外」，但实际携带旧 dist 路径的 mobile 文件共 **6 个**，须与 core 迁移同批落地：

| 文件 | 携带的旧路径 | 改法（同一映射表） |
|---|---|---|
| `apps/mobile/test-utils/core-shim.ts` | ~30 处深路径：`dist/errors/*`→`dist/internal/errors/*`、`dist/domain/*`→`dist/internal/domain/*`、`dist/infra/*`→`dist/internal/infra/*`、`dist/public/<n>.js`→`dist/api/<n>.js`、`dist/service/agent/impl/*`→`dist/api/service/agent/impl/*` | 逐条按 §6 前缀表替换 |
| `apps/mobile/jest.config.js` | ~35 条 moduleNameMapper 指向 `dist/public/*`、`dist/infra/{tdbc,log}/index.js`、`dist/common/index.js`、`dist/i18n/*`、`dist/domain/component/chat/presentation/*`、`dist/domain/component/agent/stored-config-validity/index.js` | 同表替换；顺带删除指向 `dist/public/regex.js` 的陈旧映射（现 src/public 已无 regex.ts，出口也没有 `./regex`，纯死条目） |
| `apps/mobile/__tests__/db-backup.service.test.ts` | 3 处 `require('../../../packages/core/dist/...')`（db-backup、provider 备份三件） | 同表替换 |
| `apps/mobile/__tests__/llm-native-fetch-shim.test.ts` | 2 处 require `dist/infra/llm-protocol/logic/*` | 同表替换 |
| `apps/mobile/__tests__/stop-button-repro.test.ts` | 1 处 import `dist/infra/llm-protocol/logic/llm-sse-transport.js` | 同表替换 |
| `apps/mobile/metro.config.js` | `:14-40` `coreDistSmokeFiles` 14 条 dist 相对路径（index.js、public/chat.js、public/provider.js、domain/…×8、infra/…×2、bootstrap/…×1）配置加载期逐条 existsSync，任一缺失直接 throw `[metro] Incomplete @novel-master/core build`；`:41-48` readFileSync `dist/public/chat.js` 查 ChatMessage——**比 jest 更早炸，metro 起不来** | 14 条按同表替换（public/→api/、domain|infra|bootstrap/→internal/…、index.js→api/index.js），ChatMessage 冒烟的 readFileSync 目标改 `dist/api/chat.js`；`view-slot.ts:18` 仅注释提及，无需改 |

desktop 不用动：`vite.config.ts` 与 `test/core-at-alias-hook.mjs` 只引用 `packages/core/dist` **根**（为 dist 内 `@/` 兜底解析），新布局下 dist 根仍存在、`@/` 兜底逻辑（拼 dist 根 + 子路径）依旧成立。兄弟包的 package.json/tsconfig/jest 均无 core dist 硬路径（已 grep 核实）。

### §11.2 上报事项（做不了或需负责人裁定的，不绕过）

1. **「约 336 个不再导出」与实测 314 的差**：本方案口径 = 35 个出口面共 730 个导出符号，消费方含两个应用的全部代码（生产 + `__tests__`/e2e + desktop/test）与 11 个兄弟包；314 个符号零外部命中。仅 4 个符号（`sessionApiPromptTokenCache`、`VfsZipBuild`、`VfsZipParse`、`RuleSnapshotCodec`）是「只被应用测试用」的边界情形，按「不许应用一行引用失效」原则**保留导出**。若负责人按别的口径得出 336（例如不含 app 测试、或只数值导出），请给出该清单的来源口径，方案可按同一脚本重算——314 的明细已逐符号落在 §3，不会少删（只会按新口径多删这 4 个）。
2. **`<域>/port.ts` 的合并解释**：目标树写「一域一个 port.ts」，而 agent（4 个）、chat（5 个）、provider（5 个）、message-checkpoint（2 个）域各有多个 port 文件。方案取**合并**（声明拼接为一个 port.ts，import 去重，签名与导出面 1:1，impl 的 `../port/<x>.js` 引用改 `../port.js`）；单 port 文件的域直接改名 port.ts。若负责人要「多文件保留为 `port/<名>.ts` 子目录」，§9 表已给出一一映射，改执行口径即可，不影响其它任何部分。
3. **`service/session-kkv/index.ts` 的性质**：它同时导出工厂（自 bootstrap）、端口类型与域常量，src/test 树内**零真实 import**（`bootstrap/session-kkv/create-session-kkv-service.ts:7-9` 只引 `@/infra`、`@/domain`；`domain/model/session-kkv/session-kkv.ts:4` 仅注释提及，与 §2.2 的 0 例外口径一致）——它是为外部消费准备的 barrel 形态而非被内部依赖。方案将其原样平移为 `api/service/session-kkv/port.ts`（文件内容不动）——「port.ts 里有工厂导出」与声明面约定不完全吻合，按「纯平移」处理，待负责人后续裁定是否拆分。
4. **守卫锚点换底**：`infra-entry-export-snapshot` 对 llm-protocol/sksp/sksp-node/tdbc/log 五入口「与 git 标签逐符号一致」的锚点，因出口收窄必然失效，改挂新生成的契约快照（守卫形态、解析器、断言强度全部不变，仅基准数据源从 git 标签换成列死清单）。这是题面「收窄 336」与「守卫意图不削弱」在本仓的必然交叉，按此执行；若负责人要求这 5 个入口维持标签面对齐（即不收窄这 5 个面），§3 对应小节按保留全量执行即可。
5. **`dist-artifacts` 的下游**：该守卫注释说明 Metro/CLI 按文件路径迭代 dist（event-bus）。core 侧路径已随 §7 改写；mobile/CLI 侧如有按旧路径读文件的代码，在 step 4 一并核对（本方案 grep 到的 mobile dist 硬路径均已列入 §11.1）。

## §12 执行顺序与验收

1. **wave 1（并行）**：S1–S7 七片同时开跑（§10）。每片只动自己名下的文件：python 搬移（字节读写）+ §6 表改 import + 桶收窄（删「不再导出」行并清理孤儿注释）+ 片内 test 改写。跨片引用一律经全局映射表解析，无顺序依赖。
2. **wave 2**：S8 wiring——重写 api/index.ts、package.json exports 36 键、tsconfig.test.json、七份守卫测试与快照、两个生成脚本；然后全树审计 `grep -r "src/public\|dist/public\|@/service/\|@/domain/\|@/errors/"` 旧前缀残零。
3. **构建与测试**（每 wave 后跑）：`npm run typecheck -w @novel-master/core`、`npm run test -w @novel-master/core`、`npm run build -w @novel-master/core`（守卫的 dist 解析类用例需要 dist）。
4. **step 4（外部协步）**：§11.1 的 6 个 mobile 文件同批改完（此刻起 mobile 允写；metro.config.js 最优先——构建产物校验期就抛错）。
5. **终验**：两应用 typecheck（desktop main/renderer、mobile）；`@novel-master/core/<每个子路径>` 在纯 node 下逐一 import 成功；出口守卫 36 面全绿。
6. 全程禁 git 写操作；搬移用 python（字节原样）或 `git mv`；apps 与兄弟包除 §11.1 清单外零改动。
