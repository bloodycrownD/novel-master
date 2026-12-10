# 摸底 r2：手机端 apps/mobile/src 的「不该在前端的业务逻辑」

调研基线：worktree `D:/worktree/di`，分支 `plan/service-rules`。只读调研，未改任何源码。规则口径唯一依据 `docs/Iterations/service-rules/rules.md`（已完整读过）；同目录 `spec.md`、`inventory-*.md` 是上一轮错误口径的产物，本文只把它们当「代码现状线索」用了其中可复核的文件清单，规则与改法一律未采纳。本文所有结论都来自本次实际读过的文件与跑过的检索（grep / diff / wc），每条带 `文件:行号`；没查到的写进文末 uncertainties。

判定口径：**「换一个平台这份代码要不要跟着换」**——要跟平台换的（原生桥、文件系统、通知、deep link、应用更新、日志落盘、SQLite/AWS 运行时替身）是平台能力，不算业务逻辑；跟平台无关的判断、校验、多步编排、输入拼装，是业务逻辑。分类六档：纯转调 / 日志与结果封装初步处理 / 临时缓存与界面状态 / 平台适配 / 纯展示格式化 / 业务逻辑（业务逻辑展开）。

---

## 0. 范围与总量

| 目录 | ts 文件数（排除测试） | 说明 |
|---|---|---|
| lib/service | 102（含 port/index） | impl 实现 44 个 |
| lib/repository | 17（含 port） | impl 8 个 |
| lib/manager | 6（含 runtime.port） | 即拍板边界 3 的六个文件 |
| lib/logic | 77 | 名义纯函数区 |
| lib/hooks | 42 | 页面与组件状态逻辑 |
| lib/infra | 6 | SQLite / AWS RN 替身，纯平台 |
| bootstrap | 2 | 装配层 |

统计命令：`find lib bootstrap -name "*.ts" -not -path "*__tests__*" -not -name "*.test.ts"`（apps/mobile/src 下执行）。

---

## 1. 分类总表

### 1.1 lib/service（impl，按域）

| 文件 | 分类 |
|---|---|
| chat/annotate-draft.service.ts | 纯转调（core 单例薄门面，7 成员单行转手 `annotate-draft.service.ts:17-23`） |
| chat/chat-prompt-tokens.service.ts | **业务逻辑**（B6）＋ 临时缓存与界面状态（升级轮延迟/在途/补跑/代数闸 `:57-100`、`:327-503`） |
| chat/chat-transcript-engine.service.ts | 临时缓存与界面状态（退役开关：读键丢值恒 `webview`，`:46-49`） |
| chat/manual-compaction.service.ts | **业务逻辑**（B7）＋ 编排壳（abort 登记/分检查点 `:33-53`） |
| chat/message-rollback.service.ts | 纯转调（`:11-14`） |
| chat/messages.service.ts | 纯转调（`:14-22`，abortCompaction/转 manualCompaction/connectUnconnected 三口） |
| chat/prompt-preview.service.ts | **业务逻辑**（B2） |
| chat/session-lifecycle.service.ts | **业务逻辑**（B10）＋ 临时缓存与界面状态（evict 清内存现场 `:66-71`） |
| chat/session-prompt-input.service.ts | **业务逻辑**（B1，整个 build） |
| chat/session-stream-unit-manager.service.ts | **业务逻辑**（B11）＋ 平台适配 ＋ 临时缓存与界面状态 |
| chat/session-stream-unit.ts | **业务逻辑**（B11）＋ 平台适配 ＋ 临时缓存与界面状态 |
| chat/sessions-api.service.ts | 纯转调（对 logic 纯函数与 core 的薄委托 `:14-36`） |
| chat/sessions.service.ts | **业务逻辑**（B9） |
| agents/agent-run.service.ts | 纯转调＋日志（`:16-35`，onRunFailed 仅 __DEV__ 日志） |
| agents/agents.service.ts | **业务逻辑**（B5） |
| appearance/appearance.service.ts | 临时缓存与界面状态（主题偏好读写＋非法种子色回退 `:211-217`） |
| chat-config/chat-config.service.ts | 纯转调（偏好窄口 `:247-279`） |
| cloud-sync/cloud-sync-config.service.ts | **业务逻辑**（B3） |
| cloud-sync/cloud-sync-coordinator.ts | **业务逻辑**（B4）＋ 平台适配（RN 文件 IO / AWS RN client） |
| cloud-sync/cloud-sync-progress-log.ts | 日志与结果封装初步处理（进度回调＋dev 日志，文件头 1-9） |
| cloud-sync/cloud-sync.service.ts | 纯装配（组合上三者 `:14-24`） |
| files/file-history.service.ts | 纯转调（经 core 工厂现建 `:20,:30`） |
| files/files.service.ts | 纯转调（句柄镜像 `:28-57`、特性开关读 `:61-63`） |
| files/vfs-markdown-preview-engine.service.ts | 临时缓存与界面状态（特性开关读 `:25-31`） |
| mcp/mcp-runtime.service.ts | 装配＋临时缓存与界面状态（同步镜像两份 `:38-51`）＋平台适配（requestFn memo `:61-70`）；直引 core 工厂（§4） |
| mcp/mcp.service.ts | **业务逻辑**（B8 authorized）＋ 平台适配（OAuth deep link `:40-77`、`:115-148`）＋ 纯转调（mcp/secretStore/config `:79-109`） |
| projects/project-composer-status.service.ts | 纯转调＋临时缓存与界面状态（core chips → Composer 草稿投影 `:454-480`） |
| projects/projects.service.ts | 纯转调＋临时缓存与界面状态（copy 进程级锁 `:420-434`；删除流转调 lib/manager `:418-419`） |
| providers/providers.service.ts | 纯转调（core 五服务窄口 `:344-381`） |
| scope/scope.service.ts | 临时缓存与界面状态（手机端 scope 指针调和 `:110-177`；`pickLatestSession` 规则 `:86-97` 见 §3 说明） |
| search/search.service.ts | 纯转调（`:59-68`） |
| skills/skills.service.ts | 纯转调（`:14-43`） |
| smart-sort-rule/smart-sort-rule.service.ts | 纯转调＋平台适配（系统文档选择器导入导出 `:309-329`） |
| storage/db-backup.service.ts | **业务逻辑**（B-备份）＋ 平台适配 |
| storage/log-export.ts | 日志＋平台适配（合并 logs/8MB 截断/系统另存 `:21-61`） |
| storage/log-sink.mobile.ts | 日志＋平台适配（文件 sink，轮转策略在 core `LogFilePolicy.planWrite`，文件头 8-9） |
| storage/storage.service.ts | **业务逻辑**（B-维护守卫）＋ 编排（busy 计数/abort 登记） |
| updates/updates.service.ts | 平台能力——拍板边界 2「应用更新检查留前端」（偏好/snooze/已忽略版本决策与持久化 `:50-126`） |
| usage-stats/usage-stats.service.ts | 纯转调（`:494-501`） |
| vfs/user-vfs-turn.service.ts | 纯转调＋临时缓存与界面状态（批次末 Composer 状态条刷新 `:43-46`） |
| vfs/vfs-entry.service.ts | **业务逻辑**（B-VFS，整文件） |
| vfs/vfs-list.service.ts | 纯转调＋纯展示映射（行映射/排序转 logic `:40-48`） |
| vfs/vfs-repository.service.ts | 纯转调（四口转仓储 `:19-36`） |
| vfs/workplace-block.service.ts | 临时缓存与界面状态（清 session kkv＋状态条 `:19-23`） |

### 1.2 其余目录

| 位置 | 分类 | 证据 |
|---|---|---|
| lib/repository 8 个 impl | 平台适配（document-io / file-io）与 core 包装（project/session/vfs —— 按 rules 正确方向）、偏好存储（ui-pref / appearance-pref）、导入收口（vfs-io，见 §3 阈值说明） | 全文通读；vfs.repository 包装 `VfsParts`/`WorkplaceOpsService`（`vfs.repository.ts:14-15`） |
| lib/manager 5 文件 | 边界 3 保留不动（通知/保活/删除清场/启动扫尾/YAML 选择器编排） | `agent-finished-notification.manager.ts` 全文（notifee/AppState）；`startup-cleanup.manager.ts:21-46`；`yaml-document.manager.ts`；`project-lifecycle.manager.ts` |
| bootstrap 2 文件 | 装配层（合规）：runtime 工厂＋startMobileApp 装配链 | `app-entry.ts:69-153`、`create-mobile-runtime.ts` |
| lib/infra 6 文件 | 平台适配（op-sqlite 连接、库文件路径、AWS RN fetch/S3/流收集） | 文件清单＋头部 |
| ui/ | 非业务组件层，未发现业务流程（守卫 `__tests__/chat-sessions-static-guard.test.ts` T-U0 在）；未逐行审 | §uncertainties |

---

## 2. 业务逻辑清单（逐条）

每条按：做了什么（业务含义）→ 调了谁 → 该落核心包哪一层 → 核心包是否已有同等能力 → 换平台复核。

### B1. 会话提示词输入组装（agent-runner 链的手机端复刻）
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/session-prompt-input.service.ts:21-102`（唯一方法 `build`）。
- **做了什么**：拼发给模型的 LLM 输入：解析当前 agent（`agentRulesService.resolveForProject` `:31`）→ 拉可见消息（`deps.messages.listBySession`，滤 hidden `:43`）→ workplace 段组装（`WorkplaceOpsService.assembleDisplay` `:57`）→ S0 prepare（`PromptAssemble.assemble` `:81`，含 `$技能` 附全文 hydrate `:77-78` 注释自认「与 agent-runner 同源」）→ 出 LLM 输入（`PromptService.llmInput` `:94`）。这是 rules 第四节点名禁止的「自己拼发给模型的输入」＋「多步业务编排」。
- **调了谁**：直接 import 核心包 `agentRulesService`（`:8`）、`PromptAssemble`＋`PromptService`（`:9`）、`WorkplaceOpsService`（`:11`）；deps 注入 messages/workplace/vfs/sessionKkv/coreSkills（`registry.ts:184`）。
- **该落哪层**：核心包提示词/agent 管理器的统一「会话提示词输入组装」入口，经核心包服务暴露；两端只调。
- **核心包同等能力**：零件全在核心包（`PromptAssemble` 在 `packages/core/src/api/service/prompt/impl/prompt-assemble.service.ts:13`；`PromptService.llmInput` 转调 `PromptBuilder.llmInput`，`prompt.service.ts:27`），核心包 runner 自己有一条同源链（`packages/core/src/api/service/agent/impl/run-agent-turn.service.ts:7-9` 文件头自述「assembleWorkplaceDisplay → layout → normalize → protocol map / prepareUserMessagesForPrompt(S0)」）；缺的是统一入口。**桌面端镜像**：`apps/desktop/src/main/services/session-prompt-input.service.ts:54（resolveForProject）、:81（assembleDisplay）、:107（PromptAssemble.assemble）、:122（llmInput）`——同一套链两端各写一遍，实锤。
- **换平台复核**：整段与平台无关（shouldBail 弃权、分片判停都是通用机制）→ 业务逻辑成立。

### B2. 真实提示词预览（budget + buildRealTurns 复刻；本地手写 SKILL_TOOL_NAME）
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/prompt-preview.service.ts`。
- **做了什么**：`budget`（`:24-43`）按「技能工具是否在生效注册表」决定要不要出技能索引段（`agentRulesService.resolveToolRegistry` `:25` → `includes(SKILL_TOOL_NAME)` `:26` → `effectiveSkills(projectId)` `:29` → 过滤 `s.effective` 并映射索引条目 `:34-42`）；`buildRealTurns`（`:48-90`）复刻 agent-runner 的预览链：resolveForProject（`:49`）→ sessionPromptInput.build（`:52`）→ budget（`:61`）→ 预览思考上下文（`PromptService.resolvePreviewThinkingContext` `:75`）→ `ThinkingContext.applyForLlm` 过滤（`:80`）→ `PromptService.previewTurns`（`:87`）。`SKILL_TOOL_NAME` 本地手写 `'skill'`（`:15`，注释自认与 core 同值；core 该常量住 `packages/core/src/internal/domain/model/tool/tool.js`（run-agent-turn `:34` import），公共面只导出 `SkillToolRefResolver`（`packages/core/src/api/common/index.ts:56`），常量本身未公开）。
- **调了谁**：`agentRulesService`、`PromptService`（`:5,:7`）、`ThinkingContext`（core/common，`:8`）、deps.coreSkills/sessions/preferences（`registry.ts:183`）。
- **该落哪层**：与 B1 同一个核心包管理器的「预览」入口。
- **核心包同等能力**：**budget 逻辑核心包已有同款**——`packages/core/src/api/service/agent/impl/run-agent-turn.service.ts:247-248`：`if (!registry.list().includes(SKILL_TOOL_NAME)) return Result.ok(undefined); const effective = await service.effectiveSkills(projectId);`（assembleSkillsToolContext，`:244`）。即手机端 budget 是 core 已有函数的复刻。桌面端同链镜像：`apps/desktop/src/main/services/prompt-preview.service.ts:24（SKILL_TOOL_NAME 本地常量）、:52-55（同款 budget 判定）、:77-90（同款预览链）`。
- **换平台复核**：与平台无关 → 业务逻辑成立。

### B3. 云同步配置校验与设备号生成
- **位置/证据**：`apps/mobile/src/lib/service/cloud-sync/impl/cloud-sync-config.service.ts`。
- **做了什么**：保存前校验 endpoint/bucket/accessKey/secret 非空（`:109-113`）；首次保存生成 UUID v4 形状设备号（crypto.randomUUID 优先，缺 API 时手写随机字节＋版本位/变体位，`:119-138`）；路径前缀归一（trim＋补尾斜杠 `:140`）；KKV/SKSP 读写布局（`:142-158`）；「已配置」判定（四项非空＋密钥在位 `:91`）；由已存配置组装 S3 驱动配置、不完整报 `CLOUD_SYNC_NOT_CONFIGURED`（`:183-199`）。
- **调了谁**：deps.kkv/secretStore（`registry.ts:160`）；`Kkv/Path/Coerce`（core/common 通用件）。
- **该落哪层**：核心包 cloud-sync 管理器的配置段；平台无涉。
- **核心包同等能力**：核心包只有协调器依赖契约（`CloudSyncCoordinatorDeps`），没有配置 store；**桌面端镜像** `apps/desktop/src/main/services/cloud-sync-config.store.ts`（同名文件存在，本次 ls 证实；内容未逐行审），且本文件注释两处自认镜像同款（`:107`「与 desktop `setConfig` 返回通道一致」、`:182`「desktop 镜像同款」）。
- **换平台复核**：校验/设备号/前缀归一均与平台无关（随机源兜底那段是 polyfill 形态，不改变规则本身）→ 业务逻辑成立。

### B4. 云同步 pull/push 编排（记账、换代重建时序、远端 rev）
- **位置/证据**：`apps/mobile/src/lib/service/cloud-sync/impl/cloud-sync-coordinator.ts`。
- **做了什么**：pull/push 全流程业务编排：配置守卫（`:303-307`、`:448-452`）→ 全局互斥 `syncBusy`（`:48`，注释自认「对齐 desktop 侧同款 BusyFlag」）→ abort scope 登记（`:315-316`）→ 组装协调器（`:100-212`：S3 存储＋路径前缀＋sha256＋dbSync 三口）→ `cloudSyncService.syncNow`（`:349`、`:484`）→ **记账语义**（成功写 `lastSyncedRev/lastPullResult:'success'` `:384-398`；ALREADY_UP_TO_DATE 分支 `:351-364`；失败/取消分支 `:376-381`、`:404-413`）→ **换代重建时序**（`DB_BACKUP_REPLACE_INCOMPLETE` 先 `onRebootstrap` 再记账 `:414-425`；注释钉死契约「换库 → 等重建完成 → 记账 → 再放互斥令牌」`:283-292`）。`readRemoteRev` 拉云端 `status.json` 并解析 rev（`:68-98`，`CloudSyncStatusParser`）；`getStatusView` 的 `suggestPull = remoteRev > lastSyncedRev` 判定（`:227`）。
- **调了谁**：核心包 `cloudSyncService`（`:9` 值引）、`CloudSyncStatusParser`（core/common，`:13`）；平台件（AwsRnS3Client、react-native-blob-util、`@noble/hashes`）经 deps 注入端口——这部分形态正确。
- **该落哪层**：核心包 cloud-sync 管理器承载 pull/push 流程与记账；平台文件 IO 保持端口注入。
- **核心包同等能力**：同步引擎本体已在核心包（`cloudSyncService.syncNow`）；流程壳两端各一份——**桌面端镜像** `apps/desktop/src/main/services/cloud-sync.service.ts:245（syncNow）、:257/:277-280（rebootstrap 后记账注释）`。
- **换平台复核**：记账、互斥、换代时序、rev 比对与平台无关；只有文件读写/哈希分块跟着平台换 → 业务编排部分成立（平台 IO 部分见 §3）。

### B-备份. 数据库备份的库替换与回滚事务语义
- **位置/证据**：`apps/mobile/src/lib/service/storage/impl/db-backup.service.ts`。
- **做了什么**：导入的事务语义：文件存在性/体积校验（`:88-91`）→ 读服务商三表快照（`MaintenanceService.readProviderSnapshot` `:97`）→ 暂停重开、关连接（`:103-105`）→ 拷 bak 副本、整库替换、清 `-wal`/`-shm`（`:106-118`）→ 短连接恢复三表（`:123-129`）→ 失败分流：已换代不回滚、报 `DB_BACKUP_REPLACE_INCOMPLETE`（`:131-139`）；未换代回滚 bak、回滚失败合并报错且保留 bak（`:142-152`）；关连接后的失败一律作废传入 runtime（`importInvalidatedRuntime` `:170-172`）。注释自认「错误处理口径（与 desktop 同款）」（`:68-80`）。导出侧 `exportToPath` 包 core `MaintenanceService.exportBackup`（`:55`，共享链在 core）。`exportViaPicker/importViaPicker` 的 `AGENT_BUSY` 守卫（`:213-215`、`:258-260`）。
- **调了谁**：核心包 `MaintenanceService`（`:15` 值引）、`SqliteBackupHeader`/`AbortScopeFactory`（common）；平台件（blobFs、MobileDb、MobileDatabaseFilePath）。
- **该落哪层**：替换/回滚语义收进核心包 maintenance 管理器（`MaintenanceService` 已承载 exportBackup/importBackup 共享链）；连接重建/bak 路径这类平台差异走注入。
- **核心包同等能力**：导出/导入/快照读取已在 core（`:55`、`:97`、`:126` 都在调 core）；「替换＋回滚＋runtime 作废」这层壳两端各一份——**桌面端镜像** `apps/desktop/src/main/services/db-backup.service.ts`（AGENT_BUSY 守卫 `:279-280`、`:306-307` 与手机端同款）。
- **换平台复核**：WAL 并回、`-wal/-shm` 清理是 SQLite 通用语义不是 RN 专属；真正跟平台走的只有「mobile 没有 desktop 单例懒建自愈 → 必须 rebuild」的连接管理差异（`:164-169` 注释）→ 主体是业务逻辑，连接自愈差异属平台。

### B-维护. 数据清理的 Agent 运行守卫（两端各写一遍）
- **位置/证据**：`apps/mobile/src/lib/service/storage/impl/storage.service.ts:545-548（getStats）、:563-565（run）`——`agentActivity.isActive()` → `AGENT_BUSY`。
- **做了什么**：备份/清理/采样前判「Agent 是否在跑」，拒绝并发维护。
- **该落哪层**：守卫收进核心包 maintenance 入口；busy 计数（`maintenanceBusy`）是移动端自己的运行时管理，可留（§3）。
- **核心包同等能力**：无（core `MaintenanceService.runMaintenance/storageStats` 不带守卫）；**桌面端同款守卫**：`apps/desktop/src/main/services/db-maintenance.service.ts:41-42`、`db-backup.service.ts:279-280/:306-307`——同一业务守卫两端各写一遍。
- **换平台复核**：与平台无关 → 业务逻辑成立。

### B5. 智能体：空白模板、显示名分配、选择器过滤
- **位置/证据**：`apps/mobile/src/lib/service/agents/impl/agents.service.ts`。
- **做了什么**：`createBlank`（`:30-42`）——id 取 `agent-${Date.now()}`（`:30`），用 `AllocateAgentDisplayName.allocate` 起名（`:37`），默认模板 `runtime: {maxSteps: 20}` ＋ `AgentEditorState.layoutFromFormInput(AgentEditorState.createDefaultAgentEditorPrompts())`（`:38`），落库。`loadAgentRows`（`:44-59`）——选择器行数据并**过滤 `mode === 'subagent'`**（`:51-53`）。默认模板源头在 `lib/logic/agents/agent-editor-state.ts:133-146`（`createDefaultAgentEditorPrompts`：persist/dynamic 全空、各开关 false）。
- **调了谁**：deps.agentRegistry/state/sessions；core `AgentYamlCodec`/`BuiltinToolProbe`/`agentRulesService`（`:9-10`，见 §4）。
- **该落哪层**：核心包 agent 管理器的 `createBlank`（模板＋起名＋落库一体）；选择器行数据与过滤同收；手机端只转调。
- **核心包同等能力**：**默认模板已有**——`packages/core/src/api/common/agent/build-default-agent-definition.ts:9-22`（`DefaultAgentDefinition.build`：`prompts: {persist: [], dynamic: []}`、`runtime: {maxSteps: 20}`，`:17` 注释自认「此值等价 layoutFromFormInput(createDefaultAgentEditorPrompts())」），但两端都没用它。**桌面端镜像**：`apps/desktop/src/main/ipc/handlers/agent-registry.ts:131-157`（createBlank 同款：`:137` `agent-${Date.now()}`、`:146` `configForms.allocateAgentDisplayName`、`:147-153` 同一模板）；名字分配在 `apps/desktop/shared/config-forms/allocate-agent-display-name.ts:13-28`，与手机端 `apps/mobile/src/lib/logic/agents/allocate-agent-display-name.ts:13-28` 算法逐字同构（本次 diff 对比：仅裸函数 vs namespace 形态差异）。核心包没有 `allocateAgentDisplayName`、没有 createBlank 服务方法（grep 无命中）。
- **换平台复核**：模板、起名、过滤全与平台无关 → 业务逻辑成立；两端各写一遍实锤。

### B7. 手动压缩的硬编码 trigger
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/manual-compaction.service.ts:61`——`trigger: 'manual' as const`；`:58-60` 注释自认「⚠️ 这行硬写 manual 依赖『本编排只服务手动入口』这一前置」。
- **做了什么**：决定 `DefaultCompactionRunService.runCompaction` 的 trigger——**trigger 是核心包参数，语义是「手动压缩要清该会话 KKV 的 rule_snapshot＋file_cache 两域」（`:56-58` 注释）**。这是对核心包行为分支的业务决策点，被硬编码在手机端。
- **调了谁**：core `DefaultCompactionRunService`（`:15` 值引，`:62` 调用）、`deps.compactionConditionEvaluator.getHideStartDepth()`（`:43`）。
- **该落哪层**：核心包 compaction 出「手动压缩」入口（内部定 trigger）；手机端一行转调。
- **核心包同等能力**：runCompaction 本体在 core（`packages/core/src/api/service/compaction-conditions`）；trigger 决策两端各写一份——**桌面端镜像** `apps/desktop/src/main/ipc/handlers/compaction.ts:97`：`trigger: "manual"`。
- **换平台复核**：与平台无关 → 业务逻辑成立。

### B8. MCP 授权探测直接解析核心包密钥库 JSON
- **位置/证据**：`apps/mobile/src/lib/service/mcp/impl/mcp.service.ts:150-170`（`authorized`）。
- **做了什么**：读 SKSP 单键 `mcp/{id}/oauth`，`JSON.parse` 后判 `record.tokens != null` 即「已授权」（`:156-169`）。`:150-152` 注释自认这是「core McpOAuthProvider 的持久化契约字段」——手机端在解析核心包内部存储形状，存储格式一变这里就静默判否。
- **调了谁**：`deps.secretStore.get`（手机端密钥库仓储，形态正确）＋ `DefaultMcpConfigService.buildSecretRef`（`:24`、`:156`，core 服务值引）。
- **该落哪层**：core `McpOAuth` 增加 `authorized(serverId)` 查询方法（持久化契约的所有者在 core）；手机端只调。
- **核心包同等能力**：无——grep `authorized|tokens != null|.tokens` 于 `packages/core/src/api/service/mcp` 零命中，core 未暴露授权态查询。
- **换平台复核**：与平台无关 → 业务逻辑成立。

### B-VFS. 文件树写操作规则（vfs-entry.service 整文件＋纳入循环）
- **位置/证据**：`apps/mobile/src/lib/service/vfs/impl/vfs-entry.service.ts`（整个文件）＋ `apps/mobile/src/lib/logic/vfs/vfs-inclusion-cycle.ts`。
- **做了什么**（全部是文件树/workplace 规则语义）：
  - **纳入方式循环**：`auto → show → hide → auto` 的切换顺序定义在手机端（`vfs-inclusion-cycle.ts:7-12`），`cycleFileInclusion` 按它算下一态再写规则（`vfs-entry.service.ts:94-99`）；
  - **根目录规则不许禁用**：`toggleDirRuleEnabled` 的根路径守卫，报 `WORKPLACE_ROOT_RULE_LOCKED`（`:103-112`，守卫在 `:106-108`）；
  - **删除与规则清理的事务关系**：非会话通道把 `cleanupRules` 传进 core 让删除与规则清理同事务（`:62`）；会话通道（userVfsTurn）不经该事务，改为删除后补 `deleteRules`、失败仅提示不回滚删除（`:55-61`）——「哪些通道能同事务、哪些只能补偿」是手机端在定的规则；
  - **改名后迁移规则**：目录改名迁 worktree 规则、迁移失败只提示不推翻改名（`:35-40`）；
  - **建目录随建默认规则**（`:76-90`）；
  - **批量移动编排**：移动目标落在自身子树拦截（`Path.hasPrefix(targetDir, sourcePath)` `:137`）、目标路径拼接（`:143`）、保护路径校验（`:154-159`）、单项失败计 skipped 不中断批次、批次末统一刷 Composer 投影（`:120-178`）。
- **调了谁**：core `VfsParts.moveEntry`（`:10` 值引，`:32`）、`deps.workplace(rootPath)` 的 renameRules/setDirRule/setFileRule/deleteRules（`:38,:58,:87,:96,:109`）、`deps.vfsRepo`（`:62,:72,:82`）、`deps.userVfsTurnManager`（`:29,:56,:70,:79,:175`）、core `Path.hasPrefix/join/basename`（通用件）。
- **该落哪层**：核心包 workplace/vfs 管理器（纳入循环、根锁定、改名迁移规则、自交拦截、批次编排）；手机端保留会话/非会话通道分派与 toast。
- **核心包同等能力**：存储级能力已在 core——删除＋规则清理同事务由 core 提供（`lib/repository/vfs/impl/vfs.repository.ts:25-33` 注释：「options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一事务」）；`VfsParts.moveEntry`、workplace 的 renameRules/setDirRule/setFileRule 都在 core。缺的是上面这些**编排规则**；`InclusionMode` 类型在 core（`packages/core/src/api/model/workplace/workplace-types.ts:13`），循环顺序不在（grep 无 InclusionCycle/cycledFrom 命中）。
- **换平台复核**：全部规则与平台无关 → 业务逻辑成立。

### B9. 会话域：默认标题、忙碌守卫、复制锁
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/sessions.service.ts`。
- **做了什么**：`create` 用 `SessionDefaultTitle.next` 对全项目标题去重编号（`:26-33`，规则本体在 `lib/logic/chat/session-default-title.ts:7-24`：「新会话N」首个未占用号）；`remove` 先按手机端运行态做忙碌预检（`:38-41`）再 `markDeleted`＋清内存（`:42-55`）；`copy` 进程级在途锁（`:57-79`，`copyLocks` `:15`）＋占位即返回后台搬运（`:63-74`）。`session-lifecycle.service.ts:32-46` 的 `deleteFlow` 是同一删除流的另一份编排（忙碌守卫＋标记＋异步清内存）。
- **调了谁**：deps.sessionRepo（手机端仓储，形态正确）、`deps.activeSessionIds/evict/stop`（manager 注入）；core `ABORT_KEY`。
- **该落哪层**：默认标题规则归核心包会话服务（create 缺省起名的口径）；忙碌拒绝核心包已有——core `sessions.delete` 自带 `SESSION_BUSY` 守卫（`lib/repository/session/impl/session.repository.ts:21-22` 注释：「会话正在生成 → `SESSION_BUSY`」），手机端预检只是用自家运行态提前拦，属可留的界面优化但要知道它在复制 core 的判定；清内存（SessionViewCache/ComposerDraft/保活）是前端缓存清场，留。
- **核心包同等能力**：标题规则无（grep core 无 SessionDefaultTitle）；忙碌守卫有。
- **换平台复核**：标题规则与平台无关 → 业务；守卫/锁/清场是端上运行态管理 → 界面状态。

### B10. 项目/会话删除流的重复编排
- **位置/证据**：`session-lifecycle.service.ts:32-46`（deleteFlow）与 `sessions.service.ts:37-56`（remove）是**同一删除流的两个副本**（忙碌守卫 → markDeleted → 清内存 → 后台 purge），另一份在 `lib/manager/project-lifecycle.manager.ts:50-75`（项目删除，边界 3 保留）。
- **该落哪层**：删/busy/mark 的业务判定已在 core；清内存是前端事。两个服务内副本应收成一个前端入口。
- **换平台复核**：清场跟端上内存结构走 → 界面状态；busy/mark 是 core 的事。

### B11. 会话流式单元编排（run 生命周期＋run 态持久化）
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/session-stream-unit-manager.service.ts`（1851 行）＋ `session-stream-unit.ts`（1530 行）。
- **做了什么（业务面）**：run 受理门禁（活跃单元/registry 双判据，文件头 `:6-11`）；**run 态持久化**——受理写 `session_run_state` 表 starting 行（`:1162-1179`）、delta 250ms 写通 coalescer、收尾 settle 落库、重启水合扫 starting/running 行建 interrupted 单元（文件头 `:44-50`；写通器在 `lib/logic/chat/run-state-writethrough.ts:1-13`）；`startRun` 全流程（busy 拒 `:1124-1130`、旧单元替换吸收＋句柄继承 `:1136-1161`、调 `runAgentTurnFn` 并按返回的 `stopReason==='cancelled'` 兜底收尾 `:1195-1241`、finally 收尾兜底 `:1268-1300`）；中断现场吸收 `adoptInterruptedUnit`（`:1332-1348`）；保活/通知接线（`:1183-1192`）。单元侧：settled 状态机、宽限销毁、指标归账、子会话链接语义（`session-stream-unit.ts` 文件头 `:1-37`）。
- **做了什么（前端面，可留）**：流式缓冲（32ms/64ms）、webview 句柄/投影/snapshot 推送、消息视图缓存与分页（manager 文件头 `:40-74`）、通知与 AppState。
- **调了谁**：core 事件总线常量、`deps.messages`（core MessageRuntimeService）、`deps.abortRegistry`；平台件 AppState/notifee/webview。
- **该落哪层**：run 状态机与 run 态持久化契约归核心包 run/会话管理器（`session_run_state` 是 core 表，`createSessionRunStateService` 来自 core factory——`bootstrap/app-entry.ts:11`）；投影/缓冲/通知留手机端。
- **核心包同等能力**：core 有 session-run-state 服务（持久层）但无 run 单元编排；**桌面端无同构镜像**（`apps/desktop/src/main/services/agent-run.service.ts` 仅 107 行薄包装；本文件头 `:4` 自认模板是已不存在的 `agent-run-manager.service.ts`，find 全仓无此文件）——是否算「两端各写一遍」无法在本仓证实（见 uncertainties）。
- **换平台复核**：run 生命周期/持久化与平台无关 → 业务；缓冲/投影/通知/保活跟平台走 → 平台与界面状态。

### B12. 发送链区间扫描与发送决策（hooks 层）
- **位置/证据**：`apps/mobile/src/lib/hooks/chat/useChatComposerController.ts`＋`apps/mobile/src/lib/logic/chat/composer-send-scan.ts`。
- **做了什么**：composer 的发送决策三分支（文件头 `:9`）与发送前拼装：区间扫描（确认胶囊区间逐段 `slice` 扫描）∪ 掩码全量扫描 → `AttachmentScanner.mergeByPath` 合并出 `attachments` 与 `excludedScanRanges`（`composer-send-scan.ts:13-22` 文件头自述）；`executeRun` 里按「有无确认区间」在区间扫描与全量扫描间二选一（`useChatComposerController.ts:499-506`），把 attachments 拼进 run 启动参数（`:551`）；发送门禁 `ComposerSendPolicy.evaluate`（`:602-604`）。`excludedScanRanges` 最终由 core runner 消费做掩码（`packages/core/src/api/service/agent/impl/run-agent-turn.service.ts:923-925`）。
- **调了谁**：core `ChatAttachmentScanService`（`:41`）、`ComposerSendPolicy`/`composerAtPath`（core/common，`:42`）。
- **该落哪层**：扫描/合并/掩码产编是发送准备的一部分，归核心包发送准备管理器；hook 只传草稿文本与区间。
- **核心包同等能力**：扫描与合并在 core（`ChatAttachmentScanService`、`AttachmentScanner.mergeByPath`——本文件自己在调）；「区间＋掩码」的预处理核心包没有。
- **换平台复核**：与平台无关 → 业务逻辑成立。桌面端渲染层不在本仓（apps/desktop 只有 main/preload），无法对比是否有镜像（uncertainties）。

### B6. token 兜底近似计数与两阶段升级
- **位置/证据**：`apps/mobile/src/lib/service/chat/impl/chat-prompt-tokens.service.ts`。
- **做了什么（业务面）**：兜底口径的计数（`countFallback` `:133-136`：驱动 heuristic 家族优先、回落 core 字符折算，注释钉死「英文口径 `ceil(字符数/3.35)` 对中文正文系统性低估 82%~84%」`:13-16`）；`loadFallback` 的**消息级近似序列化**——可见消息按 `` `${role}: ${body}` `` 拼串再计数（`:281-325`，拼串在 `:290-291`），这是对「提示词全文」的近似口径决策。文件级单例 `createPromptUsage()`（`:44`）。
- **做了什么（前端面，可留）**：两阶段刷新调度——升级轮延迟 800ms（`:78`）、在途登记/补跑槽/刷新代数闸（`:57-100`）、切模型取消（`:563-583`）；标签格式化 `format`（`:142-145`，调 core `TokenFormat`，属拍板边界 1 的展示格式化）。
- **该落哪层**：兜底计数口径与近似序列化归核心包 tokenizer/提示词管理器；调度与格式化留前端。
- **核心包同等能力**：精确读数链在 core（`promptUsage.resolve` `:233`）；兜底口径无统一入口。**桌面端镜像**：`apps/desktop/src/main/services/chat-prompt-tokens.service.ts`（604 行同名文件，本次 wc 证实；未逐行对比，见 uncertainties）。
- **换平台复核**：计数口径与平台无关 → 业务；调度/取消跟端上交互走 → 界面状态。

### B13. 消息文本编辑合并规则
- **位置/证据**：`apps/mobile/src/lib/logic/chat/message-edit.ts:17-40`（`applyTextEditToMessage`：把编辑文本替换进首个 text 块、非文本块保序）。
- **该落哪层**：消息内容语义规则，归核心包 chat 零件（`ChatMessage`/`ChatParts`）。
- **核心包同等能力**：无——core `ChatParts` 只有 `editableText`（`packages/core/src/api/service/chat/impl/chat-parts.service.ts:22-23`），无合并规则（grep applyTextEdit/textReplaced 零命中）。
- **换平台复核**：与平台无关 → 业务规则。

### B14. 其他直引 core 服务的 logic 文件（违反自家 lib/logic 纯函数纪律）
手机端自己的放置规则（nm-rn-style §6）规定 `lib/logic` 纯函数「不做 IO、不调服务」，但以下文件直引核心包服务/单例（grep 实证，本次跑的是 `grep -rn "from '@novel-master/core/service|core/factory" lib/logic`）：

| 文件 | 引用 | 性质 |
|---|---|---|
| lib/logic/chat/chat-agent-meta.ts:11 | `agentRulesService` | 当前 agent/model 解析（业务解析，被 sessions-api 转调） |
| lib/logic/chat/composer-at-path.ts:4 | `export {ChatParts}` | core 服务 re-export（引用别名） |
| lib/logic/chat/composer-draft.ts:6 | `annotateDraftService` | core 有状态单例直引 |
| lib/logic/chat/composer-send-scan.ts:22 | `ChatAttachmentScanService` | B12 零件 |
| lib/logic/chat/composer-send-state.ts:4 | `ChatParts` | 发送状态判定 |
| lib/logic/chat/message-blocks.ts:6,:19 | `ChatPresentationService`（含 re-export） | 展示映射（展示面，规则上该经服务） |
| lib/logic/chat/message-edit.ts:7 | `ChatParts` | B13 |
| lib/logic/vfs/vfs-direct-children-order.ts:8 | `WorkplaceOpsService` | 排序委托 core（规则本体在 core，形态上 logic 直调服务） |
| lib/logic/vfs/vfs-row-mapper.ts:7,:62-63 | `WorkplaceOpsService` | 纳入/展示标签查询（展示格式化面） |

hooks 层直引：`lib/hooks/chat/useChatComposerController.ts:41-42`（ChatAttachmentScanService、ComposerSendPolicy）、`lib/hooks/chat/useChatTabMessageActions.ts:10,:212,:233`（`ChatParts.isUndoSendEligible` 业务判定驱动 undo_send/rewind 分支、decodeAnnotateDrafts）、`lib/hooks/vfs/useVfsTransfer.ts:14`（type）。

---

## 3. 平台能力单列表（换平台必须改 → 不算业务逻辑）

| 代码 | 位置 | 为什么是平台能力 |
|---|---|---|
| 应用更新检查 | `lib/service/updates/updates.service.ts` 全文件＋`lib/logic/updates/check-for-updates.ts` | 拍板边界 2：非小说业务，留前端 |
| OAuth deep link 回调 | `mcp.service.ts:30-31（redirect URL）、:40-77（Linking URL 解析）、:115-148（openURL/监听/冷启动 getInitialURL）` | Linking/Custom Tabs 是 Android 桥；pendingAuthorization 路由与 query 解析跟 AndroidManifest 走 |
| 云同步的平台 IO | `cloud-sync-coordinator.ts:57-65（RN 读文件）、:106-115（RN FileSystemPort 注入）、:135-153（分块流 sha256）、:26-27（AwsRnS3Client/blob-util）` | react-native-blob-util 与 AWS RN client 换平台必换（业务编排已拆出，见 B4） |
| 备份的平台段 | `db-backup.service.ts:24-27（MobileDb/MobileDatabaseFilePath/blobFs）、:187（CacheDir 临时路径）、:233（Platform.OS === 'ios' copy）` | op-sqlite 连接生命周期与移动文件系统 |
| 导入体积预检 32MB | `lib/repository/vfs-io/impl/vfs-io.repository.ts:26（VFS_SINGLE_FILE_MAX_INPUT_BYTES = 32*1024*1024）、:140` | 动机是 JS 堆（Hermes）整读 OOM，注释自认「整包读进 JS 堆前的 stat 预检」；核心包无此常量（grep 32MB 零命中）。**线索修正**：角色卡 48MB 阈值不是复制品——它 import 自 core 单一真源（`:15` ← `packages/core/src/api/model/vfs/character-card-limits.ts:16`），core 侧真闸在 `vfs-io.service.ts:85`，手机端只是同值预检「双保险」（`:127` 注释） |
| 文档选择器 MIME 白名单 | `vfs-io.repository.ts:33-85` | 系统选择器形态，注释自认「白名单不是安全边界，真闸在 core 的 UTF-8 校验」（`:42-46`） |
| 日志落盘/导出 | `log-sink.mobile.ts`、`log-export.ts` | 文件系统＋系统另存 UI |
| 通知与前台保活 | `lib/manager/agent-finished-notification.manager.ts` 全文件 | notifee/Android 前台服务（拍板边界 3 不动） |
| 两阶段 token 升级调度 | `chat-prompt-tokens.service.ts:57-100、:327-503` | 延迟/在途/取消/补跑是端上交互调度 |
| 流式缓冲与投影 | `session-stream-unit.ts:20-24（32ms/64ms 缓冲）、stream-wire-queue/stream-apply-buffer` | webview 推送节拍跟宿主走 |
| SQLite/AWS/LLM fetch 替身 | `lib/infra/**`、`lib/utils/mobile-sksp.ts`、`lib/utils/llm-native-fetch-shim.ts`、`lib/utils/setup-llm-fetch.ts` | 原生桥 |
| scope 指针调和 | `scope.service.ts` | 手机端 scope 是界面状态（通知点按回跳、tab 结构）；`pickLatestSession`（`:86-97`）口径若两端要一致，应收 core，但现状它是 mobile scope 专属回退，暂按界面状态归档 |
| YAML/智能体选择器对话框 | `lib/manager/yaml-document.manager.ts` | 系统文档选择器 |

---

## 4. 手机端服务实现里直接值引用核心包服务/业务零件的文件清单

判定：`lib/service/**/impl/**` 里 import 子句不带 `type` 的核心包 `service`/`factory` 符号，以及 core/common 里的业务零件（知道提示词/消息/文件树/技能/智能体/云同步的）。按 rules 的依赖方向（界面 → 手机端服务 → 手机端仓储 → 核心包服务），这些引用应改经手机端仓储或核心包服务入口。扫描命令：`grep -rn "from '@novel-master/core" lib/service --include="*.ts"`（滤 `/port/`、`import type`、`core/(common|driver|model)` 后人工分桶）。

| # | 文件 | 引用（行号） |
|---|---|---|
| 1 | lib/service/chat/impl/annotate-draft.service.ts | `annotateDraftService`（`:10`；core 侧是别名导出单例） |
| 2 | lib/service/chat/impl/manual-compaction.service.ts | `DefaultCompactionRunService`（`:15`） |
| 3 | lib/service/chat/impl/prompt-preview.service.ts | `agentRulesService`（`:5`）、`PromptService`（`:7`）＋业务零件 `ThinkingContext`（`:8`） |
| 4 | lib/service/chat/impl/session-prompt-input.service.ts | `agentRulesService`（`:8`）、`PromptAssemble`+`PromptService`（`:9`）、`WorkplaceOpsService`（`:11`） |
| 5 | lib/service/chat/impl/chat-prompt-tokens.service.ts | `createPromptUsage`（core factory，`:31`；`:30` 是 inline type）＋业务零件 `TokenFormat`（`:38`）、`MessageBodyText`（`:27`） |
| 6 | lib/service/agents/impl/agents.service.ts | `agentRulesService`（`:10`）＋业务零件 `AgentYamlCodec`/`BuiltinToolProbe`（`:9`） |
| 7 | lib/service/cloud-sync/impl/cloud-sync-coordinator.ts | `cloudSyncService`（`:9`）＋业务零件 `CloudSyncStatusParser`（`:13`） |
| 8 | lib/service/mcp/impl/mcp-runtime.service.ts | `McpConfigStoreFactory`/`McpConnectionManagerFactory`/`McpOAuthFactory`（core factory，`:24`）、`DefaultMcpConfigService`（`:25`） |
| 9 | lib/service/mcp/impl/mcp.service.ts | `DefaultMcpConfigService`（`:24`） |
| 10 | lib/service/projects/impl/project-composer-status.service.ts | `annotateDraftService`（`:9`） |
| 11 | lib/service/storage/impl/db-backup.service.ts | `MaintenanceService`（`:15`） |
| 12 | lib/service/storage/impl/storage.service.ts | `MaintenanceService`（`:12`） |
| 13 | lib/service/vfs/impl/user-vfs-turn.service.ts | `VfsParts`（`:8`，用点 `:72`） |
| 14 | lib/service/vfs/impl/vfs-entry.service.ts | `VfsParts`（`:10`，用点 `:32`） |
| 15 | lib/service/files/impl/file-history.service.ts | `VfsRuntimeFactory`（core factory，`:10`，用点 `:20,:30`） |

说明：`vfs/impl/vfs-repository.service.ts` 对 core 只有 type 引用（正确）；`lib/repository/vfs/impl/vfs.repository.ts:14-15` 直引 `VfsParts`/`WorkplaceOpsService` **本身合规**——它就是手机端仓储，规则要的是服务层经它转手。相邻层的同类问题（不在 §4 口径内但方案要一并看到）：`lib/manager/agent-activity.ts:8` 是 `export const agentActivity = agentActivityService` 的**引用别名**（core 服务单例换名导出，边界 3 保留的六文件之一，如实记录）；lib/logic 与 lib/hooks 的直引清单见 B14 表。

---

## 5. 与拍板决定的对照（只查违背，不翻案）

1. **纯展示格式化留前端**（边界 1）：现状一致——token 标签格式化走 core `TokenFormat` 出串（`chat-prompt-tokens.service.ts:142-145`），导入确认文案是纯文案映射（`lib/logic/vfs/vfs-import-copy.ts:8-31`）。
2. **应用更新检查留前端**（边界 2）：现状即在前端（`updates.service.ts`＋`check-for-updates.ts`），一致。
3. **手机端 lib/manager 六文件不动**（边界 3）：六文件现状如 §1.2；其中 `agent-activity.ts:8` 的 core 服务别名形态如实上报，处置留给方案。
4. **服务转调管理器结构不动、只改谎报类型**（边界 4）：手机端服务以转调为主（§1.1 里「纯转调」19 个），结构确认存在；「谎报类型的字段」本轮未逐一审字段类型标注（见 uncertainties）。

---

## 6. uncertainties（没查清、方案撰写者需注意）

1. **桌面端渲染层不在本仓**：`apps/desktop/src` 只有 `main/preload`。B12（发送扫描）、默认会话标题（`SessionDefaultTitle`）、scope 指针调和、桌面端 composer 行为是否存在镜像无法对比；「两端各写一遍」对这几项不成立也未证伪。
2. **桌面端四个镜像文件只核了关键调用点**（grep 行级）与 `db-backup/db-maintenance` 的守卫段，未整文件逐行对比；`cloud-sync-config.store.ts`、`chat-prompt-tokens.service.ts`（桌面 604 行）内容未读。
3. **session-stream-unit(-manager) 是否算「两端各写一遍」未定**：桌面无同构文件（agent-run.service.ts 107 行薄包装），但其文件头自认模板 `agent-run-manager.service.ts` 已不存在，桌面 run 生命周期在哪接管（渲染层？）本仓看不到。
4. **`ChatConversationWebView.tsx`（2003 行）、`ChatConversationPanel/ChatTabProvider`、其余 30+ screens/components/ui 文件未逐行审**：界面层自拼业务流程的排查基于直引 grep＋抽样（RealPromptScreen 纯消费已核，`screens/chat/RealPromptScreen.tsx:108`）；`ui/` 依赖现有守卫背书。
5. **界面层直引 core 的用途只核了一部分**：grep 实证 10 个 screens 文件有 `@novel-master/core` import，其中 `PromptEditorScreen.tsx:31`（`composerAtPath`，core/common 业务零件）、`SubagentSessionScreen.tsx:35`（`ChatLinkResolver`）为业务零件直入界面层，其余多为 `Result`/模型常量（合规形态），未逐文件确认用法。
6. **「谎报类型」字段未审**：拍板边界 4 的「只改谎报类型的字段」落在核心包服务字段标注上，本轮未盘点字段类型声明。
7. **lib/logic 77 件未逐件读**：分类基于 import 扫描＋文件头；可能还有未列出的展示/缓存类文件，B14 表只列了直引 core 服务的实证条目。
8. **`chat-config.service.ts:265-269` 的 `VfsVersionRetention.parse` 缺省回落 20**：注释称「与 version-cleanup 同口径、三端同一份」（常量来自 `core/model/persistent-preferences`），未核对 core 清理侧的缺省值。
