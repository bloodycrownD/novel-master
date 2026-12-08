# 服务层降级 · 阶段二执行方案（裁定五、六）

> 迭代：core-api-internal ｜ 前置：阶段一已完成并通过检查 ｜ 工作目录：D:/worktree/core
> 依据：`docs/Iterations/core-api-internal/demotion-decisions.md`（裁定五、六）。
> 性质：**层级归位**。只改东西放在哪一层、调用方引哪一层；不改任何方法的逻辑、参数、返回值、错误码、事务边界、文案；方法体原样搬家。
> 数字来自 2026-12-08 对当前工作区的实测盘点（§0）。

## §0 盘点方法（可复核）

1. **方法级调用方**：TS 编译器 API（`FindAllReferences.findReferencedSymbols`）对 7 个存活服务的全部方法跑引用查询（编译 2716+ 文件，`@novel-master/core/*` paths 映射到 src/api 源码），按桶分类：apps 生产 / apps 测试 / api-service（其它服务）/ manager / repo / component / bootstrap / core-test。
2. **结构化盲区反验**：对全部方法名做生产树 grep（apps/desktop/src、apps/mobile/src、packages/core/src/internal），逐条看接收方。抓到 5 处 TS 盲区：管理器结构化调用 4 处——`truncateAfter`（chat-agent-session.manager.ts:96）、`listBySessionTailOfRole`（subagent-tool.manager.ts:266）、`listBySessionTail`（message-floor-compensation.manager.ts:70）、`effectiveSkills`（attachment-hydrator.manager.ts:251）；应用结构化调用——`listBySessionPage`（mobile session-stream-unit-manager:1108/:1285）、`listBySessionTail`（:1057/:1226）、`evaluateRuleView`（mobile files.service.ts:108）。
3. **import 级边清单**：grep 全 src 的 `@/api/service` 引用（服务互调 6 处，见 §1）；`internal/domain` 对 `api/service|api/factory` 的 import 级引用 **= 0**（阶段一守卫生效，本机 grep 实测）。
4. **架构守卫基线**：`cd packages/core && node scripts/run-tests.mjs test/architecture/domain-layer-direction.test.ts` → 25 pass / 0 fail（本机复跑）。R3 账本已含 `manager:skills -> manager:vfs`（:67）、`manager:agent -> manager:message-checkpoint/provider`（:75/:76）——阶段一预登记，本阶段沉没 skills 不需要新增账本条目。

## §1 现存违规位置清单（阶段二要清的）

**服务调服务（api/service 域间 import，6 处）：**

| 文件 | 引用 | 处置 |
|---|---|---|
| `api/service/agent/impl/run-agent-turn.service.ts` | chat（createSubSession:992/1433、messages 系列 :672 等）；另有**两个死 deps 字段**：`projects: ProjectService`（:126，必选未用）与 `userVfsTurn?: UserVfsTurnService`（:135，:134 注释自证不再使用，:1040/:1481 构造点不传） | 改引四个管理器（T5）；两个死字段连同 :64/:71 的 chat port import 一并删除（与 resolve-agent 的 projects 同款处置，apps runtime 自有 projects 字段不受影响） |
| `api/service/agent/impl/resolve-agent-for-project.service.ts` | chat（SessionService 类型 + runtime.sessions.getSessionAgentConfig:48；ProjectService 类型 :15/:29 **未使用**） | sessions 改经 manager 类型；未用 projects 字段连同 import 删除（行为零变化）（T5） |
| `api/service/compaction-conditions/impl/run-compaction.service.ts` | chat（listMessageHeadersBySession:102、listBySessionFromSeq:113、hideRange:126） | 改引 manager/chat（T1） |
| `api/service/prompt/impl/resolve-preview-thinking-context.service.ts` | persistent-preferences（getThinkingContextEnabled:52） | 改引 manager/persistent-preferences（T5） |
| `api/service/skills/impl/skills.service.ts` | vfs（VfsService 注入依赖 + VfsTreeCopy/ParentDirs 值导入 manager/vfs；**另 :520/:630 方法体内联构造 `new RevisionAwareVfsService(tx, new DefaultVfsService(...))`**） | 沉没后 manager:skills→manager:vfs（账本 :67 已预登记）；RevisionAwareVfsService 一并下沉 manager/vfs（T3，消除 :520/:630 的 R4 硬违规） |
| `api/service/vfs/impl/build-user-vfs-turn-op.service.ts` | chat（UserVfsTurnOp/UserVfsTurnToolSpec 类型） | 类型迁 model 层，双方改引（T1 迁类型、T3 改引用） |

**管理器调服务（import 级 = 0；结构化持有 = 阶段一注入处置，实例本阶段换为管理器）**：agent-runner.manager / subagent-tool.manager / chat-agent-session.manager / assemble-workplace-display.manager / refresh-rule-snapshot.manager / expand-dynamic-macros.manager 等经本地结构化类型持有 messages/skills/workplace/vfs 形状依赖——本阶段 bootstrap 改注入管理器实例后，结构化类型天然匹配，**这些文件零改动**。

**仓储调服务（1 处）**：`internal/domain/repo/tool/overflow-sink.ts:179/:181` 调 `workplace.listDirRules()`/`setDirRule(...)`（ctx.workplace 注入，类型引 model 层 WorkplaceService 接口故守卫绿）。处置：dep 类型收窄为文件内本地结构化类型（仅这 2 个成员），不再引用 WorkplaceService 形状；注入实例换为 manager/workplace（T4）。

**装配链业务直调（2 处，裁定六）**：`bootstrap/novel-master-bootstrap.ts:465`（version-cleanup 任务内 `createPersistentPreferences(runConn).getPreference(...)`）；`bootstrap/skills/seed-builtin-skills.ts:190/:205`（readSkillFile/writeSkillFile）。处置：改走管理器（T6；bootstrap→manager 合法）。

## §2 七个服务的方法级分类与去留

调用方类别：**应**=应用（含 apps 结构化窄切片）、**服**=其它服务、**管**=管理器、**装**=装配链、**仓**=仓储、**测**=仅测试。

### MessageService（沉没宿主 manager/chat/message.manager.ts，新文件）

| 方法 | 类别 | 去留 |
|---|---|---|
| listBySession | 应(desktop:81、session-prompt-input:65、装 assemble:68) | 两边都有 |
| listBySessionTail | 应(mobile 结构化 :1057/:1226)、服(run-agent-turn:672)、管(message-floor-compensation:70 结构化) | 两边都有 |
| listBySessionPage | 应(mobile 结构化 :1108/:1285) | 仅门面 |
| get | 应(desktop messages:106/131/144) | 两边都有（impl 自用 :212） |
| append / delete / updateContent / fork / hideRange / showRange | 应（messages handler）＋内部（append/delete/hideRange 另有服/管调用） | 两边都有 |
| listMessageHeadersBySession、listBySessionFromSeq | 服(run-compaction:102/113) | 仅管理器 |
| listBySessionTailOfRole | 管(subagent-tool:266 结构化) | 仅管理器 |
| truncateAfter | 管(chat-agent-session:96 结构化) | 仅管理器 |

### SessionService（沉没宿主 manager/chat/session.manager.ts，新文件）

| 方法 | 类别 | 去留 |
|---|---|---|
| listByProject/listByParentSession/get/create/rename/delete/copy/resumeCopies/pullSessionTemplate/pushSessionTemplate/getComposerDraftJson/setComposerDraftJson/getSessionAgentConfig/updateSessionAgentConfig | 应（desktop sessions/scope handlers、mobile repository、resumeCopies 另有 desktop connection.ts:69） | 两边都有（get 另有 impl 自用 ×6） |
| createSubSession | 服(run-agent-turn:992/1433) | 仅管理器 |

### SkillService（沉没宿主 manager/skills/skills.manager.ts，新目录）

全部 9 个方法都有应用调用（desktop skills handler、mobile skills.service、prompt-preview）→ 门面全保留；`readSkillFile/writeSkillFile` 另有装配链直调（seed-builtin-skills:190/205，改走管理器）；`listSkills/assertSkillNameNotReservedForCreate` 另有 impl 自用；`effectiveSkills` 另有服（run-agent-turn:345）与管（attachment-hydrator:251 结构化）。实现整体沉没，门面 9 方法全部转调。

### VfsService（沉没宿主 manager/vfs/vfs.manager.ts，目录已存在）

| 仅应用（门面保留） | 两边都有 | 仅内部（只沉门面不留） |
|---|---|---|
| list、relativePath、mkdir、read、write、delete、renamePath、renamePrefix | mkdir/read/write/delete（component/repo/manager 另有调用） | **replace、glob、grep、findContentSize、resetHeadToVersion、hardDelete**（manager/repo/api-service 调用，应用 0） |

内部消费方（component:4、repo:3、manager:11 等）按 model 层 `VfsService` 接口类型注入——接口不动，装配链把注入实例换成 manager，**消费方文件零改动**。**FilteringVfsService 一并下沉**（`api/service/vfs/impl/filtering-vfs.service.ts` → `manager/vfs/filtering-vfs.manager.ts`：仅 run-agent-turn:928/1376 使用、不经 api 桶导出、依赖仅 internal errors/path/model，已核实）；RevisionAwareVfsService 包装保留在 api/service/vfs（应用经工厂消费，包 manager 实例，服务→管理器合法）。

### WorkplaceService（沉没宿主 manager/workplace/workplace.manager.ts，目录已存在）

| 仅应用（门面保留） | 两边都有 | 仅内部 |
|---|---|---|
| getDirRule、setFileRule、deleteRules、renameRules、buildListRows、listDir、relativePath | setDirRule（应＋仓 overflow-sink:181）、evaluateRuleView（应 mobile 结构化 :108＋管 :141/:27）、listDirRules（仅仓 overflow-sink:179 → 归「仅内部」列） | **listDirRules（仓）、renderFileTree（管 agent-runner:415、expand-dynamic-macros:41）** |

实现依赖 manager/workplace 内部组件（WorkplaceMaterializeEngine/WorkplaceRuleEngine）——沉没后同函数域，零新边。

### PersistentPreferences（沉没宿主 manager/persistent-preferences/persistent-preferences.manager.ts，新目录）

全部 10 个方法都有应用调用（desktop preferences handler、mobile chat-config）→ 门面全保留；`getSubagentStreamEnabled`（run-agent-turn:1495）、`getThinkingContextEnabled`（resolve-preview-thinking-context:52）另有服调；`getPreference` 另有装（novel-master-bootstrap:465，改走管理器）。实现依赖 KkvService（model 层端口）——沉没后零新边。

### SearchConfigStore（**无需搬家**）

接口与实现已在 `internal/domain/manager/tool/search/search-config.manager.ts`；应用直调（desktop search handler、mobile search.service）；api-service 调用方 run-agent-turn:370/:396 是服务→管理器合法下行。本阶段零改动，仅验收确认。

### 依赖方向与成环检查（第四轮修订）

沉没产生的管理器互引共 **3 条**，全部单向无环：

| 边 | 来源 | 处置 |
|---|---|---|
| manager:skills → manager:vfs | skills 的 VfsService 注入依赖 + VfsTreeCopy/ParentDirs（:20/:21） | R3 账本 :67 已预登记（阶段一） |
| manager:chat → manager:agent | session.service.ts:89 `AgentRunShared.resolveWorkspaceForNewSession(...)`（建会话时复制 workspace 指针） | **新登记**（T6 落账带 why）：会话创建对 agent 域 workspace 指针的一次性编排；manager:agent 无回边指 chat，单向 |
| manager:chat → manager:template | session.service.ts:118 `SessionWorkspaceInit.initialize(tx, ...)`（:25 import，manager/template） | **新登记**（T6 落账带 why）：新会话 workspace 初始化编排；manager:template 仅回指 manager:vfs（:61），单向 |

其余：message.service/session.service 的实现依赖 SessionCopyMachine/SessionTreeDeletion（同域 manager/chat 内，随迁同函数域）与 bootstrap 工厂（横向支撑，守卫不扫，不计层）；manager/workplace 依赖同域引擎；manager/persistent-preferences 依赖 model 层 KkvService；manager/vfs 依赖自身目录组件；**RevisionAwareVfsService 下沉后**（依赖仅 component/repo/model，已核实无 api/service import）skills 的 :520/:630 改引 manager/vfs 同函数落点，R4 违规消除。**无任何环**（skills→vfs、chat→agent、chat→template 全部单向；agent/template/vfs 无回边指 chat/skills）。

## §3 装配链与出口面

- **装配链**（全部归收口者 T6）：`bootstrap/chat/chat-service-factory.ts`（message/session 门面改包管理器实例；agent-runner 的 messages 依赖改注入 manager——run-compaction 需要管理器独有方法）；`bootstrap/skills/create-skills-service.ts`、`bootstrap/workplace/create-workplace-service.ts`、`bootstrap/persistent-preferences/create-persistent-preferences.ts`（返回门面，内部构造管理器）；`bootstrap/novel-master-bootstrap.ts:465`、`bootstrap/skills/seed-builtin-skills.ts:190/:205`（业务直调改走管理器）；vfs 实例装配点（DefaultVfsService 构造处）改构造 manager/vfs。
- **出口面**：7 个服务的 port 接口位置全部不动（chat/skills/persistent-preferences 的 port 在 api/service；VfsService/WorkplaceService 接口在 model 层）；api 桶导出的符号不变；**port 接口按「仅应用在调」收缩**（MessageService 删 6 方法、SessionService 删 createSubSession；VfsService/WorkplaceService/SkillService/PersistentPreferences 的接口方法集不变——它们的方法都有应用调用方，仅实现搬家）；package.json exports 零改动；快照零 diff（类型符号不动）。
- **类型搬迁**：`UserVfsTurnOp`/`UserVfsTurnToolSpec`/`UserVfsTurnExecuteResult` 从 chat port 迁 `internal/domain/model/chat/user-vfs-turn-op.ts`（model 层），chat port `export type` 转出保持 api 面不变——消除 vfs 域对 chat 域的类型引用。

## §4 并行片划分（片与片不共用文件；装配链与守卫归收口者）

共用文件归属原则同阶段一：谁拥有文件谁修全部改动；同一波合并。

### T1 chat 域（MessageService + SessionService 沉没 + 门面收缩 + compaction 重接）
文件：`api/service/chat/port.ts`（接口收缩 + UserVfsTurnOp 三类型迁出转出）、`internal/domain/model/chat/user-vfs-turn-op.ts`（新）、`api/service/chat/impl/message.service.ts`（门面化：保留 10 方法转调）、`api/service/chat/impl/session.service.ts`（门面化：删 createSubSession 其余转调）、`internal/domain/manager/chat/message.manager.ts`（新，全方法）、`internal/domain/manager/chat/session.manager.ts`（新，全方法）、`api/service/compaction-conditions/impl/run-compaction.service.ts`（改引 manager/chat）。
测试：`test/chat/*`（chat.services.test 等跟到管理器：truncateAfter :9 处、createSubSession :32 处、listMessageHeadersBySession 等；门面方法断言不动）。

### T2 skills 域（SkillService 沉没，门面全保留）
文件：`api/service/skills/impl/skills.service.ts`（门面化：9 方法转调）、`internal/domain/skills` 不存在——新目录 `internal/domain/manager/skills/skills.manager.ts`（新，全实现含 VfsService 依赖注入）。
测试：`test/skills/*` 跟到管理器。

### T3 vfs 域（DefaultVfsService 沉没，门面收缩到 8 应用方法 + 类型引用改model + FilteringVfsService 下沉）
文件：`api/service/vfs/impl/vfs.service.ts`（门面化：list/relativePath/mkdir/read/write/delete/renamePath/renamePrefix 转调）、`internal/domain/manager/vfs/vfs.manager.ts`（新，全 14 方法）、`api/service/vfs/impl/filtering-vfs.service.ts`（搬）、`internal/domain/manager/vfs/filtering-vfs.manager.ts`（新）、**`api/service/vfs/impl/revision-aware-vfs.service.ts`（搬，缺口 C：其依赖仅 component/repo/model 已核实无 api/service import，api/vfs.ts 转出来源改 manager 路径、api 面与 apps 零变化）**、`internal/domain/manager/vfs/revision-aware.manager.ts`（新）、`api/service/vfs/impl/build-user-vfs-turn-op.service.ts`（类型改引 model）。
测试：`test/vfs/*` 跟到管理器（replace/glob/grep/resetHeadToVersion/hardDelete/findContentSize 的专属用例改打 manager）；filtering 用例（在 test/service/agent 之外的 test/vfs）跟到新落点。

### T4 workplace + persistent-preferences（两域沉没 + overflow-sink 收窄）
文件：`api/service/workplace/impl/workplace.service.ts`（门面化：9 应用方法转调；listDirRules/renderFileTree 不进门面）、`internal/domain/manager/workplace/workplace.manager.ts`（新，全方法）、`api/service/persistent-preferences/impl/persistent-preferences.service.ts`（门面化：全 10 方法转调）、`internal/domain/manager/persistent-preferences/persistent-preferences.manager.ts`（新）、`internal/domain/repo/tool/overflow-sink.ts`（workplace dep 收窄为文件内本地结构化类型，仅 listDirRules/setDirRule 两成员）。
测试：`test/workplace/*`、`test/persistent-preferences/*` 跟到管理器。

### T5 保留服务重接（agent 两文件 + prompt 一文件）
文件：`api/service/agent/impl/run-agent-turn.service.ts`（createSubSession/messages 系列/skills/prefs 改引 manager/chat、manager/skills、manager/persistent-preferences；FilteringVfsService 改引 manager/vfs 新落点；vfs 其余引用改 manager/vfs；另删两个死 deps 字段 `projects`（:126，必选未用）与 `userVfsTurn`（:135，:134 注释自证不再使用、:1040/:1481 构造点不传），:64/:71 的 chat port import 随删——缺口 A，行为零变化）、`api/service/agent/impl/resolve-agent-for-project.service.ts`（sessions 改经 manager 类型；未使用的 projects deps 字段与 :15 import 删除——实测无调用点，行为零变化）、`api/service/prompt/impl/resolve-preview-thinking-context.service.ts`（prefs 改引 manager）。
测试：`test/service/agent/*` 的 run-agent-turn/resolve-agent 用例 deps 类型跟随；`test/prompt/*` 同。

### T6 收口者（装配链 + 守卫 + 出口 + 验收，不与 T1–T5 共用文件）
文件：`internal/bootstrap/chat/chat-service-factory.ts`、`internal/bootstrap/skills/create-skills-service.ts`、`internal/bootstrap/workplace/create-workplace-service.ts`、`internal/bootstrap/persistent-preferences/create-persistent-preferences.ts`、`internal/bootstrap/novel-master-bootstrap.ts`（:465 改走管理器）、`internal/bootstrap/skills/seed-builtin-skills.ts`（:190/:205 改走管理器）、vfs 实例装配点（DefaultVfsService 构造处 全部改构造 manager/vfs，grep 定位）、`test/architecture/service-layer-boundary.test.ts`（api/service 域间零互引 + internal 禁引 api/service|api/factory 断言按目标态转正）。
动作：R3_CROSS_MANAGER_ALLOWED 落账两条（缺口 B，T1 新边）：`manager:chat -> manager:agent`（建会话时经 AgentRunShared 复制 workspace 指针，:89）、`manager:chat -> manager:template`（SessionWorkspaceInit.initialize 新会话 workspace 初始化，:118）——均单向无回边，不与既有 manager:agent→manager:persistent-state、manager:template→manager:vfs 构成环；门面=管理器实例的包装装配；出口复核（test/package-exports/* 快照零 diff、check-public-ownership）；knip 复核；验收（core build + 全量测试、desktop 两个 tsc、mobile tsc；「api/service 域间零互引」「internal 零引 api/service|api/factory」grep+守卫双验；搬家文件字节比对，门面转调行除外）。

## §5 完成态核对清单（T6 验收口径）

1. `grep -rn "@/api/service/" packages/core/src/api/service --include="*.ts"` 跨域命中 = 0（同域与 model 转出除外）。
2. `grep -rn "@/api/service/\|@/api/factory" packages/core/src/internal --include="*.ts"` 命中 = 0（bootstrap 装配除外，逐条核对为工厂/类型装配非业务调用）。
3. 七个服务的门面文件里除「转调管理器」外无任何方法体逻辑。
4. 搬家文件剥 import/export 行后与原实现字节一致（门面转调行除外）。
5. 全量测试绿；快照零 diff；apps 零改动。

## §6 审查修订记录（2026-12-08 第四轮）

| 项 | 内容 |
|---|---|
| 缺口 A | run-agent-turn 两个死 deps 字段（:126 `projects` 必选未用、:135 `userVfsTurn` 未用且 :134 注释自证）漏处置，T5 重接后 §5.1 跨域清零验收必红——已并入 T5：删两字段两 import，构造点 :1040/:1481 本就不传，行为零变化；apps runtime 自有 projects 字段不受影响 |
| 缺口 B | session.service 下沉产生两条未登记跨管理器边：:89 AgentRunShared（manager/agent）、:118 SessionWorkspaceInit（manager/template）——§2.6 由「仅一条新边」更正为三条，chat→agent 与 chat→template 由 T6 在 R3 落账带 why；成环复验两新边单向无回边，「无环」结论维持 |
| 缺口 C | skills.service :520/:630 方法体内联构造 RevisionAwareVfsService（阶段一后留在 api/service/vfs）——下沉即 manager→service R4 硬违规；处置：RevisionAwareVfsService 一并下沉 manager/vfs（依赖仅 component/repo/model 已核实；api/vfs.ts 转出来源改 manager 路径，api 面与 apps 零变化），归 T3 |
| 小错 D | MessageService 门面保留数 9→10（port 现状 16 方法含 truncateAfter:124，删 6 留 10） |
| 小错 E | §2 表补两个管理器结构化调用方：listBySessionTail 另有 message-floor-compensation.manager:70、effectiveSkills 另有 attachment-hydrator.manager:251（均本地结构化依赖、TS 盲区，注入换实例后零改动；§0.2 盲区计数 3→5） |
| 未跑项 | core build/全量测试属 T6 执行期验收未跑；§0 编译器 API 盘点未复跑（以生产树 grep 关键方法反验替代，本机已跑） |
