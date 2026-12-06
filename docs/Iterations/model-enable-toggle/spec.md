# 模型启用开关 — 实施方案

> 状态：**可开工（第 2 轮复审核心层通过；两端提出的 1 个 P0 与 3 个 P1 已直接写进方案，见 §7 末「第 2 轮复审补充」；用户口径无 P0 即放行，不再复审）**。2026-12-06 按用户口述需求整体重写；旧版本文档中「回落规则」「settings_json 方案」已被推翻删除。同日完成第一轮审查（全局 / 核心层 / 两端）裁定的逐条落实，主代理裁定 A–K 为定论（落实对照见文末 §8 审查记录）。
> 代码事实核对于 `ui-tuning` 工作区（merge 34ceb4da4 之后）。行号为当日快照，实施时以符号名为准。

## 1. 起因

模型管理里删除一个模型，靠的是「引用扫描」静态门禁：删除前扫 KKV 指针、agent 定义、项目/会话配置，扫到引用就拒绝删除（`PROVIDER_SAVED_MODEL_IN_USE`）。这条链路的实际体验是「想删删不掉、报错里一堆 UUID 位置」，而且扫描面要跟着每一种新的引用点走，容易漏。用户拍板改为：**删除不做任何静态门禁；引用了不存在或已关闭的模型，在运行到要用它的时候直接报错**。同时给模型加「启用 / 关闭」开关：关掉 = 从所有可选列表里消失，但模型行保留、可重新打开；它是模型自身的属性，双端一致。数据口径与服务商配置完全相同：**设备本地数据，不跨设备传播**（云同步与备份对服务商三表的既有契约是「导出清空、导入用本机快照回写」，见 §5.6）。

## 2. 需求（用户 2026-12-06 口述，唯一事实来源）

1. 模型（`llm_saved_model` 表）增加「启用 / 关闭」属性。开关是模型自身的属性；手机端、桌面端一致；需要一次表结构迁移（当前 schema 版本 23；迁移必须可重入、单事务）。（裁定澄清：启用状态与服务商三表同口径，是**设备本地**数据——云同步/备份的既有机制对它天然成立，**不跨设备传播**，不改同步协议，见 §5.6。）
2. 「当前大模型」配置改名为「默认大模型」。它就是现存的 `currentModelId` KKV 指针；改名方式二选一（换键迁移 vs 只改显示名），按改动面小者执行并写明理由（本方案选了后者，见 §5.5）。
3. 删除模型不再做静态门禁检测（`SavedModelReferences.find` 全部拆掉）；删除服务商的同类静态检查一并去掉。
4. 改为运行时检测：任何地方（主智能体、子智能体、默认大模型、采样配置等）引用了一个不存在或已关闭的模型，运行到要用它的时候直接报错，错误信息写明「引用的模型不存在或已关闭」并带模型 id/名称。**不悄悄回落到别的模型**。逐个核实所有取模型的位置；桌面主进程现存两处取不到模型时的静默降级收紧成报错（展示层解析改为结构化结果、不再报错，见 §5.3）。
5. 模型关闭后，两端所有「可选模型」列表里看不到、不可选（对话模型选择、会话模型选择、智能体编辑的模型选择、默认大模型选择等）；模型管理列表仍然显示它，带关闭状态，可重新打开。
6. 「默认大模型」自己被关掉时不回落，运行时按第 4 条报错；选择默认模型的列表里看不到已关闭的模型；如果当前默认恰好是关闭的，界面上要能看出来（显示为无效并提示重新选择）。

## 3. 现状（代码事实，含文件:行号）

### 3.1 表、实体与仓储

- 建表 DDL 真源 `packages/core/resources/sql/schema/provider.sql:17-26`，`llm_saved_model` 七列（id / provider_id / vendor_model_id / model_name / settings_json / created_at_ms / updated_at_ms），无启用字段。经 `packages/core/scripts/gen-sql-mapper.mjs` 生成 `packages/core/src/generated/schema/schema.generated.ts` 的 `PROVIDER_SCHEMA_STATEMENTS`（勿手改生成物）。
- mapper XML 真源 `packages/core/resources/sql/mapper/saved-model.mapper.xml`（namespace `llm_saved_model`）：`selectColumns` 片段（:13）、`insert`（:26）、`updateById`（:31，只 SET model_name / settings_json / updated_at_ms）；生成物 `packages/core/src/generated/sql/provider/llm_saved_model.mapper.generated.ts`。
- 实体 `packages/core/src/domain/model/provider/saved-model.ts:10-18`：`SavedModel { id, providerId, vendorModelId, modelName, settings, createdAtMs, updatedAtMs }`，无 enabled。
- 仓储端口 `packages/core/src/domain/repo/provider/port/saved-model.port.ts:5-12`（`listByProvider / findById / insert / updateById / deleteById / deleteByProvider`）；实现 `packages/core/src/domain/repo/provider/impl/sqlite-saved-model.repository.ts`（`rowToSaved` :19-31 —— settings 解码失败整条 `listByProvider` 报错；`insert` :56；`updateById` :68）。

### 3.2 「enabled 塞进 settings_json」不可行（核实成立）

`settings_json` 的解析链是 zod `.strict()`：`packages/core/src/domain/model/provider/saved-model-settings.schema.ts:34`（`savedModelSettingsV2DocumentSchema = z.object({...}).strict()`）。旧版本应用读到带未知字段的那一行，`rowToSaved` 的 `safeParse` 失败（`sqlite-saved-model.repository.ts:20-21`）→ 整个 savedList 报错，模型列表全灭。**结论：加独立列（需迁移）是正路。**

### 3.3 迁移机制（两条现有通道）

- bootstrap 单事务流程：`packages/core/src/bootstrap/novel-master-bootstrap.ts:370-415`。快路径（`user_version >= SCHEMA_BOOT_VERSION`，常量在 :184，现值 **23**）只跑 pending migration + seed；慢路径依次执行幂等 DDL（:393-395）→ `SchemaMigrations.runPending`（:396）→ `SchemaColumnAlign.align`（:397）→ 写 `user_version = SCHEMA_BOOT_VERSION`（:414）。全程在 `conn.transaction` 内，天然单事务。
- **列对齐通道**：`packages/core/src/bootstrap/schema-align/align-schema-columns.ts`（pragma 逐表检测、缺列才 `ALTER TABLE ADD COLUMN`，幂等可重入）；声明清单 `schema-column-alignments.ts:26-185`，同表先例 `llm_provider.body_params_json`（:148-149，`TEXT NOT NULL DEFAULT '{}'`）。历史先例：v12 / v21 / v22 三轮纯加列全部走这条通道（见 `novel-master-bootstrap.ts:94-97、168-173` 的版本注释），没有一条为此登记过 schema-migrations 条目。
- **schema-migrations 通道**：`packages/core/src/bootstrap/schema-migrations/index.ts:49`（现只有 `VfsUnifiedPathV1`），适用于数据回填 / 重建表类迁移。
- 本任务的迁移形态是「纯加列 + DEFAULT 1，无存量回填」→ 走列对齐通道 + bump `SCHEMA_BOOT_VERSION` 23→24，不需要新登记 migration 条目（理由见 §5.1）。

### 3.4 静态门禁（要拆的）

- 扫描器：`packages/core/src/domain/manager/provider/find-saved-model-references.manager.ts`（`SavedModelReferences.find`，扫 KKV `currentModelId` :45-48、agent 定义文件 :53-66、`chat_project.agent_config_json` :68-83、`chat_session.agent_config_json` :88-98）；纯解析段 `packages/core/src/domain/component/provider/find-saved-model-references.ts`（`SavedModelParse`）。
- 消费点 1（删单个模型）：`packages/core/src/service/provider/impl/provider-model.service.ts:153-166` `deleteSaved` 前置拒绝，命中抛 `PROVIDER_SAVED_MODEL_IN_USE`（:159）。
- 消费点 2（删服务商）：`packages/core/src/service/provider/impl/provider.service.ts:240-268`，逐模型扫描 + `currentModelId` 软指针过滤（`blockingRefs` :258），命中抛 `PROVIDER_SAVED_MODEL_IN_USE`（:266）。**:242-257 的「currentModelId 软指针 + 调用方 delete 前置判定顺序」契约注释必须搬进保留段，不许整段丢**（裁定 J-3，见 §5.2 第 6 条）。
- 两个服务的 `deps.conn` 与 `deps.createAgentRepo`（provider.service.ts:29-41、provider-model.service.ts:39-42）**只**为这条门禁存在；拆掉后依赖与工厂接线（`packages/core/src/bootstrap/provider/provider-service-factory.ts`）一并清理。
- **保留不拆**：删服务商后的软指针复位链（desktop `apps/desktop/src/main/ipc/handlers/providers.ts:104-131`、mobile `apps/mobile/src/lib/screens/providers/ProvidersScreen.tsx` deleteProviderOne）——这不是门禁，是删后清理 KKV 悬空指针的既有契约，与本任务正交。

### 3.5 取模型的位置全清单（逐个核实结论）

**执行单入口**：全仓对 `ModelRequestService.request` 的调用只有一处——`packages/core/src/service/agent/impl/agent-runner.service.ts:575`。主智能体 run（`run-agent-turn.service.ts:1088`）、子/孙智能体 run（:1518）、工具里的二次调用，全部经 agent-runner 循环走到这一个入口。`DefaultModelRequestService.request` 的第一步是 `SavedModelUuid.assert`（`packages/core/src/domain/manager/provider/assert-saved-model-uuid.manager.ts:24-38`：格式校验 + `findById`，查不到抛 `PROVIDER_INVALID_SAVED_MODEL_ID`；`model-request.service.ts:132-135` 转成 `PROVIDER_MODEL_NOT_SAVED`）。

**静默降级点（要收紧 / 改结构化）**：

| 位置 | 现状 | 处置 |
|---|---|---|
| core `agent-runner.service.ts:183-188` | run 前奏 `findById`（:185），查不到降级「append 不带 model_name」（`savedModelForAppend == null`，占位 thinking 判定在 :218） | 收紧：查不到 / 已关闭 → run 直接失败（见 §5.3） |
| desktop `apps/desktop/src/main/ipc/handlers/agent.ts:81-90` `resolveModelLabel` | 查不到返回裸 UUID 当 label（`Result.ok(savedModelId)`，:85） | 改结构化 label，不返回 err（见 §5.3；§5.4 desktop 7） |
| desktop `apps/desktop/src/main/ipc/handlers/prompt.ts:118-129` agentMeta | 会话模型 label，查不到 `modelLabel = savedModelId`（裸 UUID，:127-129） | 改结构化 label + `modelDisabled`，不返回 err（同上） |
| mobile `apps/mobile/src/lib/service/providers/model-display-label.ts:10-18` | 查不到回退裸 UUID（:14）；消费方兜底再回退裸 UUID（`ProfileTabScreen.tsx:122-124`、`chat-agent-meta.ts:106-108`） | 改结构化返回，消费方不许再回退裸 UUID（见 §5.4 mobile 6） |

**容忍保留（估算 / 展示 / 调试，不是「用模型」）**：

- core token 估算：`domain/manager/tokenizer/count-prompt-llm-input.manager.ts:28-34`、`create-default-registry.manager.ts:37-39`（查不到回退 savedModelId / 默认 counter）；协议推断 `domain/manager/provider/infer-llm-protocol-from-model-id.manager.ts:17`（兜底）；思考上下文预览 `service/prompt/impl/resolve-preview-thinking-context.service.ts:57`（兜底 anthropic）。
- mobile 估算：`apps/mobile/src/lib/service/chat/chat-prompt-tokens.service.ts:196`、`stream-token-estimator.ts:156`。
- desktop 调试钩子：`apps/desktop/src/main/services/agent-run.service.ts:57-66`（`LlmDebugFlag` 开启时的启动日志，core 对该回调抛错无 catch，不许杀 run）——保留。

**需求清单里「标题生成」**：核实不存在——会话标题只在创建/重命名时落库（`packages/core/src/service/chat/impl/session.service.ts:82-108、157-169`），没有任何模型调用。无取模型点，无改动。

**压缩上下文**：压缩评估读的是 `workspaceModelId` 透传（`domain/manager/agent/agent-run-shared.manager.ts:103-123`）喂给 token 估算（`domain/manager/compaction-conditions/token-ratio-trigger.manager.ts:53`），估算类容忍。本仓库的压缩是 hide-message + 缓存失效，**没有独立的「压缩后的总结请求」模型调用**；压缩后的 run 继续走同一 runner（run-agent-turn → agent-runner），后续请求仍过同一入口 `modelRequests.request`，运行时检查自动覆盖。

### 3.6 「可选模型」列表与模型管理列表

| 端 | 位置 | 数据源 | 分类 |
|---|---|---|---|
| mobile | 对话/会话/我的 三处共用的模型选择弹层 `apps/mobile/src/lib/components/provider/ModelPickerModal.tsx:68` | `providerModels.savedList` | 可选列表 → 过滤 |
| mobile | 智能体编辑「专属模型」下拉 `apps/mobile/src/lib/components/agents/agent-editor/useAgentEditorFormState.ts:206` | `savedList` | 可选列表 → 过滤 + unresolved 机制（见 §5.4 mobile 2-3） |
| mobile | 模型管理（服务商详情「模型管理」页签）`apps/mobile/src/lib/screens/providers/ProviderDetailScreen.tsx:90` | `savedList` | 管理列表 → 不过滤 + 开关 |
| mobile | 模型采样配置 `apps/mobile/src/lib/screens/models/ModelSamplingScreen.tsx:57`（`getSavedById`） | `getSavedById` | 管理/检视 → 不过滤 |
| mobile | 用量统计筛选 `apps/mobile/src/lib/screens/usage-stats/StatsFilterBar.tsx` | 不走 savedList（历史统计自带模型清单） | 不动（历史里有已关模型是正确的） |
| desktop | 默认模型选择 + 会话模型选择共用的 picker `apps/desktop/src/main/ipc/handlers/agent.ts:155-184`（`Agent.modelListPicker`，响应类型 `ModelListPickerResponse`，消费方 `WorkspaceSettingsView.tsx:73/85`、`SessionDetailDrawer.tsx:284`） | `providerModels.savedList` | 可选列表 → 过滤 + currentModel 带状态 |
| desktop | 智能体编辑模型下拉 `apps/desktop/renderer/features/settings/AgentEditorView.tsx:224` | `ipcProviderModelsSavedList`（逐服务商） | 可选列表 → 过滤（unresolved 机制已有） |
| desktop | 模型管理（服务商详情「模型管理」页签）`apps/desktop/renderer/features/settings/SettingsViews.tsx:1477` `ProviderDetailView`（:1490 `savedList`） | `ipcProviderModelsSavedList` | 管理列表 → 不过滤 + 开关 |
| desktop | 模型采样配置 `apps/desktop/renderer/features/settings/ModelSamplingView.tsx:87` | `ipcProviderModelsGetSaved` | 管理/检视 → 不过滤 |

### 3.7 默认大模型指针与文案

- KKV 键：`packages/core/src/domain/model/kkv/workspace-state-keys.ts:13`（`KEY_CURRENT_MODEL_ID = "currentModelId"`，module `nm-workspace-state`）。端口方法族 `getCurrentModelId / setCurrentModelId / resetCurrentModelId`（`domain/repo/persistent-state/port/persistent-state.port.ts:36-38`），全仓约 20 个文件消费（两端 UI、`agent-run-shared.manager.ts:111`、`session.service.ts:97`、desktop `providers.ts:118` 等）。
- 文案真源（zh-CN，en-US 同键同步）：
  - `packages/core/resources/i18n/ui/zh-CN/transcript.yaml:287` `current_model: 当前大模型`（键全名 `ui.session.current_model`），消费点 mobile `ProfileTabScreen.tsx:210`、`SessionDetailScreen.tsx:320`，desktop `WorkspaceSettingsView.tsx:237`。
  - `ui/zh-CN/agent.yaml:77` `model_follow_hint`（「默认(跟随) 表示使用……当前模型」）。
  - `ui/zh-CN/transcript.yaml:53` **chat 段** `select_model_title: 选择工作区模型`（键全名 `ui.chat.select_model_title`；en-US :48）。**单键、mobile `ModelPickerModal.tsx:133` 单点消费、workspace / session 两个 scope 共用**——不能改成「选择默认模型」，只能改中性值（裁定 D，见 §5.5）。
  - `ui/zh-CN/transcript.yaml:42` **chat 段** `no_workspace_model_hint: 请先选择工作区模型`（en-US :37；消费方 `NativeChatComposer.tsx:91`）。
  - `ui/zh-CN/transcript.yaml:291` `switch_model_aria: "切换模型，当前 {name}"`（en-US :284）——泛指当前值的 aria 文案，**不参与改名**，验收 grep 时排除。

### 3.8 云同步与备份：服务商三表的既有契约

**服务商三表（`llm_provider` / `llm_saved_model` / `sksp_secrets`）从来是每设备本地数据，不跨设备传播。** 两条通道都对这三表做「导出时清空（scrub）、导入时用**本机**快照回写（restore）」：

- **导出 / 推送**：`packages/core/src/domain/manager/provider/export-database-backup.manager.ts:54` 调 `ProviderTableSnapshotIo.scrubInDatabase` 把备份文件里的三表清空——服务商与模型配置不进备份载荷。
- **导入 / 拉取**：两端 `db-backup.service.ts` 覆盖库文件前先 `ProviderTableSnapshotIo.dump` 本机三表（desktop `apps/desktop/src/main/services/db-backup.service.ts:234/:259`、mobile `apps/mobile/src/lib/service/storage/db-backup.service.ts:112`），覆盖成功后再 `restore` 回写进新库（desktop :160、mobile :141）。**云同步 pull 走的就是同一条**：`cloud-sync.service.ts:430-444` 把 `dbSync.importSnapshot*` 接到 `DbBackupService.importFromBytes/FromPath`，协调器 `packages/core/src/infra/cloud-sync/impl/cloud-sync-coordinator.ts:184-216` 只管换库。
- `restore` 的动态列 INSERT：`packages/core/src/domain/repo/provider/provider-table-snapshot.ts:85-107`——`dump` 用 `SELECT *`（:47，新列自动带出），`restore` 按 `Object.keys(rows[0])` 拼列清单（:99-104）；`validate`（:119-177）只校验新旧两代 schema 共有的不变式、对未知字段不 strict。restore 单事务，校验在事务外。
- 导入的第三终态：库文件已换代、随后三表回写失败 → `DB_BACKUP_REPLACE_INCOMPLETE`、库已是新快照不回滚、导入前旧库副本保留为 `.nmbackup.bak`（desktop `db-backup.service.ts:125-177` 注释即契约；mobile 同形）。没有任何 zod-strict 的 JSON 同步载荷。

启用状态加列后随这套机制自然走，兼容性分析与必须的 restore 修补见 §5.6。

## 4. 做法

### 4.0 总原则

- 过滤和运行时检查的语义都收在**核心层**（服务口一处），两端 UI 只消费，不各写一份过滤规则。
- 管理路径（开关、改名、改设置、删除、采样配置）对关闭的模型照常可用；只有**执行路径**（发请求）报错。
- 展示层解析模型 label **不返回 err**：解析结果是结构化的（存在/关闭/不存在三态），把「模型悬空」从错误通道挪到展示通道；报错只发生在执行落点（§5.3）。

### 5.1 数据与迁移（启用状态存哪、怎么迁）

**存哪**：`llm_saved_model` 加一列 `enabled INTEGER NOT NULL DEFAULT 1`（0 = 关闭）。不塞 `settings_json`（§3.2 已证伪），不加内存默认值兜底——列在 schema 层就有默认，读出来永远是 0/1。

**迁移通道：列对齐 + 版本 bump，不登记 schema-migrations 条目。** 具体三步：

1. `packages/core/resources/sql/schema/provider.sql` 的 `llm_saved_model` 建表语句（:17-26）加 `enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))` 一列（新装库由 DDL 直建）。
2. `packages/core/src/bootstrap/schema-align/schema-column-alignments.ts` 追加一条 `{ table: "llm_saved_model", column: "enabled", addColumnSql: "ALTER TABLE llm_saved_model ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1))" }`（老库慢路径补列，存量行 DEFAULT 1 = 全部启用，无回填逻辑）。
3. `packages/core/src/bootstrap/novel-master-bootstrap.ts:184` `SCHEMA_BOOT_VERSION` 23 → **24**，并在版本注释块（v23 段之后）按既有格式补 v24 段说明。

**理由（写明）**：用户要求「走核心层现有的迁移机制、可重入、单事务」。列对齐机制就是核心层现有的纯加列通道（v12/v21/v22 三轮先例），pragma 检测天然可重入，跑在 bootstrap 单事务内；`DEFAULT 1` 让存量行语义自动正确，没有数据回填，因此不需要 `bootstrap/schema-migrations/` 里的具名迁移条目（那条通道的价值在「按 id 记账的数据迁移」，本任务没有数据要搬）。真机（user_version 23，见约束 #470）下次启动走慢路径自动升 24，同一次升级不可逆的口径与历次 bump 一致。注意：另一并行任务若也在 bump 版本号，实施时以主干现值为准顺延（v9/v13/v17 的撞号纪律）。

**生成物**：改完 XML/SQL 真源后跑 `node scripts/gen-sql-mapper.mjs`（packages/core 下）重生成 `llm_saved_model.mapper.generated.ts` 与 `schema.generated.ts`，不手改生成文件。

### 5.2 实体、仓储与服务口

1. 实体 `saved-model.ts`：`SavedModel` 加 `readonly enabled: boolean`。
2. mapper XML：`selectColumns` 加 `enabled`；`insert` 的占位补 `#{enabled}`；`updateById` 的 SET 补 `enabled = #{enabled}`（实体整行回写口径，`editSaved` / `updateSettings` 的 `{...existing}` 展开自然携带）。
3. 仓储 `sqlite-saved-model.repository.ts`：`rowToSaved` 加 `enabled: Number(row.enabled) !== 0`；`insert` / `updateById` 传 `enabled: model.enabled ? 1 : 0`。端口接口字段随实体自动变宽，签名不变。
4. **`save()` 新建模型显式带 `enabled: true`**（裁定 J-4）：`provider-model.service.ts:103-111` 的对象字面量补 `enabled: true`——实体加了必填字段，字面量不补会编译红，但要在 spec 层写明语义：新建即启用。相关测试夹具构造 `SavedModel` 字面量处同步补。
5. 服务口新增**开关写方法**：`service/provider/port/provider-model.port.ts` 加 `setEnabled(savedModelId: string, enabled: boolean): Promise<Result<SavedModel, AppError>>`；`provider-model.service.ts` 实现（`requireSavedModel` 校验存在 → `{...existing, enabled, updatedAtMs: Date.now()}` → `updateById`）。注意 `requireSavedModel`（provider-model.service.ts:46-52）与 `SavedModelUuid.assert` 被管理操作共用，**不能**把 enabled 检查塞进去（否则关闭的模型连「重新打开」都做不到）。
6. 服务口新增**过滤读方法**：`ProviderModelService` 加 `selectableList(providerId: string): Promise<Result<SavedModel[], AppError>>`（= `savedList` 过滤 `enabled`）。`savedList` 保持不过滤，供管理列表。不做成参数化单方法——「管理看全量 / 选择看可用」是两种语义，两个名字比一个 boolean 参数可读。
7. **拆门禁时保留软指针契约注释**（裁定 J-3）：`provider.service.ts:242-257` 那段「currentModelId 是软指针、两调用方 delete 前置判定顺序、三端同步复核」的契约注释，随 :235-268 门禁段拆除时**搬进保留段**（delete 的 CoordinatedWrite 前），不许整段丢——它是删服务商后 `resetCurrentModelId` 链路的唯一说明。
8. **`setEnabled` 不需要任何缓存失效**（裁定 J-6，写明防实施者「补全」）：模型解析每次 `findById` 直查库、无缓存；分词缓存按计数器 scope 与内容哈希键，与模型 enabled 无关。

### 5.3 运行时检查与展示层失败边界

**新错误码**：`packages/core/src/errors/error-codes.ts` 105 段顺延一个空号 `PROVIDER_MODEL_UNAVAILABLE` = **105019**（现最大 105018），`desc: "referenced model missing or disabled"`，`messageKey: "error.provider.model_unavailable"`；`resources/i18n/error.yaml` zh 段加 `model_unavailable: 引用的模型不存在或已关闭：{model_label}`（en 段同步 "Referenced model is missing or disabled: {model_label}"）。descriptor 的 `model_label` 尽量带 `modelName`，拿不到时用模型 id。**同时在 `errors/app-error.ts` 的 `ErrorParamsMap` 登记**（照 `PROVIDER_SAVED_MODEL_IN_USE` :103 的先例），漏登记会让 params 类型检查红。

**检查落点（两处，都在核心层执行侧）**：

1. **执行入口** `service/provider/impl/model-request.service.ts` `request()`：现有 `SavedModelUuid.assert` 之后加 enabled 检查。**错误码双轨**（裁定 J-2）：「不存在」维持既有码——`assert` 失败沿 :132-135 转成 `PROVIDER_MODEL_NOT_SAVED`（105009），不改；「存在但 `!saved.enabled`」→ `Result.err(new AppError("PROVIDER_MODEL_UNAVAILABLE", { modelId, model_label }))`。这一个点覆盖主智能体、子/孙智能体、工具二次调用（§3.5 全部执行路径都汇到 `agent-runner.service.ts:575` → 本入口）。报错后沿既有失败通道走：run 以 FAILED 终态收尾、错误消息落库，**无任何回落**。
2. **run 前奏** `service/agent/impl/agent-runner.service.ts:183-188`：`findById` 的三态收紧——`!ok` 已报错（保持）；`value == null`（悬空引用）→ `Result.err(PROVIDER_MODEL_UNAVAILABLE)`；`!value.enabled` → 同错误。**前奏对「不存在」「已关闭」统一 `PROVIDER_MODEL_UNAVAILABLE`**（入口双轨只约束 `request()` 本身；run 前奏发生在任何请求发出之前，不区分两种成因）。fail-fast 让 run 在发请求前就以清晰错误失败（此时 STARTED 未发，入口壳补 `FAILED('')` 的既有配对语义不变），同时 `savedModelForAppend` 的 null 形态消失、:218 的占位分支简化。

**展示层结构化（裁定 B，替代「报错」口径）**：`PROVIDER_MODEL_UNAVAILABLE` 的错误**只在上面两个执行落点抛**。展示层解析 label 一律 `Result.ok` + 结构化结果，三态：

- 模型存在且启用 → 正常 label；
- 存在但关闭 → `{ label, enabled: false }`；
- 不存在 → 占位 label（新增文案键 `ui/model.yaml` provider 段 `model_missing`——ui 层无 provider.yaml，model.yaml :1 起即 provider 段；中文「（模型不存在）」、en-US "(model not found)"）+ `{ exists: false }`。

涉及四处（行号见 §3.5 表）：

- desktop `agent.ts` `resolveModelLabel`（:81-90）：删掉裸 UUID 回退，改结构化返回；**保持 `Result.ok`**。
- desktop `prompt.ts` `agentMeta`（:118-129）：同口径；`PromptAgentMetaResponse` 加 `modelDisabled?: boolean`（**不存在时也算 true**）。
- mobile `model-display-label.ts` `resolve`（:10-18）：改结构化返回（形状按消费方最小改动取，见 §5.4 mobile 6）；三个消费方不许再回退裸 UUID。
- 占位文案：zh「（模型不存在）」进 `resources/i18n/ui/{zh-CN,en-US}/` 对应 yaml，随 `gen-i18n-catalog.mjs` 重生成。

**桌面聊天输入框**（裁定 B）：`ChatComposer.tsx` 两处字符串比对（`checkModel` :101-105、`runAgent` :328-334，比对 `ui.chat.no_model_selected` 与 "—"）扩一路：**模型不存在 → 占位 label 并进现有「无模型禁用」分支**（输入框禁用、发送前拦 `configure_model_first`，与「未选择模型」同口径）；**模型已关闭 → label 正常、可输入可发送、运行时报错**。补一条测试。

**`currentModelId` 悬空指针不复位**（裁定 B，写明防实施者自作主张）：删除单个模型后 `currentModelId` 成为悬空指针，**不做任何复位/迁移**——由占位展示（不存在 → 「（模型不存在）」）+ 运行时报错兜住。删服务商的既有复位链（§3.4 保留段）不动，那是另一条契约。

**桌面主进程接口层兜底**：

- `modelSetCurrent`（`agent.ts:186-196`）走 `SavedModelUuid.assert`：追加 enabled 检查（已关闭的模型不允许被设为默认——正常 UI 到不了这里，这是接口层的兜底），错误码 `PROVIDER_MODEL_UNAVAILABLE`。

**估算/展示类一律不加检查**（§3.5 容忍清单）：token 估算失败不该炸发送，协议推断和预览有各自兜底。这条边界写进代码注释，防止后人「补全」。

**保留不动**：`agent-run.service.ts:57-66` 调试钩子的 unknown 收口（debug 日志不许杀 run，注释即契约）。

### 5.4 两端界面改动清单

**mobile**（按 nm-rn-style；开关控件复用 `ui/preference-row` 现成偏好行/开关行组件，写法照邻近代码）：

1. `ModelPickerModal.tsx`：`savedList` → `selectableList`（workspace / session 两 scope 共用这一个组件，单点过滤）。**关闭态选中显示机制**（裁定 I）：`PickerListModal` 的契约是 `{rows, selectedId}`（`load` :43-95 返回）——`load` 里对 `selectedId` 补一次 `getSavedById`，查到但已关闭 → 把它作为一个带状态标志的行插进 rows（副标题「已关闭」），使其仍显示选中态；查不到（不存在）→ 不插，维持现有「selectedId 不在 rows 里就不高亮」的口径。
2. `useAgentEditorFormState.ts` `fillForm`（:220-264）：`savedList` → `selectableList`；**对齐桌面的 unresolved 机制**（裁定 C；桌面参照 `AgentEditorView.tsx:249-259` ModelPin、:289-297 applyDef）——旧 spec「表单基线分支不动即可保留原 id」的说法**错误**，现状是列表里 find 不到就不落基线（:233-239 `baselineSavedModelId` 留空串），保存会被「请选择专属模型」拦死。改法：find 不到时**仍保留 `baselineSavedModelId = def.model`**，表单 `savedModelId` 同样落原 id；下拉（`AgentEditorModelSection.tsx`）置顶插一个占位项显示「已关闭 / 已不存在」（区分依据经 model-display-label 的结构化结果）。**列表加载失败不等于无绑定，不得清基线**（对齐桌面 `AgentEditorView.tsx:217-246` 的「失败不吞」）：`loadAllSavedModels` 失败时错误沿返回值上报，但基线仍按 `def.model` 落。
3. `AgentEditorForm.tsx` 保存拦截（:168-174）：现状 `form.modelEnabled && !form.savedModelId` 即拦——改为**仅当用户主动改过模型却没选时才拦**（对齐桌面 `modelTouchedByUser` 机制，`AgentEditorView.tsx:131-132/298`）：未动过 → 原绑定原样保留、放行（此时 `savedModelId` 就是原 id，`def = {...def, model: form.savedModelId}` 落回原值）；动过 → 按新选择。
4. `ProviderDetailScreen.tsx` 模型管理页签（:242-278 模型卡片 `ListCard`）：**「已关闭」标签放 `badges` 槽**（`ListCard` 有 `badges` prop，`apps/mobile/src/ui/list-card/ListCard.tsx:29`；样式与「远程」标签同款 Badge soft）；**不用 `body` 槽**——`ListCard` 的 `body` 与默认布局互斥（`ListCard.tsx:57`：给了 body 就整卡替换，`badges` 与 trailing 都不再渲染）。改为：**「已关闭」标签放 `badgesOnSubtitle`**（`ListCard.tsx:31-34`，该槽就是为「行尾已有开关 + 行菜单」设计的），**开关与 ⋮ 菜单并排放进现成的 `trailing` 槽**（slot 自带 gap），拨动调 `Services.get().providers.providerModels.setEnabled`；**多选态整卡切 checkbox、开关隐藏**（trailing 的 BatchCheckbox 分支照旧，开关随菜单一起让位）；点卡片进采样详情照旧。批量删除流不动。
5. `ModelSamplingScreen.tsx`（:51-69 `load`）：页头加「已关闭」状态标签（裁定 H，与桌面 `ModelSamplingView` 对称；DTO 随实体自动带 enabled）。
6. `model-display-label.ts` `ModelDisplayLabel.resolve`（:10-18）：改结构化返回——`{ label, enabled, exists }`（查不到 → `{ exists: false, label: 占位「（模型不存在）」 }`；**不返回 err、不回退裸 UUID**；形状与 err 通道的取舍按消费方最小改动定）。消费方共**四个**（裁定 B，前三个行号见 §3.5 表）：`ProfileTabScreen.tsx`、`SessionDetailScreen.tsx` 模型行、`chat-agent-meta.ts`；以及第 2 轮复审补上的 **`lib/components/agents/AgentList.tsx:111-115`（工作区模型 label）与 :132-137（智能体 pin 模型 label）**——这两处现在把结果当字符串用并带裸 UUID 回退，`agentMeta`（:66）的 label 参数改收结构化结果，行内说明对关闭态带「（已关闭）」、缺失态用占位，与其余三处同口径。`AgentList.tsx` 进 §6 清单。
   - `ProfileTabScreen.refreshModelLabel`（:120-124）：关闭 → 行值「{label}（已关闭，请重新选择）」；不存在 → 占位；**删掉 `label.ok ? label.value : currentId` 与 catch 的裸 UUID 回退**。该值较长，按现有长 value 行的换行处理（裁定 I，两端同理）。
   - `SessionDetailScreen` 模型行（:310-320，值来自 `chat-agent-meta`）：同口径带「已关闭」。
   - `chat-agent-meta.ts`（:106-108）：同口径。**meta 加载不因模型悬空失败** → `useChatTabScope.ts:456-459` 的「智能体信息加载失败」toast 不会因模型不存在/关闭触发（裁定 B；该 toast 只留给 agent 解析本身的失败）。
7. 文案改名（§5.5）后 ProfileTab / SessionDetail 的行标题自动变「默认大模型」。

**desktop**（主进程 + renderer；renderer 不 import core，全走 IPC）：

1. **主进程** `Agent.modelListPicker`（agent.ts:155-184，响应类型 `ModelListPickerResponse`，ipc-types.ts:894）：数据源 `savedList` → `selectableList`（**直接换数据源，不加参数**，裁定 F）；响应加 `currentModel?: { savedModelId: string; label: string; enabled: boolean }`——currentId 对应的模型**无论开关与否**都解析 label 带回来，rows 里只有启用的；currentId 查不到 → 不带 `currentModel`。
2. `WorkspaceSettingsView.tsx` 默认模型行（:85-90）：关闭态由 `MODEL_LIST_PICKER` 响应的 `currentModel{enabled}` 带出（**不再从 rows.find 推导**——rows 已过滤，关闭的模型不在里面）——enabled=false → 「{label}（已关闭，请重新选择）」+ 警示色调；查不到 → 「（模型不存在，请重新选择）」；长值按现有长 value 行的换行处理。PickerModal 不需要改（rows 已过滤）。
3. `SessionDetailDrawer.tsx`：picker 数据源同 1 自动过滤（:284）；模型行（:526）展示同 2 的口径——会话当前模型为关闭态时「{label}（已关闭）」（label 与状态来自 `PromptAgentMetaResponse` 的 modelLabel / modelDisabled）。
4. `AgentEditorView.tsx:224`：`ipcProviderModelsSavedList` 请求带 `enabledOnly: true`（裁定 F，复用现有 channel）。pin 了已关闭模型时**现有 unresolved 机制自动生效**（:249-259 ModelPin 三态、:289-297 applyDef、:553-556 保存保留原绑定、:786-788 `ui.agent.unresolved_model_warn` 提示）——桌面不需要新增字段或提示键；列表加载失败不吞（:217-246 既有契约，不动）。
5. `ProviderDetailView`（SettingsViews.tsx:1477 起，模型行 :1652-1668）模型管理页签：`ProviderModelSavedDto` 加 `enabled: boolean`；行内加开关——**共享行组件 `settings-ui.tsx` 的 `SettingsListItem`（:115-183）加可选 `trailing?: ReactNode` 槽**。槽的位置照本组件 menu-btn 的既有先例：**放在 `settings-list-item-row` 这一层，与 `itemButton` 并排、在 `<button>` 之外**（`Switch` 是 `<label><input>`，不能嵌进 button——点击会冒泡触发行的 onClick 打开编辑弹窗，也是无效嵌套）；chevron 保留，行仍可点进采样页。模型行 trailing 放现成的 `renderer/components/ui/Switch.tsx`，拨动调新 IPC `PROVIDER_MODELS_SET_ENABLED`；**多选态（batchMode）隐藏开关**；「已关闭」标签放 `meta` 位（与 vendorModelId 副标签并排，加警示色）。`settings-ui.tsx` 进改动清单；**其它使用方（SkillsManageView、智能体列表行等）不传 trailing，外观不变**（裁定 G）。
6. `ModelSamplingView.tsx`（:87 起）：页头显示「已关闭」状态标签（裁定 H）。**注意 `ProviderModelSavedDetailDto`（ipc-types.ts:1399-1409，`getSaved` 响应）是独立 DTO、不继承 `ProviderModelSavedDto`**——它也要单独加 `enabled: boolean`（handler 侧 `toSavedDetailDto` 映射同步补），否则采样页拿不到状态；mobile 采样页直读 core 实体、自动带 enabled，无需类似改动。不做行为改动（管理检视）。
7. `resolveCurrent`（agent.ts:92-119）：**保持现状、不加 `modelDisabled`**——旧 spec 的「顶栏 + modelDisabled」说法删除（裁定 E）：该响应的 modelLabel 在界面无消费方（renderer 只读 `agentName` / `agentId`：WorkspaceSettingsView :72-74、SettingsViews :851），不存在所谓「顶栏」。`resolveModelLabel` 本身随 §5.3 改结构化。

**IPC channel**（`apps/desktop/shared/ipc-types.ts` + `handler-registry.ts`，裁定 F）：

- 新增 `PROVIDER_MODELS_SET_ENABLED`（req `{savedModelId, enabled}`，res void）：`provider-models.ts` 新 handler + `handler-registry.ts` 绑定（PROVIDER_MODELS 区 :195-203 顺位）。
- 可选列表**复用现有 `PROVIDER_MODELS_SAVED_LIST`**：请求 `ProviderModelsSavedListRequest`（ipc-types.ts:1411）加可选 `enabledOnly?: boolean`（不传=全量，管理页不受影响）；`provider-models.ts` `savedList`（:48 起）按参数转调 `selectableList` / `savedList`；**renderer 侧 `renderer/ipc/invoke-registry.ts:293` 的 `ipcProviderModelsSavedList` 同步类型与传参**；handler-registry 绑定不动。
- `ProviderModelSavedDto`（ipc-types.ts:1386）加 `enabled: boolean`。

**改动清单里必须出现的 ipc-types DTO（裁定 E）**：`PromptAgentMetaResponse`（:1045）加 `modelDisabled?: boolean`；`ModelListPickerResponse`（:894）加 `currentModel?`；`ProviderModelSavedDto` 加 `enabled`；`ProviderModelsSavedListRequest` 加 `enabledOnly?`。**不给 `AgentResolveCurrentResponse`（:868）加任何字段。**

### 5.5 「当前大模型」→「默认大模型」：只改显示名，不换键

**决定：保留 KKV 键 `currentModelId` 与 `PersistentState` 方法族名字不变，只改界面文案。**

理由（改动面对比）：换键需要 ① KKV 行数据迁移（`nm-workspace-state.currentModelId` → 新键，又是一笔迁移记账）；② `PersistentState` 端口三个方法 + 实现改名，波及全仓约 20 个消费文件；③ 两端会话级 `agent_config_json.modelId` 语义虽不受键名影响，但整库云同步会把 KKV 原样带过去——新旧版本混跑期间（手机先升、桌面后升）同一台设备来回推拉会产生双键漂移，必须再做读写兼容。而「当前/默认」的分歧只在**显示语义**：这个指针的实际语义（全局兜底模型，供新会话与压缩评估用）没有变。改显示名 = 改 1 个 YAML 值 + 1 句 hint，零数据迁移、零同步风险。

具体改动（键名与消费方已逐个核实，裁定 D）：

- `packages/core/resources/i18n/ui/zh-CN/transcript.yaml:287` `current_model: 当前大模型` → `默认大模型`；`ui/en-US` 同键同步（Default model）。
- `ui/zh-CN/agent.yaml:77` `model_follow_hint` 里的「当前模型」提法改「默认模型」；en 同步。
- `ui/zh-CN/transcript.yaml:53`（chat 段）`select_model_title: 选择工作区模型` → **「选择模型」**（en-US :48 "Select workspace model" → "Select model"）。**保留键名 `ui.chat.select_model_title` 不动**：该键是单键，mobile `ModelPickerModal.tsx:133` 单点消费、workspace / session 两个 scope 共用，改成「选择默认模型」会把会话选择器的标题一起改错。旧 spec「该键只用于 workspace scope」的说法经核实不成立。
- `ui/zh-CN/transcript.yaml:42`（chat 段）`no_workspace_model_hint: 请先选择工作区模型` → **「请先选择默认模型」**口径（en-US :37 同步）。消费方 `NativeChatComposer.tsx:91` 单点。
- `switch_model_aria`（transcript.yaml :291 / en :284）是泛指当前值的 aria 文案，**不改**。
- 改完跑 `node scripts/gen-i18n-catalog.mjs`（packages/core）重生成 `generated-catalog.ts` / `keys.ts`（生成物，勿手改）。
- 代码符号（`currentModelId`、`getCurrentModelId` 等）一律不改——它们是存储与接口名，不是文案。

### 5.6 云同步与备份：契约、修补与跨版本行为

**机制模型（本节整体重写；旧版机制描述有错，以此为准，裁定 A）**：服务商三表是**每设备本地数据**。云同步推拉的是整库 SQLite 文件，但三表不随库内容跨设备——导出/推送时清空（`export-database-backup.manager.ts:54`），导入/拉取时用**本机** dump 回写（两端 `db-backup.service.ts` 的 dump → restore；云同步 pull 经 `cloud-sync.service.ts:430-444` 走同一条，§3.8）。因此：

- **启用状态与服务商配置同口径：设备本地，不跨设备传播。本任务不改同步协议代码。**「云同步到另一台设备同为关闭态」这类预期不成立——每台设备的三表由本机快照决定。
- 行级快照 `dump` 用 `SELECT *`（新列自动带出）、`restore` 动态列 INSERT，启用状态在本机库换代（v23→v24 列对齐）与备份往返中自然携带，不需要改同步协议或新增载荷。

**必做修补：`restore` 列交集过滤（裁定 A-2）**：`packages/core/src/domain/repo/provider/provider-table-snapshot.ts` 的 `restore`（动态列 INSERT 在 :99-104）在拼列清单前，把快照行的列与**目标表实际列**（`PRAGMA table_info`）求交集——只 INSERT 两边都有的列。过滤在核心层这一份、两端共用（restore 是同一份 core 代码）。被目标表不认识的列丢弃并打一条日志（不静默）。效果：**新端把本机快照（含 `enabled` 列）写进旧格式备份文件（无该列）不再 SQL 报错**。补测试：新端 restore 到无 `enabled` 列的旧格式表 → 成功、其余列正确写入。

**跨版本情形逐一核对**：

1. **新端导旧备份**（旧格式文件：`llm_saved_model` 无 `enabled` 列）：导入流程先把本机快照 dump 出来（含 `enabled`），覆盖库文件后 restore 回写——**无过滤时** INSERT 带未知列 → SQL 报错 → `DB_BACKUP_REPLACE_INCOMPLETE` 第三终态（库已换代、三表为空、`.nmbackup.bak` 保留，§3.8）；**加交集过滤后** `enabled` 被丢弃、按列默认写为 1（旧格式本就承载不了该值，语义正确：文件回旧端是「全启用」，再回新端时列对齐自动补列）。由 A-2 修复闭环。
2. **旧端导新备份**（新格式文件：表已含 `enabled` 列；旧端本机快照无该列）：动态列 INSERT 不含 `enabled` → 列默认 1 → **成功**（与 v12 加 `body_params_json` 时同款，无需处理）。
3. **旧端拉新端推的整库文件**（user_version 24）：旧端快路径（24 ≥ 23），旧端 mapper 全部显式列名，多余列无感。已核实 `saved-model.mapper.xml` 无 `SELECT *`。
4. **新端拉旧端推的整库文件**（user_version 23 < 24）：新端慢路径，列对齐自动补 `enabled` 列，存量行默认启用。正确。
5. 唯一跨设备残余：三表配置本来就不跨设备（契约如此，云同步只同步「非三表」的整库内容），启用状态随之——**这是既有口径，不是本任务引入的缺陷**。

### 5.7 测试计划

核心层（packages/core，jest）：

1. **迁移**：旧形态库（手工建 23 版 `llm_saved_model` 无 enabled 列 + 造存量行）跑 bootstrap → 列补齐、存量行 enabled=1；重跑 bootstrap（重入）不重复加列不出错；新装库 DDL 直建含 CHECK。
2. **仓储 roundtrip**：insert/updateById/read 的 enabled 往返；`updateById` 不会把 enabled 抹回默认。
3. **服务口**：`setEnabled` 开→关→开；`selectableList` 只含启用、`savedList` 含全部（含关闭）；关闭后 `editSaved` / `updateSettings` / `setEnabled` 仍可用（管理路径不被误伤）；`save()` 新建模型 `enabled === true`（裁定 J-4，测试夹具同步补字段）。
4. **运行时报错（错误码双轨，裁定 J-2）**：`modelRequests.request` 对**不存在** id → 维持 `PROVIDER_MODEL_NOT_SAVED`（:132-135 既有转装）；对**已关闭** id → `PROVIDER_MODEL_UNAVAILABLE`、错误 descriptor 带模型名。agent-runner 前奏对**悬空**与**已关闭**统一 `PROVIDER_MODEL_UNAVAILABLE` fail-fast（run 失败、无回落）；子智能体（task 工具链）至少一条。
5. **快照 restore 列交集过滤（裁定 A-2）**：新端 restore 到无 `enabled` 列的旧格式表 → 成功、其余列正确写入；含目标表不认识列的快照行 → 丢弃该列 + 日志一条、不失败。
6. **静态门禁拆除**（既有断言改写，裁定 K）：
   - `test/provider/provider-service.test.ts:144-194`（删服务商门禁 + 软指针正向断言）改写为「删除成功」；
   - `test/provider/provider-model.service.test.ts:276-340`（删单个模型门禁四条）改写为「删除成功」（规则：改写不删除）；
   - `test/errors/app-error.test.ts:53` 的 `PROVIDER_SAVED_MODEL_IN_USE` params 断言改写留痕（随 105015 退役，见 §5.3）。
   - 两个服务不再依赖 `conn` / `createAgentRepo`（工厂接线测试随既有装配测试自动覆盖）。

手机端（apps/mobile，`npx jest --maxWorkers=2`；**改写清单**：`__tests__/model-picker-modal-error.test.tsx`、`__tests__/provider-detail-screen.test.tsx`、`__tests__/model-sampling-screen.test.tsx`、`__tests__/providers.service.test.ts`）：

- 选择弹层数据源过滤、关闭态选中行插回与「已关闭」副标题；
- 管理页开关行为、「已关闭」badge；
- 采样页状态标签；
- `providers.service.test.ts`（label 结构化返回形状）；
- **新增**（裁定 C）：pin 已关闭模型 → 打开编辑页 → 不动直接保存 → **原绑定保留、保存成功**；
- 既有断言 `savedList` 全量的选择器测试按新行为改写。

桌面端（`node scripts/run-tests.mjs`；**口径（裁定 K）：`resolveModelLabel` / `modelListPicker` / `modelSetCurrent` 在 apps/desktop/test 全目录零既有直引测试（已核实），相关条目全部为「新增」，不是「改写」**）：

- 新增：`modelListPicker` 过滤 + `currentModel` 带 enabled；`modelSetCurrent` 对关闭模型报错；`resolveModelLabel` / agentMeta 结构化三态（存在/关闭/不存在），agentMeta 的 `modelDisabled` 透出；
- 新增（裁定 B）：ChatComposer「模型已关闭 → 可输入可发送」（占位 label 进无模型分支的判定）；
- renderer 侧按现有测试口径补充；
- **写明（裁定 K）：删除确认框文案没有「被引用」措辞，不需要改**。

### 5.8 验收标准

1. 旧库（v23 真机库备份）升级到 v24 后全部模型为启用态，应用正常启动；再次启动走快路径。
2. 关闭模型 A 后：两端模型选择弹层、会话模型选择、默认大模型选择、智能体编辑下拉都看不到 A；模型管理列表里 A 带「已关闭」且可重新打开；两端采样页头部显示「已关闭」状态标签。
3. 引用 A 的会话发消息 → 失败消息写明「引用的模型不存在或已关闭」，带 A 的名称；子智能体 pin A 时运行同样报错；无任何静默回落。
4. 删除被引用的模型 / 被引用的服务商：直接成功，无 IN_USE 拦截；删除单个模型后 `currentModelId` 悬空**不复位**——相关界面显示「（模型不存在）」占位、发消息运行时报错（裁定 B）。
5. 默认大模型恰为关闭态时：设置页行值显示「{label}（已关闭，请重新选择）」+ 警示色；发消息按第 3 条报错；聊天输入框在「模型已关闭」时仍可输入可发送（运行时报错），在「模型不存在」时按无模型禁用（裁定 B）。
6. **云同步与手动备份**（裁定 A-1 改写）：本机做一次云同步 push/pull 与一次手动备份导出→导入后，本机的启用状态保持不变（服务商三表由本机快照回写，配置不跨设备）；新端导入旧格式备份成功（`enabled` 列被交集过滤丢弃）。
7. 文案（裁定 D）：grep 词扩为「当前大模型｜工作区模型」，两端面向用户文案无残留（**排除**代码注释与 `switch_model_aria` 这类泛指 aria 文案）；「当前大模型」字样全部变为「默认大模型」。

## 6. 改动范围清单

核心层（packages/core）：

| 文件 | 改动 |
|---|---|
| `resources/sql/schema/provider.sql` | `llm_saved_model`（:17-26）加 `enabled` 列 |
| `resources/sql/mapper/saved-model.mapper.xml` | selectColumns / insert / updateById 加 enabled |
| `generated/schema/schema.generated.ts`、`generated/sql/provider/llm_saved_model.mapper.generated.ts` | 生成物，脚本重生成 |
| `domain/model/provider/saved-model.ts` | 实体加 `enabled` |
| `domain/repo/provider/impl/sqlite-saved-model.repository.ts` | 行转码与写参带 enabled |
| `domain/repo/provider/provider-table-snapshot.ts` | `restore`（:99-104）列清单与目标表实际列求交集 + 丢弃列打日志（裁定 A-2） |
| `bootstrap/schema-align/schema-column-alignments.ts` | 追加对齐条目 |
| `bootstrap/novel-master-bootstrap.ts` | `SCHEMA_BOOT_VERSION` 23→24（:184）+ v24 注释 |
| `errors/error-codes.ts` | 新码 `PROVIDER_MODEL_UNAVAILABLE`（105019）；退役 `PROVIDER_SAVED_MODEL_IN_USE`（105015）——移除条目并留注释（先例 :159 的 107006 SKILL_BUILTIN 退役注释） |
| `errors/app-error.ts` | `ErrorParamsMap` 登记 `PROVIDER_MODEL_UNAVAILABLE`；移除 `PROVIDER_SAVED_MODEL_IN_USE` 登记（:103） |
| `resources/i18n/error.yaml` | zh 加 `model_unavailable`、删 `saved_model_in_use`（:151）；en 段加 `model_unavailable`（en 段本无 saved_model_in_use 条目，已核实无需删）；跑 `gen-i18n-catalog.mjs`（裁定 J-5） |
| `service/provider/port/provider-model.port.ts`、`impl/provider-model.service.ts` | `setEnabled` + `selectableList`；`save()`（:103-111）补 `enabled: true`；删 `deleteSaved` 门禁段与 `SavedModelReferences` import |
| `service/provider/impl/provider.service.ts` | 删 delete 的引用扫描段（:240-268）；**软指针契约注释（:242-257）搬进保留段**（裁定 J-3）；deps 清 `conn` / `createAgentRepo` |
| `service/provider/impl/model-request.service.ts` | request 的 enabled 运行时检查（不存在维持 `PROVIDER_MODEL_NOT_SAVED`、已关闭 → 新码，双轨） |
| `service/agent/impl/agent-runner.service.ts` | 前奏 findById 三态收紧（:183-188；占位分支 :218 简化） |
| `domain/manager/provider/find-saved-model-references.manager.ts`、`domain/component/provider/find-saved-model-references.ts` | **整文件删除**（拆门禁后零引用，沿死链删到底） |
| `bootstrap/provider/provider-service-factory.ts` | 清两服务的 conn / createAgentRepo 接线 |
| `resources/i18n/ui/{zh-CN,en-US}/transcript.yaml`、`agent.yaml`、`model.yaml` provider 段（占位文案键）+ `scripts/gen-i18n-catalog.mjs` 产物 | 文案改名 + 占位「（模型不存在）」 |

**登记给后续清理（本任务不碰，裁定 J-7）**：`domain/repo/agent/impl/file-based-agent-definition.repository.ts:6` 的模块注释提到 `find-saved-model-references 的调用方`——门禁文件删除后该注释成死链；该文件正被并行 VFS 任务修改，本任务不动它，门禁拆除后另开清理。

桌面端（apps/desktop）：

| 文件 | 改动 |
|---|---|
| `shared/ipc-types.ts` | `ProviderModelSavedDto` 加 `enabled`；`ProviderModelSavedDetailDto`（:1399-1409，独立 DTO）加 `enabled`；`ProviderModelsSavedListRequest` 加 `enabledOnly?`；`ModelListPickerResponse` 加 `currentModel?`；`PromptAgentMetaResponse` 加 `modelDisabled?`；新 channel `PROVIDER_MODELS_SET_ENABLED`（req `{savedModelId, enabled}`）。**不给 `AgentResolveCurrentResponse` 加字段**（裁定 E） |
| `src/main/ipc/handlers/agent.ts` | `modelListPicker` 换 `selectableList` + `currentModel` 解析；`resolveModelLabel` 结构化（不返回 err）；`modelSetCurrent`（:186-196）追加 enabled 兜底 |
| `src/main/ipc/handlers/prompt.ts` | `agentMeta`（:118-129）label 结构化 + `modelDisabled` 透出（不存在也算 true） |
| `src/main/ipc/handlers/provider-models.ts` | `setEnabled` handler；`savedList` 按 `enabledOnly` 转调 `selectableList`；两个 DTO（savedList / getSaved，含 `toSavedDetailDto` 映射）带 enabled |
| `src/main/ipc/handler-registry.ts` | 绑定 `PROVIDER_MODELS_SET_ENABLED`（savedList 绑定不动） |
| `renderer/ipc/invoke-registry.ts` | `ipcProviderModelsSavedList`（:293）类型与传参加 `enabledOnly` |
| `renderer/features/settings/WorkspaceSettingsView.tsx` | 默认模型行（:85-90）关闭态展示，取 picker 响应 `currentModel{enabled}` |
| `renderer/features/settings/settings-ui.tsx` | `SettingsListItem`（:115-183）加可选 `trailing?: ReactNode` 槽；其它使用方不传 trailing、外观不变（裁定 G） |
| `renderer/features/settings/SettingsViews.tsx`（ProviderDetailView） | 模型行（:1652-1668）trailing 放 `Switch`（多选态隐藏）+ meta 位「已关闭」警示标签 |
| `renderer/features/settings/AgentEditorView.tsx` | 下拉数据源带 `enabledOnly: true`（:224）；unresolved 机制已有，无新增字段 |
| `renderer/features/chat/SessionDetailDrawer.tsx` | 会话模型行（:526）关闭态展示 |
| `renderer/features/chat/ChatComposer.tsx` | 无模型判定（:101-105、:328-334）并进占位 label；已关闭可发送 |
| `renderer/features/settings/ModelSamplingView.tsx` | 页头（:87 起）「已关闭」状态标签 |
| `renderer/components/ui/Switch.tsx` | 复用，不改 |

手机端（apps/mobile）：

| 文件 | 改动 |
|---|---|
| `lib/components/provider/ModelPickerModal.tsx` | selectableList + 关闭态选中行插回（`load` 补 `getSavedById`）+「已关闭」副标题 |
| `lib/components/agents/agent-editor/useAgentEditorFormState.ts` | `fillForm` unresolved 机制（find 不到保留 `def.model` 基线）+ 加载失败不清基线 |
| `lib/components/agents/AgentEditorForm.tsx` | 保存拦截（:168-174）改「仅用户主动改过模型却没选才拦」 |
| `lib/components/agents/agent-editor/AgentEditorModelSection.tsx` | 下拉置顶占位项（「已关闭 / 已不存在」） |
| `lib/screens/providers/ProviderDetailScreen.tsx` | 模型卡片 badges 槽「已关闭」+ body 内开关行；多选态开关隐藏 |
| `lib/screens/models/ModelSamplingScreen.tsx` | 页头「已关闭」状态标签 |
| `lib/service/providers/model-display-label.ts` | label 结构化返回（存在/关闭/不存在），不回退裸 UUID |
| `lib/screens/profile/ProfileTabScreen.tsx`、`lib/screens/chat/SessionDetailScreen.tsx` | 关闭态/缺失态行值展示（删裸 UUID 回退） |
| `lib/service/chat/chat-agent-meta.ts` | 会话模型标签结构化（meta 不因模型悬空失败） |

不碰：`service/agent/impl/run-agent-turn.service.ts`（模型解析只传 id，运行时检查在 runner 与 request 层——**零改动**；并行 VFS 任务在该文件的两处自联改动区与本任务无关）；`chat_session` / `chat_project` 的 modelId 存储形态；用量统计筛选；`domain/repo/agent/impl/file-based-agent-definition.repository.ts`（并行 VFS 任务占用中，死注释登记后续清理）。

## 7. 风险

1. **并行撞车**：另一任务在改 `run-agent-turn.service.ts` 与 VFS/路径文件——本方案对该文件零改动。`agent-runner.service.ts` 当前工作区已有并行 VFS 任务的未提交改动（:169 一行）；本方案改的是前奏段（约 :183-218），**hunk 不重叠，用 Edit 做最小改动**（裁定 J-9）。若实施中发现 provider.service / provider-model.service 被占，同纪律。`SCHEMA_BOOT_VERSION` 若被并行 bump，按主干现值顺延。
2. **发消息立即失败的用户感知**：关闭默认模型后所有新会话发送直接报错。这是需求明确选择的口径（不回落）；界面侧用「（已关闭，请重新选择）」把原因前置到设置页，降低困惑。
3. **跨版本备份行为已由列交集过滤闭环**（§5.6）：新端导旧备份不再失败（`enabled` 丢弃、列默认）；旧端导新备份成功（缺列默认）；旧格式文件承载不了启用状态（导入后落为全启用）是旧格式固有限制，文档化接受。旧端代码不受本任务控制，其行为（导新备份成功、拉新库文件快路径无感）已逐一核对无失败路径。
4. **agent-runner 前奏收紧**改变了「悬空引用也能跑、只是 append 缺 model_name」的旧行为——这正是需求要的收紧；既有测试断言旧行为的按规则改写。
5. **`updateById` 全量回写 enabled**：任何走 `updateById` 的路径必须先读过实体（现状三条路径 `editSaved` / `updateSettings` / `setEnabled` 都是读-改-写），新路径漏读会把 enabled 打回 true——在仓储注释里写明「updateById 是整行回写」。
6. **`setEnabled` 无缓存失效**（裁定 J-6）：模型解析每次 `findById` 直查库、无缓存；分词缓存按计数器 scope 与内容哈希键，与 enabled 无关——不需要、也不允许顺手加失效逻辑。
7. **悬空 `currentModelId` 不复位**（裁定 B）：删除单个模型后指针悬空，展示占位 + 运行时报错兜底；实施者不得自作主张补「自动复位/迁移」——那是删服务商软指针契约（调用方前置判定）之外的另一条链路，乱动会破坏三端同步复核约定。
8. **测试改写量收敛**（裁定 K）：core 三个测试文件（provider-service / provider-model.service / app-error）+ mobile 四个测试文件为「改写」；桌面端无既有直引测试，相关条目全部「新增」；删除确认框文案无需改。量大但机械；核心层 `tsconfig.test` 已知 1 条与本任务无关的既有错误（任务约定，遇到标注「既有」）。

### 第 2 轮复审补充（并入上文的改动项）

- §6 手机端表补一行：`lib/components/agents/AgentList.tsx`（见 §5.4 mobile 6）。
- §6 补一行 e2e：`apps/mobile/e2e/pageobjects/app.page.ts:400`（`text("当前大模型")`）、`:418` 与 `:442`（`text("选择工作区模型")`）是按界面文案写死的选择器，随 §5.5 改名同步改成新文案。
- §5.8 第 7 条的 grep 扫描范围定为 `packages/core/resources/i18n` + 两端 `src`，排除 `e2e/`（e2e 由上一条保证）；仍排除代码注释与 `switch_model_aria`。
- 桌面 `handlers/agent.ts` 的 `resolveCurrent`：`resolveModelLabel` 改结构化后要跟着改解包，**响应 DTO 字段不变**（§5.4 desktop 7 的「保持现状」只指响应字段）。
- 手机智能体编辑下拉的占位项写死哨兵值：占位项被选中 = 保留原绑定（照桌面 `AgentEditorView.tsx:87/:633/:699-705` 的写法）。
- 桌面 `WorkspaceSettingsView.openPicker`（:118-124）选完模型后同步回填 `currentModel` 行值。

## 8. 审查记录

| 轮次 | 日期 | 审查方 | 结论 | 落实 |
|---|---|---|---|---|
| 1 | 2026-12-06 | 三路并行（全局 / 核心层 / 两端），主代理逐条裁定 A–K | 提出云同步机制模型错误（A）、展示层失败边界（B）、手机编辑页基线保留（C）、文案键共用（D）、响应形状（E）、IPC 复用（F）、开关落点（G）、采样页对称（H）、选择器关闭态（I）、契约补漏与行号勘误（J）、测试口径（K） | 全部采纳，本版落实；裁定为定论，无遗留分歧。逐条落点：A→§1/§2.1/§3.8/§5.2-7/§5.6/§5.7-5/§5.8-6/§6；B→§3.5 表/§4.0/§5.3/§5.4/§5.7/§5.8-4,5/§6/§7-7；C→§5.4 mobile 2-3/§5.7/§6；D→§3.7/§5.5/§5.8-7；E→§5.3/§5.4 desktop 7/§6；F→§5.4 desktop 1,4/IPC 段/§6；G→§5.4 mobile 4/desktop 5/§6；H→§5.4 mobile 5/desktop 6/§5.8-2；I→§5.4 mobile 1；J→§3.3/§3.5/§5.2/§5.3/§5.6/§5.7/§5.8/§6/§7-1,6；| 2 | 2026-12-06 | 核心层 / 两端两路 | 核心层 ready（第 1 轮全部真实闭合，实测确认 restore 先于补列的时序）；两端提出 `AgentList.tsx` 是 label 的第 4 个消费方、不在清单（P0），`ListCard` body 与 badges 互斥、`SettingsListItem` trailing 不能嵌进 button、e2e 文案选择器（P1×3） | 主代理直接修：§5.4 mobile 6 / mobile 4 / desktop 5，§7 末「第 2 轮复审补充」 |
