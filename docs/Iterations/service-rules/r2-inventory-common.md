# r2-inventory-common：核心包公共层业务零件与两端拼装摸底

> 2026-12-10，分支 `plan/service-rules`。唯一口径依据是同目录 `rules.md`；上一轮 `spec.md` / `inventory-*.md` 只当代码现状线索，其规则与改法一律未采信。
>
> 本文所有结论都带 `文件:行号` 证据，行号取自本分支工作区实读。

## 0. 摸底方法与口径

- **公共层范围**：`packages/core/src/api/common` 全目录（84 个文件），对外出口只有 `@novel-master/core/common` 桶（`packages/core/package.json` exports 的 `./common` 与两个 i18n catalog 深键，`packages/core/package.json:33-43`）。桶文件 `packages/core/src/api/common/index.ts` 分三段：横向工具段（25-41）、域零件段（43-79，2026-12-09 收敛产物）、从 internal 经桶转出的零件（93-124）。
- **引用扫描**：用一次性脚本（`D:\tmp\scan-common-usage.mjs`，未入库）提取桶与目录内全部 `export` 符号（158 个），再扫 `packages/core/src`、`apps/desktop/src`、`apps/desktop/shared`、`apps/desktop/renderer`、`apps/mobile/src` 的 `import` / `export … from` 语句（排除 dist、node_modules、test 目录与 `*.test.*`），得到每个符号在 core-api / core-internal / 桌面 main / 桌面 shared / 桌面 renderer / 手机端的引用清单。
  - 注意：`apps/desktop/shared`（renderer 的 core 转发层）与 `apps/desktop/renderer`（140 个 ts/tsx）也是桌面端源码；首扫漏了 shared，已补扫。renderer 受 X1 门禁不直连 core，一律经 `@shared/logic/*` 转发层消费。
- **「核心包内部」**：指 `packages/core/src/api`（服务层）与 `packages/core/src/internal`（管理器 / 组件 / 仓储）。驱动包（`packages/tokenizer-driver-node|rn`）单独标注，不算「内部」也不算「两端」。

## 1. 合规总览

- **横向工具段全部合规**（`Coerce`/`Guards`/`Text`/`Number`/`Path`/`Encoding`/`DateTime`/`Errors`/`Kkv`/`FrontMatter`/`assert`/`SimpleEventBus`/`SerializationParseText`/`SerializationStringifyText`/错误通道/日志/i18n 机制）：内容是路径运算、结果类型、断言、日志、翻译机制、序列化，正对 rules.md §三第 3 条的准入清单。
- **未入桶的目录内文件**（`arrays.ts`、`hash.ts`、`json.ts`、`macro.ts`、`random.ts`、`xml.ts`、`release.ts`、顶层 `errors.ts`）也是通用工具，只被 core 内部经相对路径消费（如 `Hash` 7 处、`Random` 12 处、`Json` 由 `coerce.ts:8` 用），apps 够不到——不算公共层违规，但它们住在公共层目录里，方案收编时可一并考虑搬回 internal。
- **域零件段（index.ts:47-79）全部是业务感知零件**：零件名里就带着 agent / composer / chat / skill / smart-sort / vfs / cloud-sync / token 概念，违反「不知道任何具体业务」的准入条件（rules.md §三）。逐个判定见 §2。
- **经桶转出的四个 internal 定义件**（index.ts:93-124）：
  - `SqlTemplateParser`（index.ts:93）：MyBatis 风格 SQL 模板解析，通用 infra，apps 零消费、仅测试套件用（index.ts:85-86 自述）。
  - `SqliteBackupHeader`（index.ts:97）：SQLite 备份文件头断言，通用 infra；desktop `db-backup.service.ts:15`、mobile `db-backup.service.ts:16`。
  - `userVfsUnifiedToolTurnFlag`（index.ts:101）：**业务旗标**（userVfs 统一 tool turn 行为开关），零 core 内部使用，两端在用（见 §2 表 37 行）。
  - `AbortError` / `AbortScopeFactory` / `RequestAbort`（index.ts:116-124）：取消机制件，通用。
- **`TokenFormat` 与 `UpdateCheck`** 是两个边界件：前者是纯展示格式化（rules.md §六.1 拍板可留前端），后者是更新检查平台能力（§六.2 拍板留前端）——但两者现在都住在 core 公共层（`token-format.ts:1-18`、`update-check.ts:1-9`），方案需要决定去留（见 §6）。

## 2. 业务零件逐个判定（题 1）

「core 内部使用者」= import 该符号的 `packages/core/src/api|internal` 文件。「服务成员在用」= 有 `api/service` 的服务实现引用它。「两端」列只列值引用文件；desktop R = 经 `apps/desktop/shared` 转发的 renderer 消费。

| # | 零件（定义位置） | 做什么 / 形态 | core 内部使用者 | 服务成员在用 | 两端使用 |
|---|---|---|---|---|---|
| 1 | `AgentYamlCodec`（`api/common/agent/agent-yaml-codec.ts:20`） | AgentDefinition ↔ YAML 编解码（Result 通道）；无状态纯函数 | `agent-registry.manager.ts:16`、`file-based-agent-definition.repository.ts:11`、`bootstrap/agent/seed-general-agent.ts:15`、`schema-migrations/vfs-unified-path-v1/agent-materializer.ts:20` | 是（经管理器/仓储） | 桌面 `main/ipc/handlers/agent-registry.ts:3,172,193`；手机 `lib/service/agents/impl/agents.service.ts:8,135,149` |
| 2 | `AgentDefinitionWire`（`agent/assess-agent-definition-wire.ts:23`） | 存储配置 wire 健康判定（valid/invalid + removed_feature 分类）+ 存储双形态甄别；无状态 | 仅 internal 转出口 `internal/domain/component/agent/stored-config-validity/index.ts:8`（core src 内无消费者） | 否 | 桌面 `agent-registry.ts:8,80`；手机 `components/agents/AgentList.tsx:13,152`、`lib/hooks/agents/useAgentEditorFormState.ts:19,340` |
| 3 | `DefaultAgentDefinition`（`agent/build-default-agent-definition.ts:9`） | 「新建空白 Agent」模板（空 prompts + maxSteps 20）；无状态 | 仅 `stored-config-validity/index.ts:9` 转出，无消费者 | 否 | 手机 `AgentEditorForm.tsx:18,84`；桌面 `shared/logic/stored-config-validity.ts:13,36` 转出（renderer 零消费） |
| 4 | `StoredConfigLabels` / `STORED_CONFIG_LABELS` / `AGENT_LIST_LABELS`（`agent/labels.ts:13,28,41`） | 存储失效面板与 Agent 列表的 descriptor 文案；无状态常量 | 仅 `stored-config-validity/index.ts:7` `export *` 转出，无消费者 | 否 | 手机 `AgentList.tsx:13,64,278`、`AgentEditorForm.tsx:18,275-283`；桌面 `shared/logic/stored-config-validity.ts:13,18,30` 经 `coreT` 翻译成 string 转出（`SettingsViews.tsx:90,981` 消费）；桌面另有一份同名本地定义（见 §6 线索 7） |
| 5 | `BuiltinToolProbe`（`agent/builtin-tool-probe.ts:15`） | 装配内置工具表（new ToolRegistry + BuiltinTools.register）读名单；无状态（每次新建） | `api/service/agent/impl/agent-parts.service.ts:18` | 是 | 桌面 `agent-registry.ts:3,94,108,154,196`；手机 `agents.service.ts:8,154`、`AgentEditorForm.tsx:18,85`、`useAgentEditorFormState.ts:19,181` |
| 6 | `composerAtPath`（`chat/composer-at-path.ts:13`） | composer `@路径` token 生成 / typeahead 查询 / token 替换；无状态 | **零**（文件内 keep-public 注释声称唯一调用方是 chat-parts.service，实况见 §6 线索 10） | 否 | 手机 `FileReferencePicker.tsx:10,113`、`useChatComposerController.ts:41,711,724`、`PromptEditorScreen.tsx:30,111-112`；桌面 R `shared/logic/chat.ts:13` → `ChatComposer.tsx:26,155,161,300,320`、`AtPathTypeahead.tsx:5,28`、`FileReferencePicker.tsx:12,14,269` |
| 7 | `composerChips`（`chat/composer-chips.ts:8`） | 附件 chip 状态/attach 拆分；无状态 | 零 | 否 | 手机 `AttachmentDraftChips.tsx:7,66`；桌面 R `shared/logic/chat.ts:13` → `AttachmentDraftChips.tsx:6,97` |
| 8 | `ComposerSendPolicy`（`chat/composer-send-policy.ts:25`） | 发送门闩（正文非空 / @$ 扫描计数 / 批注草稿 / resume 放行 / sendDisabled）；无状态，内嵌 `AttachmentScanner` 扫描（32） | 零（类型 `ComposerSendIntent`/`ComposerSendIntentInput` 全仓零消费） | 否 | 手机 `useChatComposerController.ts:41,604`；桌面 R `shared/logic/chat.ts:13` → `composer-send-intent.ts:4` → `ChatComposer.tsx:35,410,431` |
| 9 | `AttachmentScanner`（`chat/attachment-scanner.ts:23`） | 正文 `@path`/`$技能` 扫描成附件、去重合并（mergeByPath）；无状态 | internal：`attachment-hydrator.manager.ts:38`、`prompt-assembler.manager.ts:23`、`subagent-tool.manager.ts:34`；api：`run-agent-turn.service.ts:56`、`composer-scan.service.ts:7` | 是 | 仅手机 `lib/logic/chat/composer-send-scan.ts:22,120`（桌面零直用） |
| 10 | `ChatLinkResolver`（`chat/resolve-chat-link-target.ts:32`） | 聊天 markdown 链接识别（http 外跳 / 工作区路径 / 省略显示 / 未命中文案）；无状态 | 零 | 否 | 手机 `chat-link-nav.ts:16,37,41`、`useChatTabScope.ts:20,722`、`SubagentSessionScreen.tsx:34,207`；桌面 main `main.ts:6,129,134`，桌面 R `chat-link-route.ts:17,53,56`、`ShellNavProvider.tsx:62,383` |
| 11 | `SkillToolRefResolver`（`chat/skill-tool-ref.ts:22`） | skill 工具卡跳转三元组解析（fromInput / fromOutput）；无状态 | internal：`internal/domain/manager/tool/build-tool-result-block.manager.ts:15`（fromOutput 进 `meta.skillRef`） | 是（管理器在用） | 手机 `message-blocks.ts:6,194`；桌面 R `shared/logic/chat.ts:13` → `message-blocks.ts:4,119`；mobile webview 另有镜像（§5.12） |
| 12 | `MessageMetadata`（`chat/message-metadata.ts:38`） | `raw.metadata` 读取 + `VFS_SEMANTIC_KINDS`；无状态 | internal：`chat-message.ts:14`、`user-vfs-turn-view.ts:10`、`normalize-for-llm-export.manager.ts:9` | 是（chat-parts.port 类型位 `chat-parts.port.ts:15`） | 仅桌面 `main/ipc/handlers/messages.ts:3,36`（手机零直用） |
| 13 | `RollbackConfirmView`（`chat/rollback-confirm.ts:38`） | 回滚确认 descriptor（primary/degraded/backfill）；无状态 | 零 | 否 | 手机 `useChatTabMessageActions.ts:7,253,267,339`；桌面 R `ConversationPanel.tsx:4,886-893` |
| 14 | `MessageBodyText`（`chat/message-body-text.ts:23`） | 消息块 → 纯文本（prompt body / CLI 预览投影）；无状态 | internal 9 处（`render-prompt.manager.ts:14`、`anthropic.adapter.ts:7`、`gemini.adapter.ts:5`、`openai.adapter.ts:11`、`attachment-hydrator.manager.ts:29` 等）；api：`prompt-usage.service.ts:28` | 是 | 桌面 `messages.ts:6,44`；手机 `chat-prompt-tokens.service.ts:26,289` |
| 15 | `VfsToolFilePath`（`tool/vfs-tool-file-path.ts:10`） | 工具卡「打开文件」路径解析（read/write/edit/vfs.*）；无状态 | 零 | 否 | 手机 `message-blocks.ts:6,184`；桌面 R `message-blocks.ts:4,109` |
| 16 | `ThinkingContext`（`prompt/apply-thinking-context-for-llm.manager.ts:40`） | 按偏好与协议剥离/保留历史 thinking；无状态纯函数 | internal：`agent-runner.manager.ts:28`（wire 侧） | 是（管理器在用） | 桌面 `prompt-preview.service.ts:8,82`；手机 `prompt-preview.service.ts:7,80` |
| 17 | `AgentPromptLayoutValidate`（`prompt/validate-agent-prompt-layout.ts:36`） | Agent 三区布局校验（wire map → 领域模型）；无状态 | internal：`agent-definition.schema.ts:10` | 是 | 手机 `lib/logic/agents/agent-editor-state.ts:3`；桌面 `shared/config-forms/agent-editor-state.ts:3` |
| 18 | `CurlImport`（`search/curl-import.ts:59`） | curl 命令解析 + 明文密钥启发式检测；无状态 | internal：`tool/search/types.ts:30,290`、`search-config.manager.ts:31,389` | 是 | 桌面 R `shared/logic/search-engines.ts:14` → `SearchEngineDetailView.tsx:25,505`；手机零 |
| 19 | `SkillFrontMatterValues`（`skills/with-skill-front-matter-values.ts:29`） | SKILL.md front matter 重写（name/description/displayName）；无状态 | internal：`skills.manager.ts:37,527`、`skill-renamer.ts:27,104` | 是 | 手机 `lib/logic/skills/skill-ui.ts:13` 转出 → `SkillFormScreen.tsx:54,283,296`；桌面 R `shared/logic/skills.ts:10` → `NewSkillModal.tsx:13,196` |
| 20 | `NewSkillDoc`（`skills/build-new-skill-doc.ts:27`） | 新建 SKILL.md 模板（desktop/mobile 正文两变体）；无状态 | **零** | 否 | 手机 `skill-ui.ts:14` 转出 → `SkillFormScreen.tsx:54,294`；桌面 R `NewSkillModal.tsx:14,211` |
| 21 | `SkillZip`（`skills/preview-skill-zip.ts:34`） | 技能 zip 预检（提 SKILL.md 元数据）；无状态（内部依赖 VfsZipParse/SkillFrontMatter） | 零 | 否 | 手机 `use-skill-zip-pick.ts:7,25`；桌面 R `shared/logic/skills.ts:10` → `NewSkillModal.tsx:12,101` |
| 22 | `SmartSortPattern`（`smart-sort-rule/match-smart-sort-pattern.ts`） | 规则编辑器正则匹配测试预览；无状态 | 零 | 否 | 桌面 main `smart-sort-rule.ts:27,163`（IPC 测试口）；手机 `SmartSortRuleEditorScreen.tsx:26,240`；桌面 R `shared/logic/smart-sort.ts:5` |
| 23 | `SmartSortHighlight`（`smart-sort-rule/split-smart-sort-highlight-segments.ts`） | 匹配高亮分段；无状态 | 零 | 否 | 手机 `SmartSortRuleEditorScreen.tsx:26,291`；桌面 R `SettingsViews.tsx:72,2435` |
| 24 | `PatternInput`（`smart-sort-rule/parse-pattern-input.ts:26`） | `/pattern/flags` 字面量输入解析；无状态 | 零 | 否 | 手机 `SmartSortRuleEditorScreen.tsx:26,174,237,343,350,394`；桌面 R `SettingsViews.tsx:72,2318,2373,2403,2524` |
| 25 | `ChunkCount`（`tokenizer/chunk-count.ts:35`） | L2 块平面 token 计数（缓存逐块 / 近似兜底）；无状态 | core api/internal 零；**驱动包在用**（`tokenizer-driver-node/src/impl/approximation-counter.ts:14,27`、`tiktoken-family-counter.ts:29,64`、`tokenizer-driver-rn/src/impl/counter-shared.ts` 等） | 否（出口注释声称的 default-prompt-usage.service 未 import 它，注释失效） | 两端 app 零 |
| 26 | `OpenAiStyleMessageCount`（`tokenizer/count-openai-style-message.ts:28`） | OpenAI 计费口径消息计数；无状态 | api：`default-prompt-usage.service.ts:16,50`；驱动包 `tiktoken-family-counter.ts:29` | 是 | 两端 app 零 |
| 27 | `IncrementalTokenCounter`（`tokenizer/incremental-token-counter.ts`） | 尾窗增量 token 计数器；**有状态**（class 契约 + 工厂） | internal：`count-text-with-tokenizer.ts:43` | 是 | 手机 `stream-token-estimator.ts:36,79`、`session-stream-unit.ts:50`；桌面 R `shared/logic/format.ts:19` 转出 |
| 28 | `SlidingTokenRate`（`tokenizer/sliding-token-rate.ts`） | 滑窗 token 速率 + 采样器；纯函数 + createSampler 闭包 | 零 | 否 | 手机 `session-stream-unit.ts:50,213`；桌面 R `shared/logic/format.ts:19` 转出 |
| 29 | `EntryNameValidator`（`vfs/validate-entry-name.ts:27`） | VFS 条目名校验；无状态 | internal：`vfs.manager.ts:13`、`revision-aware.manager.ts:10`、`write-with-revision.manager.ts:16` | 是 | 手机 `VfsFileManager.tsx:20,278`；桌面 R `shared/logic/vfs.ts:11,18-21`（coreT 包装成 string） |
| 30 | `VfsErrorForUser`（`vfs/format-vfs-error-for-user.ts:43`） | VFS 错误 → 用户文案 descriptor；无状态 | 零 | 否 | 手机 `lib/errors/format-error.ts:10,21`；桌面 R `shared/logic/vfs.ts:11,14-16`（coreT 包装） |
| 31 | `VfsZipPath`（`vfs/vfs-zip-path.ts:14`） | zip entry ↔ VFS 逻辑路径映射；无状态 | internal：`vfs-zip-io.manager.ts:15`、`character-card-import.manager.ts:32`、`vfs-zip-validate.ts:8`、`import-target-context.ts:14`；api：`vfs-io.service.ts:14` | 是 | 桌面 `vfs.ts:32,402,412`；手机 `vfs-io.repository.ts:13,179,192` |
| 32 | `VfsZipArchive`（`vfs/vfs-zip-archive.ts:25`） | zip 魔数/EOCD 断言（magic/complete 两档）；无状态 | 零 | 否 | 桌面 `vfs.ts:32,409`、`vfs-zip.service.ts:8,29,36`；手机 `vfs-io.repository.ts:13,153,188` |
| 33 | `CloudSyncStatusParser`（`cloud-sync/cloud-sync-status.ts:55`） | 远端 status.json zod 校验；无状态 | internal：`internal/infra/cloud-sync/impl/cloud-sync-coordinator.ts:14`、`index.ts:11` 转出 | 是 | 桌面 `cloud-sync.service.ts:11,175`；手机 `cloud-sync-coordinator.ts:12,92` |
| 34 | `TokenFormat`（`token-format.ts:58`） | token 数 K/M、来源徽标、context 占用标签、耗时展示；无状态（**纯展示格式化**，rules.md §六.1 边界件） | 零 | 否 | 桌面 `chat-prompt-tokens.service.ts:25,144-145`；手机 8 文件（§4）；桌面 renderer 因 X1 门禁另维护镜像 `shared/logic/format-token-count.ts:7` |
| 35 | `UpdateCheck`（`update-check.ts`） | GitHub latest release 拉取 / tag 解析 / 版本比较；无状态（含网络 IO，**平台能力**，§六.2 边界件） | 零 | 否 | 桌面 `update-check.service.ts:7,13`；手机 `check-for-updates.ts:6,13` |
| 36 | `userVfsUnifiedToolTurnFlag`（经桶 index.ts:101，定义在 internal） | userVfs 统一 tool turn 行为开关（**业务旗标**，有状态） | 零 | 否 | 桌面 `vfs.ts:30,204,270,303,327,355`、`create-desktop-runtime.ts:17,45`；手机 `create-mobile-runtime.ts:14,79`、`files.service.ts:7,62` |

零引用的附属导出（不算零件，记为死面）：类型 `ComposerSendIntent` / `ComposerSendIntentInput`（桶 54）、`SkillZipPreviewError`、`TokenSourceBadge`（`token-format.ts:25`，未入桶）、`PromptLayoutError`、`RollbackConfirmDescriptor` / `RollbackConfirmKind`、`VfsEntryNameValidation`、`ZipArchiveCheckDepth`、`ThinkingContextOptions`、`SLIDING_TOKEN_RATE_WINDOW_MS`、`AT_PATH_TOKEN_RE` / `SKILL_TOKEN_RE` / `SKILL_TOOL_NAME` / `REF_ACTIONS` / `VFS_SEMANTIC_KINDS`（后两个 core 内部组件与 mobile webview 镜像各持本地副本，不经桶消费）。

## 3. 核心包内部零使用、只有两端在用的业务零件（题 2）

按本次扫描（core `api` + `internal` 的生产 import 为零；「internal 仅有转出口 re-export、无消费者」视同零）：

| 零件 | 桌面用在哪 | 手机用在哪 |
|---|---|---|
| `composerAtPath` | renderer 输入框三件（经 shared/logic/chat.ts:13） | FileReferencePicker / useChatComposerController / PromptEditorScreen |
| `composerChips` | renderer AttachmentDraftChips | AttachmentDraftChips |
| `ComposerSendPolicy` | renderer ChatComposer（经 composer-send-intent.ts:4） | useChatComposerController:604 |
| `ChatLinkResolver` | main.ts:129,134 + renderer chat-link-route / ShellNavProvider | chat-link-nav / useChatTabScope:722 / SubagentSessionScreen:207 |
| `VfsToolFilePath` | renderer message-blocks.ts:109 | message-blocks.ts:184 |
| `RollbackConfirmView` | renderer ConversationPanel | useChatTabMessageActions |
| `SmartSortPattern` | main handler smart-sort-rule.ts:163（IPC） | SmartSortRuleEditorScreen:240 |
| `SmartSortHighlight` | renderer SettingsViews:2435 | SmartSortRuleEditorScreen:291 |
| `PatternInput` | renderer SettingsViews（4 处） | SmartSortRuleEditorScreen（5 处） |
| `SkillZip` | renderer NewSkillModal:101 | use-skill-zip-pick:25 |
| `NewSkillDoc` | renderer NewSkillModal:211 | SkillFormScreen:294 |
| `AgentDefinitionWire` | main agent-registry.ts:80 | AgentList:152 / useAgentEditorFormState:340 |
| `DefaultAgentDefinition` | （经 shared 转出，renderer 零消费） | AgentEditorForm:84 |
| `StoredConfigLabels` / `STORED_CONFIG_LABELS` / `AGENT_LIST_LABELS` | shared/logic/stored-config-validity.ts 翻译转出 | AgentList / AgentEditorForm |
| `TokenFormat` | main chat-prompt-tokens.service.ts:144-145（renderer 用镜像） | 8 文件（§4） |
| `UpdateCheck` / `UpdateCheckData` | update-check.service.ts / app-info.ts | check-for-updates.ts |
| `VfsErrorForUser` | shared/logic/vfs.ts:14-16 包装 | format-error.ts:21 |
| `VfsZipArchive` | vfs.ts:409 + vfs-zip.service.ts:29,36 | vfs-io.repository.ts:153,188 |
| `SlidingTokenRate` | （shared/logic/format.ts:19 转出，renderer 零消费） | session-stream-unit.ts:213 |
| `userVfsUnifiedToolTurnFlag` | vfs.ts（5 处判读）+ create-desktop-runtime.ts:45 | create-mobile-runtime.ts:79 + files.service.ts:62 |

两个特殊注记：
- `ChunkCount`：core api/internal 零、两端 app 也零，唯二消费者是 tokenizer 两个驱动包（`tokenizer-driver-node/src/impl/approximation-counter.ts:14` 等）——它不是「两端零件」，是「驱动共用件」。
- `BuiltinToolProbe`：internal 零，但 `api/service/agent/impl/agent-parts.service.ts:18` 作为服务成员在用——不进本表，属「服务背后的零件」。

## 4. 两端直接值引用业务零件的全部文件（题 3）

判定标准：一个文件在「自己拼业务流程」= 组合了两个以上业务零件，或做了多步编排；否则是单零件简单调用。`desktop R` = 经 `apps/desktop/shared` 转发的 renderer。

### 桌面 main（apps/desktop/src/main）

| 文件 | 引用零件 | 用来做什么 | 判定 |
|---|---|---|---|
| `ipc/handlers/agent-registry.ts:3,8` | AgentYamlCodec、BuiltinToolProbe、AgentDefinitionWire | exportYaml（172-178）/ importYaml（191-207：decode→探针→validateDefinition→upsert）/ createBlank（131-161）/ upsert·update 带探针名单（94,108）/ get 健康判定（80） | **拼流程**（import 四步编排，镜像见 §5.1） |
| `main.ts:6,129,134` | ChatLinkResolver | will-navigate / setWindowOpenHandler 的 http 外跳判定 | 单调用 |
| `services/prompt-preview.service.ts:8,82` | ThinkingContext | buildRealTurnsAdapter 里剥离历史 thinking（31-93 共九步编排） | 编排链的一步（链本身是镜像，§5.7） |
| `services/cloud-sync.service.ts:11,175` | CloudSyncStatusParser | 读远端 status.json 校验取 rev | 单调用 |
| `services/update-check.service.ts:7,13` | UpdateCheck | 一行平台壳（app.getVersion → UpdateCheck.check） | 单调用 |
| `services/chat-prompt-tokens.service.ts:25,144-145` | TokenFormat | sourceBadge + contextUsageLabel 拼占用标签 | 小拼装（与手机镜像，§5.8） |
| `ipc/handlers/messages.ts:3,6,36,44` | MessageMetadata、MessageBodyText | toDto 组装消息 DTO（metadata + bodyText） | 单调用 ×2 |
| `ipc/handlers/vfs.ts:30,32,402-440` | userVfsUnifiedToolTurnFlag、VfsZipPath、VfsZipArchive | exportZip：路径归一 → io.export → 归档断言 → 命名 → 另存框 | **拼流程**（镜像 §5.4） |
| `services/vfs-zip.service.ts:8,29,36` | VfsZipArchive | pickBytesWithDialog / importBytes 的归档断言 + 导入 | 拼流程一环（镜像 §5.4） |
| `ipc/handlers/smart-sort-rule.ts:26-29,163,180,197-202` | SmartSortPattern、SerializationParseText、SerializationStringifyText、Errors | match 测试口 + 规则 YAML 导入导出 | **拼流程**（镜像 §5.5） |
| `services/db-backup.service.ts:15` | SqliteBackupHeader | 备份导入/导出前断言文件头 | 单调用 |
| `runtime/create-desktop-runtime.ts:17,45` | userVfsUnifiedToolTurnFlag | 启动装配时 refresh 旗标 | 单调用 |
| `ipc/handlers/app-info.ts:5` | UpdateCheckData(T) | IPC DTO 类型 | 类型引用 |

### 桌面 shared（apps/desktop/shared，转发/翻译层）

| 文件 | 引用零件 | 用来做什么 | 判定 |
|---|---|---|---|
| `logic/chat.ts:13-14` | composerAtPath、composerChips、ComposerSendPolicy、ChatLinkResolver、SkillToolRefResolver、MessageMetadata、RollbackConfirmView、VfsToolFilePath | renderer 的 core 具名转发层 | 转发（X1 门禁） |
| `logic/skills.ts:12` | NewSkillDoc、SkillZip、SkillFrontMatterValues、SkillZipPreview(T) | 技能零件转发 | 转发 |
| `logic/search-engines.ts:15` | CurlImport | 搜索引擎零件转发 | 转发 |
| `logic/smart-sort.ts:6` | SmartSortPattern、SmartSortHighlight、PatternInput | 智能排序零件转发 | 转发 |
| `logic/vfs.ts:11-21` | EntryNameValidator、VfsErrorForUser | descriptor → string 的 coreT 翻译包装 | 翻译壳 |
| `logic/stored-config-validity.ts:13-36` | 三件 labels + DefaultAgentDefinition | descriptor → string 翻译转出 | 翻译壳 |
| `logic/format-token-count.ts:7` | （core TokenFormat 的等价镜像，非 import） | renderer 展示格式化 | **core 零件的桌面镜像** |
| `config-forms/ui-labels.ts:10` | （本地定义的第二份 AGENT_LIST_LABELS，ui.* key） | Agent 列表文案 | 死导出（零消费，见 §6 线索 7） |
| `config-forms/agent-editor-state.ts:3` | AgentPromptLayoutValidate | 表单布局校验 | 单调用 |

### 桌面 renderer（apps/desktop/renderer，均经 @shared/logic/*）

| 文件 | 引用零件 | 用来做什么 | 判定 |
|---|---|---|---|
| `features/chat/ChatComposer.tsx:26,35,155,161,300,320,410,431` | composerAtPath、ComposerSendPolicy | 输入框 typeahead 查询/替换 + 发送门闩 | 单调用分布（与手机同构，§5 对应） |
| `features/chat/AtPathTypeahead.tsx:5,28` | composerAtPath | formatToken 插入 token | 单调用 |
| `features/chat/FileReferencePicker.tsx:12,14,269` | composerAtPath | tokensFromPickerSelection 多选转 token | 单调用 |
| `features/chat/AttachmentDraftChips.tsx:6,97` | composerChips | partition 拆 chip | 单调用 |
| `features/chat/chat-link-route.ts:17,53,56` | ChatLinkResolver | 链接意图三步判定 | **拼流程**（镜像 §5.9） |
| `providers/ShellNavProvider.tsx:62,383` | ChatLinkResolver | notFoundMessage toast 文案 | 单调用 |
| `features/chat/ConversationPanel.tsx:4,886-893` | RollbackConfirmView | 回滚确认 descriptor 三态 | 单调用 |
| `features/chat/message-blocks.ts:4,109,119` | VfsToolFilePath、SkillToolRefResolver | 工具卡路径 / 技能卡三元组解析 | 单调用 ×2 |
| `features/settings/SearchEngineDetailView.tsx:25,505` | CurlImport | parseCommand 预填引擎表单 | 单调用 |
| `features/settings/SettingsViews.tsx:72,90,981,2318,2373,2403,2435,2524` | PatternInput、SmartSortHighlight、AGENT_LIST_LABELS | 规则编辑器 parse/format/高亮分段 + 列表失效标签 | **拼流程**（镜像 §5.6） |
| `features/skills/NewSkillModal.tsx:12-16,101,196,211` | SkillZip、SkillFrontMatterValues、NewSkillDoc | zip 预检预填 → 导入落盘 → front matter 重写 / 新建模板 | **拼流程**（镜像 §5.3） |
| `features/workspace/workspace-actions.ts:3-4,45,75,110`；`App.tsx:3,521`；`layout/PreviewPane.tsx:22,341` | formatVfsErrorForUser、validateVfsEntryName | 错误文案 / 命名校验 | 单调用 |
| `features/chat/MetricsDetailPopover.tsx:18`；`features/settings/TokenUsageStatsView.tsx:31` | formatTokenCount（镜像） | token K/M 展示 | 纯展示（§六.1 边界内） |
| `features/chat/composer-at-path.ts:4`、`composer-send-intent.ts:4` | composerAtPath、ComposerSendPolicy | 本地再转出薄层 | 转发 |

### 手机端（apps/mobile/src）

| 文件 | 引用零件 | 用来做什么 | 判定 |
|---|---|---|---|
| `lib/logic/chat/composer-send-scan.ts:22-23,92,105,120` | AttachmentScanner、ChatAttachmentScanService（core service） | D9 发送链区间扫描：区间扫描 → 掩码全量扫描 → mergeByPath 合并三段编排 | **拼流程**（线索 3，§6） |
| `lib/hooks/chat/useChatComposerController.ts:41-44,543,604,711,724` | ComposerSendPolicy、composerAtPath、assert | 发送门闩 evaluate + typeahead detectQuery | 拼流程一环 |
| `components/vfs/FileReferencePicker.tsx:10,113` | composerAtPath | 多选转 token | 单调用 |
| `screens/chat/PromptEditorScreen.tsx:30,111-112` | composerAtPath | typeahead 查询 | 单调用 |
| `components/chat/AttachmentDraftChips.tsx:7,66` | composerChips | partition 拆 chip | 单调用 |
| `lib/logic/chat/chat-link-nav.ts:16,37,41,46-48` | ChatLinkResolver、Path | 链接意图三步判定 + workplace 前缀探测 | **拼流程**（镜像 §5.9） |
| `lib/hooks/chat/useChatTabScope.ts:20,722`；`screens/chat/SubagentSessionScreen.tsx:34,207` | ChatLinkResolver | notFoundMessage toast | 单调用 |
| `lib/logic/chat/message-blocks.ts:6-9,184,194,391-392` | VfsToolFilePath、SkillToolRefResolver、Text | 工具卡路径 / 技能卡三元组 + HTML 实体解码 | 单调用 ×2 |
| `lib/hooks/chat/useChatTabMessageActions.ts:7,253,267,339` | RollbackConfirmView | 回滚确认三态 descriptor | 单调用 |
| `lib/service/chat/impl/chat-prompt-tokens.service.ts:26,37,143-144,289` | MessageBodyText、TokenFormat | token 估算正文抽取 + 占用标签拼装 | 小拼装（镜像 §5.8） |
| `lib/logic/chat/stream-token-estimator.ts:36,79` | IncrementalTokenCounter | 流式 token 估算器创建 | 单调用 |
| `lib/service/chat/impl/session-stream-unit.ts:50,205-213` | IncrementalTokenCounter、SlidingTokenRate | 正文/思考两路估算器 + 速率采样器 | 单调用 |
| `screens/smart-sort/SmartSortRuleEditorScreen.tsx:26,174,237,240,291,343,350,394` | PatternInput、SmartSortPattern、SmartSortHighlight | 编辑器 parse→match→高亮分段全链 | **拼流程**（镜像 §5.6） |
| `lib/hooks/skills/use-skill-zip-pick.ts:7,25` | SkillZip | 选 zip → 预检 → 校验 SKILL.md | 拼流程一环（镜像 §5.3） |
| `screens/skills/SkillFormScreen.tsx:54,283,294,296` | SkillFrontMatterValues、NewSkillDoc（经 skill-ui 转出） | 导入回写 / 新建模板 → 落盘 | **拼流程**（镜像 §5.3） |
| `lib/logic/skills/skill-ui.ts:13-14` | SkillFrontMatterValues、NewSkillDoc | 转出薄层（契约测试锁形） | 转发 |
| `lib/service/agents/impl/agents.service.ts:8-12,135,149,154` | AgentYamlCodec、BuiltinToolProbe | YAML 导入导出四步编排 | **拼流程**（镜像 §5.1） |
| `components/agents/AgentList.tsx:13,64,152,173,278` | AgentDefinitionWire、StoredConfigLabels、AGENT_LIST_LABELS | 列表行健康判定 + 失效标签 | 单调用分布 |
| `components/agents/AgentEditorForm.tsx:18-19,84-85,275-283` | DefaultAgentDefinition、BuiltinToolProbe、两件 labels | 新建空白 + 探针名单 + 失效面板 | 单调用分布 |
| `lib/hooks/agents/useAgentEditorFormState.ts:19,181,340` | AgentDefinitionWire、BuiltinToolProbe | 保存带名单 + wire 健康判定 | 单调用 |
| `lib/service/cloud-sync/impl/cloud-sync-coordinator.ts:12,92` | CloudSyncStatusParser | readRemoteRev 校验远端状态 | 单调用 |
| `lib/logic/updates/check-for-updates.ts:6,13` | UpdateCheck | 一行平台壳 | 单调用 |
| `lib/logic/usage-stats/format.ts:8,74` | TokenFormat、DateTime | 统计页展示格式化 | 纯展示（§六.1 边界内） |
| `components/usage-stats/MetricDetailSheet.tsx:12`、`PieChart.tsx:19`、`screens/usage-stats/DetailTab.tsx:3`、`RequestsTab.tsx:3`、`SummaryTab.tsx:3`、`ui/charts/StackedBars.tsx:14` | TokenFormat | 统计页 K/M 展示 | 纯展示 |
| `lib/errors/format-error.ts:10,21` | VfsErrorForUser | descriptor → 中文串 | 翻译壳 |
| `components/vfs/VfsFileManager.tsx:20,278` | EntryNameValidator | 新建/重命名前校验 | 单调用 |
| `lib/repository/vfs-io/impl/vfs-io.repository.ts:12-13,153,179,188,192` | VfsZipArchive、VfsZipPath、Encoding、Path | 选包预检 / 导出归档断言 + 命名回退 | **拼流程**（镜像 §5.4） |
| `bootstrap/create-mobile-runtime.ts:14,79`；`lib/service/files/impl/files.service.ts:7,62` | userVfsUnifiedToolTurnFlag | 启动 refresh / isEnabled | 单调用 |
| `lib/service/storage/impl/db-backup.service.ts:16` | SqliteBackupHeader | 备份头断言 | 单调用 |

## 5. 两端互为镜像的同一套编排（题 4）

以下每对都是「同一套业务步骤两端各写一遍」，差异只标注实质分歧。

### 5.1 智能体 YAML 导入导出链
- 桌面：`apps/desktop/src/main/ipc/handlers/agent-registry.ts:163-179`（exportYaml）、`:181-216`（importYaml）。
- 手机：`apps/mobile/src/lib/service/agents/impl/agents.service.ts:129-143`（exportYaml）、`:146-168`（importYaml）。
- 步骤同构：export = registry.get → `AgentYamlCodec.encode` → 平台保存框（文件名同为 `${agentId}.agent.yaml`，desktop:174 / mobile:139）；import = 平台选择框 → `AgentYamlCodec.decode` → `BuiltinToolProbe.registry().list()` → `agentRulesService.validateDefinition(def, {registeredToolNames})` → `agentRegistry.upsert(agentId, def, {registeredToolNames})`。
- 差异：错误贴标形态——desktop 贴字符串前缀「Agent YAML 无效」（agent-registry.ts:194），mobile 贴 descriptor key `error.agent.yaml_invalid`（agents.service.ts:151）。

### 5.2 智能体「新建空白」（createBlank，YAML 链的姊妹编排）
- 桌面：`agent-registry.ts:131-161`；手机：`agents.service.ts:30-42`。
- 步骤同构：起名查重（allocateAgentDisplayName）→ 组装 `{name, mode?, runtime:{maxSteps:20}, prompts: layoutFromFormInput(createDefaultAgentEditorPrompts())}` → upsert 带探针名单。
- 差异：表单默认布局的实现各持一份——desktop 走 `shared/config-forms`（agent-registry.ts:138,152），mobile 走 `lib/logic/agents/AgentEditorState`（agents.service.ts:38）。此外还有第三份形状：mobile `AgentEditorForm.tsx:84` 用 core `DefaultAgentDefinition.build`（prompts 是空 persist/dynamic）——「新建默认定义」现有三个真源。

### 5.3 技能 zip 导入 + 新建链
- 桌面：`apps/desktop/renderer/features/skills/NewSkillModal.tsx:86-119`（预检）、`:121-223`（提交）。
- 手机：`apps/mobile/src/lib/hooks/skills/use-skill-zip-pick.ts:14-38`（预检）+ `apps/mobile/src/screens/skills/SkillFormScreen.tsx:240-311`（提交）。
- 步骤同构：选文件 → `SkillZip.preview` → zip 根缺 SKILL.md 报 `ui.skills.zip_root_missing`（desktop:108 / mobile:30）→ 预填 name/description；提交 = 域内查重（desktop:140-146 / mobile:247-259）→ 保留名门（desktop:150-158 / mobile:264-268）→ 技能根 join 技能名（desktop:163-176 经 `ipcVfsResolveRoot`+`ipcVfsPath`，mobile:269-273 经 `VfsRoots.skillRoot`+`Path.join`）→ zip 落盘（desktop:177-185 / mobile:274-278）→ 表单值与 zip 元数据不一致时 `SkillFrontMatterValues.rewrite` 覆写 SKILL.md → 手建走 `NewSkillDoc.build` 落盘（desktop:207-212 / mobile:294-300）。
- 差异：① mobile 重写含 displayName（286），desktop 只 name/description（196-199）；② mobile 新建正文用 `'mobile'` 变体（294），desktop 用缺省 `'desktop'` 变体（211）；③ 落盘通道 desktop 三次 IPC，mobile 本地仓储一行 `vfsIo.import`。

### 5.4 VFS zip 导入导出链
- 桌面：`apps/desktop/src/main/ipc/handlers/vfs.ts:394-445`（exportZip）、`:447-464`（importZip）+ `apps/desktop/src/main/services/vfs-zip.service.ts:21-47`。
- 手机：`apps/mobile/src/lib/repository/vfs-io/impl/vfs-io.repository.ts:106-164`（pickImportBytes）、`:171-203`（importBytes/exportBytes）。
- export 步骤同构：`VfsZipPath.resolveDirectoryPath` → core 导出字节 → `VfsZipArchive.assert` → `VfsZipPath.baseNameFromPath` 命名回退 → 平台另存。
- import 步骤同构：选文件读字节 → `VfsZipArchive.assert` → core `vfsIo().import` 确认协议。
- 差异：① 断言深度 desktop `'magic'`（vfs-zip.service.ts:29,36、vfs.ts:409）、mobile `'complete'`（vfs-io.repository.ts:153,188）——core `vfs-zip-archive.ts:4-8` 声明这是既定行为不是漂移；② 命名回退 desktop 多一级「项目根→项目名」（vfs.ts:416-429），mobile 两级（覆盖名 > 末段 > workspace.zip，192-193）；③ desktop 把未确认映射回 `VFS_ZIP_NOT_CONFIRMED` 错误（vfs-zip.service.ts:43-45），mobile 透传 needs-confirm 交上层。

### 5.5 智能排序规则 YAML 导入导出链
- 桌面：`apps/desktop/src/main/ipc/handlers/smart-sort-rule.ts:180`（export stringify）、`:197-202`（import parse → importRules → `Errors.normalizeSmartSortImport`）。
- 手机：`apps/mobile/src/lib/service/smart-sort-rule/impl/smart-sort-rule.service.ts:27-47`。
- 步骤逐一同构（parse → core importRules → normalizeSmartSortImport / core exportRules → stringify → 保存框），差异仅平台壳与文件名常量。

### 5.6 智能排序编辑器「测试预览」链
- 桌面：`apps/desktop/renderer/features/settings/SettingsViews.tsx:2373,2403,2524`（PatternInput.parse）→ `ipcSmartSortRuleMatch` → `apps/desktop/src/main/ipc/handlers/smart-sort-rule.ts:163`（SmartSortPattern.match）→ renderer `SettingsViews.tsx:2435`（SmartSortHighlight.splitSegments）。
- 手机：`apps/mobile/src/screens/smart-sort/SmartSortRuleEditorScreen.tsx:174,237`（parse）→ `:240`（match，本地）→ `:291`（splitSegments）。
- 同一 parse→match→split 三段链两端各接一遍；desktop 隔 IPC 边界（match 在 main），mobile 全本地。

### 5.7 真实提示词预览链（最大单点镜像）
- 桌面：`apps/desktop/src/main/services/prompt-preview.service.ts:31-93`；手机：`apps/mobile/src/lib/service/chat/impl/prompt-preview.service.ts:46-92`。
- 九步逐一对应：`agentRulesService.resolveForProject` → sessionPromptInput build → 弃权 AssertionError（desktop:46 / mobile:58，连注释都逐字相同）→ `resolveToolRegistry` 判 `SKILL_TOOL_NAME` → `effectiveSkills` 技能索引 → `getSessionAgentConfig` → `PromptService.resolvePreviewThinkingContext` → `ThinkingContext.applyForLlm`（desktop:82 / mobile:80）→ `PromptService.previewTurns`。
- 差异：两端各持本地常量 `SKILL_TOOL_NAME = 'skill'`，注释同文「与 core skill-tool 的 SKILL_TOOL_NAME 同值（core 未公开导出，本地常量）」（desktop:23-24 / mobile:14-15）。

### 5.8 token 占用标签拼装（小）
- 桌面：`chat-prompt-tokens.service.ts:144-145`；手机：`chat-prompt-tokens.service.ts:143-144`。同为 `TokenFormat.sourceBadge` + `TokenFormat.contextUsageLabel` 两行。

### 5.9 聊天链接点击意图
- 桌面 renderer：`apps/desktop/renderer/features/chat/chat-link-route.ts:51-70`；手机：`apps/mobile/src/lib/logic/chat/chat-link-nav.ts:33-70`。
- 三步同构：`isHttp` → external；`resolve` → none；目标探测 → preview / not-found（弹「路径不存在」）。
- 差异：探测位置——desktop 经 `ipcVfsResolveChatLink` 由 main 探（chat-link-route.ts:57-62），mobile 本地探会话/项目 workplace 前缀（chat-link-nav.ts:46-48，Path.join + vfs 探测）。

### 5.10 云同步远端 rev 读取（小）
- 桌面：`apps/desktop/src/main/services/cloud-sync.service.ts:175`；手机：`apps/mobile/src/lib/service/cloud-sync/impl/cloud-sync-coordinator.ts:92`（`readRemoteRev` 内，函数见该文件 `:68`）。
- 同构：取 status.json 字节 → 解码 → `JSON.parse` → `CloudSyncStatusParser.parse` → 回 rev。

### 5.11 澄清：不是双写的对照项
- **更新检查不是镜像**：两端都是一行平台壳（`update-check.service.ts:11-14`、`check-for-updates.ts:13`），共享逻辑已单源在 core `UpdateCheck`。
- `MessageBodyText`/`MessageMetadata` 只有桌面 main 在 DTO 组装里用，手机端走 webview 行渲染，不构成双写。
- `AttachmentScanner` 的 core 侧（run-agent-turn / attachment-hydrator 等）是唯一扫描实现；手机 `composer-send-scan.ts` 是在其上叠加的区间扫描编排（单端逻辑，非镜像）。

### 5.12 core 零件的「端内镜像副本」（单端复刻 core）
- 手机 webview：`apps/mobile/src/web/chat-transcript/webview/runtime/util/skill-tool-ref.ts` 自述是 core `SkillToolRefResolver` 的 WebView bundle 镜像（`:1-14` 镜像原因：core 叶子不进 webview 构建白名单）；`SKILL_TOOL_NAME`（:18）、`REF_ACTIONS`（:21-26）、`resolve`（:33-59）与 core `skill-tool-ref.ts:17-20,44-59` 逐语义对应，靠「镜像纪律」注释维持一致。
- 桌面 renderer：`apps/desktop/shared/logic/format-token-count.ts:7` 是 core `TokenFormat.count` 的结构等价镜像（`:1-6` 注释：X1 门禁禁 renderer import core，「修改任一份时同步另一份」——注意其注释指向的 core 路径 `internal/common/token-format.ts` 已迁到 `api/common/token-format.ts`，注释过期）。

## 6. 任务给定的已知线索核实（题 5）

1. **「ComposerSendPolicy / composerAtPath / composerChips / ChatLinkResolver / VfsToolFilePath / SmartSortPattern / SkillZip / NewSkillDoc / TokenFormat / UpdateCheck 在核心包内部零使用」——全部属实**（core `api` + `internal` 生产 import 为零；逐项证据见 §2 表 6/7/8/10/15/22/20/21/34/35 行）。补全：同批零件里 `AttachmentScanner`、`MessageBodyText`、`MessageMetadata`、`SkillToolRefResolver`、`ThinkingContext`、`CurlImport`、`SkillFrontMatterValues`、`AgentYamlCodec`、`EntryNameValidator`、`AgentPromptLayoutValidate`、`CloudSyncStatusParser`、`VfsZipPath`、`IncrementalTokenCounter`、`OpenAiStyleMessageCount` **有** core 内部使用者（§2 表对应行）——「整段撤成公共层直出」里只有一半是真的零内部使用。
2. **`packages/core/src/api/service/chat/index.ts` 开头自述**——属实：`:5-18` 列明 ComposerSendIntent 服务、ChatParts 的 composerAtPath / composerChips / ChatLinkResolver / SkillToolRefResolver / MessageMetadata / VfsToolFilePath、AttachmentScanner.mergeAttachments（改 mergeByPath）、RollbackConfirmView 等改 common 直出。同口径自述另见 `api/service/skills/index.ts:4-5`（SkillFrontMatterValues/NewSkillDoc/SkillZip）、`api/service/search/index.ts:4`（CurlImport 经 SearchParts 转调）、`api/service/tokenizer/index.ts:4-8`（ChunkCount/OpenAiStyleMessageCount/IncrementalTokenCounter/SlidingTokenRate）、`api/service/agent/index.ts:8-10`（AgentDefinitionWire/DefaultAgentDefinition/两件 labels）。
3. **手机端 `lib/logic/chat/composer-send-scan.ts` 自己拼发送附件链**——属实：`:55-123` 三段编排（区间扫描 `ChatAttachmentScanService.scanAttachments` → 掩码全量扫描 → `AttachmentScanner.mergeByPath` 合并 + trim 坐标换算），消费点 `useChatComposerController.ts:499`。
4. **两端智能体 YAML 导入链各写一遍**——属实（§5.1，四步逐一同构）。
5. **技能导入新建链各写一遍**——属实（§5.3，预检+提交两段八步同构）。
6. **zip 导入导出链各写一遍**——属实（§5.4，export/import 各四步同构，深度/命名/确认协议三处实质差异）。
7. **桌面端有两份同名 AGENT_LIST_LABELS**——属实：`apps/desktop/shared/config-forms/ui-labels.ts:10-13`（本地定义，key 走 renderer catalog `ui.provider.needs_fix` / `ui.agent.max_steps_value`，经 `config-forms/index.ts:2` 转出但**零消费**，是死导出）与 `apps/desktop/shared/logic/stored-config-validity.ts:30-34`（core descriptor 经 `coreT` 翻译的活版本，`SettingsViews.tsx:90,981` 消费）。
8. **手机端 webview 层手维护 SkillToolRefResolver 镜像副本**——属实（§5.12 第一条）。
9. **两端智能排序编辑器各写一遍**——属实（§5.6；另有 §5.5 的 YAML 导入导出链同构）。

补充核实出的注释失真（方案撰写时别按零件注释定位调用方）：
- `composer-at-path.ts:29,49,76`、`composer-chips.ts:11`、`composer-send-policy.ts:28`、`resolve-chat-link-target.ts:36,113`、`skill-tool-ref.ts:42` 的 keep-public 注释都声称「唯一生产调用方 api/service/chat 的 chat-parts.service / composer-send-intent.service」——`chat-parts.service.ts` 现已不 import 这些零件（文件头 `:4-6` 自述已改 common 直出），注释指向的服务成员已不存在。
- `chunk-count.ts:56` 的 keep-public 注释声称唯一调用方是 `default-prompt-usage.service`——该文件只 import `OpenAiStyleMessageCount`（`:16`），实际消费者是驱动包。

## 7. 不确定项（交给方案撰写者）

1. **零件注释与实况的偏差**（§6 末两条）：我按 import 扫描判定为零引用；若存在动态 import / 字符串拼路径的引用通道，脚本扫不到（全仓 grep 未见）。
2. **`TokenFormat` 的归属**：rules.md §六.1 拍板「token K/M 展示可留前端」，但它现在 core 公共层与桌面 renderer 镜像（`format-token-count.ts`）并存两个真源；方案要决定是「core 保留 + 撤镜像」还是「整体撤前端」——这是口径题不是事实题。
3. **`UpdateCheck` / `userVfsUnifiedToolTurnFlag` / `SqliteBackupHeader` / `SqlTemplateParser`** 四件经 common 桶转出的 internal 定义件，在 rules.md §三口径下分别踩线程度不同（update-check 已有 §六.2 拍板；旗标与备份头是 infra/业务混体）——事实已列 §1，归类留给方案。
4. **桌面 renderer 的 X1 门禁**是 shared 转发层与镜像存在的根因（`shared/logic/chat.ts:1-3`、`format-token-count.ts:3-5`）；「服务一行转调」在 renderer 侧能否落地，取决于是否放宽该门禁——本摸底不替方案下结论。
5. **mobile webview 的 SkillToolRefResolver 镜像**消除路径依赖 webview 构建白名单（`scripts/build-webview.mjs` 的 `WEBVIEW_CORE_ALLOWLIST`）是否放开纯函数叶子，未验证构建脚本现状。
