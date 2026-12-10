# 服务分层整改方案（service-rules spec，按 rules.md 口径重写）

> 2026-12-10。worktree `D:/worktree/di`，分支 `plan/service-rules`。本文件**整体替换**旧版（旧版方向是「逻辑搬进服务、纯规则进公共层」，与现规则页相反，已作废）。
> 唯一规则依据：同目录 `rules.md`（已全文通读）。现状依据：同目录 `r2-inventory-common.md` / `r2-inventory-mobile.md` / `r2-inventory-core.md`（下文简称「底账」，引用处标 底账+章节号），关键条目已由本方案对照源码复核，复核过的标注「本轮实查」，只来自底账的标注「底账」。
> 负责人已拍板、本文只执行不翻案的边界：①纯展示格式化留前端；②应用更新检查留前端；③手机端 lib/manager 六文件不动；④现有「服务转调管理器」结构不动，只改谎报类型的字段。
> 行号均为本分支工作区实读行号。
> r2 修订（2026-12-10 第二稿）：吸收四路审查全部阻断项（14 条，逐条实核后修订）与中等项（11 条全部采纳，其中「mobile 设默认校验行为对齐」衍生裁决 Q8）；新增裁决 Q7-Q9（来自审查员）。
> r3 修订（2026-12-10 第三稿）：吸收第二轮四路审查 7 条阻断（R19 超集签名、runtime 切片门面、装配接缝工厂留桶、abort 台账与分派面、R13 成员补齐、workplace 拆两路、api/factory 派单）与 12 条中等（全部采纳）；新增裁决 Q10-Q13（来自审查员）；守卫扩为 G-A~G-G。
> r4 修订（2026-12-10 第四稿）：吸收第三轮四路审查 6 条阻断（vfs-entry 改类缩壳不整删、取消三件平移 api/common、G-A② 双说明符、desktop runtime 新增九字段、A12 单双引号正则）与 10 条中等（全部采纳：回滚清草稿升 Q14、parser 归 component、skill-ui 契约测试、provider 不加门面升 Q15、state 数字 21/22、abort 登记点 6 文件、sessionKkv 台账补全、账本 37/13-7 复核、G-B 面收缩升 Q19、runtime 6 文件派单）；新增裁决 Q14-Q19（来自审查员，裁决节现共 13 条来自审查员）。

---

## 0. 白话：这次要改成什么样

现在这套代码有个根本问题：**该住在核心包内部的东西被摆在了门口**。三件套：第一，「门面上摆摊」——三十来个认识提示词、消息、文件树、技能、智能体、规则的零件（YAML 编码器、发送门闩、附件扫描器这些）直接住在公共层 `api/common` 里，两端绕过服务伸手去拿；第二，「各自开火」——同一套业务流程（智能体导入导出、技能 zip 导入、提示词预览九步链、数据库备份替换回滚……共十几套）桌面和手机各抄了一份，改一处忘一处；第三，「钥匙随便配」——搜索引擎配置、MCP 配置、压缩条件、密钥库、取消登记表这些内部状态被当成字段塞进两端 runtime，应用的处理器直接摸存储。这次整改就是把这三件事反过来做：**摆摊的全部收进核心包内部，由各域已有服务的成员（方法）往外递；每套业务流程只在核心包写一份，落在管理器里，两端（桌面 IPC 处理器、手机端服务）只剩一行转调；存储全部躲到服务背后，应用只能经服务方法读写**。同时把服务的「形状」立正：换名导出的假服务改成真类，谎报类型的字段改成真实类型（持有管理器就标管理器），工厂只准返回服务接口，手机端的 `createXxx(deps)` 工厂函数全部改成类。**行为一根手指都不动**：错误文案、键名、断言深度、文件命名链这些两端差异都是既定行为，原样保留。

---

## 一、公共层清空业务零件

### 1.1 判定口径

- **准入测试**（rules §三）：零件只要认识「提示词、消息、文件树、技能、智能体、规则」任一概念，就是业务零件，必须离开 `api/common`，收回核心包内部（零件归 `internal/domain/component/<域>/`，管理器形态归 `internal/domain/manager/<域>/`），经**已有域服务**的成员暴露，**不为它们新建服务**。
- **留任者**（准入通过，留在 `api/common`，见裁决 Q3）：`TokenFormat`（token-format.ts:58，K/M 数值格式化，不含任何上列概念）、`UpdateCheck`（update-check.ts:152，GitHub/版本比较，属应用基建；「更新检查」的触发/忽略/搁置策略本就在两端前端，边界②不受影响）、tokenizer 四件 `ChunkCount` / `OpenAiStyleMessageCount` / `IncrementalTokenCounter` / `SlidingTokenRate`（index.ts:71-74，tokenizer 机制件，消费方是核心内部 + 两个 tokenizer 驱动包，驱动包必须能从公开面取用；`chunk-count.ts:56` 声称 default-prompt-usage.service 是调用方的注释失真，随本轮修正为「驱动包消费」——底账 §2 注记已核实该服务只 import OpenAiStyleMessageCount）、**取消机制三件 `AbortError` / `AbortScopeFactory` / `RequestAbort`**（第四轮审查补全：index.ts:116,120,124 经桶转出、定义体在 internal——无状态通用取消件，不含业务概念，两端生产消费 desktop 6+4+2 / mobile 8+6+5 文件；**定义体随本稿物理平移进 api/common**（`AbortError`→`api/common/errors/`、`AbortScopeFactory`→`api/common/cancel/create-abort-scope.ts`、`RequestAbort`→`api/common/cancel/request-abort.ts`，与横向工具「平移进本目录」同一既定模式），internal 侧消费改引新路径，桶转出改本地路径——裁决 Q16 确认此平移方案）。
- **边界①执行**（rules §六.1 点名「规则编辑器里 /pattern/flags 的输入回显与高亮」）：`PatternInput` 与 `SmartSortHighlight` 是纯展示件，**撤出核心包，两端各持一份本地拷贝**（mobile → `apps/mobile/src/lib/logic/smart-sort/parse-pattern-input.ts` + `split-smart-sort-highlight-segments.ts`；desktop renderer → `apps/desktop/shared/logic/smart-sort/` 下同名两件）。原核心包文件删除。两端各补一个金样值测试（固定输入断言固定输出）防漂移。
- 零件里**纯数据类型**（`MessageMetadata`、`RollbackConfirmDescriptor`、`SkillZipPreview`、`SkillDocBodyVariant`、`CloudSyncStatus`、`ChunkCountStats` 等）随服务签名对外时，类型上移 `api/model/<域>/`（数据类型是 rules 允许的公开面第二样）。

### 1.2 逐零件处置表

「两端调用点」为本轮 grep 实测的生产文件数（命令与完整清单见 §十二自查）。

| # | 零件（现位置） | 内部去向 | 暴露服务成员 | 两端调用点 → 改法 |
|---|---|---|---|---|
| 1 | `AgentYamlCodec`（api/common/agent/agent-yaml-codec.ts:20） | internal/domain/component/agent/ | 不单独暴露——被 §二 R1 的 `exportYaml`/`importYaml` 编排内部使用（AgentRegistryManager 已在用，agent-registry.manager.ts:16） | 桌面 1 文件、手机 1 文件 → 改调服务编排成员 |
| 2 | `AgentDefinitionWire`（agent/assess-agent-definition-wire.ts:23） | 并入 internal/domain/component/agent/stored-config-validity/（该目录 index.ts:8 现在就是从 common 反向转出，收回后改本地导出） | `AgentRegistryService.assessStoredConfig(definition): StoredConfigAssessment`（同步） | 桌面 1（agent-registry.ts:80）、手机 3（AgentList/useAgentEditorFormState 等）→ 改调服务成员 |
| 3 | `DefaultAgentDefinition`（agent/build-default-agent-definition.ts:9） | stored-config-validity/ 同目录 | `AgentRegistryService.defaultDefinition(preservedName?: string): AgentDefinition`（同步返回默认模板，不落盘；createBlank 内部同用它——核心一份真源） | 手机 2 文件 → 改走 createBlank（AgentEditorForm.tsx:84 第三份副本删）；**桌面 renderer 有真实消费**（本轮实查 AgentEditorView.tsx:59,448「覆盖为默认模板」流程）→ 改经 IPC 端点取 `defaultDefinition(preservedName)`（同步构造改异步取，裁决 Q9）；shared/logic/stored-config-validity.ts:36 的转出撤、:13 的 import 随撤 |
| 4 | `StoredConfigLabels`/`STORED_CONFIG_LABELS`/`AGENT_LIST_LABELS`（agent/labels.ts:13,28,41） | stored-config-validity/ 同目录 | `AgentRegistryService.storedConfigLabels(): StoredConfigLabelDescriptors`（descriptor 原样出，两端自译） | 手机 2 → 改调服务成员；桌面 SettingsViews.tsx:90,981 同步渲染消费 → 挂载期一次 IPC 取 descriptor 后同步用缓存（裁决 Q9）；shared/logic/stored-config-validity.ts 保留翻译壳改吃 IPC 数据；shared 死导出 ui-labels.ts:10-13 第二份 AGENT_LIST_LABELS **删除**（底账线索 7 实证零消费） |
| 5 | `BuiltinToolProbe`（agent/builtin-tool-probe.ts:15） | internal/domain/component/agent/ | 不单独暴露——探针名单改由 core 在 upsert/importYaml 内部自算（现两端各传一份 `BuiltinToolProbe.registry().list()`，见 agent-registry.ts:154 与 agents.service.ts:153）；`api/service/agent/impl/agent-parts.service.ts:18` 的既有服务内消费随迁。实施时 grep `registeredToolNames` 全部调用点：若只有两端传探针名单，则 upsert/update 的该参数内化删除；若有其他语义调用方，保留参数并另出 `registeredToolNames(): string[]` 成员 | 桌面 1、手机 3 → 传参删除/改调服务 |
| 6 | `composerAtPath`（chat/composer-at-path.ts:13） | internal/domain/component/chat/ | `ChatPartsService` 吸收其全部成员，**成员名逐字保留**（chat-parts.port.ts:27 接口扩员） | 手机 3（useChatComposerController:41,711,724、FileReferencePicker:113、PromptEditorScreen:111）、桌面 5（renderer 3 件经 shared 转发 + shared/logic/chat.ts:13）→ 手机改经 chat 服务行；renderer 改经新增 IPC 端点（§2.3）；`lib/logic/chat/composer-at-path.ts:4` 的 re-export 文件删除 |
| 7 | `composerChips`（chat/composer-chips.ts:8） | 同上 | `ChatPartsService` 吸收（成员名逐字保留） | 手机 1、桌面 2 → 同上 |
| 8 | `ComposerSendPolicy`（chat/composer-send-policy.ts:25） | 同上 | `ChatAttachmentScanService.evaluateSendIntent(input): ComposerSendIntent`（同步；输入/结果类型定进 api/model/chat，现两个同名类型全仓零消费随删——底账 §2 注记） | 手机 1（useChatComposerController:604）、桌面 3（ChatComposer 经 composer-send-intent.ts:4）→ 手机改经 chat 服务行；renderer 改 IPC 端点 |
| 9 | `AttachmentScanner`（chat/attachment-scanner.ts:23） | internal/domain/component/chat/（internal 已有 3 个管理器在用：attachment-hydrator/prompt-assembler/subagent-tool，底账 §2 行 9） | 不单独暴露——被 §二 R8 `scanForSend` 编排内部使用；`composer-scan.service.ts:7`（对象字面量服务）改类后照常内部转调 | 手机 1（composer-send-scan.ts:22,120，随 B12 下沉消亡）；桌面 0 |
| 10 | `ChatLinkResolver`（chat/resolve-chat-link-target.ts:32） | internal/domain/component/chat/ | `ChatPartsService` 吸收 resolve 成员 + §二 R9 `chatLinkRoute` 编排成员 | 手机 3、桌面 5 → 手机改经 chat 服务行；桌面 main.ts:129,134 与 renderer 改调服务/IPC |
| 11 | `SkillToolRefResolver`（chat/skill-tool-ref.ts:22） | internal/domain/component/chat/ | `ChatPartsService` 吸收（成员名逐字保留）；internal 现有消费者 build-tool-result-block.manager.ts:15 随迁 | 手机 2、桌面 2 → 手机改经 chat 服务行；renderer 改 IPC 端点（message-blocks 批量解析）；**mobile webview 镜像** apps/mobile/src/web/chat-transcript/webview/runtime/util/skill-tool-ref.ts：向 `build-webview.mjs` 的 `WEBVIEW_CORE_ALLOWLIST`（:75）增登新内部路径后删镜像——该清单已有收录 internal 零件的先例（`internal/domain/component/chat/message/attachment-path.js`，本轮实查 build-webview.mjs:86）；若构建映射走不通，保留镜像并加金样对照测试（裁决 Q6 附带确认） |
| 12 | `MessageMetadata`（chat/message-metadata.ts:38） | internal/domain/component/chat/（类型 `MessageMetadata`/`VFS_SEMANTIC_KINDS` 上移 api/model/chat） | `ChatPartsService` 吸收 read 成员 | 桌面 3（messages.ts toDto 等）、手机 0 → 桌面 main 改调服务（进程内直调） |
| 13 | `AttachmentXmlCodec`——不在桶里，但其服务出口 attachment-xml-codec.service.ts:12-16 是对象字面量（§五处置） | internal/domain/component/chat/（本体已在 component/chat/attachment-xml-codec.ts，服务改类转调即可） | 既有 `AttachmentXmlCodec` 单例名保留、改类实例 | 消费面零改动 |
| 14 | `RollbackConfirmView`（chat/rollback-confirm.ts:38） | internal/domain/component/chat/（descriptor 类型上移 api/model/chat） | `ChatPartsService` 吸收（成员名逐字保留） | 手机 1、桌面 2 → 手机改经 chat 服务行；renderer 改 IPC 端点 |
| 15 | `MessageBodyText`（chat/message-body-text.ts:23） | internal/domain/component/chat/ | `ChatPartsService` 吸收 fromBlocks 成员；internal 9 处消费者随迁（底账 §2 行 14） | 桌面 1（messages.ts:44）、手机 1（chat-prompt-tokens.service.ts:26,289——随 B6 下沉消亡） |
| 16 | `VfsToolFilePath`（tool/vfs-tool-file-path.ts:10） | internal/domain/component/chat/（工具卡路径件与 chat 卡片件同域） | `ChatPartsService` 吸收 | 手机 1、桌面 2 → 同 composerAtPath 通道 |
| 17 | `ThinkingContext`（prompt/apply-thinking-context-for-llm.manager.ts:40） | internal/domain/component/prompt/apply-thinking-context-for-llm.ts（**纯规则归零件层**：无状态 view-time 映射，rules §五；搬家同时剥掉 `.manager` 文件名后缀——原文件名是错层历史，不构成住 manager 层的理由）；internal 消费者 agent-runner.manager.ts:28 与 §二 R6 新 prompt-preview.manager 改引新路径（manager→component 方向合法） | 不新增成员——两端预览服务随 §二 R6 下沉后失去直调需求 | 桌面 1、手机 1（各自 prompt-preview 服务）→ 随 R6 下沉消亡 |
| 18 | `AgentPromptLayoutValidate`（prompt/validate-agent-prompt-layout.ts:36） | internal/domain/component/agent/（internal 消费者 agent-definition.schema.ts:10） | `AgentRegistryService.validatePromptLayout(...)`（签名以现零件成员为准；定在 Registry 域使手机端 agentsRepo 通道现成可用，审查修正——原定 AgentRulesService 无手机端触达通道） | 手机 1（lib/logic/agents/agent-editor-state.ts:3）→ 经 agents 服务行（agentsRepo）改调；desktop shared/config-forms/agent-editor-state.ts:3 → renderer 保留本地「表单→layout 映射」（表单展示逻辑），校验调用改 IPC 端点 |
| 19 | `CurlImport`（search/curl-import.ts:59） | internal/domain/component/tool/search/（消费者 search-config.manager.ts:31,389 在此域） | `SearchPartsService.parseCurlImport(text)`（search-parts.service.ts:15 对象字面量改类后扩员） | 桌面 2（SearchEngineDetailView:505 经 shared 转发）、手机 0 → renderer 改 IPC 端点 |
| 20 | `SkillFrontMatterValues`（skills/with-skill-front-matter-values.ts:29） | internal/domain/component/skills/（internal 消费者 skills.manager.ts:37,527、skill-renamer.ts:27,104） | 不单独暴露——被 §二 R2 `importSkillZip`/`createSkillDoc` 编排内部使用 | 手机 2、桌面 3 → 随 R2 下沉改调服务 |
| 21 | `NewSkillDoc`（skills/build-new-skill-doc.ts:27） | 同上 | §二 R2 `createSkillDoc`（bodyVariant 参数保留 desktop/mobile 两变体差异） | 手机 2、桌面 3 → 同上 |
| 22 | `SkillZip`（skills/preview-skill-zip.ts:34） | 同上 | §二 R2 `previewSkillZip` | 手机 1、桌面 2 → 同上 |
| 23 | `SmartSortPattern`（smart-sort-rule/match-smart-sort-pattern.ts:69） | internal/domain/component/smart-sort-rule/ | §二 R5 `SmartSortRuleService.matchPattern` | 桌面 2（main handler:163 + renderer 经 shared）、手机 1 → 两端改调服务成员（renderer 原本就走 IPC，通道不变） |
| 24 | `SmartSortHighlight`（smart-sort-rule/split-smart-sort-highlight-segments.ts:35） | **删除，两端各持本地拷贝**（§1.1 边界①） | ——（展示件不进服务） | 手机 1、桌面 2 → import 改本地拷贝 |
| 25 | `PatternInput`（smart-sort-rule/parse-pattern-input.ts:26） | 同上 | 同上 | 手机 1、桌面 2 → 同上 |
| 26 | `EntryNameValidator`（vfs/validate-entry-name.ts:27） | internal/domain/component/vfs/（internal 消费者 vfs.manager.ts:13 等） | `VfsPartsService.validateEntryName(name)`（vfs-parts.service.ts:16 改类后扩员） | 手机 1（VfsFileManager:278）、桌面 1（workspace-actions 经 shared/logic/vfs.ts:11）→ 手机改经 vfs 服务行；renderer 改 IPC 端点，shared/logic/vfs.ts 保留 descriptor→文案 翻译壳（消费服务返回的 descriptor） |
| 27 | `VfsErrorForUser`（vfs/format-vfs-error-for-user.ts:43） | internal/domain/component/vfs/ | `VfsPartsService.formatErrorForUser(error)`（返回 descriptor，两端翻译壳保留） | 手机 1（format-error.ts:21）、桌面 1（shared/logic/vfs.ts:14-16）→ 改调服务成员，翻译壳不动 |
| 28 | `VfsZipPath`（vfs/vfs-zip-path.ts:14） | internal/domain/component/vfs/（internal 消费者 vfs-zip-io.manager.ts:15 等） | 不单独暴露——§二 R3 zip 编排内部使用 | 桌面 1（vfs.ts:402,412）、手机 1（vfs-io.repository.ts:179,192）→ 随 R3 下沉改调服务 |
| 29 | `VfsZipArchive`（vfs/vfs-zip-archive.ts:25） | 同上（断言随 R3 进核心，`assertDepth` 参数保两端差异，vfs-zip-archive.ts:4-8 本轮实查「既定行为」声明） | 同上 | 桌面 2（vfs.ts:409、vfs-zip.service.ts:29,36）、手机 1（vfs-io.repository.ts:153,188）→ 随 R3 下沉改调服务 |
| 30 | `CloudSyncStatusParser`（cloud-sync/cloud-sync-status.ts:55） | internal/domain/component/cloud-sync/（第四轮审查修正落点：无状态 zod 解析属纯规则，rules §五归零件层不进 infra；反向转出实查在 internal/infra/cloud-sync/index.ts:14，收回后改引 component 新路径；类型 `CloudSyncStatus` 上移 api/model/cloud-sync） | 不单独暴露——§二 R7 `readRemoteRev` 编排内部使用（internal coordinator :14 在用） | 桌面 1（cloud-sync.service.ts:175）、手机 1（cloud-sync-coordinator.ts:92）→ 随 R7 下沉改调服务 |
| 31 | `userVfsUnifiedToolTurnFlag`（经桶 index.ts:101，定义在 internal/infra/config） | 留在 internal/infra 原处，**撤桶导出** | `UserVfsTurnService.refreshUnifiedToolTurnFlag(): Promise<void>` + `isUnifiedToolTurnEnabled(): boolean`（新成员；旗标单例只经该服务触达） | 桌面 2（vfs.ts 5 处判读 + create-desktop-runtime.ts:45——vfs.ts 判读随 §二 R4 下沉进核心管理器内部读旗标；create-desktop-runtime 是**装配面**，直调服务成员合法）→ runtime 装配改调服务成员；手机 2（create-mobile-runtime.ts:79 装配面直调合法、files.service.ts:7,61-62 是服务 impl 值引）→ files.service 改经 §3.2 新增 `userVfsTurnRepo` 仓储行 |
| 32 | `SqliteBackupHeader`（经桶 index.ts:97，定义在 internal/infra/db-backup） | 留在 internal 原处，**撤桶导出** | 不单独暴露——§二 R10 备份编排内部使用 | 桌面 1（db-backup.service.ts:15）、手机 1（db-backup.service.ts:16）→ 随 R10 下沉消亡 |
| 33 | `SqlTemplateParser`（经桶 index.ts:93） | 留在 internal 原处，**撤桶导出**；tdbc-conformance 套件（index.ts:85-86 自述的唯一消费方，属 core 测试）改从 internal 直引 | —— | 两端 0 |
| 34 | `TokenFormat` / `UpdateCheck` / tokenizer 四件 | **留在 api/common**（裁决 Q3） | —— | 两端消费不变（TokenFormat 手机 9 文件本轮实测，桌面 main 1 + renderer 镜像） |

### 1.3 桶与出口收尾

- `api/common/index.ts:43-79` 域零件段整段删除；internal 转出**共 6 行**（第四轮审查修正计数，本轮实查）：`:93` SqlTemplateParser、`:97` SqliteBackupHeader、`:101` userVfsUnifiedToolTurnFlag 三行**撤除**（消费分别随 core 测试改直引、R10 下沉、R4 服务成员消亡；附带的守卫例外表 common 条目同批删）；`:116` AbortError、`:120` AbortScopeFactory、`:124` RequestAbort 三行**改本地路径**（定义体按 §1.1 平移进 `api/common`，转出语句改从本目录文件导出）。完成后 `api/common/index.ts` 对 internal 的 import 归零（相对路径与 `@/internal` 两种说明符都不再出现）。`:35` TokenFormat、`:83` UpdateCheck、`:71-74` tokenizer 四件保留。
- 清空后删除空目录：`api/common/{agent,chat,tool,prompt,search,skills,smart-sort-rule,vfs,cloud-sync}/`。`api/common` 保留：根通用件 + `errors/`、`cancel/`（新增，收平移的 AbortScopeFactory/RequestAbort）、`log/`、`i18n/`、`serialization/`、`tokenizer/`。
- 数据类型上移 `api/model/<域>/`：`MessageMetadata`、`VFS_SEMANTIC_KINDS`、`RollbackConfirmDescriptor/Kind`、`SkillZipPreview`、`SkillDocBodyVariant`、`ParsedPatternInput`（若两端拷贝需要共享形状则各端本地声明，不上移）、`CloudSyncStatus`、`ComposerSendIntent(Input)`（随 §二 R8 新定）。`chat-parts.port.ts:22` 对 MessageMetadata 的 type 转出改指 api/model。
- 注释失真同批修正：`chunk-count.ts:56`（调用方实为驱动包）、零件文件里指向已不存在服务成员的 keep-public 注释（composer-at-path/composer-chips/composer-send-policy/resolve-chat-link-target/skill-tool-ref 声称 chat-parts.service 是调用方，实况该服务已不 import 它们——底账 §6 末条，本轮采纳）、`api/service/chat/index.ts:5-18` 的「改 common 直接导出」自述整段重写为「零件收回 internal、经服务成员暴露」。

---

## 二、两端自拼的业务编排下沉

原则：每套编排 = 核心包**一个服务成员**（对外）+ **一个管理器方法**（内部实现）。桌面 IPC 处理器与手机端服务实现改后只剩一行转调；两端互为镜像的合并后只留核心包一份。成员签名在此定死，跨线（§九）按此执行。错误通道统一：服务返回 `Result`/`Outcome`，**两端现有错误文案映射原样保留**（桌面 YAML 前缀字符串 / 手机 descriptor key，红线 R8）。

| # | 编排（底账证据） | 核心服务成员（定名定签名） | 内部落点 | 桌面调用点改法 | 手机调用点改法 |
|---|---|---|---|---|---|
| R1 | 智能体 YAML 导入导出 + 新建空白 + 选择器行（底账 common §5.1/§5.2；本轮实查 agent-registry.ts:131-161、agents.service.ts:30-42,129-168） | `AgentRegistryService.createBlank(params: {mode?: AgentMode}): Promise<Result<{agentId: string; definition: AgentDefinition}, AppError>>`；`exportYaml(agentId): Promise<Result<{yaml: string; fileName: string}, AppError>>`；`importYaml(params: {agentId?: string; yaml: string}): Promise<Result<AgentDefinition, AppError>>`；`pickerRows(): Promise<Result<AgentPickerRow[], AppError>>`（过滤 `mode === 'subagent'`） | `AgentRegistryManager` 扩编排方法；默认模板统一用 internal 的 `DefaultAgentDefinition`；`AllocateAgentDisplayName` 收进 internal/domain/component/agent/（两端同构副本删除：mobile lib/logic/agents/allocate-agent-display-name.ts:13-28、desktop shared/config-forms/allocate-agent-display-name.ts:13-28，底账 mobile B5 实证逐字同构） | `agent-registry.ts` createBlank/exportYaml/importYaml/listPicker 四个 handler 方法改一行转调（保存/选择对话框留在 handler，文件名 `${agentId}.agent.yaml` 由服务返回的 fileName 提供）；`agent.ts:182-204` listPicker 改调 pickerRows | `agents.service.ts` 同四方法改一行转调（经 §三 agents 仓储行）；`AgentEditorForm.tsx:84` 第三份模板副本删除 |
| R2 | 技能 zip 导入 + 新建链（底账 common §5.3） | `SkillsService.previewSkillZip(bytes: Uint8Array): Promise<Result<SkillZipPreview, AppError>>`；`importSkillZip(params: {bytes: Uint8Array; name: string; displayName?: string; description: string}): Promise<Result<SkillImportOutcome, AppError>>`；`createSkillDoc(params: {name: string; displayName?: string; description: string; bodyVariant?: SkillDocBodyVariant}): Promise<Result<SkillImportOutcome, AppError>>` | `SkillsManager`（skills.manager.ts 已在用 SkillFrontMatterValues）；查重、保留名门、技能根 join、zip 落盘、front matter 重写全部进管理器 | `NewSkillModal.tsx:86-223` 的两段链改为：预检/提交各一次 IPC 端点（skills 域新增，§2.3）；desktop 不传 displayName、变体缺省 desktop——**两端差异全部由参数承载，行为不变** | `use-skill-zip-pick.ts:14-38` 改调 skills 服务（经仓储行）；`SkillFormScreen.tsx:240-311` 提交链改调 importSkillZip/createSkillDoc（mobile 传 displayName + `'mobile'` 变体） |
| R3 | VFS zip 导入导出链（底账 common §5.4） | `VfsIoService.exportZipArchive(params: {scope; path; fallbackName?: string}): Promise<Result<{bytes: Uint8Array; fileName: string}, AppError>>`；`importZipArchive(params: {bytes: Uint8Array; scope; targetPath?: string; assertDepth: 'magic' \| 'complete'}): Promise<Result<VfsZipImportOutcome, AppError>>` | `VfsZipIoManager`（vfs-zip-io.manager.ts 已在用 VfsZipPath）；命名链：末段 → 项目名 → fallbackName（desktop 现链 = 末段→项目名，mobile 传 `fallbackName: 'workspace.zip'` 且覆盖名作 fallbackName 传入——红线 R3）；断言深度按参数 | `vfs.ts:394-445` exportZip 与 `vfs-zip.service.ts:21-47`（整个文件可并入 handler）改一行转调（另存框/确认框留 handler）；`assertDepth: 'magic'`；desktop 把未确认映射回 `VFS_ZIP_NOT_CONFIRMED` 的分支保留在 handler（vfs-zip.service.ts:43-45） | `vfs-io.repository.ts:106-203` 改一行转调（该文件本就是手机端仓储，合规位）；`assertDepth: 'complete'` |
| R4 | 文件树写操作规则族（底账 mobile B-VFS + core §四.4：desktop vfs.ts write/remove/rename/ingest 与 mobile vfs-entry.service 是同一规则族两端各写，desktop rename 注释 :362-363 自认对齐 mobile） | `WorkplaceOpsService` 扩：`cycleFileInclusion(params)`（auto→show→hide→auto 循环）、`toggleDirRuleEnabled(params)`（根路径锁 `WORKPLACE_ROOT_RULE_LOCKED`）、`migrateRulesForRename(params)`（改名迁规则，失败只提示不推翻）、`setDefaultDirRule(params)`（建目录随建默认规则）、`moveEntriesBatch(params)`（自交拦截 + 保护路径校验 + 单项失败计 skipped + 批次末投影刷新）；`UserVfsTurnService` 扩：会话通道删除的「删后补 deleteRules、失败仅提示」补偿编排（现 mobile vfs-entry.service.ts:55-61 与 desktop vfs.ts:319-346 两份）；**通道分派（会话上下文 vs 普通写）随编排进核心**——`sessionContextOfPath` 判定本就是核心能力（desktop vfs.ts 现用 `VfsRoots.sessionContextOfPath`），mobile 端不再自判 | `WorkplaceManager`（workplace.service.ts:29 已如实标 manager）扩规则方法；会话通道补偿进 userVfsTurn 管理器（§五 5.3 新建） | `vfs.ts:262-294`（write）、`:319-346`（remove）、`:348-392`（rename）、`:160-238`（ingestBatch）四个 handler 段改一行转调；`workplace.ts:35-43` refreshRuleSnapshotAfterRuleChange（第四轮审查补漏：现喂 rt.sessionKkv 给服务，见 §4.1 SessionKkv 行）同批改一行转调；本地 `findEntryKindBeforeRename`/`walkDir` 等宿主适配器随编排进核心或改为注入端口 | **vfs-entry.service.ts 不整删（第四轮审查修正）**：`vfsEntries` 登记行（registry.ts:58,206）保留、文件改类（§5.5）并缩为逐方法一行转调——7 方法去处定名：`cycleFileInclusion/toggleDirRuleEnabled/moveBatch` → R4 五成员；`renameEntry` → `migrateRulesForRename` + 核心 rename；`deleteEntry` → 核心 delete + cleanupRules 事务（既有能力）；`createFile/createDirectory` → 核心 create + `setDefaultDirRule`；全部经 §3.2 的 vfs 仓储与 userVfsTurnRepo 取用；唯一消费者 `useVfsEntryActions.ts`（8 处 `Services.get('vfsEntries')`，本轮 grep 实证）**零改动**；toast/错误文案映射留在 hook（展示面）；`lib/logic/vfs/vfs-inclusion-cycle.ts` 删除（循环顺序进核心） |
| R5 | 智能排序 YAML 导入导出 + 测试预览 match（底账 common §5.5/§5.6） | `SmartSortRuleService.exportYaml(): Promise<Result<string, AppError>>`；`importYaml(text: string): Promise<Result<SmartSortImportOutcome, AppError>>`（parse→importRules→normalize 串进核心）；`matchPattern(params): Result<SmartSortPatternMatch, AppError>`（签名以 match-smart-sort-pattern.ts:69 成员为准） | `SmartSortRuleManager`/既有 repo 编排上移；SmartSortPattern 零件 internal 化 | `smart-sort-rule.ts:163,180,197-202` handler 改一行转调（match 原本就在 main，通道不变） | `smart-sort-rule.service.ts:27-47` 改一行转调；`SmartSortRuleEditorScreen.tsx:240` 改调服务（parse/split 两段留前端展示件） |
| R6 | 真实提示词预览九步链（底账 common §5.7，最大单点镜像，两端各 ~90 行） | `PromptService.previewRealTurns(params: {projectId: string; sessionId: string}): Promise<Result<PromptPreviewTurns, AppError>>` | 新 `internal/domain/manager/chat/prompt-preview.manager.ts`：resolveForProject → sessionPromptInput → 技能预算（对齐 run-agent-turn.service.ts:247-248 的既有 budget 逻辑，复用不重写）→ sessionAgentConfig → previewThinkingContext → `ThinkingContext.applyForLlm` → `PromptService.previewTurns`；`SKILL_TOOL_NAME` 用 core internal 常量（tool model 既有），两端本地常量删除（desktop prompt-preview.service.ts:23-24、mobile prompt-preview.service.ts:14-15） | `services/prompt-preview.service.ts:31-93` 缩为一行转调（服务文件保留为 main 侧壳） | `lib/service/chat/impl/prompt-preview.service.ts` 缩为一行转调（经 §三 prompt 仓储行）；budget/buildRealTurns 删除 |
| R7 | 会话提示词输入组装（底账 mobile B1 + core §四.3，两端同名同流程） | `PromptService.buildSessionPromptInput(params: {projectId: string; sessionId: string}): Promise<Result<LlmInput, AppError>>`；弃权通道保持现状（两端现抛 AssertionError，desktop :46 / mobile :58 连注释都逐字相同——保留该通道，边界 catch 不变） | 新 `internal/domain/manager/chat/session-prompt-input.manager.ts`：resolveForProject → 可见消息 → workplace 组装 → `PromptAssemble.assemble` → `PromptBuilder.llmInput`（零件全部现成，core runner 同源链在 run-agent-turn.service.ts:7-9 头注释） | `services/session-prompt-input.service.ts:42-125` 缩为一行转调 | `lib/service/chat/impl/session-prompt-input.service.ts:21-102` 整个 build 删除，缩为一行转调 |
| R8 | 发送链区间扫描 + 发送门闩（底账 mobile B12 + common §2 行 8/9） | `ChatAttachmentScanService.scanForSend(params: {sessionId: string; text: string; confirmedRanges: ReadonlyArray<{from: number; to: number}>}): Promise<Result<{attachments: MessageAttachment[]; excludedScanRanges: …}, AppError>>`（区间扫描 ∪ 掩码全量 → mergeByPath，即 mobile composer-send-scan.ts:55-123 三段链）；`evaluateSendIntent`（§一表 8） | 新 `internal/domain/manager/chat/composer-send-scan.manager.ts`（用 internal 化的 AttachmentScanner）；`excludedScanRanges` 终点消费不变（run-agent-turn.service.ts:923-925） | renderer `ChatComposer.tsx:410,431` 与 `composer-send-intent.ts` 改调 IPC 端点（evaluateSendIntent + scanForSend）；desktop main 无对应扫描链（渲染层不可对比，底账 mobile §6.1——desktop 若存在镜像，实施时同款并入） | `lib/logic/chat/composer-send-scan.ts` 删除；`useChatComposerController.ts:499-506,604` 改经 chat 服务行两成员；hook 只传草稿文本与区间 |
| R9 | 聊天链接点击意图三步（底账 common §5.9） | `ChatPartsService.chatLinkRoute(params: {target: ChatLinkTarget}): Promise<Result<{kind: 'external'\|'none'\|'preview'\|'not-found'; path?: string}, AppError>>`（resolve + 存在性探测经核心 VFS） | `ChatPartsService` 内部 + VFS 探测经既有 vfs 管理器；**mobile 本地探测（chat-link-nav.ts:46-48 会话/项目 workplace 前缀）与 desktop main 探测（ipcVfsResolveChatLink）统一为核心探测**——实施时先对拍两端现行为样例，差异写进红线 R11 验证 | `main.ts:129,134` 与 renderer `chat-link-route.ts:51-70` 改调服务/IPC；「路径不存在」文案映射两端保留 | `lib/logic/chat/chat-link-nav.ts` 链路改调 chat 服务行；toast 文案映射保留 |
| R10 | 数据库备份替换/回滚事务语义（底账 mobile B-备份：读快照→暂停重开→替换→清 wal/shm→恢复→失败分流，两端各写、注释互认同款） | `MaintenanceService.importBackupToPath(params)`：吸收整段事务语义；平台差异（连接重建、bak 路径、iOS copy）经注入端口（mobile db-backup.service.ts:164-169 的「mobile 必 rebuild」差异由端口实现承载） | `DatabaseBackupExport`（manager）扩编排；`SqliteBackupHeader` 断言随迁核心（断言位置逐字对应） | `services/db-backup.service.ts` 缩为「busy 令牌 + 一行转调」（:83-90 平台壳保留） | `lib/service/storage/impl/db-backup.service.ts` 缩为同款壳（平台段 blobFs/MobileDb 改端口实现） |
| R11 | AGENT_BUSY 维护守卫（两端各写：desktop db-maintenance.service.ts:41-42、db-backup.service.ts:279-280,306-307；mobile storage.service.ts:**42-43,60-61**（第三轮审查修正行号——原稿误抄底账旧值 :545-548/:563-565，该文件实查共 99 行、守卫在 :42-43 与 :60-61，本轮 grep 实证）、db-backup.service.ts:213-215,258-260） | `MaintenanceService` 各入口内部守卫（`agentActivity.isActive()` → `AGENT_BUSY`）；**注意服务不可调服务**：守卫经注入的 `AgentActivityTracker`（manager 层类，agent-activity-tracker.manager.ts）实现，装配点把同一 tracker 实例注入 maintenance 管理器 | DatabaseBackupExport/DbMaintenance 管理器 + 注入 tracker | 四处守卫删除，handler 透传服务返回的 `AGENT_BUSY` | 两处守卫删除，服务透传同错误键 |
| R12 | 云同步配置存取（两端各写：desktop services/cloud-sync-config.store.ts 244 行 + mobile cloud-sync-config.service.ts B3，底账 core §四.6/3.7/3.11） | `CloudSyncService.getConfig(): Promise<Result<CloudSyncConfig, AppError>>`；`saveConfig(input: CloudSyncConfigInput): Promise<Result<CloudSyncConfig, AppError>>`（校验四项非空 + UUIDv4 设备号生成 + 路径前缀归一 + 「已配置」判定）；`isConfigured(): Promise<boolean>`；`testConnection(): Promise<Result<CloudSyncTestOutcome, AppError>>`（S3 客户端拼装经注入端口）；`readRemoteRev(): Promise<Result<number, AppError>>`（§5.10 小镜像并入）；`syncNow` 签名不变 | **两个新管理器**（业务编排住管理器，rules §二；infra 协调器保持为 infra 引擎被管理器调用）：新 `internal/domain/manager/cloud-sync/cloud-sync-config.manager.ts`（吸收两端配置存取；KKV/SKSP 键与 ref 字面量**逐字迁移**，红线 R1）+ 新 `internal/domain/manager/cloud-sync/cloud-sync-flow.manager.ts`（pull/push 的记账、`syncBusy` 互斥、`DB_BACKUP_REPLACE_INCOMPLETE` 换代时序、readRemoteRev 编排——底账 mobile B4 的注释契约 :283-292 随迁）；`internal/infra/cloud-sync/impl/cloud-sync-coordinator.ts` 保持 infra 引擎身份被 flow manager 调用，**不再被服务直接驱动**（现 cloud-sync.service.ts:23-26 syncNow 现造协调器改为调 flow manager）；`syncNow` 签名不变 | `services/cloud-sync-config.store.ts` 整文件删除；`services/cloud-sync.service.ts` 的 :67/:315 现造与 :175 readRemoteRev 改调服务成员；:93-120 testConnection 平台段改端口 | `lib/service/cloud-sync/impl/cloud-sync-config.service.ts` 整文件删除（B3），调用点改经 cloud-sync 服务（经 §三 cloudSync 仓储行）；coordinator 缩为「平台 IO 端口组装 + 一行转调」（B4：记账/互斥/换代时序全部进核心 flow manager） |
| R13 | MCP saveServer/oauthStatuses/toolList + authorized（底账 core §四.5 + mobile B8） | `McpConfigService` 成员面（第三轮审查补齐，盖住两端全部消费）：①CRUD **逐字沿用 store 现名七成员**（`list`/`save`/`create`/`rename`/`remove`/`listDisabledTools`/`setToolDisabled`，mcp-config-store.port.ts:28-40 实查）——desktop :99/:165 与 mobile `mcp.create` 消费点零改动；②desktop saveServer 三分支编排收进定名成员 `upsertServer(params: {config: McpServerConfigInput; bearerKey?: string}): Promise<Result<McpUpsertOutcome, AppError>>`（create/save/换 ID rename 回滚三分支 + bearer 写入时机 + invalidate 全进核心，返回形状以 desktop handler 现响应为准）；③密钥与授权：`setBearerKey(serverId, key)` / `clearBearerKey(serverId)` / `oauthStates(): Promise<Array<{serverId; authorized}>>` / `authorized(serverId): Promise<boolean>`；④镜像：`prime()` / `reload()` / `listServersSync()` / `disabledToolsSync(serverId)`（首读失败空镜像继续、写成功必刷、reload 手动重读——行为红线 R2；desktop 44 行缓存包装 create-desktop-runtime.ts:64-108 与 mobile mcp-runtime.service.ts 镜像合并为核心一份）；⑤`renameServer` **去掉 `deps:{configStore}` 参数**（mcp-config.port.ts:43 现把存储穿在签名上，本轮实查）——服务内部持 store；连接管理器 invalidate 经注入回调。**mobile 切片重组映射**（mcp-runtime.service.ts 退役后）：`create` → ①的 `create`；`rename` → ⑤`renameServer`；`setEnabled` → 手机端切片薄壳组合（读 config 改 enabled 后调 ①`save`，现实现同款）；`connect` → 组合工厂 seam 的 `connectionManager`（平台接缝） | `DefaultMcpConfigService` 改类（§五）持 store | `mcp.ts` 的 saveServer 编排段（:105-158）改调 `upsertServer` 一行转调、oauthStatuses（:278-302）改 `oauthStates`、toolList（:211-224）改镜像读口；**:99 list 与 :165 remove 同名保留零改动**；`create-desktop-runtime.ts:64-108` 缓存包装删除，装配后 `await mcpConfig.prime()` | `mcp.service.ts:150-170` authorized 改一行转调；`mcp-runtime.service.ts` 整文件退役（缓存镜像已下沉），`McpRuntimeSlice` 由 §4.2 组合工厂 seam（configService/connectionManager/oauth）+ 上列成员重组；`McpServerDetailScreen.tsx:247,369,391,467` 四处直打 secretStore 改经 mcp 服务（§三 mcpConfig 仓储行）；OAuth deep link 平台段（mcp.service.ts:40-77,115-148）保留——平台能力 |
| R14 | run 生命周期与 run 态持久化（底账 mobile B11 + core §四.1/3.5/3.12） | `AgentTurnService` 扩：`isRunActive(sessionId): boolean`、`abortRun(sessionId): Promise<Result<void, AppError>>`（吃掉 desktop agent.ts:327/365/379 三处对 agentAbortRegistry 的直打，底账 core 3.5）；run 态持久化（starting 写入/250ms 写通/settle 落库/重启水合建 interrupted 单元）与受理门禁的**切分深度按裁决 Q2**：核心收「受理/状态机/写通/水合」，两端留投影/缓冲/通知/保活 | `session_run_state` 既有持久层（factory/session-run-state）升真服务（§五）；run 单元状态机进新 manager（从 mobile session-stream-unit-manager.service.ts 提取）；共享 `AgentAbortRegistry` 由 core 工厂统一构建（键空间 `ABORT_KEY.agent` 不变，红线 R6；两端 7 行自拼闭包 create-desktop-runtime.ts:138-144 / create-mobile-runtime.ts:87-93 删除） | `agent.ts` run/终态链的 activeRuns/sessionRunIds 影子状态（:43-45）与 refcount 编排改调核心成员；终态 token 读口补跑（:129-142）随 B6 读口下沉改薄 | `session-stream-unit-manager.service.ts` 的受理门禁/写通/水合/收尾段改调核心成员（经 §三 run 仓储行），缓冲/投影/通知/保活（文件头 :40-74）留手机端 |
| R15 | token 读口与兜底口径（底账 mobile B6 + core §四.2，desktop 头注释 :12-21 自认「对齐 mobile 四层防护」） | `PromptTokenUsage` 服务（tokenizer 域，改类）扩：`estimateSession(params: {projectId; sessionId}): Promise<Result<SessionTokenStats, AppError>>`（build → sessionConfig → 模型解析链 agent pin→session.modelId → 无模型 heuristic 兜底 `ceil(字符数/3.35)` → contextWindow——desktop computeStats:167-212 与 mobile countFallback:133-136 两份口径合并）；`cancelSessionCounts(sessionId): void`（吃掉 mobile :389 直调）；`estimateText(text; savedModelId?): Promise<Result<number, AppError>>`（吃掉两端对 `TokenizerFamilyRegistry.forFamily('heuristic')` 的直摸，底账 core 3.8） | `prompt-usage.service.ts` 改类（§五），模块级缓存收进类私有字段；消息级近似序列化（mobile :281-325 `${role}: ${body}` 拼串口径）进管理器（新 internal/domain/manager/tokenizer/prompt-usage-approx.manager.ts 或就近既有 prompt 管理器） | `services/chat-prompt-tokens.service.ts` 保留防抖/在途/补跑/升级轮**调度壳**（端上交互节奏，边界内），计算段全部改调 `estimateSession`/`estimateText`；:315,522 对 savedModelRepo/tokenCounters 的传参随 §四 AgentTurnDeps 重塑消失 | `lib/service/chat/impl/chat-prompt-tokens.service.ts` 同款瘦身（调度壳 :57-100,:327-503 留，计数段删）；`format` 标签两行（:142-145，§5.8 小镜像）**不下沉**——纯展示格式化，边界①，两端各留 |
| R16 | 当前 agent/model 解析（疑似第四对镜像：desktop agent.ts:152-180 resolveCurrent（含 resolveModelLabel 悬空三态）vs mobile lib/logic/chat/chat-agent-meta.ts:11——底账各自记录、未比对过实现体；mobile 侧 import 还含 `AGENT_RUN_RESOLVE_KEYS`（第三轮审查补漏），:83/:125 两处按它把 agent 解析失败归一为 `source:'none'` 待重选） | 候选成员 `AgentRegistryService.resolveCurrentSelection(params)`——**先 diff 两端实现再定**（裁决 Q5）；**签名必须覆盖错误归一通道**：失败分类（`AGENT_RUN_RESOLVE_KEYS` 判定）随成员进核心（合并分支）或随参数化由调用方服务传入（不合并分支）——两条分支都不给 lib/logic 残留 core/service 值引 | AgentRegistryManager | agent.ts resolveCurrent 改调（若合并） | chat-agent-meta.ts 改经 chat 服务行（若合并）；`AGENT_RUN_RESOLVE_KEYS` 常量两端副本随迁移删除 |
| R17 | 会话默认标题（底账 mobile B9：规则本体 lib/logic/chat/session-default-title.ts:7-24「新会话N」首个未占用号；core 无此规则；desktop 无此流程） | `SessionService.create` 增可选参数 `autoTitle?: boolean`（true 时由核心起名去重编号）；desktop 不传、行为不变 | `DefaultSessionManager`（session.manager）扩起名；`SessionDefaultTitle` 规则收进核心 | 零改动 | `sessions.service.ts:26-33` 改传 `autoTitle: true`；`lib/logic/chat/session-default-title.ts` 删除 |
| R18 | 消息文本编辑合并（底账 mobile B13：applyTextEditToMessage 替换进首个 text 块、非文本块保序） | `ChatPartsService.applyTextEdit(message: ChatMessageLike; editedText: string): Result<ChatMessageData, AppError>` | internal chat message 组件（core 现只有 editableText，chat-parts.service.ts:22-23，无合并规则） | 零改动（desktop 无此流程） | `lib/logic/chat/message-edit.ts` 删除；调用点（hooks）改经 chat 服务行 |
| R19 | 模型选择器行拼装与设默认校验（审查补漏，三处镜像：desktop agent.ts:216-248 modelListPicker 双循环+`SavedModelDisplayName.format` 拼行+localeCompare 排序+悬空指针三态、:250-264 modelSetCurrent 的 :258-261「已关闭的模型不允许设为默认」→`PROVIDER_MODEL_UNAVAILABLE`；mobile ModelPickerModal.tsx:60-107 同款 selectableList 循环+format+sort+duplicate 查重（`subtitle: vendorModelId`）+关闭态选中行插回（:95-105 查 `getSavedById` 后插 `ui.provider.disabled_tag` 副标题行）、useAgentEditorFormState.ts:248-255,415-419 第三份拼行；mobile 无 setDefault 的 enabled 校验） | `ProviderModelService.modelPickerRows(params: {currentId?: string; selectedId?: string}): Promise<Result<ModelPickerRows, AppError>>`——**返回形状是两端口形状的超集**（第三轮审查修正：`ModelPickerRows = { rows: readonly ModelPickerRow[]; currentId?: string; currentModel?: ModelPickerCurrentDto; selectedId?: string }`，desktop 读 currentId/currentModel、mobile 读 selectedId；duplicate 查重与 subtitle、关闭态插回（含一次 `getSavedById` 查询与 `ui.provider.disabled_tag` 副标题 descriptor）全部进核心管理器，两端行为逐分支不变）；`setDefaultModel(params): Promise<Result<void, AppError>>`（内部执行 enabled 业务校验，错误键 `PROVIDER_MODEL_UNAVAILABLE` 不变）。返回类型与 `ModelListPickerResponse`（ipc-types.ts:969-974）同构字段对齐 | provider 管理器（provider-model.service.ts 既有编排收进 manager，§五 5.3 同批） | `agent.ts:216-248`/`:250-264` 两个 handler 改一行转调（响应字段 currentId/currentModel 由返回值同名承载）；`SavedModelDisplayName.format`（core/model 公开数据类型）保留供两端展示复用 | `ModelPickerModal.tsx:60-107` 与 `useAgentEditorFormState.ts:248-255,415-419` 改经 providers 服务行调 `modelPickerRows`；**mobile 设默认路径将获得与 desktop 一致的 enabled 校验**——行为对齐确认见裁决 Q8；返回形状合并确认见裁决 Q13 |

**明确不下沉**（写明理由，防止执行时误收）：①token 占用标签两行拼装（desktop chat-prompt-tokens.service.ts:144-145 / mobile :143-144，纯展示，边界①）；②应用更新检查（两端一行平台壳，边界②）；③mobile scope 指针调和与 `pickLatestSession`（scope.service.ts:86-97，手机端界面状态，底账 mobile §3 归档）；④两端 token 调度壳（防抖/升级轮/在途槽，端上交互节奏——壳保留但计算段抽空，R15）；⑤mobile 删除流的忙碌预检/清内存现场（sessions.service.ts:37-56 与 session-lifecycle.service.ts:32-46——第三轮审查修正：**两份并非同构**，活链路只有 sessions.service.remove→`deps.evict` 的全量清场（session-lifecycle.service.ts:66-71：forgetSession+SessionViewCache+ComposerDraft+保活），`deleteFlow`/`startCopy` 生产端零调用是死代码；purge 由 core 自排、端上无此段）——**合并为一份，收进 `SessionsService`（chatSessions 行的类），以 remove 的全量 evict 形态为准**：`session-lifecycle.service.ts` 文件（含死方法 deleteFlow/startCopy 一并清除）、`sessionLifecycle` 登记行（registry.ts:186）、`service-set.port.ts:113` 行成员随之删除，`SERVICE_ROW_NAMES` 41→40（§七守卫清单随改）；registry.ts:189 chatSessions 行对 `get('sessionLifecycle').evict(...)` 的闭包注入随合并消失（消除事实上的服务互引）；本轮实查 `sessionLifecycle` 在 screens/components/hooks 零消费（grep 全 src 仅 registry/service-set/impl 三处命中），界面改道面为空。⑥**回滚后清批注草稿 + 刷新 composer 状态条**（第四轮审查补漏：desktop messages.ts:250-251 `annotateDraftService.clear` + `ComposerStatusRefresh.afterSessionKkvCleared`；mobile useChatTabMessageActions.ts:300-301 仅 rewind 分支清 + :309 `refreshAfterSessionKkvCleared`）——**暂不收编，升裁决 Q14**：两端语义有实质分歧（desktop main 无条件清、renderer 反投影补偿 undo_send；mobile 仅 rewind 清），合并需负责人先拍统一语义，拍板前维持两端现状并在本清单留痕（不满足「一份」目标的原因与解除条件都写在此）。

### 2.3 桌面新增 IPC 端点（全部一行转调核心成员）

| handler 文件 | 新增/改体方法 | 转调目标 |
|---|---|---|
| ipc/handlers/agent-registry.ts | createBlank/exportYaml/importYaml/listPicker（改体）+ assessStoredConfig/storedConfigLabels/defaultDefinition/validatePromptLayout（新增） | AgentRegistryService 对应成员 |
| ipc/handlers/agent.ts（provider 段）或 provider 域 handler | modelListPicker/modelSetCurrent（改体，R19） | ProviderModelService.modelPickerRows/setDefaultModel |
| ipc/handlers/skills.ts（skills 域 handler，若无则按现有 handler-registry 挂） | previewZip/importZip/createDoc（新增） | SkillsService 对应成员 |
| ipc/handlers/smart-sort-rule.ts | exportYaml/importYaml/match（改体） | SmartSortRuleService 对应成员 |
| chat/messages 域 handler | composerQuery / composerReplace / tokensFromPicker / partitionChips / sendIntent / scanForSend / linkRoute / skillToolRefs（批量）/ toolCardPath / rollbackConfirm / bodyText（新增；renderer 的 composerAtPath/composerChips/SendPolicy/ChatLink/SkillToolRef/VfsToolFilePath/RollbackConfirmView/MessageBodyText 消费点全部改走这里） | ChatPartsService / ChatAttachmentScanService 对应成员 |
| ipc/handlers/search.ts | parseCurlImport（新增） | SearchPartsService.parseCurlImport |
| ipc/handlers/workplace.ts / vfs.ts | cycleFileInclusion / toggleDirRuleEnabled / migrateRulesForRename / setDefaultDirRule / moveEntriesBatch（新增）+ zip 两成员（改体） | WorkplaceOpsService / VfsIoService 对应成员 |

X1 门禁**维持不变**：renderer 仍不 import core；业务消费一律走上述 IPC（main 侧一行转调），纯展示件（TokenFormat 镜像、PatternInput/SmartSortHighlight 本地拷贝）留 renderer/shared 本地。新增端点走现有 handler-registry 注册机制，通道命名沿用各 handler 现行约定（实施时按文件内既有方法命名风格取名，不在本方案锁字符串）。

---

## 三、手机端业务逻辑下沉

### 3.1 B 清单逐条落点（底账 mobile §2）

| 条目 | 下沉落点 | 手机端调用点改法 |
|---|---|---|
| B1 会话提示词输入 | §二 R7 | session-prompt-input.service.ts 整个 build 删，改一行转调（经 prompt 仓储行） |
| B2 提示词预览+budget | §二 R6 | prompt-preview.service.ts 缩为一行转调；本地 SKILL_TOOL_NAME 删 |
| B3 云同步配置校验/设备号 | §二 R12 | cloud-sync-config.service.ts 整文件删除，调用点（registry 装配与 screens）改调 cloud-sync 服务成员 |
| B4 pull/push 编排/记账/换代时序 | §二 R12 | cloud-sync-coordinator.ts 缩为「平台 IO 端口组装 + 转调」；syncBusy/记账/时序段删（`AwsRnS3Client`/blob-util/`@noble/hashes` 端口注入形态保留） |
| B-备份 替换回滚事务 | §二 R10 | db-backup.service.ts 缩壳；平台段（MobileDb/blobFs/CacheDir 路径/iOS copy）改端口实现 |
| B-维护 AGENT_BUSY 守卫 | §二 R11 | storage.service.ts:42-43,60-61（第三轮审查修正行号）与 db-backup.service.ts:213-215,258-260 守卫删除 |
| B5 空白模板/显示名分配/选择器过滤 | §二 R1 | agents.service.ts 三段改一行转调；本地 allocate/layoutFromFormInput 默认模板副本删（AgentEditorForm.tsx:84 的第三份一并删） |
| B7 手动压缩 trigger | §二 与 §五：core `runManualCompaction` 成员内定 `trigger:'manual'`（manual-compaction.service.ts:61 的硬编码与 desktop compaction.ts:97 合并进核心） | manual-compaction.service.ts 的 abort 登记/分检查点壳（:33-53）随编排下沉评估：abort 登记属核心任务则一并下沉，端上只留转调与错误透传 |
| B8 MCP authorized | §二 R13 | mcp.service.ts:150-170 改一行转调 |
| B-VFS 文件树写规则 | §二 R4 | vfs-entry.service.ts 改类缩壳（七方法逐一定名转调，见 R4 行；vfsEntries 行与消费面零改动）；vfs-inclusion-cycle.ts 删除 |
| B9 默认标题 | §二 R17 | sessions.service.ts create 改传 autoTitle；本地规则文件删 |
| B10 删除流双副本 | 前端内合并（§二「明确不下沉」⑤） | 删除流收进 SessionsService；session-lifecycle.service.ts/登记行/port 成员删除；`sessionLifecycle` 无界面消费者（本轮 grep 实证），测试槽联动见 §八 T7；**存活语义 = sessions.service.remove 的全量 evict 形态**（forgetSession + SessionViewCache + ComposerDraft + 保活清场，第三轮审查修正：`deleteFlow`/`startCopy` 生产端零调用属死代码、随合并顺带删除，purge 由 core 自排、端上无此段——不许按 deleteFlow 的浅清场形状合并） |
| B11 run 单元编排 | §二 R14（深度按裁决 Q2） | session-stream-unit-manager/-unit 保留投影/缓冲/通知/保活，生命周期段改调核心 |
| B12 发送扫描/门闩 | §二 R8 | composer-send-scan.ts 删；hook 改调两成员 |
| B6 token 兜底/近似序列化 | §二 R15 | chat-prompt-tokens.service.ts 计数段删，调度壳留 |
| B13 消息编辑合并 | §二 R18 | message-edit.ts 删，调用点改经 chat 服务行 |

### 3.2 手机端服务实现直引 core → 改经手机端仓储（底账 mobile §4 的 15 文件 + 审查补漏 3 处）

通道定义（口径统一，消除审查指出的矛盾）：**手机端仓储 impl 允许 import 核心包服务值**（先例 vfs.repository.ts:14-15，rules §二「手机端仓储是核心包服务的包装层」）——这是仓储行存在的意义；**手机端服务 impl 禁止 core import（值与 type 中的值面）**，需要的核心能力一律经仓储行；**runtime 字段的 deps 注入（无 import 语句）不属「值引用」，合法保留**（如 `state`、`userVfsTurn` 等运行时条目经 registry pick 注入构造）。仓储 impl **不许 import `core/factory` 与 `core/internal`**（装配属 bootstrap）。新增仓储功能目录（port/ + impl/，行名进 `service-set.port.ts`）：

| # | 服务 impl（现值引） | 改经仓储行 | 仓储包装对象 |
|---|---|---|---|
| 1 | chat/impl/annotate-draft.service.ts（annotateDraftService :10） | `annotateDraftRepo`（新） | core annotateDraftService 单例（改类后实例） |
| 2 | chat/impl/manual-compaction.service.ts（DefaultCompactionRunService :15） | `compactionRepo`（新） | core compaction 服务（runManualCompaction 成员） |
| 3 | chat/impl/prompt-preview.service.ts（agentRulesService/PromptService/ThinkingContext） | `promptRepo`（新） | core PromptService（previewRealTurns 后无需 agentRules/零件） |
| 4 | chat/impl/session-prompt-input.service.ts（agentRulesService/PromptAssemble/PromptService/WorkplaceOpsService） | `promptRepo`（同上） | core PromptService（buildSessionPromptInput） |
| 5 | chat/impl/chat-prompt-tokens.service.ts（createPromptUsage :31、TokenFormat、MessageBodyText；**第三轮审查补：abortRegistry 三处在途读 :549,559,588 含 hooks 消费的 isAgentRunInFlight**） | `promptUsageRepo` + `runRepo`（双行；MessageBodyText 随 R15 消亡，TokenFormat 留 common 可继续引） | `createPromptUsage()` 实例（**bootstrap 现建一次进 runtime 条目，仓储行体 pick**——仓储 impl 不 import core/factory）+ core run 服务（isRunActive/abortRun/isAgentRunInFlight） |
| 6 | agents/impl/agents.service.ts（agentRulesService/零件 :9-10） | `agentsRepo`（新） | core AgentRegistryService（R1 后只调编排成员，含 §一表 18 validatePromptLayout；runtime 已有 agentRegistry 字段 :90，行体 pick） |
| 7 | cloud-sync/impl/cloud-sync-coordinator.ts（cloudSyncService :9、CloudSyncStatusParser :13） | `cloudSyncRepo`（新） | core CloudSyncService（parser 随 R12 消亡） |
| 8 | mcp/impl/mcp-runtime.service.ts（三 factory + DefaultMcpConfigService） | 整文件退役（R13） | bootstrap 装配调 core 组合工厂（§四 4.2） |
| 9 | mcp/impl/mcp.service.ts（DefaultMcpConfigService :24） | `mcpConfigRepo`（新） | core McpConfigService（bootstrap 组装后经 runtime 条目交给行体） |
| 10 | projects/impl/project-composer-status.service.ts（annotateDraftService :9） | `annotateDraftRepo`（同 1） | 同 1 |
| 11 | storage/impl/db-backup.service.ts（MaintenanceService :15） | `maintenanceRepo`（新） | core MaintenanceService |
| 12 | storage/impl/storage.service.ts（MaintenanceService :12） | `maintenanceRepo`（同 11） | 同 11 |
| 13 | vfs/impl/user-vfs-turn.service.ts（VfsParts :8） | `userVfsTurnRepo`（新）+ 既有 vfs 仓储残余 | core UserVfsTurnService（R4 会话通道补偿转调）+ VfsParts 残余 |
| 14 | vfs/impl/vfs-entry.service.ts（VfsParts :10） | **不删**——改类（§5.5 `VfsEntryManager`）并缩为逐方法一行转调（R4 七方法去处已定名，见 R4 行）；`vfsEntries` 登记行与 `useVfsEntryActions.ts` 消费面零改动（第四轮审查修正，见裁决 Q18） | 既有 vfs 仓储 + userVfsTurnRepo |
| 15 | files/impl/file-history.service.ts（VfsRuntimeFactory :20,:30） | `fileHistoryRepo`（新） | core file-history 服务实例（bootstrap 现建一次，行体 pick） |
| 16 | files/impl/files.service.ts（userVfsUnifiedToolTurnFlag :7,61-62，审查补漏） | `userVfsTurnRepo`（同 13） | core UserVfsTurnService.isUnifiedToolTurnEnabled |
| 17 | chat-config/impl/chat-config.service.ts:23-24（compactionConditions 薄转调） | `compactionRepo`（同 2） | core `CompactionConditionsService`（§四 4.1） |
| 18 | chat/impl/session-stream-unit-manager.service.ts（审查补漏：现无 core 值引、全靠 deps 注入；R14 收走生命周期段后需调核心成员） | `runRepo`（新） | core run 单元服务（§二 R14 成员：受理/写通/水合/收尾 + isRunActive/abortRun；bootstrap 装配后行体 pick） |

`runtime.state` 的 deps 消费（sessions-api.service.ts:34、agents.service.ts:63,76,177、chat-prompt-tokens.service.ts:294 及 scope.service 等 ~25 处，审查实测）**不改**：runtime `state` 字段保留、类型换 `PersistentStateService`（§四 4.2 统一口径），deps 注入合法（通道定义）；不设 stateRepo 行。

配套登记表改动：`lib/service/registry.ts` 增 **11 行仓储行**（annotateDraftRepo/compactionRepo/promptRepo/promptUsageRepo/agentsRepo/cloudSyncRepo/mcpConfigRepo/maintenanceRepo/fileHistoryRepo/userVfsTurnRepo/runRepo），`service-set.port.ts` 的 `ServiceRows` 键集同步；受影响服务行的 pick 增对应仓储行键。**不新增任何手机端服务行名；`sessionLifecycle` 服务行随 §二⑤合并删除（SERVICE_ROW_NAMES 41→40，§七守卫随改）**。

### 3.3 lib/logic 与 lib/hooks 直引改道（底账 mobile §2 B14）

| 文件（证据行） | 改法 |
|---|---|
| lib/logic/chat/chat-agent-meta.ts:11（`AGENT_RUN_RESOLVE_KEYS` + `agentRulesService`，第三轮审查补漏） | 随 R16：合并则两者随成员进核心（错误归一 `source:'none'` 判定入签名，见 R16 行），文件改经 chat 服务行；不合并则解析结果与失败分类一并参数化由调用方服务传入——两条分支都不留 core/service 值引（:83/:125 两处 `AGENT_RUN_RESOLVE_KEYS.has(...)` 判定不得留在 logic） |
| lib/logic/chat/composer-at-path.ts:4（core 服务 re-export） | 文件删除（§一表 6） |
| lib/logic/chat/composer-draft.ts:6（annotateDraftService） | 参数化：`union`/`chips` 经形参传入，类型用本文件本地结构化类型（形参来源 = `Services.get('annotateDraft')`，hooks/服务注入共 10 处调用点——底账旧方案曾清点 10 处，实施时以 grep `composer-draft` 调用面为准） |
| lib/logic/chat/composer-send-scan.ts:22 | 文件删除（R8） |
| lib/logic/chat/composer-send-state.ts:4（ChatParts） | 改经 chat 服务行成员（发送状态判定成员名以 chat-parts.port 现成员为准，逐字保留） |
| lib/logic/chat/message-blocks.ts:6,19（ChatPresentationService re-export + VfsToolFilePath/SkillToolRefResolver） | message-blocks 收敛为纯展示：工具卡路径/技能卡三元组改由 transcript 引擎服务在备行阶段经 chat 服务行解析后随行数据传入；:19 的 re-export 删除 |
| lib/logic/chat/message-edit.ts:7 | 文件删除（R18） |
| lib/logic/skills/skill-ui.ts:14-15（`SkillFrontMatterValues`/`NewSkillDoc` re-export，第四轮审查补漏） | 两个被收回零件的 re-export 撤除——skill-ui 改为本地薄壳：调用方（SkillFormScreen.tsx）改经 skills 服务行（R2 的 importSkillZip/createSkillDoc 承载重写与新建，front matter 重写不再经零件）；**`__tests__/skill-form-screen-contract.test.ts:62-70` 正则锁死「经 skill-ui 再导出」形态，随改写同步改锁**（锁新形态：SkillFormScreen 经 services 调用，见 §八 T8） |
| lib/logic/vfs/vfs-direct-children-order.ts:8、vfs-row-mapper.ts:7,62-63（WorkplaceOpsService） | 排序/标签查询改经 vfs 服务行，mapper 参数化（展示映射留 logic，查询走服务） |
| lib/hooks/chat/useChatComposerController.ts:41-42 | 改经 chat 服务行（R8 两成员） |
| lib/hooks/chat/useChatTabMessageActions.ts:10,212,233（ChatParts.isUndoSendEligible/decodeAnnotateDrafts） | isUndoSendEligible 改经 chat 服务行；decodeAnnotateDrafts 改经 annotateDraft 服务行（Services.get('annotateDraft')，类化后拿实例） |
| screens/chat/PromptEditorScreen.tsx:30、screens/chat/SubagentSessionScreen.tsx:34 等界面层直引业务零件 | 一律改 `Services.get('<行名>')`（chat 服务行 / chat 服务行 linkRoute）——界面层 core 值引用白名单 CORE_UI_TOOLS（chat-sessions-static-guard.test.ts:1355）中将被收回的符号条目随改道删除 |
| 界面层直引 core **服务**单例（审查补漏，CORE_UI_TOOLS 白名单内的服务条目现存消费）：SearchEngineDetailScreen.tsx:246 `SearchParts.validateTemplate`、SmartSortRuleEditorScreen.tsx:180 `SmartSortParts.validateDraft`、PromptToolGroupCard.tsx:52 `PromptService.formatToolUsePreviewJson`、VfsFileManager.tsx:144 `WorkplaceOpsService.inclusionModeLabel` | 改经对应手机端服务行的一行转调成员（search/smart-sort/chat/vfs 行；服务成员名逐字保留，服务 impl 经仓储/注入转调）→ CORE_UI_TOOLS 的服务条目（SmartSortParts/SearchParts/ChatParts/VfsParts/ChatPresentationService/PromptService/WorkplaceOpsService 等）随之删除，此后界面→core/service 值引由现有规则一（白名单外即红）兜底——不新增守卫，靠白名单收缩实现拦截 |

### 3.4 手机端保留项（平台能力/界面态，写明防止误收）

应用更新检查（updates.service.ts 全文件）；OAuth deep link（mcp.service.ts:40-77,115-148）；云同步平台 IO（RN 文件读/AWS RN client/分块 sha256）；备份平台段（连接管理/临时路径/iOS copy，改端口实现但留在端）；导入体积预检 32MB（vfs-io.repository.ts:26——Hermes 堆动机，保留；角色卡 48MB 已是 core 单一真源的同值双保险，底账线索修正项）；文档选择器 MIME 白名单；日志落盘/导出；通知与保活（lib/manager 业务文件不动，边界③——五个业务管理器文件原样保留；runtime.port.ts 属契约文件、随 §4.2 改造，见裁决 Q7。其中 `agent-activity.ts:8` 的 `export const agentActivity = agentActivityService` 引用别名如实记录：它是装配转出不是服务出口，边界③豁免面内保留，G-F 别名守卫扫描面不含 lib/manager）；流式缓冲与投影；两阶段 token 升级调度壳；scope 指针调和。

---

## 四、存储收回内部

### 4.1 逐存储处置（底账 core §三，每行含「应用现在每一处直接读写 → 改成哪个服务方法」）

| 存储 | 服务外壳（缺的方法补在哪） | 应用现有直读写点 → 改法 |
|---|---|---|
| SearchConfigStore | 新 `SearchConfigService` 类（api/service/search/impl/search-config.service.ts），持 store，**12 方法逐字转调**（readConfig/resolveEngineChain/saveEngineKey/clearEngineKey/setEnabled/setEngineBaseUrl/setEngineOrder/createCustomEngine/updateCustomEngine/deleteCustomEngine/updatePresetOverride/resetPresetOverride——第三轮审查补齐第 12 个 `resolveEngineChain`，search-config-store.ts:58 实查，core 内部消费点 run-agent-turn.service.ts:157 在用） | desktop `ipc/handlers/search.ts:37-160` 11 个方法 `rt.searchConfig.*` → `rt.searchConfig（类型换服务接口）.*`，方法名不变故 **handler 体零改动**；mobile `search.port.ts:43` 的 deps 类型标注 `SearchConfigStore` → `SearchConfigService`（一行改型，P8 认领——方法面同名故 impl 体零改动）；`AgentTurnDeps.searchConfig`（agent-turn.port.ts:230）随 4.2 重塑 |
| McpConfigStore（+两端缓存镜像） | `McpConfigService` 扩 CRUD/密钥/镜像面（§二 R13，`renameServer` 去 store 参） | desktop `mcp.ts:130-131,217,231,286-296` 直打 store/secretStore → 服务成员；`create-desktop-runtime.ts:64-108` 缓存包装删；mobile `mcp-runtime.service.ts` 退役；`McpServerDetailScreen.tsx:247,369,391,467` → mcp 服务成员（经 mcpConfigRepo） |
| CompactionConditionsStore | 新 `CompactionConditionsService` 类（compaction-conditions 域），`getConditions/setConditions` 逐字转调 | desktop `compaction-conditions.ts:20,34` 直打 → 服务成员；mobile chat-config.service.ts:23-24 薄转调改经 §三 compactionRepo 行——改道后 mobile runtime 的 `compactionConditions` 字段失去唯一消费方，**实施时 grep 确认无其他消费后从 mobile 契约删除**（desktop 字段保留换型） |
| AbortRegistry（泛化取消） | **裁决 Q1 + Q12**。建议：随 R10-R15 下沉，泛化 registry 收进核心内部，两端 runtime `abortRegistry` 字段退役；键空间 `ABORT_KEY.*` 不变；**取消分派面按域补 cancel 成员**（第三轮审查补全）：`MaintenanceService.cancelImport()`（备份导入）、`CloudSyncService.cancelSync()`、`Compaction.cancelManualCompaction(sessionId)`（压缩）、`ProviderModelService.cancelPull()`（模型拉取）、`PromptTokenUsage.cancelSessionCounts`（已有）、`AgentTurnService.abortRun`（已有）——desktop `run-abort.ts:42-49` 的 `nm:run/abort` 六域分派入口按 `ABORT_KEY` 前缀改派到上述成员（它不是登记点、是分派点，审查修正原稿遗漏） | desktop **登记调用 8 处、分布 6 文件**（第四轮审查修正清单：backup.ts:41,75、cloud-sync.ts:116,193、compaction.ts:68、db-maintenance.ts:40、provider-models.ts:88、usage-stats.ts:65——run-abort.ts 是分派点非登记点、run-scope.ts 是 RunScope 机制定义文件零登记）→ 编排下沉后由核心管理器内部登记；**mobile 实测 8 个服务 impl 消费文件**（第三轮审查修正台账，本轮 grep 实证：chat-prompt-tokens/manual-compaction/messages/session-stream-unit-manager/cloud-sync-coordinator/cloud-sync.service/storage/db-backup）→ 登记/在途读随编排下沉改调：session-stream-unit-manager 经 runRepo（isRunActive/abortRun）、chat-prompt-tokens 三处在途读（:549,559,588 含 hooks 消费的 isAgentRunInFlight）经 runRepo 同批、messages.service:18 的 `abortCompaction` 直派改经 compactionRepo（核心压缩取消成员）、cloud-sync/storage/db-backup 的登记随 R10/R11/R12 进核心、取消改调各域 cancel 成员 |
| AgentAbortRegistry | core 工厂统一构建（共享泛化 registry + `ABORT_KEY.agent` 命名空间——底账 3.5 的键空间差异在工厂参数里定死）；两端 7 行自拼闭包删 | desktop agent.ts:327/365/379 → `AgentTurnService.isRunActive/abortRun`；core run 入口注册/反注册不变 |
| AgentStreamRegistry | 端口化：接口真源落 `api/service/agent/port/agent-stream-registry.port.ts`，**新端口类型名 `AgentStreamRegistryPort`**（不得沿用 `AgentStreamRegistry`——它是 manager 派生类型名 `ReturnType<typeof createAgentStreamRegistry>`（agent-stream-registry.manager.ts:180，本轮实查），同名导出会触 G-E denylist；旧名随 runtime 字段删除自然消亡），`AgentServiceFactory.createStreamRegistry` 返回端口类型 | desktop 字段闲置（底账 3.6：main 零消费）→ 字段随 4.2 从契约删除；mobile 经登记行/仓储消费不变（方法面 subscribe/unregister 逐字，类型引用改新端口名） |
| SecretStore | 业务读写面补进域服务：MCP bearer/oauth（R13）、云同步键（R12） | desktop `mcp.ts:130-131,287`、`cloud-sync-config.store.ts:152,177,200,210` → 服务成员；mobile `cloud-sync-config.service.ts:47,63,150`（随 R12 删）、`mcp.service.ts:97-99,156` → 服务成员；`McpServerDetailScreen` 4 处 → mcp 服务；**保留**：`register-platform-drivers` 装配期 LLM key 注入（装配输入）；runtime 字段去留见裁决 Q4 |
| TokenizerFamilyRegistry | 读口补进 `PromptTokenUsage`（R15 estimateText/cancelSessionCounts） | desktop chat-prompt-tokens:202,315,522 → 读口成员；mobile chat-prompt-tokens:134,213,389 → 同；runtime 字段保留为驱动 mount 装配输入（裁决 Q4） |
| chatAnnotateDraftStore | 换名导出改真服务类（§五 5.1），方法面已完整无需补 | mobile 侧消费点：单例名 `annotateDraftService` 不变、调用形状不变（经 §3.2 annotateDraftRepo）→ 零改动；**desktop main 不再直引**（第四轮审查修正，G-G）：messages.ts:5,250、services/project-composer-status.service.ts:19 改经 §4.2 新增字段 `rt.annotateDraft`——调用名不变、import 来源换（底账 3.9 的「调用名不变即不红」仅指调用形状） |
| PersistentState | 伪服务出口转真：`api/service/persistent-state/` 新 impl 类 `PersistentStateService` 包 repo（方法面 getCurrent*/setCurrent* 逐字），工厂返回接口 | desktop `rt.state.*` 直调实测 **21 处**（agent.ts:188,212,222,262、providers.ts:117,128,131,134、scope.ts 12 处、sessions.ts:179——第三轮审查复核数，4+4+12+1）→ `rt.state` 类型换服务接口，**字段保留、方法名不变，handler 体零改动**；mobile `deps.state` 消费实测 **22 处**（scope.service ×12、providers ×5、agents ×3、chat-prompt-tokens ×1、sessions-api ×1——第三轮审查复核数）→ 同口径**字段保留换型、deps 注入合法**（§3.2 通道定义），不改仓储、不设 stateRepo 行（两节口径统一，消除原稿矛盾） |
| 裸 KKV（runtime.kkv） | KkvService 已是服务（kkv.service.ts:15 类）不动 | desktop app-ui-prefs.ts:36,46 保留（界面偏好，边界内）；云同步 20+ 键（cloud-sync-config.store.ts:168-239）随 R12 进核心；mobile ui-pref.repository.ts:26-39 保留（手机端仓储合规位） |
| SessionKkv | 会话级读口不新增服务——两端 app 消费点随编排下沉消失 | desktop 直读写点共 **4 处**（第四轮审查补全台账：chat-prompt-tokens.service.ts:320 与 :343 传参进 core 读口、compaction.ts:84 装进 RunCompactionDeps、workplace.ts:40 装进 refreshRuleSnapshot deps——后两处随 R4/压缩编排下沉消失）；mobile session-stream-unit-manager:645,1469,1477（metrics final-rate 直写）随 R14 进核心 run 单元管理器；runtime `sessionKkv` 字段两端删除（desktop 4 处消费点随编排下沉同批消失）；`api/service/session-kkv/index.ts:9` 伪出口保留类型转出（core 服务 deps 内部用）或随 §五转真，实施按消费面定 |
| savedModelRepo / providerRepo | 仓储不再出厂：`ProviderServiceBundle` 删 `providerRepo/savedModelRepo` 字段（provider-service-factory.ts:25-26），mobile providers.service.ts:41 `savedModelRepo.listByProvider` 改调既有 `providerModels.savedList(providerId)`（provider-model.service.ts:111-117，底账 3.13 比对结论） | desktop chat-prompt-tokens:315,522（作 resolve params 传仓储）→ core 读口内部自解析；两端 runtime 字段删除；desktop agent 装配注入点改传 conn（core 工厂内部建 repo） |

### 4.2 两端运行时装配改法

- **字段类型换服务接口、字段名不变**（最小 diff）：`searchConfig: SearchConfigService`、`compactionConditions: CompactionConditionsService`（**desktop 保留**；mobile 侧字段随唯一消费方改道 compactionRepo 后删除，见 4.1）、`mcpConfig: McpConfigService`（CRUD 方法名沿用 store 现名 `list/save/remove` 等，desktop mcp.ts:99/:165 零改动）、`state: PersistentStateService`（**两端都保留**——desktop 21 处、mobile 22 处直调面，第三轮审查复核数；此条与 §3.2 的口径统一为本行，原稿「从契约删除」作废）（desktop-runtime-singleton.ts:59,75,114,116 与 runtime.port.ts:44,60,103 对应字段）。handler/服务体方法名不变 → 调用点零改动。
- **字段新增**（第四轮审查补——G-G 生效的前提）：desktop runtime 契约**新增服务字段**：`chatParts: ChatPartsService`、`attachmentScan: ChatAttachmentScanService`、`searchParts: SearchPartsService`、`workplaceOps: WorkplaceOpsService`、`prompt: PromptService`、`cloudSync: CloudSyncService`、`annotateDraft: AnnotateDraftService`、`runCompaction: <compaction 运行服务>`、`maintenance: MaintenanceService`——desktop main 实测 **28 个文件**直引 `@novel-master/core/service` 值（审查实测：messages.ts:5,250 annotateDraftService、prompt.ts:7 PromptService、vfs.ts:35 VfsParts、workplace.ts:14 WorkplaceOpsService、services/cloud-sync.service.ts:13 cloudSyncService、agent-registry/agent/compaction/mcp/forward-agent-activity/handler-registry/agent-run 等），改体后全部改经 `rt.<新字段>`；残余 import 面以 §2.3 改体完成后的 grep 为准增补字段。mobile 端不新增 runtime 字段（对应能力经 §3.2 仓储行）。新字段装配全部来自 core 组合工厂。
- **字段删除**（两端契约同步）：`sessionKkv`、`savedModelRepo`、`providerRepo`、`agentAbortRegistry`、`streamRegistry`；`abortRegistry` 按 Q1 裁决。desktop `desktop-runtime-singleton.ts:59-123`、mobile `runtime.port.ts:44-124` 逐字段执行；`messageCheckpoint: ReturnType<typeof MessageCheckpointFactory.create>`（singleton:73 / port:58）改标 `MessageCheckpointService` 接口。**边界③注记（裁决 Q7）**：mobile runtime.port.ts 在拍板「lib/manager 六文件不动」清单内（本轮实查 ls 恰 6 文件含 runtime.port.ts）——本方案按「边界③指业务逻辑文件、契约文件的字段改造属 §四必要面」执行，请负责人确认（Q7）；其余五个 manager 文件不动。
- **装配点**：`create-desktop-runtime.ts` / `create-mobile-runtime.ts` 改调 core 组合工厂（MCP 组合工厂 `createMcpRuntime(deps): McpRuntimeSeams`——接口面含 connectionManager/oauth/configService，返回接口类型；`McpConfigStoreFactory/McpConnectionManagerFactory/McpOAuthFactory` 三个 store/manager 工厂从 `api/factory` 公开桶撤出、收进组合工厂内部装配）。**`SkspFactory` 与 `AbortRegistryFactory` 留在公开桶**（第三轮审查修正：二者是**装配接缝工厂**，不是存储出厂——desktop register-platform-drivers.ts:19 `SkspFactory.registerPlatformDriver(...)` 注册 OS 密钥库驱动（平台包在应用侧，core 收不进去）、mobile create-mobile-runtime.ts:96 `createCompositeSecretStore` 构造注入的平台端口，正是 §4.2 自己要求的「应用只传平台端口」；abort 同理随 Q1 若保留字段则 desktop 仍需它）：它们返回的平台复合体按 G-E 的装配接缝豁免登记（裁决 Q11 确认此例外政策）。mobile `mcp-runtime.service.ts` 退役后其装配段并入 `create-mobile-runtime.ts`（`McpRuntimeSlice` 类型留 `lib/service/mcp/port/`，成员按 R13 映射自 seam 重组）。
- **AgentTurnDeps 重塑**（agent-turn.port.ts）：`savedModelRepo/providerRepo`（:198-199）、`sessionKkv`（:203）、`searchConfig`（:230）、`agentAbortRegistry`（:176）、`streamRegistry`（:183，类型改 `AgentStreamRegistryPort`）、**`workplace`（:39,208——第三轮审查补全：desktop workplaceAt 现喂 model 层全量接口，含门面没有的 `renderFileTree`/`listDirRules`；改为核心 turn 工厂内部自建 workplace 管理器，应用不再喂）**从应用装配参数中撤除——core 工厂内部自建仓储、登记表与 workplace 管理器（从 conn 组装），应用只传平台端口（连接、secretStore、mcp seams、事件总线）。`run-agent-turn.service.ts:127-157` 对 searchConfig 的直读改为内部依赖注入（结构不变，来源改工厂注入）。

---

## 五、服务形态

### 5.1 换名导出/对象字面量 → 真服务类（底账 core §1.1 的 21 件 + 2 伪出口）

统一改法：对象字面量 → `export class XxxService implements <Port>`，**成员逐字保留现有导出单例名**（`export const ChatParts = new ChatPartsService()`——构造实例不是「换名直接导出对象」，G-F 别名守卫只禁 `export const A = <标识符/B.c>` 形态）；单例名不变 → 两端**调用形状**零改动（desktop main 的 import 来源按 G-G 改经 runtime 新字段，第四轮审查澄清）。逐件：

| 文件 | 改法要点 |
|---|---|
| chat/impl/annotate-draft.service.ts:16 | **纯换名**（本轮实查 `export const annotateDraftService: AnnotateDraftService = chatAnnotateDraftStore;`）→ `class AnnotateDraftServiceImpl`，**private 字段标真实类型 `ChatAnnotateDraftStore`**（manager 层单例），构造注入该单例（进程级单例语义不变，红线 R7）；导出名不变 |
| chat/impl/attachment-xml-codec.service.ts:12-16 | 对象字面量 → 类，逐字转调 component 本体 |
| chat/impl/chat-parts.service.ts:15-28 | 对象字面量 → 类 + §一/§二 扩员 |
| chat/impl/composer-scan.service.ts:7 | 对象字面量 → 类；转调目标改指 internal 化后的 AttachmentScanner |
| chat/impl/presentation.service.ts:15-23 | 对象字面量 → 类（ChatPresentationService 单例名不变；mobile message-blocks 的 re-export 随 §3.3 删） |
| agent/impl/agent-run-lifecycle.service.ts:12-17 | 对象字面量 → 类；经 `api/service/agent/index.ts:24` 的实现名 `DefaultAgentRunLifecycleService` 导出——类名与导出名对齐后保留 |
| compaction-conditions/impl/run-compaction.service.ts:24-33 | `Compaction` namespace + 换名字面量 → 类（`DefaultCompactionRunService` 改类实例）+ R-压缩 `runManualCompaction` 成员 |
| maintenance/impl/maintenance.service.ts:20-40 | 对象字面量 → 类 + R10/R11 |
| mcp/impl/mcp-config.service.ts:15-52 | 对象字面量 → 类 + R13（CRUD/密钥/镜像面） |
| prompt/impl/prompt.service.ts:25-41 | 对象字面量 → 类 + R6/R7 成员 |
| prompt/impl/prompt-assemble.service.ts:13-17 | 一行转调字面量 → 类 |
| prompt/impl/resolve-preview-thinking-context.service.ts:56-75 | **业务规则写在 impl 文件里**（底账：savedModelId 解析优先级、协议推断）→ 规则体迁 internal/domain/component/prompt/，服务类转调 |
| search/impl/search-parts.service.ts:15-19 | → 类 + parseCurlImport 扩员 |
| smart-sort-rule/impl/smart-sort-parts.service.ts:14-21 | → 类（转调 SmartSortRuleCompiler） |
| tokenizer/impl/last-prompt-usage.service.ts:9-25 | 纯规则 namespace → 规则迁 internal/domain/component/tokenizer/，服务类转调 |
| tokenizer/impl/default-prompt-usage.service.ts:32-56 | 字面量 → 类；`createPromptUsage()`（factory/tokenizer:17）改 `new`，零参签名不变 |
| tokenizer/impl/prompt-usage.service.ts:102 | 有状态单例字面量 → 类（模块级 memo 缓存收进私有字段；R15 扩员） |
| vfs/impl/vfs-parts.service.ts:16 | → 类 + §一表 26/27 扩员 |
| workplace/impl/workplace-ops.service.ts:24-52 | → 类 + R4 扩员 |
| provider/impl/resolve-token-counter-mode-for-model.service.ts:18-29 | 纯规则 namespace → 迁 internal/domain/component/provider/，服务类转调 |
| message-checkpoint/impl/integrity-repair.service.ts:70,134-176 | **apps 零消费、消费者全在 core 内部**（本轮实查：desktop/mobile 无一 import；core 消费 = backfill manager + model）→ 整体降级 internal/domain/manager/message-checkpoint/integrity-repair.manager.ts，服务出口删除（登记表不该出现在服务面——它自持 `operations: Map`，正是 rules §二的「登记表」） |
| 伪出口 session-run-state | `factory/session-run-state/create-session-run-state-service.ts:22-29` 内联对象字面量 → 真服务类（R14 的持久化面）；域目录已有 |
| 伪出口 persistent-state / session-kkv | persistent-state 转真（§四）；session-kkv 的 index.ts:9 类型换名转出保留现状（core 内部 deps 用），若实施时发现两端仍需读口则同款转真 |

### 5.2 谎报类型字段 → 真实类型（边界④：只改标注，结构不动）

| 位置 | 现标注 | 改为 |
|---|---|---|
| chat/impl/message.service.ts:28 | `manager: MessageService`（port） | `DefaultMessageManager`（:31 构造，本轮实查） |
| chat/impl/session.service.ts:23 | `SessionService`（port） | `DefaultSessionManager`（:26 构造，本轮实查） |
| skills/impl/skills.service.ts:24 | `SkillService`（port；:22-23 注释自认不标实现类是旧裁决） | `SkillsManager`（删注释） |
| persistent-preferences/impl/persistent-preferences.service.ts:17 | `PersistentPreferences`（port） | `PersistentPreferencesManager`（本轮实查构造注入） |
| chat/impl/message-transcript-effects.service.ts:23 | `MessageRuntimeService`（切片端口） | `DefaultMessageManager`（工厂 chat-service-factory.ts:170 注入） |
| agent/impl/agent-parts.service.ts:56 | `agentActivityService: AgentActivityService`（port） | `AgentActivityTracker`（manager 类实例） |
| session-fs/impl/session-fs.service.ts:14 | `MessageRollbackService`（本域 port） | `DefaultMessageRollbackService`（manager 类，checkpoint-factory:30） |

装配面同型谎报：`chat-service-factory.ts:113/123` 的 bundle 字段 `sessions/messages` 标切片端口、装的是管理器实例（:89-91 注释自认）→ **改为交付切片门面服务**（第三轮审查重设计——原稿「由 DefaultSessionService/DefaultMessageService 满足切片」不成立：两个切片端口各含管理器独有成员（`SessionRuntimeService` 含 `createSubSession`、`MessageRuntimeService` 含四个压缩/task 读法，runtime-slice.port.ts:26-45 实查），而两个门面类头注释明写这些成员「不进本门面、由内部消费方直接注入管理器」（session.service.ts:5-6、message.service.ts:5-8，本轮实查）；给门面加五成员会推翻其设计并超边界④）。新方案：chat 域新增两个切片门面类 `DefaultSessionRuntimeService` / `DefaultMessageRuntimeService`（impl 文件各持对应管理器实例、逐成员一行转调，方法面 = 切片端口全量），工厂构造「管理器 + 门面」各一份：bundle 字段类型 `SessionRuntimeService/MessageRuntimeService`、值是门面服务实例（应用拿到的终于是服务，切片消费链 run-agent-turn.service.ts:569,1201 的 `createSubSession` 经门面转调同一管理器方法，行为不变）；**provider 不做同款处理**（第四轮审查修正：`providers` 字段类型本就是服务接口 `ProviderService`（provider-service-factory.ts:22 实查），`ProviderManager` 恰好只有端口的同名同签名成员、无独有公开成员，头注释自认「结构满足该端口、装配链直接产出管理器实例」是裁定五既定结构——给无独有成员的管理器再配逐方法转调门面是 PASS_THROUGH 壳，维持现状，裁决 Q15 确认）。两个新门面类归 P1（chat 域 impl 文件）。

### 5.3 服务里住着业务逻辑的，搬进管理器（底账 core §1.2 判定列）

| 位置 | 现状 | 搬法 |
|---|---|---|
| chat/impl/message-transcript-effects.service.ts:38-53 | 事务 + TruncateTail + Maintenance.schedule + 失效编排住在服务 | 编排体迁 `internal/domain/manager/chat/message-transcript-effects.manager.ts`（新建），服务逐方法转调 |
| chat/impl/project.service.ts:50-108 | create/copy/delete 事务编排调 `ProjectLifecycle` 静态方法 | 事务编排收进 ProjectLifecycle 管理器方法（文件按 manager/** 命名规则落位），服务转调 |
| chat/impl/user-vfs-turn.service.ts:73-140 | executeOp collect→capture→runParallel→restore 补偿编排住在服务 | 迁 userVfsTurn 管理器（新建，R4 会话通道补偿同家） |
| provider/impl/provider-model.service.ts:177-189 | updateSettings 校验规则住在服务 | 迁 provider 管理器既有文件或就近新建 |
| 谎报四类之外的结构 | message/session/skills/persistent-preferences 四个门面**结构不动**（边界④） | —— |

### 5.4 工厂只返回服务接口（底账 core §2.1）

| 工厂成员 | 现返回 | 改法 |
|---|---|---|
| AgentServiceFactory.createRunner（agent-service-factory.ts:30） | `DefaultAgentRunner`（manager 类） | 补端口 `api/service/agent/port/agent-runner.port.ts`（实现类 implements），返回标注端口；生产 2 处（run-agent-turn.service.ts:616/:1248）与 core 测试零改动 |
| AgentServiceFactory.createFileAgentDefinitionRepository（:49） | repo 实现类 | 撤公开成员；createRegistry 内部消费点（:61）改内联构造（core 工厂内部可new内部件） |
| AgentServiceFactory.createAbortRegistry（:73-96） | AgentAbortRegistry + 内联字面量 | 键空间修正版：收「共享 registry + 命名空间键」参数（R14）；core-test 既有 4 文件的裸键用法保留旧语义或随测试改道——实施时按测试实况定，不许削弱断言 |
| AgentServiceFactory.createStreamRegistry（:99-101） | manager 层类型 | 返回 §四 streamRegistry 端口 |
| MessageCheckpointFactory.create / createRollback（message-checkpoint-factory.ts:25/:30） | 管理器实现类 | 返回标注改端口（接口已存在的用现有接口；rollback 若无端口则补） |
| ProviderServiceFactory.createRetryPolicy（provider-service-factory.ts:79） | manager 实现类 | 补端口，标注改 |
| VfsRuntimeFactory.createTreeService / createIoService（vfs-runtime-factory.ts:39/:44） | manager 类 / impl 类 | 各补/指服务端口（vfs-io 端口现住 repo port——按 nm-code-style §6.1 迁 `api/service/vfs/port/`，repo 侧改指） |
| WorkplaceServiceFactory.create（create-workplace-service.ts:39） | **管理器实例直接交给应用** | 拆两路（第三轮审查重设计——门面没有 `listDirRules/renderFileTree`（workplace.service.ts:7-8,31-75 实查），而核心内部链正依赖它们：BuiltinToolContext 要求 `Pick<WorkplaceService,"setDirRule"\|"getDirRule"\|"listDirRules">`（builtin-tool-context.manager.ts:243）、overflow-sink.manager.ts:192 调 listDirRules、agent-runner.manager.ts:393,407 与 expand-dynamic-macros.manager.ts:41 调 renderFileTree）：**应用侧**工厂交付 `DefaultWorkplaceService` 门面（IPC handler 用，方法面不变）；**核心内部链**不再吃工厂产物——`AgentTurnDeps.workplace` 从应用装配参数撤除（§4.2 已列），turn 工厂内部自建 workplace 管理器，chat-service-factory.ts:222 的 resolveToolCtx 注入改用内部管理器实例（core 内部持管理器合法） |
| SkillsServiceFactory.createManager（create-skills-service.ts:27） | SkillsManager 专门开口 | 撤公开成员；bootstrap seed（seed-builtin-skills.ts）改内部直构管理器（core 内部装配不受公开面约束） |
| PersistentStateFactory.create / CompactionFactory.createConditionsStore / SearchConfigFactory.createStore | repo port / store 类型 | 分别返回 §四 新服务接口（PersistentStateService/CompactionConditionsService/SearchConfigService） |
| McpConfigStoreFactory / McpConnectionManagerFactory / McpOAuthFactory / SkspFactory / AbortRegistryFactory（经 api/factory 各子目录 re-export） | manager/repo 工厂公开转出 | 撤出公开桶；core 组合工厂 `createMcpRuntime` 取代（§4.2） |
| run-agent-turn 的 `createTurnService(deps): AgentTurnService`（run-agent-turn.service.ts:275，闭包工厂返回 `{run}` :1333，本轮实查） | 闭包返回对象字面量 | **闭包体转类**：`class AgentTurnServiceImpl implements AgentTurnService`，闭包捕获变量收私有字段，`run()` 方法体逐字迁移（1300 行机械搬移，行为零改动——core test 高密度覆盖兜底）；模块级裸 helper（assembleSearchToolContext:127 等）随迁为私有方法或文件内局部函数，`SearchConfigStore` 入参改内部依赖 |

### 5.5 手机端创建函数 → 类（底账 core §2.3 全清单，构造签名统一 `constructor(private readonly deps: XxxDeps)`，impl 文件内端口类型 import 一律 `as XxxPort` 别名防撞名）

`lib/service` 全部登记行服务改类（38 个创建函数中 **37 个改类**——session-lifecycle 的 createSessionLifecycle 随 §二⑤整行删除不再类化，第三轮审查修正计数；+ 2 个常量行）；**登记行行体从调函数改 `new`**（registry.ts 行体，如 `annotateDraft: get => new AnnotateDraftService({repo: get('annotateDraftRepo')})`）：

agents/agent-run→`AgentRunService`；agents/agents→`AgentsService`；appearance→`AppearanceService`；chat-config→`ChatConfigService`；chat/chat-prompt-tokens→`ChatPromptTokensService`（同文件第二函数 createPreciseUpgrade→`PreciseUpgrade` 类）；chat/chat-transcript-engine→`ChatTranscriptEngine`；chat/manual-compaction→`ManualCompactionService`；chat/message-rollback→`MessageRollbackService`；chat/messages→`MessagesService`；chat/prompt-preview→`PromptPreviewService`；chat/session-prompt-input→`SessionPromptInputService`；chat/sessions-api→`SessionsApi`；chat/sessions→`SessionsService`（**吸收 §二⑤删除流；chat/session-lifecycle 不类化——整文件与登记行随 §二⑤删除**，第三轮审查修正矛盾）；cloud-sync/cloud-sync-config→（R12 整文件删除）；cloud-sync/cloud-sync-coordinator→`CloudSyncFlow`；cloud-sync/cloud-sync.service→`CloudSyncService`；files/file-history→`FileHistoryService`；files/files→`FilesService`；files/vfs-markdown-preview-engine→`VfsMarkdownPreviewEngine`；mcp/mcp.service→`McpService`（mcp-runtime 整文件退役）；projects/projects→`ProjectsService`；projects/project-composer-status→常量行改 `ProjectComposerStatusService` 类；providers→`ProvidersService`；scope→`ScopeService`；search→`SearchService`；skills→`SkillsService`；smart-sort-rule→`SmartSortRuleService`；storage/db-backup→`DbBackupService`；storage/log-export→`LogExport`；storage/storage→`StorageService`；updates→`UpdatesService`；usage-stats→`UsageStatsService`；vfs/user-vfs-turn→`UserVfsTurnManager`；vfs/vfs-entry→`VfsEntryManager`（缩壳，R4）；vfs/vfs-list→`VfsListManager`；vfs/vfs-repository→`VfsRepositoryApi`；vfs/workplace-block→`WorkplaceBlockService`；chat/annotate-draft→常量行改 `AnnotateDraftService` 类（依赖改 annotateDraftRepo）。已是类的不动（SessionStreamUnitManager/SessionStreamUnit）。**维持对象表形态**（域内部件、非登记行非 createXxx）：`CloudSyncProgressLog`（cloud-sync-progress-log.ts:70）、`LogSinkMobile`（log-sink.mobile.ts:24）。`gate bare` 当前红 9 处全是 createXxx 裸导出（底账 core §2.3 实跑记录）——改类后自动转绿。

---

## 六、新守卫（每条先确认现有守卫没有同功能）

现有守卫盘点（底账 core §五 + 本轮实查 `ls packages/core/test/architecture/` 仅 4 文件：api-factory-layout / domain-layer-direction / infra-entry-export-snapshot / service-layer-boundary）：四条静默失效缺口（别名导出、mobile 引 core 服务、desktop 直引单例、runtime 字段暴露存储）均无守卫；公共层业务准入、工厂返回类型无守卫；**两端引公共层业务零件——手机端界面层现有规则一 + CORE_UI_TOOLS 白名单是「有守卫但放行」（第四轮审查修正盘点句），其余面（mobile lib/logic+hooks、desktop main/shared/renderer）无守卫**。以下七条全部为**新增**（第三轮审查补 G-F/G-G，使四缺口全部有常驻守卫承接），每条带反例样本（守卫测试内置「有牙」夹具：构造违规样本断言红、修正样本断言绿）。

| # | 位置 | 查什么 | 反例样本 |
|---|---|---|---|
| G-A | core `test/architecture/common-surface.test.ts`（新） | ①`api/common/**` 文件清单锁：只允许根通用件 + `errors/ log/ i18n/ serialization/ tokenizer/ cancel/` + `token-format.ts` + `update-check.ts`（§1.3 清单），出现任何其他文件/目录即红；②`api/common/**` 禁 import `@/api/service`、`@/internal` **与相对路径 `../../internal/`**（第四轮审查修正：现有 6 条 internal 边全用相对路径说明符，只匹配 `@/internal` 一条都扫不到；三件撤除 + 三件平移落地后该断言应为零、且常态为零） | 夹具在 api/common 下建 `chat/foo.ts` → 红；删 → 绿；夹具写 `import {X} from "../../internal/infra/x.js"` → 红 |
| G-B | mobile `chat-sessions-static-guard` 新规则 + desktop 对应静态测试 | **扫描面（第四轮审查收缩，避免与现有规则一双设防）**：mobile `lib/{logic,hooks,service,repository,manager}` 与 `bootstrap` + desktop `src/shared/renderer` 全部——对 `@novel-master/core/common` 的具名 import 限定在留任清单（§1.1：横向工具 ∪ TokenFormat ∪ UpdateCheck ∪ tokenizer 四件 ∪ 取消三件 ∪ 错误/日志/i18n 面）——清单外符号即红；**mobile `screens/components/ui` 不在 G-B 面**（界面层由现有规则一 + CORE_UI_TOOLS 白名单收缩管辖，见 §3.3——同一批 import 不受两份清单管辖）。实现：从 core `api/common/index.ts` 的 export 行动态生成允许集，扫描比对（单一真源） | 夹具：mobile lib/logic 某文件 `import {ComposerSendPolicy} from '@novel-master/core/common'` → 红（该符号已不在 barrel，typecheck 也会红，本守卫保「不许再回来」） |
| G-C | mobile `chat-sessions-static-guard` 新规则（现有规则十~十三只扫 `@/lib` 相对层与白名单，**不扫 `@novel-master/core/*` 说明符**——底账 core §5.2 实证缺口） | **两级扫描面**（审查修正，与 §3.2 通道定义对齐）：①`lib/service/**/impl/**` 禁 `from '@novel-master/core/service'` / `'@novel-master/core/factory'` 的值 import（`import type` 豁免；port 文件豁免；`core/common`、`core/model` 不限）；②`lib/repository/**/impl/**` 禁 `core/factory` 与 `core/internal` 的值 import，`core/service` 值引**合法**（仓储就是核心包服务的包装层，rules §二；装配属 bootstrap，故 factory/internal 仍禁） | 夹具两向：service impl `import {annotateDraftService} from '@novel-master/core/service/chat'` → 红；repository impl 同款 import → 绿（包装层合法通道的对照断言，红绿都在同条守卫内断言） |
| G-D | core `test/architecture/factory-returns-interface.test.ts`（新） | `api/factory/**/*.ts` 导出函数/方法的返回类型标识符命中管理器/仓储实现类名单（`*Manager`、`Default*Manager`、`Sqlite*Repository`、`SkillsManager` 等实施时生成的denylist）→ 红；返回服务接口/数据类型 → 绿 | 夹具：临时 factory 文件 `createX(): DefaultAgentRunner` → 红 |
| G-E | core `test/architecture/store-not-exposed.test.ts`（新） | 存储类型名 denylist（`SearchConfigStore`、`McpConfigStore`、`CompactionConditionsStore`、`AgentAbortRegistry`、`AgentStreamRegistry`、`AbortRegistry`、`SecretStore`、`TokenizerFamilyRegistry`、`ChatAnnotateDraftStore`）不许出现在：①`api/service/**/port/*.ts` 与各域 index 的导出类型；②`api/factory/**` 返回类型/字段；③desktop `desktop-runtime-singleton.ts` 与 mobile `runtime.port.ts` 字段类型。豁免（裁决 Q4 + Q11）：两端 runtime 的 `secretStore`、`tokenCounters` 装配期字段；**装配接缝工厂 `SkspFactory`/`AbortRegistryFactory` 的返回/出口**（平台端口构造，留公开桶） | 夹具：runtime 契约加 `readonly searchConfig: SearchConfigStore` → 红；换成 `SearchConfigService` → 绿 |
| G-F | core `test/architecture/no-service-alias-export.test.ts`（新——第三轮审查补：原稿只在验收 A6 用一次性 grep，无长效守卫，且 §5.1/§3.4 误引了只存在于旧版 spec 的「G1」） | `api/service/*/impl/*.ts` 顶层 `export const A = <裸标识符或 B.c 成员访问>;`（正则 `^export const [a-zA-Z_][a-zA-Z0-9_]* *(:[^=]+)?= *[A-Za-z_][A-Za-z0-9_.]+ *;`）即红——「换名直接导出对象」的常驻守卫；`export const A = new AService()` 构造形态合法 | 夹具：impl 文件写 `export const annotateDraftService = chatAnnotateDraftStore;` → 红；改成 `= new AnnotateDraftServiceImpl(store)` → 绿 |
| G-G | desktop 静态守卫（新件，P10 认领——第三轮审查补：desktop main 直引 core 单例此前无任何守卫，X1 只锁 renderer） | `apps/desktop/src/main/**` 禁 `from "@novel-master/core/service"` 与 `"@novel-master/core/factory"` 的值 import（`import type` 豁免）——main 对核心能力的消费一律经 runtime 契约字段（`rt.<服务>`）； SkspFactory/AbortRegistryFactory 装配接缝豁免（裁决 Q11） | 夹具：main handler `import { annotateDraftService } from "@novel-master/core/service/chat"` → 红；改 `rt.annotateDraft` 后 → 绿 |

---

## 七、旧守卫与按路径记键的基线表怎么跟着改（每条：原来查什么 → 现在查什么）

| 守卫/基线 | 原来查什么 | 现在查什么 |
|---|---|---|
| service-layer-boundary ② `ASSEMBLY_FACES_ALLOWED`（**37 条装配边账**，第四轮审查实测复核——底账写 34 已过期；块现止于 :163） | internal 全树 + api/factory 对 api/service、api/factory 声明面的引用是否账内 | **同一件事**；零件收回与工厂重塑会改边集：跑测试，失效键删、新边逐条登记（不许静默放行）；被撤域出口（integrity-repair 等）对应键删 |
| 同上 ④ `SERVICE_CALL_DEBT`（2 键，**只认类**，底账 :331-345） | 服务实现调另一服务的次数账 | 同一件事；21 个对象字面量改类后会**冒出新键**（原先不被认作服务）——新键逐条人工复核后入账，不许为绿而删调用 |
| 同上 ③ `REPO_DOWNWARD_DEBT` | 仓储禁引管理器/服务 | 不变；零件收回后仓储 impl 引 component 零件属向下，照旧合法 |
| domain-layer-direction `MIGRATION_DEBT`（**13 键**，第四轮审查实测复核——底账写 14 已过期；其中 session-kkv 相关 **7 键**，块止于 :330） | 跨层迁移债按 文件路径 记键 | 同一件事；零件文件从 api/common 迁 internal 改路径：旧路径键删除（文件离开扫描面后 dangling 键即红）、新位置如触发跨层引用按实测增键；session-kkv 相关 7 键随 §四处置复核 |
| 同上 结构/命名断言（:532-582） | service/<功能> 一级只 port/impl；service impl 只 `*.service.ts`；manager/** 只 `*.manager.ts` | 不变；新 manager 文件遵守命名（ThinkingContext 迁 manager/ 正是为此）；api/common 文件清单改由 G-A 锁 |
| api-factory-layout | factory 根下除 index 零平铺 | 不变；撤成员/撤目录后仍守一功能一子目录 |
| infra-entry-export-snapshot | driver 出口快照锁形 | 不变（TokenFormat/tokenizer 留任 → nmtp/driver 出口不动）；若 Q1 撤 abort 相关出口则快照重建 |
| `check:public-ownership` | api 各出口 re-export 的来源域归属 | 同一件事；桶收编后 re-export 集变化仍按归属判定，重跑应 PASS |
| package-exports 快照族（duplicate-export-consistency / exports-resolve-api / public-subpath-allowlist / t0） | core 公开面锁形 | 同一件事；`core/common` 桶瘦身后**快照重建**（撤 ~26 符号 + 各域 port 增员），diff 逐条人工过目后重建——这是公开面变化的机械留痕 |
| throw-audit 基线（257 站点键） | 八形态 throw 站点按 文本键 记账 | 同一件事；文件搬家/改类换键：`npm run check:throw-audit` 红后 `--write-baseline` 重建，**disposition 逐条随迁复核**（R6/R7 弃权 AssertionError 通道保留，其站点键迁移后仍标 BOUNDARY） |
| iife 基线（15 键） | IIFE 站点记账 | 同一件事；runtime 装配段重写（MCP 缓存包装删除等）换键 → 重建 |
| bare-exports 基线 | 新增裸导出拦截 | 同一件事；现红 9 键随手机端类化消失自动转绿；core 新增裸导出（若有）需 keep-bare 注记入基线 |
| dup / namespace 基线 | 重复签名组 / namespace 键=`<文件>#<限定名>` | 同一件事；零件搬家与对象字面量改类换键 → 重跑重建，人工过目组内是否真重复 |
| known-false-positives suppressPrefixes | 按路径整跳过 | 同一件事；impl/零件文件搬家后路径前缀同步 |
| mobile chat-sessions-static-guard | T-U0 落位清单 / ui 纯度 / 层方向 / 仓储 port-impl / 规则十~十三 / CORE_UI_TOOLS 白名单 / SERVICE_ROW_NAMES | 同一件事 + G-B/G-C 新规则并入本文件；T-U0：新增 lib/logic、lib/repository 目录条目按清单纪律增；CORE_UI_TOOLS：被收回零件符号的条目 + **服务条目**（SmartSortParts/SearchParts/ChatParts/VfsParts/ChatPresentationService/PromptService/WorkplaceOpsService 等，随 §3.3 界面改道）在改道完成后删除——「只增不改」纪律指不可改写既有条目语义，符号不再被界面值引后的删条按守卫文件内先例注释记录；**SERVICE_ROW_NAMES 41→40**（`sessionLifecycle` 行随 §二⑤合并删除，登记面收缩非削弱）；其余行名不变 |
| placement-rules | lib 零 tsx/老目录禁区/toast 真源/ALLOWED_RN_API_FILES 只减不增 | 同一件事；mcp-runtime.service.ts 退役 → 其 RN API 豁免条目（如有）删 |
| settings-copy-static-guard | CJK 豁免按 文件:片段 记键 | 同一件事；mcp-runtime 降级文案随 R13 迁入 core `prime()` 失败路径（mobile 守卫扫描面外）→ 条目删；其他 impl 搬家条目随迁 |
| webview-asset-guard / build-webview.mjs | 四包资产锚点 + WEBVIEW_CORE_ALLOWLIST | 同一件事；skill-tool-ref internal 化后 allowlist 增登新 dist 路径（§一表 11） |
| gate bare / gate dup | 增量门 | 同一件事，重跑 |

---

## 八、测试适配清单（按文件组；**不许删测试、不许削弱断言**——只有断言对象搬家/换名时才改写，断言语义逐字保留）

| 组 | 文件（枚举命令） | 改什么 |
|---|---|---|
| T1 core 公开面快照 | `packages/core/test`：package-exports 三件 + package-exports-t0（底账 §6.2） | 桶瘦身/服务扩员后快照重建，diff 逐条过目 |
| T2 core 架构守卫 | test/architecture 四件 + 新增七件（G-A~G-G） | 账本/基线按 §七；新增守卫自带夹具 |
| T3 core 测试引被收回零件 | 按符号 grep（命令见 §十二测试侧台账；第三轮审查补测试侧逐符号台账：MessageBodyText core_test=17、AgentYamlCodec 7、SqlTemplateParser 9、userVfsUnifiedToolTurnFlag 5、AgentPromptLayoutValidate 4 等） | import 改指服务成员/新内部路径；断言逐字保留 |
| T4 core 测试直构管理器/字面量服务 | 按符号 grep `new Default.*Manager|ChatParts\.|VfsParts\.` 等 | 单例名不变者零改动；直构管理器的改构造服务类或直构管理器（结构未并，构造签名不变 → 多数零改动） |
| T5 desktop 测试 | 底账 §6.2 列 18 文件（agent-activity、agent-run-lifecycle、chat-annotate-draft、cloud-sync-*、db-maintenance-handlers、messages-rollback-annotate-clear、smart-sort-rule-match 等）+ src+test 合计 37 文件（生产/测试未分开，第三轮审查指出口径混合——test 侧按 §十二测试侧台账命令全量重测） | handler 改体后：mock 面从「直引 core 单例/零件」改「注入服务实例」；断言逐字保留 |
| T6 mobile 测试引 impl/工厂 | `grep -rlE "from '@/lib/service/[a-z-]+/impl" apps/mobile/__tests__ apps/mobile/src`（本轮实测 67 文件含 src） | `createXxx(fakeDeps)` → `new XxxService(fakeDeps)`；断言逐字保留 |
| T7 mobile fake-services 槽 | 组件树测试向 `annotateDraft` 等槽填 **类实例**（原填对象/类引用）；`sessionLifecycle` 行随 §二⑤合并删除，引用它的测试本轮 grep 仅 chat-sessions-static-guard 一件（SERVICE_ROW_NAMES 清单断言）随 41→40 改 | 槽名零改动；填充物改实例 |
| T8 mobile 直测服务逻辑 | cloud-sync.service、chat-prompt-tokens、session-stream-unit-pipeline、use-chat-tab-message-actions-*、agent-yaml.service 等（底账 §6.2 mobile 16 文件）+ **`skill-form-screen-contract.test.ts`（第四轮审查补漏：正则锁 skill-ui 再导出形态，随 §3.3 改写新锁）** | 编排下沉后：断言「核心行为」的用例改打核心服务（测试内可直构 core 服务——core test 先例）；断言「端上壳」的用例只验转调与映射；契约测试改锁新形态、断言语义（防止零件直出）不削 |
| T9 金样新增 | PatternInput/SmartSortHighlight 两端拷贝各一金样测试；（若 Q6 走镜像路线）webview skill-tool-ref 对照测试 | 新增文件，锁展示件漂移 |
| T10 e2e | apps/mobile/e2e 引被撤符号的文件（底账 §6.2 计入 16 文件口径） | 随 T6/T8 同批 |
| T11 基线再生 | §七基线族 | 每波收尾重跑 `--write-baseline` + 人工过目 |

---

## 九、并行拆活建议

**纪律**：一条目一个人；一个文件只有一个人碰；跨线调用一律用 §一/§二/§四 已定死的成员名与签名；波次间只经「成员面已合入」这一真依赖串行。

| 波次 | 活 | 人 | 独占文件/目录 | 依赖 |
|---|---|---|---|---|
| W1 | core-chat：api/common/{chat,tool,prompt} 收回 + ChatPartsService/ChatAttachmentScanService 类化扩员 + **两个 runtime 切片门面类（§5.2，DefaultSessionRuntimeService/DefaultMessageRuntimeService）** + R6/R7/R8/R9/R18 + **R4 的 UserVfsTurnService 补偿编排（审查修正归属）** + message-transcript-effects/project/user-vfs-turn 编排迁 manager + **ThinkingContext 迁 component/prompt 并剥 .manager 后缀（源文件在 P1 区）** + chat-service-factory 重塑（§5.2/§5.4） | P1 | packages/core/src/api/service/chat/**、api/common/{chat,tool,prompt}/**、internal/domain/{component,manager}/chat/**、internal/domain/component/prompt/**、api/factory/chat/** | 无 |
| W1 | core-agent：api/common/agent 收回 + AgentRegistryService 六成员（R1 + defaultDefinition + validatePromptLayout）+ run-agent-turn 闭包转类 + agent 工厂端口化 + agent-parts 字段/拆分 + **R14 的 AgentTurnService.isRunActive/abortRun 与 createAbortRegistry 键空间修正（审查修正归属，落点在 P2 区）** | P2 | api/service/agent/**、api/common/agent/**、internal/domain/{component,manager}/agent/**、api/factory/agent/** | 无 |
| W1 | core-vfs/skills/search/smart-sort：零件收回 + R2/R3/R4（workplace 规则族）/R5 + 四域服务类化 + vfs-io 端口迁位 + **SearchConfigService 类化（§4.1，落点在本片目录——第三轮审查修正归属）** + WorkplaceServiceFactory 拆两路（§5.4）+ VfsRuntimeFactory 端口化 + SkillsServiceFactory 撤 createManager | P3 | api/service/{vfs,workplace,skills,search,smart-sort-rule}/**、api/common/{vfs,skills,search,smart-sort-rule}/**、internal 对应域、api/factory/{vfs,workplace,skills}/** | 无 |
| W1 | core-cloud-sync/mcp/maintenance/compaction/persistent/provider：R10-R13 + **R19（模型选择器/设默认，审查补漏，落点 api/service/provider）** + 四存储服务化（compaction-conditions/persistent-state/kkv/session-kkv/mcp；search 的 SearchConfigService 归 P3——第三轮审查修正）+ abort 分派成员（cancelImport/cancelSync/cancelManualCompaction/cancelPull，§4.1）+ persistent-preferences 字段 + §4.1 providerRepo 撤出厂 | P4 | api/service/{cloud-sync,mcp,maintenance,compaction-conditions,persistent-preferences,persistent-state,kkv,session-kkv,provider}/**、api/common/cloud-sync/**、internal/infra/cloud-sync/**、internal/domain/manager/cloud-sync/**、api/factory/{mcp-config-store,mcp-connection-manager,mcp-oauth,abort,persistent-state,compaction-conditions,session-kkv,provider}/** | 无 |
| W1 | core-prompt/tokenizer/checkpoint/run-state：R14 的 run 单元管理器与 session-run-state 转真（manager 文件落 `internal/domain/manager/session-run-state/`，agent 域成员在 P2）/R15 + prompt-usage/last-usage/token-counter-mode 类化迁移 + checkpoint 工厂 | P5 | api/service/{prompt,tokenizer,session-run-state,message-checkpoint}/**、internal/domain/manager/{tokenizer,session-run-state}/、api/factory/{tokenizer,message-checkpoint,session-run-state}/** | 无 |
| W1 | 公共桶与公开面：api/common/index.ts 段删 + 空目录删 + **api/factory/index.ts 桶修（撤 McpConfigStore/McpConnectionManager/McpOAuth 三工厂，SkspFactory/AbortRegistryFactory 留——审查修正）** + package.json exports + package-exports 快照重建 + api/model 数据类型上移登记 | P6 | api/common/index.ts、api/common 根散件（token-format.ts/update-check.ts 不动只核对）、api/factory/index.ts、packages/core/package.json、core test 快照件 | P1-P5 的符号定案（本方案即定案，可即时开工，合入需等各域） |
| W2 | 两端 runtime 契约与装配：两 runtime 契约字段/类型、create-*-runtime 装配段、MCP 组合工厂接入、AgentTurnDeps 重塑（**runtime.port.ts 属拍板边界③清单，改动以裁决 Q7 确认为前提**） | P7 | apps/desktop/src/main/runtime/**、apps/mobile/src/lib/manager/runtime.port.ts、apps/mobile/src/bootstrap/** | W1 全部合入 + Q7 |
| W2 | 手机端：§三全量（服务类化 38+2-1、11 仓储行、registry 行体、logic/hooks 改道、界面服务条目改道、src/web 镜像处理、lib/manager 五个业务文件不动） | P8 | apps/mobile/src/lib/{service,repository,logic,hooks,common}/**、apps/mobile/src/web/**、registry.ts、service-set.port.ts | W1+P7 |
| W2 | 桌面端：handlers 改体/新增端点（含 provider 模型选择段）、main/services 缩壳、shared 转发层重写（本地展示拷贝 + 翻译壳改吃 IPC）、renderer 消费点改 IPC（含 AgentEditorView 默认模板异步化） | P9 | apps/desktop/src/main/{ipc,services,storage}/**、apps/desktop/shared/**、apps/desktop/renderer/**、main.ts、shell-menu.ts | W1+P7 |
| W3 | 守卫与基线：G-A~G-G 落地（**G-B 的 desktop 静态守卫新件与 G-G desktop main 值引守卫归 P10**，审查修正归属）、§七账本/基线全量重建、build-webview allowlist | P10 | packages/core/test/architecture/**（新增件）、apps/mobile/__tests__/chat-sessions-static-guard.test.ts、**apps/desktop/test/ 下新增静态守卫件（G-B desktop 半件 + G-G）**（存量行为测试归 P9）、scripts/*.json、tools/nm-style/known-false-positives.json、apps/mobile/scripts/build-webview.mjs | 随 W1/W2 各波增量 + 收口 |

**串行真依赖**：W1 → P7 →（P8 ∥ P9）→ P10 收口。P6 的快照重建必须在 W1 各域合入后一次做（快照只有一个真相）。

**相关目录与根散文件对账**（每一处都有主；对不上的单独派人——下表即派单）：

| 路径 | 主 |
|---|---|
| packages/core/src/api/common/**（含根散件 index.ts / token-format.ts / update-check.ts / errors.ts / arrays.ts / hash.ts / json.ts / macro.ts / random.ts / xml.ts / release.ts） | P6（根散件）/ P1-P4（域子目录） |
| packages/core/src/api/{service,model}/**、internal/** | P1-P5 按域（P1 chat、P2 agent、P3 vfs/workplace/skills/search/smart-sort、P4 cloud-sync/mcp/maintenance/compaction/persistent/provider、P5 prompt/tokenizer/session-run-state/message-checkpoint） |
| packages/core/src/api/factory/**（第三轮审查展开子目录，消除与波次表的循环引用） | 按域：chat、session-fs→P1；agent→P2；vfs、workplace、skills、search、smart-sort-rule→P3；mcp-config-store、mcp-connection-manager、mcp-oauth、abort、persistent-state、persistent-preferences、compaction-conditions、kkv、session-kkv、provider→P4；prompt、tokenizer、message-checkpoint、session-run-state→P5；**根 index.ts→P6** |
| packages/core/test/** | 各域主人自改 + P10 收口 |
| packages/core/package.json | P6 |
| apps/desktop/src/main/ipc、services、storage、log、main.ts、shell-menu.ts | P9 |
| apps/desktop/src/main/runtime/**（实查 6 文件，第四轮审查修正「两文件」旧表述） | P7 整目录独占——含装配四件（create-desktop-runtime / register-platform-drivers〔SkspFactory 接缝，§4.2 改造点〕/ setup-llm-fetch / resolve-tokenizer-assets-root，runtime-boundary.test 的 ASSEMBLY_FILES 锁此四件）、desktop-runtime-singleton.ts（契约）；resolve-app-icon.ts 不涉改但随目录归 P7；preload 不涉改（通用 invoke 通道，审查已核） |
| apps/desktop/shared/**、apps/desktop/renderer/** | P9 |
| apps/desktop/test/** | 存量行为测试 P9；**本轮新增的静态守卫件（G-B desktop 半件）P10**（审查修正：此前两不管） |
| apps/mobile/src/lib/manager/runtime.port.ts | P7（**属拍板边界③清单，改动以裁决 Q7 确认为前提**；其余五个 manager 文件 P8 不碰） |
| apps/mobile/src/bootstrap/** | P7 |
| apps/mobile/src/lib/{service,repository,logic,hooks,common,errors}/**、registry.ts、service-set.port.ts | P8 |
| apps/mobile/src/{screens,components,ui,shell,styles}/** | P8 |
| apps/mobile/src/web/**（webview 源，含 skill-tool-ref 镜像件——审查补漏） | P8（镜像删除/allowlist 联动，Q6 走不通时改镜像保留+金样测试） |
| apps/mobile/__tests__/**、e2e/**、scripts/build-webview.mjs | P8（测试）/ P10（allowlist） |
| scripts/*.json（throw-audit/iife/bare-exports/dup-signatures/namespace 基线） | P10 |
| tools/nm-style/known-false-positives.json | P10 |
| docs/Iterations/service-rules/spec.md | 主代理维护 |

**跨线薄委托定死**（各线只认这些名字，不许自造）：§一表「暴露服务成员」列、§二表「核心服务成员」列的全部签名、§3.2 的仓储行名、§4.2 的契约字段面、§2.3 的端点归属。四处跨线件（审查指出归属错位，已按落点文件重派并在表内标注）：①`ThinkingContext.applyForLlm` 签名逐字不变——P1 迁移本体，P2（agent-runner.manager import 改指）与 P5（prompt-preview.manager 消费）只改 import 路径；②R14：P2 出 `AgentTurnService.isRunActive/abortRun` 与 createAbortRegistry 键空间修正，P5 出 run 单元管理器与 session-run-state 服务类，P8 经 `runRepo` 消费——成员签名以 §二 R14 为准；③R4：P3 出 workplace 规则族五成员，P1 出 UserVfsTurnService 会话通道补偿编排——签名以 §二 R4 为准；④R19：P4 出 `ProviderModelService.modelPickerRows/setDefaultModel`，P9/P8 改 handler 与界面——签名以 §二 R19 为准。

---

## 十、行为不变红线与验收判据（判据全部机械可执行）

**红线**：
- R1 云同步 KKV 键与 SKSP secret ref 字面量迁移前后逐字不变（现值以 desktop cloud-sync-config.store.ts 与 mobile cloud-sync-config.service.ts:142-158 为准）。
- R2 MCP 镜像语义四条：首读失败空镜像继续、写成功镜像必新、装配与运行同读一份、reload 手动重读。
- R3 zip 断言深度两端既定差异保持（desktop `'magic'` / mobile `'complete'`，vfs-zip-archive.ts:4-8）；导出命名链差异保持（desktop 末段→项目名；mobile 覆盖名→末段→workspace.zip）；desktop 未确认→`VFS_ZIP_NOT_CONFIRMED` 映射保留。
- R4 `AGENT_BUSY` 错误键与触发条件不变（守卫搬家不换语义）。
- R5 压缩 `trigger:'manual'` 行为不变（清该会话 rule_snapshot + file_cache 两域）。
- R6 取消键空间不变：`ABORT_KEY.*` 各域键与 `ABORT_KEY.agent(sessionId)` 命名空间逐字保留。
- R7 annotate 草稿进程级单例语义不变（跨 runtime 换代保留、bySession/listeners 唯一）。
- R8 错误文案两端映射不变（desktop「Agent YAML 无效」前缀 / mobile `error.agent.yaml_*` descriptor；「路径不存在」toast；VFS 错误 descriptor）。
- R9 createBlank 默认模板形状不变（`maxSteps: 20` + 空 persist/dynamic + 起名去重口径）；desktop/mobile 的 mode 传参行为不变。
- R10 兜底计数口径不变（heuristic 家族优先、回落 `ceil(字符数/3.35)`）；消息级近似序列化口径不变。
- R11 R9 链接探测合并后，mobile 既有可探测样例（会话/项目 workplace 前缀命中/未命中）逐例对拍——实施时先抽样固化再切换。
- R12 `VfsVersionRetention` 缺省回落 20 与 core version-cleanup 的同口径关系实施时核对（底账 mobile §6.8 未决项），发现不同口径即停手报告。
- R13 全量测试不删不弱；弃权 AssertionError 通道（**§二 R6/R7 编排**——预览链与会话提示词输入，避免与 §十红线 R6/R7 撞名，第三轮审查修正）保留。

**验收判据**（命令 + 期望，worktree 根执行）：

| # | 命令 | 期望 |
|---|---|---|
| A1 | `grep -rnE "AgentYamlCodec|AgentDefinitionWire|DefaultAgentDefinition|StoredConfigLabels|STORED_CONFIG_LABELS|AGENT_LIST_LABELS|BuiltinToolProbe|composerAtPath|composerChips|ComposerSendPolicy|ChatLinkResolver|SkillToolRefResolver|MessageMetadata|AttachmentScanner|RollbackConfirmView|MessageBodyText|VfsToolFilePath|ThinkingContext|AgentPromptLayoutValidate|CurlImport|SkillFrontMatterValues|NewSkillDoc|SkillZip|SmartSortPattern|SmartSortHighlight|PatternInput|EntryNameValidator|VfsErrorForUser|VfsZipPath|VfsZipArchive|CloudSyncStatusParser|userVfsUnifiedToolTurnFlag|SqliteBackupHeader|SqlTemplateParser" packages/core/src/api/common` | 0 命中 |
| A2 | 两步（审查修正：锚定 import 语句，不扫裸符号，免得误伤两端本地展示拷贝、api/model 上移类型与注释）：①`grep -rnE "from ['\\\"]@novel-master/core/common['\\\"]" apps/desktop/src apps/desktop/shared apps/desktop/renderer apps/mobile/src` 列出全部 core/common import 行；②对该行集合作符号 PAT 过滤（§一表 1-33 收回符号） | 0 命中（PatternInput/SmartSortHighlight/SkillZipPreview/MessageMetadata 等以本地拷贝或 api/model 类型存续的名字不会出现在 core/common import 行内，不误报；留任六件 TokenFormat/ChunkCount/OpenAiStyleMessageCount/IncrementalTokenCounter/SlidingTokenRate/UpdateCheck 不在 PAT 内） |
| A3 | `grep -rn "from '@novel-master/core/service\|from \"@novel-master/core/service\|from '@novel-master/core/factory\|from \"@novel-master/core/factory" apps/mobile/src/lib/service/*/impl` 滤除 `import type`（**只扫 service impl**——repository impl 的 core/service 值引是合法包装通道，审查修正）；另 `grep -rn "core/factory\|core/internal" apps/mobile/src/lib/repository/*/impl` 滤 import type | service impl：0 命中（本轮实查基线 16 个文件命中，改道后归零）；repository impl：factory/internal 0 命中 |
| A4 | 主判据 = **G-D 守卫测试 PASS**（denylist 按 §5.4 表生成：`DefaultAgentRunner`、`FileAgentDefinitionRepository`、`AgentAbortRegistry`、`AgentStreamRegistry`、`DefaultMessageCheckpointService`、`DefaultMessageRollbackService`、`DefaultModelRetryPolicyService`、`SearchConfigStore`、`CompactionConditionsStore`、`SkillsManager`、`WorkplaceManager` 及其他 `*Manager` 后缀——第三轮审查修正：原单条 `*Manager` 快查正则实跑仅 2 命中、测不住 majority 改型对象）；快查 `grep -rnE "\): *(Default)?[A-Za-z]*Manager\b" packages/core/src/api/factory --include=*.ts` 仅作 Manager 后缀先导 | G-D 绿（denylist 0 命中） |
| A5 | G-E 绿（含两端 runtime 契约扫描；豁免清单 = secretStore/tokenCounters 两字段〔Q4〕+ SkspFactory/AbortRegistryFactory 装配接缝〔Q11〕，且均未否决） | 守卫测试 PASS |
| A6 | `grep -rnE "^export const [a-zA-Z_][a-zA-Z0-9_]* *(:[^=]+)?= *[A-Za-z_][A-Za-z0-9_.]+ *;" packages/core/src/api/service --include=*.ts` | 0 命中（换名导出清零） |
| A7 | `grep -c "export class" packages/core/src/api/service/*/impl/*.service.ts` 逐文件（第三轮审查修正 glob：impl 全在一层 `api/service/<域>/impl/`，实查 39 文件无一两层） | 每个 impl 文件恰一个服务类（integrity-repair 退役不存在；**session-fs 不退役**——门面保留、只改字段标注） |
| A8 | `npm run check:throw-audit && npm run check:iife && npm run check:public-ownership`（**仓库根执行**——三个脚本都在根 package.json:28,46-47，不在 core 包，审查修正） | 全 PASS |
| A9 | `node tools/nm-style/bin/nm-style.mjs gate bare --baseline scripts/bare-exports-baseline.json` | PASS（现红 9 键消失） |
| A10 | core build + package-exports 快照测试 + `npm test -w @novel-master/core` | 全绿（红先 `--maxWorkers=2` 复跑再定性） |
| A11 | 两端 `npm run typecheck` + 全量测试 | 全绿 |
| A12 | R1 键面校验（第三轮审查修正判据：不扫全 apps——本方案自身删除/搬家一批 apps 文件，全语料 diff 必非空；**第四轮审查修正抽取正则**：desktop 输入文件全用双引号，单引号正则实跑 0 命中、清单恒空、校验恒绿失效——本轮实查 `grep -oE "'[a-z0-9./_{}$-]+'" apps/desktop/src/main/services/cloud-sync-config.store.ts | wc -l` = **0**，双引号修正后 = **12**）：**以迁移前的 desktop `services/cloud-sync-config.store.ts` 与 mobile `lib/service/cloud-sync/impl/cloud-sync-config.service.ts` 两个文件为输入**，抽取命令 `grep -hoE "\"[a-z0-9./_{}$-]+\"|'[a-z0-9./_{}$-]+'" <文件>`（单双引号都收）过滤出键形条目，迁移后对 core `cloud-sync-config.manager.ts` 跑同一抽取 | 两清单对拍 diff 为空（desktop 12+、mobile 13+ 条，均非空才算有效对拍） |

---

## 十一、待负责人裁决（只放规则页回答不了的；每条带建议）

**Q1 泛化 `AbortRegistry`（中断登记）的去留**：它现在承载的是各端平台长任务（备份/云同步/维护/模型拉取）的取消接缝，rules 未点名。建议：随 R10-R15 编排下沉**退役 runtime 字段**，各域服务方法内部自管 abort scope（键空间不变）；若负责人认定它是平台能力（各端自持），则保留字段并在 G-E 豁免清单登记。
**Q2 run 单元编排（session-stream-unit 约 3400 行）的切分深度**：建议核心收「受理门禁 / run 状态机 / run 态写通与水合」，两端留「投影 / 流式缓冲 / 通知 / 前台保活」；桌面 agent.ts 的 activeRuns 影子状态与 refcount 编排并入核心成员（isRunActive/abortRun/run 受理）。若负责人要求本轮只收「持久化契约」不动状态机，则 R14 缩为持久化面，状态机留端（仍违「编排一份」精神，需明示豁免）。
**Q3 留任件清单确认**：`TokenFormat`、`UpdateCheck`、tokenizer 四件（ChunkCount/OpenAiStyleMessageCount/IncrementalTokenCounter/SlidingTokenRate）按 §1.1 准入测试**留在 api/common**。这与上一轮底账「约 30 件全部违规」的宽严不同——底账按「域目录名」归类，本方案按 rules §三的字面准入（是否认识提示词/消息/文件树/技能/智能体/规则）判。若负责人取严口径（tokenizer 件也要收进 internal 并给驱动包开专用出口），追加工作量集中在这四件的出口迁移，请明示。
**Q4 两端 runtime 的 `secretStore` 与 `tokenCounters` 字段**：业务读写清零后，二者只剩装配期用途（LLM 驱动注册 / 家族工厂 mount）。建议：保留字段、注释钉死「装配期专用」，G-E 豁免两条；更严的做法（从契约撤下、bootstrap 参数传递）留下一轮。
**Q5 desktop `agent.ts` resolveCurrent 与 mobile `chat-agent-meta` 是否同构镜像**：两份底账各自记录、无人比对过实现体。建议：P2 实施时先 diff；同构则合并为核心成员 `resolveCurrentSelection`，不同构则各自保留并在交付说明里记录差异。
**Q6 webview 的 SkillToolRefResolver 镜像消除路径**：建议按 §一表 11 走 `WEBVIEW_CORE_ALLOWLIST` 增登（已有 internal 零件收录先例）；若构建映射走不通（web 侧 import 说明符无法映射到新内部路径），回退为「保留镜像 + 金样对照测试」。P8 实施时先跑 `npm run build:webview` 验证再定。

以下三条来自第二轮四路审查，规则页答不了、须负责人定：

**Q7（审查，涉拍板边界③）mobile runtime.port.ts 与「lib/manager 六文件不动」的冲突**：本轮实查 `ls apps/mobile/src/lib/manager` 恰 6 文件，runtime.port.ts 在内；而 §4.2 的契约字段改造必须改它（不然存储收回在手机端无法落地，rules §二「存储不交应用」执行不了）。建议：边界③的「保留不动」读作**五个业务管理器文件**（agent-activity / agent-finished-notification / project-lifecycle / startup-cleanup / yaml-document），runtime.port.ts 是契约文件、随 §4.2 改造。请确认；若负责人坚持六文件全不动，§4.2 的手机端契约面整段停摆，需另立方案。
**Q8（审查，中等项 1 引出）R19 模型设默认校验的行为对齐**：`PROVIDER_MODEL_UNAVAILABLE`「已关闭的模型不允许设为默认」校验目前只在 desktop（agent.ts:258-261），mobile 无此校验（本轮 grep providers 服务零命中）。编排收进核心 `setDefaultModel` 后 mobile 将获得同一守卫。建议：接受对齐（更严校验、两端一致，错误键不变）；若负责人认为 mobile 现行为是刻意的，则成员加 `skipEnabledCheck` 参数或 mobile 侧保留现状并记录豁免。
**Q9（审查，阻断项 1 引出）renderer 同步消费改异步 IPC 的形态确认**：①AgentEditorView.tsx:448 的「覆盖为默认模板」从同步 `DefaultAgentDefinition.build()` 改为 `await` IPC `defaultDefinition(preservedName)`；②SettingsViews 失效标签文案从模块级常量翻译改为挂载期一次 IPC 取 descriptor 后同步渲染缓存。建议：接受（局部异步化，行为面不变）；若负责人要求零异步化，则这两件退为「shared/renderer 本地展示拷贝」路线（与 PatternInput/SmartSortHighlight 同待遇，需在 §一表 3/4 改判）。

以下四条来自第三轮审查（裁决节现共 7 条来自审查员）：

**Q10（审查，阻断项 2）runtime 切片的门面方案**：`SessionRuntimeService/MessageRuntimeService` 切片含管理器独有成员，现有门面类刻意不含它们（两文件头注释自认）。建议：按 §5.2 重设计——chat 域**新增两个切片门面类**（DefaultSessionRuntimeService/DefaultMessageRuntimeService，逐成员转调管理器），工厂交付门面实例；现有两个门面类一行不动（边界④不破）。备选：给现有门面加五成员（推翻其设计、超边界④）或 bundle 维持交管理器（违规则五）。请确认采纳新增门面方案。
**Q11（审查，阻断项 3）装配接缝工厂的公开面例外**：`SkspFactory`（OS 密钥库驱动注册/复合密钥库构造，平台包在应用侧）与 `AbortRegistryFactory`（Q1 若保留字段则 desktop 装配仍需）无法收进核心内部装配。建议：二者作为「装配接缝工厂」**留在 api/factory 公开桶**，G-E 对其返回类型豁免登记；只撤 `McpConfigStoreFactory/McpConnectionManagerFactory/McpOAuthFactory` 三个（收进 createMcpRuntime 组合工厂）。请确认例外政策。
**Q12（审查，阻断项 4）泛化 abort 的取消分派成员清单**：Q1 退役 runtime 字段后，desktop `run-abort.ts:42-49` 的 `nm:run/abort` 六域分派入口（实查 :48 `abortRegistry.abort(key)`）按 `ABORT_KEY` 前缀改派到各域 cancel 成员：`MaintenanceService.cancelImport`、`CloudSyncService.cancelSync`、`Compaction.cancelManualCompaction`、`ProviderModelService.cancelPull`、`PromptTokenUsage.cancelSessionCounts`（已有）、`AgentTurnService.abortRun`（已有）——四个新成员名已过冲突检查（§十二）。建议按此清单执行；若负责人倾向保留泛化字段+统一 abort 入口，则 Q1 转保留、G-E 登记豁免。
**Q13（审查，阻断项 1）modelPickerRows 返回形状合并**：desktop 现返回 `{rows, currentId, currentModel?}`（ipc-types.ts:969-974）、mobile 现返回 `{rows, selectedId}`（ModelPickerModal.tsx:107）且 mobile 含 duplicate 副标题与关闭态插回逻辑——核心成员按 §二 R19 改为**超集返回** `{rows, currentId?, currentModel?, selectedId?}`，两端各读自己的字段、duplicate/插回逻辑进核心（行为逐分支不变）。建议接受超集形状；若负责人要求两端口形状严格不变，则核心成员拆两个（`modelPickerRowsForDesktop/ForMobile`——不推荐，命名暴露端别）。

以下六条来自第四轮审查（裁决节现共 13 条来自审查员）：

**Q14（审查，中等项 1）回滚后「清批注草稿 + 刷 composer 状态条」的合并语义**：两端现状有实质分歧——desktop main 无条件清（messages.ts:250-251，renderer 侧 applyUndoAnnotateRestore 按锚点角色反投影补偿）、mobile 仅 rewind 分支清（useChatTabMessageActions.ts:300-301）。建议：核心 messages 域出 `afterRollback(sessionId, params: {clearDraft: boolean})`，desktop 传 true、mobile 按 mode 传值，刷新触发留在端（投影是端上事）——编排一份、参数承载分歧；若负责人认为分歧是刻意的，则维持两端现状并在 §二「明确不下沉」永久留痕（接受该编排两份）。
**Q15（审查，中等项 4）provider bundle 不加门面**：`ProviderManager` 恰好只有 `ProviderService` 端口的同名同签名成员、无独有公开成员（头注释自认裁定五既定结构），字段类型本就是服务接口——建议维持「管理器结构化满足端口」现状，不配 PASS_THROUGH 门面（nm-code-style §4 反对无语义增量转手）；G-D denylist 对其不登记。若负责人坚持「应用拿到的必须是 rules §五意义的类服务」，则同 Q10 方案配门面（+1 文件小改）。
**Q16（审查，阻断项 2/6）取消三件的物理落位**：`AbortError/AbortScopeFactory/RequestAbort` 定义体现住 internal、经桶转出。建议：**定义体平移进 api/common**（errors/ + 新 cancel/ 目录，与横向工具平移同一既定模式），internal 侧消费改引新路径——G-A② 的「internal import 归零」由此成立；备选是留 internal + G-A 白名单豁免（守卫常驻例外，不如平移干净）。建议平移。
**Q17（审查，阻断项 4）desktop runtime 契约新增字段清单**：G-G 生效的前提是 main 改经 `rt.<服务>`，而契约现无这些字段。建议按 §4.2「字段新增」清单增 9 字段（chatParts/attachmentScan/searchParts/workplaceOps/prompt/cloudSync/annotateDraft/runCompaction/maintenance，全部来自 core 组合工厂）；契约增长请负责人过目。
**Q18（审查，阻断项 1/3）vfsEntries 登记行保留**：R4 下沉后 `vfs-entry.service.ts` 改类缩壳（7 方法逐一转调核心成员）而非整删——`vfsEntries` 行、`useVfsEntryActions.ts` 8 处消费、SERVICE_ROW_NAMES 41→40（仅 sessionLifecycle 删）全部维持最小变动。建议采纳；备选是行合并进 vfs 行（登记面再收缩一行，消费点全部改道、收益仅是行数）。
**Q19（审查，中等项 9）G-B 手机端界面层不双设防**：界面层 import 管辖权归现有规则一 + CORE_UI_TOOLS 白名单收缩（单一清单），G-B 扫描面排除 screens/components/ui，只管 lib/logic、lib/hooks、desktop 全部。建议采纳；备选是双清单并存并加同步断言（维护成本高、不推荐）。

---

## 十二、自查记录（撰写后实跑）

收回符号在两端的生产文件数（第三轮审查修正命令口径：desktop 必须 **src+shared+renderer 全口径**——`apps/desktop/src` 只有 main/preload，srcOnly 口径下多数符号为 0、复现不出台账；测试目录过滤改 `grep -vE "__tests__/|/test/"`，原子串过滤不可靠）：

```
composerAtPath mobile=3 desktop=5      composerChips mobile=1 desktop=2
ComposerSendPolicy mobile=1 desktop=3  ChatLinkResolver mobile=3 desktop=5
SkillToolRefResolver mobile=2 desktop=2 VfsToolFilePath mobile=1 desktop=2
RollbackConfirmView mobile=1 desktop=2  MessageMetadata mobile=0 desktop=3
MessageBodyText mobile=1 desktop=1     PatternInput mobile=1 desktop=2
SmartSortHighlight mobile=1 desktop=2  SmartSortPattern mobile=1 desktop=2
SkillZip mobile=1 desktop=2            NewSkillDoc mobile=2 desktop=3
SkillFrontMatterValues mobile=2 desktop=3  AgentDefinitionWire mobile=3 desktop=1
DefaultAgentDefinition mobile=2 desktop=2  AGENT_LIST_LABELS mobile=2 desktop=3
BuiltinToolProbe mobile=3 desktop=1    AgentYamlCodec mobile=1 desktop=1
CurlImport mobile=0 desktop=2          EntryNameValidator mobile=1 desktop=1
VfsErrorForUser mobile=1 desktop=1     VfsZipPath mobile=1 desktop=1
VfsZipArchive mobile=1 desktop=2       CloudSyncStatusParser mobile=1 desktop=1
userVfsUnifiedToolTurnFlag mobile=2 desktop=2  SqliteBackupHeader mobile=1 desktop=1
ThinkingContext mobile=1 desktop=1     AgentPromptLayoutValidate mobile=1 desktop=1
TokenFormat mobile=9 desktop(main)1+renderer 镜像1     UpdateCheck 两端各1（留任）
```

新增服务成员名冲突检查：`exportYaml/importYaml/matchPattern/pickerRows/assessStoredConfig/storedConfigLabels/defaultDefinition/validatePromptLayout/previewSkillZip/importSkillZip/createSkillDoc/exportZipArchive/importZipArchive/scanForSend/evaluateSendIntent/chatLinkRoute/applyTextEdit/previewRealTurns/buildSessionPromptInput/readRemoteRev/getConfig/saveConfig/testConnection/isConfigured/importBackupToPath/runManualCompaction/authorized/oauthStates/setBearerKey/clearBearerKey/isRunActive/abortRun/estimateSession/estimateText/cancelSessionCounts/refreshUnifiedToolTurnFlag/isUnifiedToolTurnEnabled/validateEntryName/formatErrorForUser/parseCurlImport/modelPickerRows/setDefaultModel/upsertServer/cancelImport/cancelSync/cancelManualCompaction/cancelPull` 在 `packages/core/src/api/service` 现有接口（impl 目录除外）中均无同名成员（三轮 grep 实跑均 0 命中；`syncNow` 已存在于 cloud-sync 端口 :32/:34，本方案不改其签名）——成员名全部可用。

测试侧消费台账（第三轮审查补：原稿只有生产侧；以下为审查实测数，T3/T5 执行时按同命令全量重测，不以本表为上限）：`DefaultAgentDefinition` mobile_test=10 文件、`AGENT_LIST_LABELS` mobile_test=8、`StoredConfigLabels`/`STORED_CONFIG_LABELS` mobile_test 各 7、`EntryNameValidator` mobile_test=3、`composerAtPath`/`composerChips` mobile_test 各 3；`MessageBodyText` core_test=17、`AgentYamlCodec` core_test=7、`SqlTemplateParser` core_test=9、`userVfsUnifiedToolTurnFlag` core_test=5、`AgentPromptLayoutValidate` core_test=4；`ComposerSendPolicy` 与 `composerAtPath` desktop_test 各 2。命令：`grep -rlE "\b<sym>\b" packages/core/test apps/desktop/test apps/mobile/__tests__ apps/mobile/e2e --include="*.ts" --include="*.tsx" | wc -l`。

A3 基线口径（审查修正后重测）：`grep -rln "core/service" apps/mobile/src/lib/service/*/impl` 值引命中 **16 文件**（改道目标 0）；`apps/mobile/src/lib/repository/*/impl` 命中 **5 文件**——按 §3.2 通道定义属合法包装层，不在清零范围。

mobile 端 runtime 契约存储字段清单与本方案 §4.2 的字段删除/换型清单一一对应（本轮实查 runtime.port.ts:44-124 与 desktop-runtime-singleton.ts:59-123；`state` 两端保留换型、`compactionConditions` mobile 删除待 grep 确认、其余按 §4.2）。

未验证项（诚实声明）：①`registeredToolNames` 是否只有两端传探针名单——实施时 grep 全部调用点后按 §一表 5 分支执行；②webview allowlist 能否映射新内部路径——Q6 实施时验证；③R16 两端解析是否同构——Q5 实施时 diff；④ 底账 mobile §6.8 的 VfsVersionRetention 口径核对——红线 R12；⑤mobile `compactionConditions` 除 chat-config 外有无其他消费——§4.1 删除前 grep 确认。

第二轮审查处置对照（14 条阻断全部采纳；11 条中等全部采纳——其中中等项 1 的「mobile 设默认校验行为对齐」衍生为裁决 Q8，中等项 5 的合规形态改为合并方案）：各条处置见行内「审查修正/审查补漏」标注与本节；无不采纳项。

第三轮审查处置对照（7 条阻断全部采纳；12 条中等全部采纳）：R19 超集签名（阻断 1，衍生 Q13）、切片门面重设计（阻断 2，衍生 Q10）、SkspFactory/AbortRegistryFactory 留桶（阻断 3，衍生 Q11）、abort 台账 8 文件与分派面（阻断 4，衍生 Q12）、R13 成员补齐（阻断 5）、workplace 拆两路（阻断 6）、api/factory 子目录派单（阻断 7）；中等项台账命令口径/测试侧台账/行号修正（storage.service :42-43,:60-61）/R16 错误归一/B10 死代码与存活语义/state 数字复核（21/22）/SearchConfig 12 成员与 mobile 端口改型/A4-A7-A12 判据修正/§5.5 session-lifecycle 条目矛盾/G-F、G-G 补守卫/红线编号引用修正——处置见各节行内「第三轮审查」标注；无不采纳项。

第四轮审查处置对照（6 条阻断全部采纳；10 条中等全部采纳）：vfs-entry 改类缩壳不整删、七方法去处逐一定名（阻断 1/3，衍生 Q18）；取消三件 AbortError/AbortScopeFactory/RequestAbort 平移 api/common、§1.3 六条转出处置补全（阻断 2/6，衍生 Q16）；desktop runtime 新增九字段使 G-G 可执行（阻断 4，衍生 Q17）；A12 抽取正则单双引号都收（阻断 5，本轮实跑 desktop 文件单引号 0 命中、修正后 12 命中）；回滚清草稿镜像升 Q14；CloudSyncStatusParser 归 component/cloud-sync；skill-ui.ts 补入 §3.3 与契约测试补入 §八 T8；provider 撤出「同款处理」升 Q15；state 数字以 21/22 为准（§4.2 旧值作废）；abort 登记点修正为 6 文件 8 调用；sessionKkv desktop 台账补至 4 处并补 workplace.ts:35-43 进 R4；账本数字复核 ASSEMBLY=37、MIGRATION=13（session-kkv 7）；G-B 面收缩升 Q19；runtime 目录 6 文件派单修正——处置见各节行内「第四轮审查」标注；无不采纳项。
