# mobile「我的」页涉及的运行时接口清单（2026-11-30，基线 refactor/mobile @ 30195b126）

路径相对 `apps/mobile/src/`。`runtime.*` 是 core 的运行时切片；「KKV」是 mobile 侧经 `appUi`（模块 `nm-mobile-ui`）读写的本地设置。

## 入口（`screens/tabs/ProfileTabScreen.tsx`，13 行）

| 组 | 入口 | 去向 |
|---|---|---|
| 工作区 | 当前模型 | 页内弹窗 `ModelPickerModal` |
| 工作区 | 当前智能体 | 页内弹窗 `AgentPickerModal` |
| 工作区 | 文件浏览器 | route `GlobalTemplate`（命名错位，实为只读全局文件浏览器） |
| 配置 | 智能体配置 | `AgentsSettings` → `AgentEditor` |
| 配置 | 服务商配置 | `Providers` → `ProviderDetail` / `ProviderCreate` / `ModelSampling` |
| 配置 | 搜索配置 | `SearchEngines` → `SearchEngineDetail` |
| 配置 | MCP 配置 | `McpServers` → `McpServerDetail` |
| 配置 | 技能管理 | `SkillsSettings` → `SkillDetail` |
| 配置 | 聊天配置 | `ChatConfig` → `ThemePicker` |
| 配置 | 存储配置 | `StorageConfig` → `CloudSyncStorage` / `CloudSyncConfig` / `CloudSyncProgress` |
| 配置 | 数据统计 | `TokenUsageStats` |
| 配置 | 智能排序 | `SmartSortRules` → `SmartSortRuleEditor` |
| 应用 | 关于 | `About` |

## 按页面的接口

### 首页 + 两个弹窗
- `runtime.state.getCurrentModelId / setCurrentModelId`、`getCurrentAgentId / setCurrentAgentId`：工作区的当前模型/智能体指针（core PersistentState）。
- `runtime.providers.list()`；`runtime.providerModels.savedList(providerId)`（逐服务商，N+1）；`runtime.providerModels.getSavedById` + `runtime.providers.get`（模型 → 「服务商/模型名」显示标签，`services/model-display-label.ts`）。
- `runtime.agentRegistry.listAgentIds()` + 逐 id `.get(id)`（过滤 subagent，N+1；`services/agent-picker.ts`）。

### 文件浏览器 + 文件编辑器
- `runtime.physicalVfs()` → `vfs.list(path)`；`runtime.smartSortRule.listCompiledRules()`（懒加载，是否真触发未确认）。
- `FileEditorScreen`：按 scopeKind 取 `physicalVfs / globalVfs / projectVfs / sessionVfs / globalMetaVfs / projectMetaVfs`，`vfs.read / vfs.write`。

### 智能体
- `runtime.agentRegistry.listAgentIds / get / getRawWire / upsert(id, def, {registeredToolNames}) / delete`。
- 新建：`services/agent-create.ts`（list + get + upsert）。复制/重命名：get + upsert。
- 健康度：`getRawWire` + core `AgentDefinitionWire.assess`（逐行，N+1）。
- YAML 导入导出：core `AgentYamlCodec.encode/decode` + `AgentDefinitionValidator.validate`（`services/agent-yaml.service.ts`）。
- 编辑器表单：`runtime.providers.list()` + 逐家 `providerModels.savedList`（并发 N+1）。

### 服务商与模型
- `runtime.providers.list / get / create / edit(id, patch) / delete`（删服务商级联删模型）。
- `runtime.providerModels.savedList / save(providerId, vendorModelId, name?) / deleteSaved / editSaved / updateSettings(id, patch) / resetContextWindowToDefault / getSavedById / fetch / suggestList`（后两个走网络）。
- 删除后的指针清理写在页面里：`state.getCurrentModelId / getCurrentProviderId`、`resetCurrentProviderId / resetCurrentModelId`。core 约定 mobile 不得调 `setCurrentProviderId`。

### 搜索配置
统一入口 `runtime.searchConfig`（`services/search-config.store.ts`）：`readConfig / setEngineOrder / setEnabled / createCustomEngine / updateCustomEngine / updatePresetOverride / resetPresetOverride / saveEngineKey / clearEngineKey / setEngineBaseUrl / deleteCustomEngine`。UI 只拿 `hasKey`，不读 key 明文；key 由 core 写 SKSP。

### MCP
- 数据面 `runtime.mcp`（mobile 装配于 `services/mcp-config.store.ts`，底层 core McpConfigStoreFactory，KKV `nm-mcp`）：`reload / servers / connect / connectUnconnected / setEnabled / remove / disabledTools / setToolDisabled / create / save / rename`。
- `mcp.connectionManager.serverStatuses / serverTools`。
- `runtime.secretStore.has / set / delete`（bearer）；`runtime.mcp.oauth.start / handleCallback`（`services/mcp-oauth.service.ts`，deep link 回调）。

### 技能
- `runtime.skills().listSkills(domain)`（全局 + 逐项目，N+1）、`deleteSkill`、`updateSkillInfo`、`assertSkillNameNotReservedForCreate`、`writeSkillFile`。
- ZIP 导入导出：`VfsServiceFactory.createZipIo(runtime.conn)`（`services/vfs-zip.service.ts`；`NewSkillModal` 也直接拿 conn）。
- `runtime.projects.list()`（项目分组头）；`runtime.globalMetaVfs()` / `projectMetaVfs(projectId)`。
- 注意：`listSkills` 返回 `{kind: 'completed'|'failed'}` 判别联合，不走 Result。

### 聊天配置
- core 偏好 `runtime.preferences.get/setLlmStreamEnabled`、`get/setSubagentStreamEnabled`、`get/setThinkingContextEnabled`（setter 是 reject 通道）。
- mobile KKV：`AppUiPrefIo` 的 `chatRichText`、`messageNotification`（通知开关带 `AgentFinishedNotification` 副作用与权限三态）。
- `runtime.compactionConditions.getConditions / setConditions`。
- 主题色/跟随系统：`lib/repository/appearance-pref.repository.ts`（`themeSeedColor`、`themeFollowSystem`）。

### 存储配置与云同步
- `DbMaintenanceService.getStats / run`（core `DbMaintenance`，VACUUM 不可取消）。
- `DbBackupService.exportViaPicker / importViaPicker`（core `DatabaseBackupExport`；导入后重建 runtime，走 `retryAndWait`）。
- `runtime.abortRegistry.abort(ABORT_KEY.backup('local') / dbMaintenance('local') / cloudSync('local'))`；`agentActivity.isActive / subscribe` 守卫。
- 云同步：`CloudSyncService.getStatusView / testConnection / pull / push`（core `CloudSyncCoordinator` + S3 驱动）；配置存储 `cloud-sync-config.store.ts`（mobile 自建，KKV `nm-cloud-sync` + SKSP）；S3 密钥 `runtime.secretStore.get('cloud-sync/s3-secret-key')`。
- 日志导出 `LogExport`（mobile 本地）。

### 数据统计
- `runtime.usageStats.getSummary / getDailyBuckets / getModelBreakdown / getHourlyBuckets / listRequestUsage(filter, {offset, limit})`（全「我的」域唯一的分页接口）。
- 筛选选项：`runtime.providers.list()` + `runtime.savedModelRepo.listByProvider(p.id)`（另一套门面）。

### 智能排序
- `runtime.smartSortRule.listRules / moveRule / deleteRule / setEnabled / setEnabledBatch / importRules / exportRules / resetDefaults / updateRule / createRule`；校验 core `SmartSortRuleCompiler.validateDraft`，导入归一 core `Errors.normalizeSmartSortImport`。无单条 get，编辑器按 id 从列表找。

### 关于
- KKV：`updatesAutoCheck`、`UpdatePrefs.readLastCheckStatus / readLastCheckRemoteVersion / persistUpdateCheckResult / persistFailedUpdateCheck / writeDismissedVersion`。
- `CheckForUpdates.check()` → core `UpdateCheck.check`（GitHub releases，网络）。

## 发现与风险

1. **命名错位**：route `GlobalTemplate` 实为全局文件浏览器。
2. **同一数据多套读法**：已存模型有 `providerModels.savedList` 与 `savedModelRepo.listByProvider` 两套门面；「当前模型标签」在三处各写一遍；「全服务商 × 全模型」聚合在三处各写一遍。
3. **N+1 普遍**：模型、智能体（逐 id get / getRawWire）、技能（逐项目）、服务商模型计数。core 缺批量/带副数据的列表接口。
4. **删除服务商的指针级联写在页面里**（`ProvidersScreen.tsx:72-103`），core 的软指针契约泄漏到 UI，三端各复刻一份。
5. **两种错误通道并存**：多数走 Result，`listSkills` 走判别联合；页面有大量「失败位转 throw」桥（`// nm-throw: keep — UI 回调解包边界`）。
6. **偏好双轨**：聊天配置同屏混用 core `runtime.preferences`（reject）与 mobile KKV（Result）。
7. **mobile 自建的非 core 部分**：云同步配置存储、`AppUiPrefIo` 全部键、更新偏好、日志导出、MCP 同步镜像装配层。
8. **无缓存、无 core 事件订阅**：全靠 `useFocusListReload` 焦点全量重拉。
9. **i18n 文件**：`ui/zh-CN/workspace.yaml`（nav/about/update/storage）、`model.yaml`（provider/sampling/chat_config/smart_sort）、`agent.yaml`、`stats.yaml`、`vfs.yaml`（含 cloud_sync）、`transcript.yaml`（current_model/current_agent/agent_picker）；另有 `settings.yaml`（mcp/search/long_task）。

## 未确认
- `listCompiledRules` 在全局文件浏览器路径下是否实际触发。
- `McpServerDetailScreen` 工具卡调用 `setToolDisabled` 的具体位置。
