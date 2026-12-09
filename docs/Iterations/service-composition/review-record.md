# service-composition 方案审查记录

- 第 1 轮审查意见的处理记录。工作区 `D:/worktree/di`（分支 `refactor/2.0-di`），2026-12-09。
- 对象：`spec.md` v1 → v2。审查意见共 7 条阻断 + 39 条其余 + 审查员标注的负责人问题 14 条；本文件逐条记录「原文（摘）→ 处理 → 改在方案哪一节」。原 v1 审查记录文件在本工作区不存在（`ls docs/Iterations/service-composition/` 仅三份 inventory + spec，实查），本文件即首份记录。
- 证据口径：处理意见时新做的复核均在本会话实跑（文件逐行 sed 读、grep 实测），下文标注「实读/实测」；沿用审查意见给出的证据处标「审查员举证，本会话抽核」。

---

## 一、阻断项（7 条，全部成立并整改）

### B1 §3.2 行表缺 dbBackup 行（storage/cloudSync pick('dbBackup') 编译不过）
- **原文**：行表 39 服务行无 dbBackup，storage/cloudSync 两行与 §5.1 两处都引用它；实况 db-backup.service.ts:56,88,100,187,196,242,277-278 共 7 处 `Repositories.get()`。
- **处理**：成立，采纳。实读 `storage/port/db-backup.port.ts:11-14`（`DbBackupServiceDeps = {conn, abortRegistry}`）与 db-backup.service.ts（7 处 Repositories.get()：fileIo 5 + documentIo 2），新增 dbBackup 行 `get => createDbBackupService(get.pick('conn','abortRegistry','fileIoRepo','documentIoRepo'))`；storage 行 deps 补 `fileIoRepo`/`documentIoRepo`（供 storage.service.ts:33 的 blobFs().stat 与 LogExport 下传）；行表计数改 41 服务行 + 8 仓储行 = 49 行、ServiceSet 84 名字。§3.2 行表纪律加「W0 落定后跑 tsc --noEmit 自校验」。
- **改在**：§3.2（dbBackup 行 + storage 行 + 计数 + 行表纪律）、§5.1 storage 行、§12 W1、§15.2。

### B2 agentRun 行调用点写错 + manager 接芯无着落
- **原文**：唯一生产消费方是 session-stream-unit-manager.service.ts:280（默认 runAgentTurn 强转），不是「useChatTabController 等」；agent-run 单例退役后 manager 的 import 编译不过，供件方式无人负责。
- **处理**：成立，采纳。本会话 grep 实测 `AgentRunService` 在生产代码仅命中 session-stream-unit-manager.service.ts:110（import）与 :280（`const defaultTurn = AgentRunService.run as RunAgentTurnFn`）。方案选定接芯方式：**install 先于 manager 构造**（§4.2 步骤 3-5：install(rt) → `Services.get('agentRun').run` → 构造 manager 注入 `runAgentTurn`（port:330 可选改必填）→ `Services.register('sessionStreamUnitManager', manager)` 补登），`RunAgentTurnFn`（port:214-220）首参 runtime 删除，impl :110/:280 删除 + 调用点实参瘦身。install 参数相应改收 `MobileRuntimeCore`（runtime.port.ts:126-129 现成类型）+ register 补登 manager。该接法是方案内唯一自洽解（不接芯必编译断），已落方案；如负责人倾向懒取函数注入（manager 构造保持 install 前）为局部改动，关联 §16.4 时序裁决一并确认。
- **改在**：§3.2 agentRun 行（调用点更正 + 接芯注）、§4.2（步骤 3-5 + manager 接芯三件套）、§5.2 SessionStreamUnitManager/agentRun 两行、§9.1 规则十三豁免清单、§12 W0/W3、§13 C1/C3、§15.1、§16.4/§16.10、§17.3。

### B3 chatSessionsApi 行 pick('sessions') 不够（loadAgentMeta 链需全量 runtime 面）
- **原文**：sessions-api.service.ts:18 经 ChatAgentMeta.load(runtime,…) 需 sessions+state+agentRegistry+providers+providerModels；方案没给这条链着落。
- **处理**：成立，采纳。实读 chat-agent-meta.ts:56（`load(runtime: MobileNovelMasterRuntime, …)`）、:61（runtime.sessions.getSessionAgentConfig）、:66（`agentRulesService.resolveForProject(runtime, …)`，core 切片 = agent-run-shared.manager.ts:19-29 的 state+agentRegistry+sessions）、:93（`ModelDisplayLabel.resolve({providers, providerModels})`）。修法按选项 A：ChatAgentMeta.load 签名窄化为收 `{sessions, agentRegistry, state, providers, providerModels}` 依赖对象（logic 层签名改动、core resolveForProject 不动），chatSessionsApi 行 pick 补 `state/agentRegistry/coreProviders/providerModels`，服务把懒 deps 结构化直传。方向确认列 §16.14（若负责人倾向 B——meta 装配下移进服务——再改）。
- **改在**：§3.2 chatSessionsApi 行、§5.2 SessionsApi 行、§16.14。

### B4 agentRun 行调用点清单写错（与 B2 同点重复）
- **原文**：mobile 生产代码里 `AgentRunService.run` 唯一消费方是 session-stream-unit-manager.service.ts:280 强转默认实现；RunAgentTurnFn（port:214）首参是 runtime，签名必编译失败，而该文件被声明为不进整改面。
- **处理**：成立，与 B2 合并处理（同一事实）。§17.3 的「manager 不进本次依赖面整改」声明撤回，整改面收窄为「接芯三件套 + :112 notifications 直引保留」两处，事件路由主体不动。
- **改在**：同 B2；§17.3 重写。

### B5 SessionStreamUnitManager 构造收 runtime 与决定 2 字面冲突，未列裁决且与 §15.1 矛盾
- **原文**：port:328-331 `runtime: SessionStreamManagerRuntime` 与 `runAgentTurn?` 都是构造参数，决定 2 字面禁管理器构造收 runtime；方案保留不动却没豁免，§15.1 验收口径直接矛盾。
- **处理**：成立（矛盾部分成立，处置待裁决）。方案 v2 把它列为 §16.10 正式裁决项：A. 豁免保留（manager 是组装根创建的运行时对象，构造点唯一、构造后不外传 runtime——建议）；B. 本迭代改 deps 注入。§15.1 验收口径改为按裁决结果执行（A 则「除 SessionStreamUnitManager 外无 runtime 形参」）。规则十三的豁免清单同步引用该裁决。**标注：待裁决**。
- **改在**：§4.2 步骤 4 注、§9.1 规则十三、§15.1、§16.10。

### B6 agentRun 行改造与「manager 不进整改」自相矛盾 + install/manager 时序
- **原文**：:110 直引在单例退役后编译即断；§4.2 装配顺序里 manager 构造（第 3 步）在 install（第 4 步）之前，经行取 agentRun 有先有后的问题，方案未交代。
- **处理**：成立，与 B2/B4 合并处理。时序重排见 B2（install → get('agentRun') → 构造 manager → register 补登），install 改收 MobileRuntimeCore 是时序重排的类型前提。
- **改在**：同 B2（§3.3 install/register 签名、§4.2）。

### B7 规则十二与决定 4 冲突：跨域依赖类型的合法来处没约定
- **原文**：跨域 XxxDeps 成员类型的来处没有约定（files 需 UserVfsTurnManager 类型 @ vfs/port:41）；现存 skills/port→files/port 跨域 type 引（skills.port.ts:18）不在任何改造清单。
- **处理**：成立，采纳选项 A。实读 skills.port.ts:18 确认。约定：**各域端口类型由根枢纽 `service-set.port.ts` re-export，XxxDeps 引跨域类型一律走根枢纽**（该文件本就 import 全部域 port 声明 ServiceRows，re-export 段零成本；且守卫 :1026 注释「注册表之外的类型入口只有 service-set.port」是现存口径的延续）；规则十二维持全禁，仅对「引根枢纽的类型」放行；skills.port.ts:18 改经根枢纽列进 W4。
- **改在**：§2.1（跨域类型来处约定）、§3.3（根枢纽 re-export 段代码）、§9.1 规则十二③、§12 W4、§14.1 口径。

---

## 二、其余意见（39 条；成立改方案 34 条，另有 5 条为同一事实的重复/子集，合并处理）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| R1 | §3.2 缺 dbBackup 行（=B1） | 同 B1 | 同 B1 |
| R2 | ServiceAccessor 只有 pick，skills/uiPref 行 `get('x')` 按方案签名编译不过；「构造期取值仅 skills 一处」与 uiPref 行矛盾；getEntry 无创建中检测；vfs.bind 实为无操作（箭头闭包不引 this） | 成立，采纳。accessor 补 `get<K>` 成员；getEntry 加 `creating` Set 防构造期互读/自读（AssertionError）；口径改为「行体内 get 现取条目允许（组装侧专用：skills/uiPref 每代一实例绑定、agentRun 接芯）；impl 工厂体内读 deps（含解构）禁止」——skills/uiPref 两行自洽。bind 等价性确认写入 skills 行注（create-mobile-runtime.ts:185） | §3.3、§4.1、§2.3、§3.2 skills/uiPref 行 |
| R3 | 规则十没交代 8 个 UI/hooks 文件的 service-set.port 类型 import 去向；UiPrefStore 新家（repository port）hooks 连 type 都不许引 | 成立，采纳。grep 实测 8 文件（AgentPickerModal:21、CloudSyncProgressPanel:7、UpdateCheckResultModal:13、CloudSyncConfigScreen:10、CloudSyncProgressScreen:22、useAgentEditorFormState:22、useChatTabScope:34、useAutoUpdateCheck:13）。约定：根枢纽 `service-set.port` 继续作为页面/hooks 的类型入口（守卫 :1026 现存口径的延续），re-export 段承载；UiPrefStore re-export 保留（useChatTabScope.ts:34 现状即从此取）；规则十放行面 = 域出口 + 根枢纽 + registry 三通道 | §2.1、§3.3、§6.1、§9.1 规则十、§11 |
| R4 | AgentTurnService 工厂化没交代 createTurnService() 去留；desktop OrThrow 壳踩在被改造对象上（agent-run.service.ts:20 模块顶层无参构造）；core 测试 10+ 文件直调 | 成立，采纳。实读 agent-service-factory.ts:36-38、desktop agent-run.service.ts:20,43,49、agent-turn.port.ts:34、impl:436。配套面五件套：① port 文件重写（run 去 runtime、mapResolveError 拆独立无状态导出）；② createTurnService 改收 deps 返回闭包；③ desktop OrThrow 壳改直引拆出的 mapResolveError（壳本体保留）；④ runChildAgent(:282) 与 assemble helpers(:256,:263) 随工厂化变闭包；⑤ core 测试 10+ 件改 `createTurnService(假 deps)` 随 C7 适配 | §8.2 C 组配套五件套、§8.4 第 2/5 条、§13 C7 |
| R5 | chatPromptTokens pick 漏 'state'（:302）与同域 sessionPromptInput（:307/:90） | 成立，采纳。实读 chat-prompt-tokens.service.ts:302（runtime.state.getCurrentModelId）、:307（SessionPromptInputService.build）——静态对象退役后同域直引拿到的是工厂函数，必须走行 deps | §3.2 chatPromptTokens/promptUpgrade 行 |
| R6 | §1.3 漏第三个边界点：在途方法跨 install 的混代读取 | 成立，采纳（方向按审查员建议 A）。§1.3 新增第三边界点（受影响面含重建窗口期的在途发送/回滚链）；列 §16.5 待裁决 | §1.3.3、§16.5 |
| R7 | ServiceSet 平铺使界面经 get 直达仓储行与条目，规则四/五退役后无对应物 | 成立（设计缺口）。按审查员建议 A 落：规则十一③「UI 可 get 的名字清单双向断言」（服务行 + 显式白名单条目）；**标注待裁决**（§16.7，B 选项为接受平铺可达） | §9.1 规则十一③、§15.1、§16.7 |
| R8 | §2.4 现存例把 ChatTranscriptEngine 列错（它每方法读 uiPref） | 成立，采纳。例改 AnnotateDraftService/ProjectComposerStatusService（实读：annotate-draft.service.ts:16、project-composer-status.service.ts:14 包 core 单例）；判据改写为「方法体是否要读登记表条目」，并把 ChatTranscriptEngine（chat-transcript-engine.service.ts:47）写为反例 | §2.4 |
| R9 | §4.3 跨代存活清单漏 preciseUpgrade 槽族五件（:344,:367,:372,:378 区域,:387） | 成立，采纳。实读补全：promptUsage :40、sessionRefreshGen（:234-235 使用）、preciseUpgradeInflight :344、preciseUpgradeDelaySlot :367、preciseUpgradeDelayTimers :372、preciseUpgradeQueued | §4.3 |
| R10 | 没安排更新 nm-rn-style skill（:99-102 的目录树改造后过时） | 成立，采纳。列进 §12 W6 管家与 §14.7 文档同步、§13 C6 | §12 W6、§13 C6、§14.7 |
| R11 | 提示词组装族四行 pick 名单系统性不完整（promptPreview 缺 state/agentRegistry/sessionPromptInput :52,:55；sessionPromptInput 缺 state/agentRegistry :32） | 成立，采纳。实读 prompt-preview.service.ts:52（resolveForProject）、:55（build）；session-prompt-input.service.ts:32（resolveForProject）。三行 pick 补全 + 使用点行号回填；行表制作纪律加「impl 使用点 grep 回填」 | §3.2 chatPromptTokens/promptUpgrade/promptPreview/sessionPromptInput 行 + 行表纪律 |
| R12 | userVfsTurnManager 行缺 'vfs'（sessionSaveFile :66-71 的 VfsParts.readUserVfsSaveBaseline(vfs, path)） | 成立，采纳。实读 user-vfs-turn.service.ts:66-71。pick 补 'vfs'，方法内 deps.vfs() 现建 | §3.2 userVfsTurnManager 行 |
| R13 | chatSessions 行缺 'sessions'（SessionEvictContext.sessions 需 core SessionService 的草稿读写口，sessionRepo 替代不了） | 成立，采纳。实读 session-lifecycle.port.ts:13-17、session-lifecycle.service.ts:70、sessions.service.ts:39。pick 补 'sessions' | §3.2 chatSessions/sessionLifecycle 行 |
| R14 | repositories.ts 删除后三个直取文件无着落：yaml-document.manager.ts（4 处）、log-export.ts（2 处）、storage.service.ts:33 | 成立，采纳。实读三文件。修法：新增 yamlDocumentManager 行（工厂收 pick('documentIoRepo','fileIoRepo')，agents/smart-sort-rule 两服务 deps 补成员）；LogExport 改工厂 `createLogExport(deps)`（storage 行 deps 结构化下传，方法体懒读）；storage 行 deps 补 fileIoRepo。行表计数随之 41 服务行 | §3.2 yamlDocumentManager 行 + storage 行、§5.1 storage/agents/smartSortRule 行、§12 W1、§14.1 核销点 |
| R15 | §4.2 把「ui 创建 + syncAppVersionForRichRender」挪到 scope.load 前，改了失败路径行为（换版+scope 装载失败会提前消费富文本重挂纪元，syncAppVersion 是写盘动作 ui-pref.repository.ts:101-104） | 成立，采纳。恢复今天原序（install → scope.load → ui+sync），该调换并非设计必需 | §4.2 步骤 6-7 |
| R16 | cloud-sync 混代读取只论证了 kkv；conn/abortRegistry/secretStore 同样静默换新（cloud-sync-coordinator.ts:320 register 捕获构造期 deps） | 成立，采纳。并入 §1.3.3 混代读取边界点（点名 cloud-sync pull/push 与 db-backup 导入），§4.3 尾注补「kkv 之外的 conn/abortRegistry/secretStore 同样换新」；两选项列 §16.5 | §1.3.3、§4.3、§16.5 |
| R17 | 规则十正则要求字面 `lib/` 段，lib/hooks 等层发出的相对形态（无 lib 段）漏拦 | 成立，采纳。正则改双形态 `/(?:@\/lib\/service\/|(?:\.\.\/)+service\/)[a-z-]+\/(?:impl|port)\//`，反例加相对形态样本 | §9.1 规则十 |
| R18 | 决定 6「只许域出口」与规则十拦截面不闭合：UI/logic 直引 port 的现存形态全放行，service-set re-export 类型去向没交代 | 成立，采纳。规则十拦 impl **与 port** 深引；迁移清单实测 9 处 port 深引（ChatConversationPanel:35、ChatTabProvider:34,:50、WorkspacePanel:8、WorkspaceVfsBrowser:12、ChatStreamMetricsBarLive:23、SubagentSessionScreen:47、transcript-stream-projection:14-15、session-stream-webview-adapter:20、SessionDetailScreen:24）改域出口；service-set 8 文件放行（同 R3） | §9.1 规则十 + 迁移清单 |
| R19 | 构造期取值清除清单不全（appearance.service.ts:27、agents.service.ts:22、usage-stats.service.ts:11 同型未列） | 成立，采纳。实读三处。§4.1 清单补全为五处（+chat-config :15、updates :23）；§2.3 写明解构 getter 会在创建期读死；§5.1 三行目标形态补「构造期解构删除」 | §2.3、§4.1、§5.1 三行 |
| R20 | ALLOWED_RN_API_FILES 现状描述错误：实际 8 键（:74-83，lib/utils 3、lib/manager 1、lib/infra 1、lib/service 3），非「3 键全在 lib/service」 | 成立（v1 取证错误，实读 placement-rules.test.ts:74-83 全表订正）。「不改」结论碰巧仍成立（lib/service 3 键文件不搬家），三处表述全部订正 | §6、§9.2、§11 |
| R21 | §14.1 域间互引基线「6 条别名 + 1 条相对」口径不齐：storage.service.ts:23 是同域、storage.port.ts:11 是 port→impl type，真跨域是 4 别名 + 1 相对 | 成立，采纳。基线改精确口径：跨域 impl 值引 4 别名（files→vfs、chat→agents、vfs→projects×2）+ 1 相对（cloud-sync→storage）+ port→impl type 1（storage.port.ts:11）+ 跨域 port type 1（skills.port.ts:18）+ 同域合法 1（storage.service.ts:23 保留） | §14.1 |
| R22 | ServiceAccessor 只声明 pick，skills 行体 `get('coreSkills')` 编译不过 | 同 R2（同一事实的重复） | 同 R2 |
| R23 | notifications 行调用点清单与 sessionLifecycle pick 矛盾（session-lifecycle:71、session-stream-unit-manager:112 直引 manager 单例无 runtime 依赖，不改也合法） | 成立（需选定）。方案选定 A：保留 `@/lib/manager` 直引（模块单例、现状合法、避免 deps 蔓延），notifications 行调用点删两条只留 novel-master-context:257；**标注待裁决**（§16.9） | §5.1 notifications 行、§16.9 |
| R24 | B 组 1-2 照字面执行会做错：messages 在 runner deps 可选（:172）、子代理装配不注入（run-agent-turn:1477 includeCompactionOrchestrator:false）、构造期建 ops 会把 undefined 收进闭包或把 :561 的 run 期 assert 提前 | 成立，采纳。实读 agent-runner.manager.ts:172、:561、run-agent-turn.service.ts:1477。B1-2 改「ops 条件建：messages 在场才建 ops 存字段；run 期 assert 保留原位与原文案」——行为不变 | §8.2 B1-2 |
| R25 | B-5 resume 单飞槽归属（session-copy-machine.manager.ts:38 模块级）：收进实例闭包会让跨代单飞语义变化 | 成立，采纳建议 A。实读 session-copy-machine.manager.ts:38 与 desktop-runtime-singleton.ts:193-195（fire-and-forget 续做）。B-5 写明「模块槽保留、ops 闭包引用它」；**标注待裁决**（§16.12） | §8.2 B-5、§16.12 |
| R26 | AgentTurnService 配套面没列全（port 重写、createTurnService 去留、OrThrow 壳、runChildAgent/assemble helpers、出口位置） | 成立，与 R4 合并（同一主题的完整清单）；出口位置定为 api/factory/agent（AgentServiceFactory.createTurnService 改签名） | §8.2 C 组五件套 |
| R27 | createBundle 调用点漏 desktop-runtime-singleton.ts:193（启动续做复制） | 成立，采纳。实读 desktop-runtime-singleton.ts:193、create-mobile-runtime.ts:128。调用点列全 3 处生产 + 测试；§8.4 补第 4 条 | §8.1、§8.4 |
| R28 | B 组账目与底账对不上：底账 B#7（message-checkpoint.manager.ts:43 的 `{conn}` 单字段转手）从 B 表消失、底账 C#7（backfill-runner.manager.ts:44）被误拉进 B 表 | 成立，采纳。实读 message-checkpoint.manager.ts:43。B 表 6-7 行补 B#7、标注 C#7 随 ops 收敛，账目与底账 66 组对齐 | §8.2 B 表 6-7 行 |
| R29 | §4.2 步骤 5/6 顺序（=R15 的 low 版） | 同 R15 | 同 R15 |
| R30 | §7 保留触点清单少列 StreamTokenEstimator（logic 层签名收 runtime 切片，app-entry.ts:81 闭包传 rt） | 成立，采纳。实读 stream-token-estimator.ts:86,118,161、app-entry.ts:81。补为保留触点第 4 处；**标注待裁决**（§16.11，建议维持） | §7、§16.11 |
| R31 | runtime.port.ts:117-120 注释滞后（装配点实为 app-entry.ts:74-83） | 成立，采纳。实读确认。列进 W0 任务与 §14.7 | §12 W0、§14.7 |
| R32 | 规则十三：决定 2 的「方法参数无运行时/依赖对象」无常设守卫；设置页块退役后 RUNTIME_TOKEN 断言（:1023,:1046）归零 | 成立（设计缺口），按建议 A 落：新增规则十三（lib/service、lib/repository、lib/hooks 出现 MobileNovelMasterRuntime 标识符即红，豁免清单 = §16 裁决保留项；RUNTIME_TOKEN 成员访问断言以全量面 + 豁免清单接回）；**标注待裁决**（§16.8，B 选项为一次性核销 + review） | §9.1 规则十三、§9.2 设置页块行、§16.8 |
| R33 | T-U1 的 IMPL_IMPORT_PATH 扩展正则丢相对形态（原守卫 :557 两形态都查）；与规则十二职责切分没写清（service→仓储 impl 落空隙或同域误报） | 成立，采纳。§9.2 T-U1 行写明：repository 分支路径段改 `<功能>/impl` 且保留相对形态；T-U1 不扫 lib/service 自身（避免同域误报 storage.service.ts:23），service→仓储 impl 的拦截归规则十二② | §9.2 T-U1 行、§9.1 规则十二 |
| R34 | 9 个测试文件 jest.mock 直引 lib/repository/impl 路径 + 守卫「有牙」:599 断言钉住 vfs.repository.ts——§11 漏盘 | 成立，采纳。抽查 4 个测试文件 + 实读 :599。§11 加一行（9 个 mock 文件，C5 批适配）、§9.2 有牙行（:599 改新路径）、§10.3/§12 W5 | §9.2、§10.3、§11、§12 W5 |
| R35 | 规则十一①对 bootstrap/ 的永久豁免与 §14.1「RuntimeHolder 0」矛盾 | 成立，采纳。规则十一①改全仓（含 bootstrap）禁，C2 批（删兼容壳后）启用 | §9.1 规则十一①、§13 C2 |
| R36 | fakeServices 文档承诺 AssertionError 但示例返回 undefined | 成立，采纳。示例改缺名显式 throw | §10.1 |
| R37 | 规则十二基线数与实查不符（真跨域 4 别名 + 1 相对；另有 runtime-holder 5 条引与 1 条跨域 port type 未归类） | 成立，采纳。同 R21 的精确口径，补 runtime-holder 引（13 文件）随退役清零归规则十一① | §14.1 |
| R38 | §9.2 T-U0 行说「lib/service 根清单更新」但守卫里不存在该清单（只有 chat/impl :635-638、vfs/impl :752-753 子目录清单） | 成立，采纳。grep 实读守卫确认无根清单。改「GONE_PATHS 新增五件（services/service-factory/runtime-holder/repositories/repository-factory）+ 子目录清单不动 + lib/repository 片区清单按需新建」 | §9.2 T-U0 行、§6 守卫同步段 |
| R39 | 规则十正则三处机械漏洞（相对形态、无尾斜杠 impl、port 深引不禁） | 成立，与 R17/R18 合并处理（同一正则的三处缺陷） | §9.1 规则十 |

---

## 三、审查员标注的负责人问题（14 条）与方案的对应

| # | 问题 | 方案落点 |
|---|---|---|
| 1 | 在途方法混代读取 | §1.3.3 + §16.5（待裁决，建议 A） |
| 2 | UI 经 get 直达仓储/条目要不要设防 | §9.1 规则十一③ + §16.7（待裁决，建议 A 名单式） |
| 3 | agentRun 默认供件方式 | §4.2 已选定「install 后构造 manager + runAgentTurn 必填注入 `Services.get('agentRun').run`」（三选项中的 A + 时序调整）；与 §16.4 时序裁决一并确认；如倾向懒取函数注入为局部改动 |
| 4 | ChatAgentMeta.load 收口方向 | §5.2 已按 A（窄化签名）落；§16.14 列 B 选项确认 |
| 5 | §4.2 步骤 5/6 顺序 | 已恢复今天原序（R15/R29 采纳，无需裁决） |
| 6 | 跨代在途流的 conn/abortRegistry 口径 | §1.3.3 + §4.3 尾注 + §16.5（与问题 1 同项） |
| 7 | notifications 两个内部消费点 | §5.1 已选 A（保留直引）；§16.9 待裁决 |
| 8 | review-record.md 不存在 | 本文件即首轮审查记录（原 v1 无此文件，ls 实查） |
| 9 | SessionStreamUnitManager params.runtime 处置 | §16.10（待裁决，建议 A 豁免；§15.1 验收口径联动） |
| 10 | B-5 resumeSlot 归属 | §8.2 已选 A（保留模块槽）；§16.12 待裁决 |
| 11 | 桌面范围确认 + 联动面 | §16.1（联动面已补 desktop-runtime-singleton.ts:193，共六项 §8.4） |
| 12 | 决定 2 签名守卫要不要立 | §9.1 规则十三已写好（待启用）+ §16.8 待裁决，建议 A |
| 13 | 规则十要不要管 port 深引 + 修相对盲区 | 已采纳收紧（决定 6 字面），无需裁决：规则十拦 impl+port、双形态正则、迁移清单 9 处 |
| 14 | session-stream-unit-manager 怎么接 agentRun 行 | 同问题 3（§4.2 选定 A + 时序调整） |

---

## 四、处理意见时新做的复核（本会话实跑清单）

- 逐文件读行：storage/port/db-backup.port.ts（全文）、db-backup.service.ts（grep Repositories.get 7 处）、storage.service.ts:30-36、log-export.ts（grep 2 处）、session-stream-unit-manager.service.ts:105-115/275-285/295-302、session-stream-unit-manager.port.ts:205-220/325-335、chat-agent-meta.ts（grep runtime. 与 resolveForProject）、chat-prompt-tokens.service.ts:300-310 与模块槽 grep、prompt-preview.service.ts:50-58、session-prompt-input.service.ts:30-34、user-vfs-turn.service.ts:60-75、session-lifecycle.port.ts:10-20、session-lifecycle.service.ts:68-72、sessions.service.ts:36-42、appearance/agents/usage-stats 三 impl 构造期行、agent-runner.manager.ts:168-173/559-566、run-agent-turn.service.ts（grep includeCompactionOrchestrator）、session-copy-machine.manager.ts:36-40、agent-service-factory.ts:33-40、agent-turn.port.ts 与 impl 的 mapResolveError grep、desktop services/agent-run.service.ts:18-22/40-54、desktop-runtime-singleton.ts:190-195、message-checkpoint.manager.ts:40-45、skills.port.ts:16-20、stream-token-estimator.ts（grep 签名）、yaml-document.manager.ts（grep 4 处）、create-mobile-runtime.ts:125-130、placement-rules.test.ts:74-83（全表）、chat-sessions-static-guard.test.ts:595-601/1020-1030/1120-1122/403。
- grep 实测：`AgentRunService` 生产消费点（唯一 session-stream-unit-manager.service.ts:110,:280）；`runtime.skills()` 等 5 个改名条目在 lib/service/bootstrap 之外的消费点（零命中）；UI/hooks/logic 对 `@/lib/service/<域>/port/` 的深引（9 处）；`from '@/lib/service/service-set.port'` 的 UI/hooks 消费（8 文件）。
- 未实跑：typecheck/test/build（与 v1 相同，只读修订；C1 批首跑即验证点）。

---

# 第二轮审查意见的处理记录（spec v2 → v3）

- 第 2 轮审查共 7 条阻断 + 22 条其余 + 审查员标注的负责人问题 9 条。处理原则不变：成立的改方案、不成立/重复的写明理由；只有负责人能定的进 §16 并标注「待裁决」或「方案已选定，待确认」。
- 证据口径：本会话对阻断项与关键其余意见逐点复核（hooks 消费点逐行 sed、impl 死依赖 grep、行号实读），下文标注「实读/实测」。

## 一、阻断项（7 条，全部成立并整改）

### B1 规则十二②按字面会把 registry.ts 自己判红
- **原文**：②「lib/service/** 引 lib/repository/…/impl/ → 红」没有给 registry.ts 豁免——8 个仓储行的行体必须 import 仓储 impl，registry.ts 住在 lib/service 下。
- **处理**：成立，采纳。规则十二②显式豁免 registry.ts——登记表行是仓储 impl 值的唯一合法 import 方，继承 nm-rn-style §6:141「只有 RepositoryFactory 与 Repositories 可以 import 值」的口径（registry.ts 是继任者）；反例加「registry.ts 引仓储 impl 必须绿」。
- **改在**：§9.1 规则十二②。

### B2 manager 接芯的批次归属三处矛盾（C1 宣称接芯完成，agentRun 行/三件套在 W3/C3）
- **原文**：C1「manager 接芯在本批完成」与 W3/C3 拥有 agentRun 行+三件套矛盾；C1 时 get('agentRun') 会抛 AssertionError。
- **处理**：成立，采纳审查员负责人问题 1 的选项 (a)（与问题 4 推荐配套）：**manager 接芯整段挪到 C3**——C1 只落 install/register 时序，app-entry 不改构造参数、impl :280 旧默认强转继续工作（行为不变）；C3 落三件套 + app-entry 注入 `Services.get('agentRun').run` + agentRun 过渡行。§4.2 步骤 4 加 C1-C2 过渡注；§12 W0/W3、§13 C1/C3 四处改齐。**方案已选定 (a)，待确认**（若负责人选 (b) W3 范围前移）。
- **改在**：§3.3 中间态小节、§4.2 步骤 4 注、§12 W0/W3、§13 C1/C3、§16（接芯归属并入 §16.4/记录）。

### B3 §7 只核销 37 个 get() 调用点，hook 的条目成员消费大面积没着落
- **原文**：useChatTabScope:208,235,270（abortRegistry 冻结判据）、:425（ChatAgentMetaService.load 绕行）、:432（state）、:445（ModelDisplayLabel）、:513,:525（projects.list/get）；useChatComposerController:60（import type MobileNovelMasterRuntime）、:78（hydrateComposerDraft 收整个 runtime）、:80,:329,:523（sessions）、:535（preferences）；useChatTabMessageActions:235（writeState…sessions）、:257,:258,:271（messageCheckpoint 分流）——七个条目直取点不在任何 deps/白名单。
- **处理**：成立，采纳。实读全部行号确认（useChatTabScope:208/:235/:270 的 abortRegistry.has、:432 state.getCurrentModelId、:445 ModelDisplayLabel、:513/:525 projects.list/get；composer:60/:78/:80/:329/:434/:523/:535；actions:235/:257/:258/:271）。新增 **§7.2 hook 条目消费着落表**：逐处给「现状 → 归属服务行 + 端口薄委托」——abortRegistry 三处 → chatPromptTokens.isAgentRunInFlight；:425 → chatSessionsApi.loadAgentMeta（现有端口成员）；:432/:445/:513/:525 → chatSessionsApi 行（deps 补 projects）薄委托；composer 的 sessions 族 → chatSessionsApi draft 三薄委托（hydrateComposerDraft/clearComposerDraft/writeComposerState，方案定 A 收窄签名）；:535 → chatConfig.preferences（现有成员）；messageCheckpoint 三查询 → messageRollback 行 deps 补 + 三薄委托。着落表标注「本表是核销清单；端口成员形状由 W2/W3 按使用点定」。useChatComposerController.ts:60 的 runtime-holder 类型 import 随收窄删除，归入 §7.2。
- **改在**：§7.2（新表）、§3.2 chatSessionsApi/messageRollback/chatPromptTokens 行、§5.2 SessionsApi/MessageRollback 行、§12 W2/W3、§14.2、§15.1、§16.14。

### B4 规则十迁移清单与扫描面不闭合 + ChatStreamMetricsBarLive:24 impl 值引矛盾
- **原文**：清单漏 12 行/12 文件的现存 port 深引；ChatStreamMetricsBarLive.tsx:24 `import {SessionStreamUnit} from '…/impl/session-stream-unit'` 落在规则十拦截面内而 §5.2 写「调用点改动：无」。
- **处理**：成立，采纳。与 B6 合并（同一清单的两次盘点）：迁移清单补全为 **22 条语句/19 文件**（本会话逐条 sed 复核：useChatComposerController:46、useChatTabMessageActions:25、useChatTabScope:18、useSessionActions:13、useSessionList:13、use-project-drawer:7、useVfsDirNavigation:15、useVfsEntryActions:16+22、useVfsTransfer:20、vfs-file-manager.ts:8、model-display-label.ts:5、SkillDetailScreen:23 全部确认）；SessionStreamUnit 的 isSettled 经 chat 域出口转出（§2.1 新增「零依赖纯函数值」例外），ChatStreamMetricsBarLive:24 改 `import {isSettled} from '@/lib/service/chat'`。
- **改在**：§2.1、§5.2 SessionStreamUnit 行、§9.1 规则十迁移清单、§12 W2/W3/W4。

### B5 agentTurn 行 pick 撞名映射静默丢技能/MCP（违反决定 10）
- **原文**：pick('coreSkills','coreMcp') 产出键名 coreSkills/coreMcp，赋给 core 端口（成员名 skills?/mcp? 可选，缺省 = 无技能/无 MCP）时可选成员缺失不报编译错、运行时静默降级；反向改 core 键名则把登记表命名泄漏进 core。
- **处理**：成立，采纳审查员修法。agentTurn 行体改**手工键映射**：`createAgentTurnService({...get.pick(<其余成员>), skills: get('coreSkills'), mcp: get('coreMcp')})`；§3.3 类型安全第 3 条的绝对化表述修正为「默认 pick 要求成员名=条目名；撞名条目经行体手工键映射解决（skills/agentTurn 两行先例），该形态编译器查不到、必须人工核对并进 §14 清单」；core 键名不改（明确不选，§16.9）。实读佐证：run-agent-turn.service.ts:148/:173（可选成员）、:339/:422（空安全分支）。
- **改在**：§3.2 agentTurn 行、§3.3 第 3 条、§8.4 第 1 条、§16.9。

### B6 规则十迁移清单「9 处实测」实为 22 条/19 文件，漏 11 文件 12 条，5 个文件无主
- **原文**：漏 SkillDetailScreen:23、useChatComposerController:46、useChatTabMessageActions:25、useChatTabScope:18、useSessionActions:13、useSessionList:13、use-project-drawer:7、useVfsDirNavigation:15、useVfsEntryActions:16+22、useVfsTransfer:20、vfs-file-manager.ts:8；useSessionActions/useSessionList/use-project-drawer/SkillDetailScreen/vfs-file-manager 五个文件在 §5 与 W2-W4 均不出现。
- **处理**：成立，采纳。与 B4 合并：清单补全 + 5 个无主文件按类型归属认领进 §12 工单（chat 类型 → W2/W3、vfs 类型 → W4、projects/model/logic → W2/W4）。
- **改在**：§9.1 规则十迁移清单、§12 W2/W3/W4。

### B7 W0 的守卫最小适配与 C1 全绿矛盾（断言先于目标文件消失）
- **原文**：GONE_PATHS 五件（薄壳 C1 还在必红）、:599 有牙新路径（C5 搬家前必红）、REGISTRY_CONSUMERS 改指（界面 C1 时仍 import 薄壳）、DEAD_PATH_TOKENS 在薄壳期命中 9 个 mock 测试文件。
- **处理**：成立，采纳。**守卫断言按「目标文件消失/搬家的批次」对表**：W0 的守卫侧改为零改动（薄壳存活期内旧断言全绿）；GONE_PATHS 三件 + DEAD_PATH_TOKENS + 全部 RuntimeHolder 测试装置清零 + 规则十一①启用 → C2；REGISTRY_CONSUMERS 断言切换到 registry 并重盘 + 规则十一②③启用 → C4；GONE_PATHS 两件 + :599 有牙 + T-U1 路径段 + 9 mock 适配 → C5；规则十/十二/十三全开 + 规则六样本反例化 + 设置页块退役 + RUNTIME_TOKEN 接回 → C6。§9.2 每行加启用批次，§13 批次表随动。
- **改在**：§9.1 各规则的启用批注、§9.2 全表、§10.3、§12 W0/W5/W6、§13 C2/C4/C5/C6。

## 二、其余意见（22 条；成立改方案 20 条，2 条为同一事实重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| R1 | W0 全表 tsc 自校验要求 49 行编译通过，但 27 个工厂 W2-W4 才产出，过渡行体没定义 | 成立，采纳。§3.3 新增「中间态与过渡行体」小节：ServiceRows 逐批扩充 + 四种过渡行体（常量行 / 静态对象直包 / 现工厂+手工键映射 / 适配闭包拼切片） | §3.3、§13 C1 |
| R2 | 「impl 文件里出现 get( 由规则十一③拦」不实——规则十一③只扫界面+hooks；决定 4 的「实现不直接调 get」既无常设门也无核销 | 成立，采纳审查员建议：新增**规则十二④**（impl 内 `Services.get(` 或 import registry 即红，registry.ts 豁免）；修正 §3.3 的不实引用；§14.1 加核销条目 | §3.3、§9.1 规则十二④、§14.1 |
| R3 | 懒创建把装配段急创建改为首次 get，工厂副作用未盘点 | 成立，采纳。§1.3 新增第 4 边界点（等价前提 = 行工厂纯装配零副作用）+ §3.2 行表纪律 + W0 副作用 grep 自校验；本会话抽查 storage/cloud-sync 两工厂无构造期副作用（如实记录未逐行盘全部） | §1.3.4、§3.2 纪律、§17.8 |
| R4 | rows 映射类型无字符串索引签名，getEntry 的 rows[name] 编译不过 | 成立，采纳。§3.3 代码加 `rowMap = new Map<string, RowFactory>()` + Object.entries 回填（类型正确性由 rows 声明保证，内部按字符串查） | §3.3 |
| R5 | fileHistory 行号引用不准且两处不一致（:10,29 vs :12,19,29；实为 :19,:29） | 成立，采纳。实读 file-history.service.ts（:10/:12 是 import，get() 在 :19/:29），三处统一 | §3.2 fileHistory 行、§5.2、§7.1 |
| R6 | W0 全量 rows 与 C1 全绿时序矛盾；agentTurn 行 C1-C6 过渡形态未交代 | 成立，采纳。同 B2 的中间态设计：ServiceRows 逐批扩充；agentTurn 行 C1-C6 过渡形态 = `createTurnService()` 旧无参签名（规则十三 C6 前不拦，C7 换真行）；agentRun 行 C3-C6 = 适配闭包（形态 4，registry 内 getAgentTurnSlice helper 现取条目拼 AgentTurnRuntimePort 喂 core 旧签名，C7 删） | §3.3 中间态小节、§13 |
| R7 | skills 行内部矛盾：行体给 vfsIo（求值实例），§5.1/§6.2 要 vfsIoRepo（exportBytes 去 io 形参） | 成立，采纳。实读 skills.service.ts:42（`exportBytes({io: deps.vfsIo, …})`）。行体改 `{skills: get('coreSkills'), vfs: get('vfs'), vfsIoRepo: get('vfsIoRepo'), projects: get('projects')}`，vfsIo 成员删除 | §3.2 skills 行、§5.1 skills 行、§6.2 |
| R8 | vfsApi 行 pick 多列 vfsIo/sessionKkv/workplace——§6.2 收拢后无消费点 | 成立，采纳。实读 vfs-repository.service.ts:20,:30,:35（sessionKkv/workplace/io 实参正是收进仓储行的形参）。pick 收窄为 ('vfsRepo','vfsIoRepo') | §3.2 vfsApi 行、§6.2 |
| R9 | chatSessions/chatProjects 行体伪码与 deps 形状不符（pick 直传 ≠ 六成员/三成员 deps，闭包转接没具体化） | 成立，采纳。§3.2 两行行体重写为完整闭包转接（对齐 useChatTabScope.ts:112-121/:549-551 现状装配与 sessions.service.ts:22,39,52,56-58 deps 消费面）；ProjectsServiceDeps 改 {projectRepo, forgetSession} | §3.2 chatSessions/chatProjects 行、§5.2 |
| R10 | storage 行 kkv/secretStore 是死依赖（port 声明、impl 零消费） | 成立，采纳。实读确认（storage.port.ts:14-15 声明，impl 与 db-backup 零命中）。pick 删除 + port 死成员随改造删（YAGNI） | §3.2 storage 行、§5.1 storage 行 |
| R11 | vfsEntries 行多列 projectComposerStatus（vfs-entry.service 零引用，消费在 userVfsTurnManager 内部） | 成立，采纳。实读确认。pick 删除 | §3.2 vfsEntries 行 |
| R12 | file-history 行号三处不一致（同 R5） | 同 R5 | 同 R5 |
| R13 | §8.1 工厂 deps 化的 core 测试波及面漏盘（createRegistry 15、createBundle 5、WorkplaceServiceFactory.create 22、ProviderServiceFactory.create 5、helpers/novel-master.ts:53,:75） | 成立，采纳。§8.1 加测试适配行（40+ 文件 + 共享装置，随 C7；apps/desktop/test 零命中实查） | §8.1、§12 W7 |
| R14 | B11 写成「或」二选一未落定；「改持 deps」选项波及两端 6 处消费点含 mobile UI 纯函数直引 | 成立，采纳建议：**落定 createRuleSnapshotOps**（WorkplaceOpsService 其余成员不动，assembleDisplay/inclusionModeLabel 消费点不动，mobile 零波及）——与 B 组「元组族收 ops、不动无状态纯件」口径一致 | §8.2 B11、§8.4 第 3 条 |
| R15 | §1.3 漏第四边界点（懒创建时点 + 无副作用前提） | 同 R3 | 同 R3 |
| R16 | core 测试适配数字错：agent 8 件非 7 件、合计 11 件非 10 | 成立，采纳（按审查员 grep 口径订正，未逐件复数） | §8.2 第 5 条 |
| R17 | §8.4 第 5 条两处不准（shared/ipc-types 在 apps/desktop/shared 不在 src/main；preload 还暴露 off/getPathForFile 等，不只 invoke/on） | 成立，采纳。两处表述订正，实质结论（无服务对象过桥）不变 | §1.2、§8.4 第 5 条 |
| R18 | 规则十二①正文只拦跨域 impl/，跨域 port/ 深引只在括注与反例 | 成立，采纳。①判定正文改「跨域引 `<域B>/(impl|port)/`（B≠A，经根枢纽的类型引放行）」 | §9.1 规则十二① |
| R19 | 「依赖对象不进方法参数」半边无常设门也未交代不立 | 成立，采纳审查员建议 B：方案明写该半边靠 review + §15.1 一次性核销，先等 §16.10/§16.11 切片裁决落定再议；**标注待裁决**（§16.15 新增） | §9.1 规则十三、§15.1、§16.15 |
| R20 | 规则十一③白名单未定案（§4.2 的消费二选一悬空） | 成立，采纳审查员问题 9 建议：**定案**——UI 取 manager 只走 `chatMessages.streamUnits()`（不开条目直取口），白名单 = `messageTranscriptEffects` 一条 | §4.2、§9.1 规则十一③、§16.7 |
| R21 | runAgentTurn 测试装置 80 处/15 文件没盘 | 成立，采纳。§10.4 补数字与批次（C3，W3 工单量按此计） | §10.4、§12 W3 |
| R22 | throw-audit 失效键动作应为 7 替换 + 2 删键（repositories.ts/services.ts 是删除无新路径） | 成立，采纳。§11 动作改「7 替换 + 2 删键」，批次 C5 | §11 |

## 三、审查员标注的负责人问题（9 条）与方案的对应

| # | 问题 | 方案落点 |
|---|---|---|
| 1 | C1-C6 期间行表与 manager 接芯的过渡形态二选一 | 方案已选 **(a)**：W0 过渡行体 + manager 接芯挪 C3、C1 只落 install/register 时序（impl :280 旧默认继续工作）；§12 W0/W3 与 §13 C1/C3 已改齐。待确认（若选 (b) W3 前移） |
| 2 | 规则十二要不要扩④（impl 禁 get/registry import） | 采纳扩，已落 §9.1 规则十二④（无需裁决——决定 4 的直接机器面） |
| 3 | hooks 直取 core 条目的基调 | 按建议落：**下沉服务行**（§7.2 着落表逐处给归属）、白名单只留 messageTranscriptEffects；端口成员形状由 W2/W3 按使用点定 |
| 4 | C1 全量行表怎么落地 | 采纳推荐：ServiceRows 只声明工厂已就绪的行、随批扩充（tsc 可绿）；agentTurn 行 C1-C6 过渡形态已写明（§3.3） |
| 5 | hydrateComposerDraft 归类 | 方案已定 A（收窄 `{sessions}` 切片——实读仅消费 rt.sessions）；§16.14 待确认 |
| 6 | B11 二选一 | 采纳建议后者（createRuleSnapshotOps），已落定（§8.2 B11） |
| 7 | agentTurn 键名映射方向 | 方案已定手工键映射、core 键名不改；§16.9 待确认 |
| 8 | 依赖对象形参要不要常设门 | 采纳建议 B（不立，review + 一次性核销）；§16.15 待确认 |
| 9 | §4.2 消费二选一 | 采纳建议后者（只走 chatMessages.streamUnits()），白名单定案一条；§16.7 待确认 |

## 四、第 2 轮处理时新做的复核（本会话实跑清单）

- 逐行 sed：useChatTabScope.ts:208,235,270,425,432,445,513,525（runtime 成员消费全部确认）；useChatComposerController.ts:46,60,78,80,329,434,523,535（确认 hydrateComposerDraft 仅消费 rt.sessions）；useChatTabMessageActions.ts:20,83,235,257,258,271,370；ChatStreamMetricsBarLive.tsx:22-24（impl 值引确认）；skills.service.ts:40-44（io: deps.vfsIo 确认）；file-history.service.ts:10-12,19,29（get() 在 :19,:29）；storage port/impl/db-backup port 的 kkv|secretStore grep（死依赖确认）；vfs-entry.service.ts 的 ProjectComposerStatus grep（零命中确认）。
- 逐行 sed（port 深引迁移清单补全）：useSessionActions.ts:13、useSessionList.ts:13、use-project-drawer.ts:7、SkillDetailScreen.tsx:23、vfs-file-manager.ts:8、model-display-label.ts:5、useVfsEntryActions.ts:16,22、useVfsTransfer.ts:20、useVfsDirNavigation.ts:15。
- 沿用审查员实跑数字并标注口径（未逐项复数）：core 测试工厂直调 40+ 文件分布、AgentTurnService 直调 11 件、runAgentTurn 测试装置 80 处/15 文件。
- 未实跑：typecheck/test/build（只读修订）。

---

# 第三轮审查意见的处理记录（spec v3 → v4）

- 第 3 轮审查共 7 条阻断 + 27 条其余 + 审查员标注的负责人问题 11 条。处理原则不变。
- 证据口径：阻断项与关键其余意见逐点复核（agent-run.port/工厂体/T-U1 守卫/测试 import/两个行表缺口逐行 sed），下文标注「实读/实测」。

## 一、阻断项（7 条，全部成立并整改）

### B1 §15.1「impl 工厂体内无 deps 读取」与 chatSessions/chatProjects 的 repo 私有装配冲突
- **原文**：验收第 3 条与 §5.2 两服务目标形态冲突——repo/evictCtx 私有装配住工厂体（projects.service.ts:25、sessions.service.ts:23，keep-public 注释声明内联破坏分层），改造后仍必须读 deps。
- **处理**：成立，采纳审查员问题 2 的建议口径：验收第 3 条与 §2.3 改为「工厂体允许一次性私有装配读 deps（换代由行缓存清空兜底），禁止解构收细粒度成员、构造副作用、构造期攥连接类条目」。**方案已选定，待确认（§16.2）**。
- **改在**：§2.3、§15.1 第 3 条、§16.2。

### B2 C6 启用规则十三时 agent-run.port.ts 必红（真行 C7 才换）；§3.3 时序断言自相矛盾
- **原文**：agent-run.port.ts:10 import type MobileNovelMasterRuntime、:26 run(runtime,…)；规则十三 C6 全开而 agentRun 真化在 C7；§3.3 形态 4 末句「C6 启用规则十三时 agentTurn 已在 C7 换真行」时序倒置。
- **处理**：成立，采纳审查员问题 3/9 的建议 (b)：**agent-run.port.ts/impl 的 run 签名瘦身提前到 C3**（与 manager 三件套同批——「run 去 runtime 形参」本就是同一件事）；mobile impl 的切片拼装改 deps（`createAgentRunService(deps: AgentRunServiceDeps)`，deps = AgentTurnRuntimePort 形状 + 撞名键映射载体 lazySlice）；C6 全开时 agents 域已不带 MobileNovelMasterRuntime。**方案已选定，待确认（§16.8）**。
- **改在**：§3.2 agentRun/agentTurn 行、§3.3（形态 4 删除改载体、时序断言删除）、§4.2、§9.1 规则十三、§13 C3/C6、§16.8。

### B3 B 组「构造时建 ops」示范代码 TS2729 编译不过
- **原文**：字段初始化器引用参数属性（`private readonly compactionOps = this.deps.messages != null ? … : null`）在本仓 TS 配置下必红（tsconfig.base.json:3 target ES2022、useDefineForClassFields 默认 true；审查员以仓库 TypeScript 6.0.3 实测）。
- **处理**：成立，采纳。§8.2 B1-2 示例改「字段只声明类型 + 构造体内赋值」，注明 B3/B4/B5/B7/B8-9 同型照此；§17.9 如实记录本会话只核了 tsconfig 前提、未独立复现编译。
- **改在**：§8.2 B1-2、§3.3 引擎证据段、§17.9。

### B4 registry.ts C1 就撞 T-U1 既有断言（:557 正则、:926 扫描面含 lib/service、:929-930 豁免无 registry）
- **原文**：registry.ts 住 lib/service 根、必须 import 仓储 impl 值，T-U1 的 :557 IMPL_IMPORT_PATH 与 :926 扫描面都命中它；方案只在规则十二②（C6 才启用）给了豁免。
- **处理**：成立，采纳。**T-U1 判定处给 registry.ts 加文件级豁免（W0 批，同 MIGRATION_DEBT_MOVED_IMPL :929-930 的 continue 模式）**；扫描面保留（与意见 23 合并，见下）；C6 规则十二②接管后 T-U1 的 repository 拦截面保留双保险不退役。§9.2 T-U1 行重写为三段（W0 豁免 / C5 路径段 / C6 双保险）。
- **改在**：§9.2 T-U1 行、§12 W0、§13 C1。

### B5 C2 删 services.ts 与薄壳存活期/41 mock/4 直接 import 测试/空参 get 三件事矛盾；薄壳形态没设计
- **原文**：实测 4 个测试文件直接 import '@/lib/service/services'（storage-config-screen-cancel/theme-picker-screen/theme-provider-persist/unistyles-theme-sync）；GONE_PATHS 三件 C2 与「薄壳 C3 期间仍被界面 import」「41 mock C2-C4 分批」「规则十一② C4 启用」互相矛盾；薄壳的桥接/双写形态未设计。
- **处理**：成立，采纳审查员问题 1/8 的建议（双写、薄壳活到 C4）。**薄壳三段式**：C1 双轨（旧三 holder 原样保留，app-entry 同时 install/register + 旧三件，两套并存各自一致）；C2 转发（W1 pick 化后 service-factory.ts 改从 registry 行取值——旧 ServiceSet 成员 = 行实例，单一实例源）；C3 末删 runtime-holder.ts（hooks 装置清零后）、C4 末删 services.ts/service-factory.ts（界面改写 + 41 mock 完成后）。GONE_PATHS/DEAD_PATH_TOKENS/规则十一①对批移到 C3 末/C4 末。批次表 §13 全部重排。薄壳不用 Proxy（Hermes 顾虑）。**方案已选定，待确认（§16.1 关联）**。
- **改在**：§3.3 薄壳三段式（新）、§9.2、§10.3、§12 W0/W1、§13 C1-C4。

### B6 12 个 jest.mock('@/lib/repository…') 整体推 C5，其中 3 个 mock repositories holder 的失效点在 W1/C2；4 个 ui-pref fold 假件面未提
- **原文**：skills.service.test.ts:11-14（W1 改 :42 后 mock 失效）、storage-config-screen-cancel.test.tsx:67（W1 改 :33）、yaml-document-pick.test.ts:18-27（W1 工厂化消 4 处）；chat-config-screen-theme 等 4 个 mock ui-pref.repository 的假件面随 fold 变。
- **处理**：成立，采纳。§10.3 拆批：3 文件 + 4 文件随 **C2**（W1 同批），其余 5 个 impl 路径 mock 随 **C5**；§12 W1 工单补。
- **改在**：§10.3、§12 W1、§13 C2。

### B7 规则十三 C6 全开撞 agents 两件（同 B2）
- **原文**：agent-run.port.ts:10,:27 与 impl 都在规则十三扫描面 lib/service/** 内，豁免清单没有它们，C6 全绿做不到。
- **处理**：成立，与 B2 合并处理（(b) 变体：C3 瘦身提前，豁免不需要）。
- **改在**：同 B2。

## 二、其余意见（27 条；成立改方案 26 条，1 条重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| R1 | review-record 第 1 轮 R9 声称补全的 §4.3 跨代存活清单在 v2→v3 修订时整段丢失（preciseUpgrade 槽族等全文零命中），cloudSync 行悬空引用 §4.3 | 成立（v3 重写时丢失，本会话 grep 确认）。恢复 §4.3（跨代存活清单 + preciseUpgrade 槽族五件 + cloud-sync 重绑收敛），:371 引用落点恢复 | §4.3（恢复）、§5.1 cloudSync 行 |
| R2 | C1 的 8 仓储行「静态直包」对 projectRepo/sessionRepo/uiPref 不成立（依赖 runtime 条目） | 成立，采纳。C1 行体：5 静态直包（documentIo/fileIo/vfsRepo/vfsIoRepo/appearancePref）+ 3 形态 3（projectRepo/sessionRepo/uiPref 行体 get 现取）；§13 C1 表述修正 | §3.3 形态 2 限定、§13 C1 |
| R3 | 薄壳只有名字没有语义（桥接 vs 双写未选定） | 成立，同 B5：三段式落定（双轨→转发→删除），薄壳不用 Proxy | §3.3、§16.1 关联 |
| R4 | chatSessions 行体的 sessions 键是多余属性（deps.sessions 唯一消费点被 sessionRepo 取代，excess property check 红） | 成立，采纳。实读 sessions.service.ts deps 消费面 = :22(repo)/:39(evict)/:52(stop)/:56-58，六成员恰不含 sessions。行体删 sessions 键；evict 闭包简化为调 sessionLifecycle（SessionEvictContext 组装收进 sessionLifecycle 行，forgetSession 闭包移入） | §3.2 chatSessions/sessionLifecycle 行 |
| R5 | 「skills 是唯一构造期绑定」不实——spread pick 立即求值（JS 语义），chatSessions/chatProjects/uiPref/agentTurn 同为构造期绑定 | 成立，采纳。§3.3 构造期绑定行清单改全量（9 行，W0 落表复核登记）；换代通道口径区分：构造期绑定行靠行缓存清空、纯 pick 行靠懒解析；§4.1 兜底表述限定 | §3.2 ◆ 标记、§3.3、§4.1 |
| R6 | useChatTabScope:513,525 的 projects 着落 chatSessionsApi 牵强（同一 hook 已装配 ProjectsService，两条通道包装同一 core 条目） | 成立，采纳审查员问题 4 建议：着落改 chatProjects 行（行 deps 补 projects + listProjects/getProject 薄委托） | §3.2 chatProjects 行、§7.2 |
| R7 | ChatAgentMeta.load 窄化的 providers 改名转接是第三处撞名映射，核销清单漏 | 成立，采纳。§3.3 第 3 条例外与 §14 核销清单改三处（skills/agentTurn/chatSessionsApi） | §3.2 chatSessionsApi 行、§3.3、§14.9 |
| R8 | 域出口 impl 值例外无机器面（例外会扩散） | 成立，采纳。§14 加「各域 index.ts 的 impl re-export 仅 isSettled 一条」grep 项 | §14.8 |
| R9 | 形态 2 示例行名 repoVfs 与行表 vfsRepo 不一致 | 成立，笔误订正 | §3.3 形态 2 |
| R10 | vfsEntries 行漏 runtime.userVfsTurn（vfs-entry.service.ts:31 直用 core 服务闭包） | 成立，采纳。实读确认。行 deps 补 'userVfsTurn'（最小改动、行为不变）；另一个选项（给 UserVfsTurnManager 端口加会话删除成员）不选——扩端口面大于补依赖 | §3.2 vfsEntries 行、§5.2 |
| R11 | skills 行误删仍有消费的 vfsIo（:39 `vfsIo: {import: req => deps.vfsIo.import(req)}` 是第二个消费点） | 成立，采纳。实读确认。行 deps 恢复 vfsIo（core 工厂，:39 改 deps.vfsIo().import(req)，每调用现建）+ 保留 vfsIoRepo（:42）；§6.2 消费方清单补 :39 说明 | §3.2 skills 行、§5.1 skills 行、§6.2 |
| R12 | 「get 只许出现在行体内」枚举漏 chatSessions/chatProjects/uiPref | 成立，同 R5 合并：分工表述改「行体内 get/spread-pick 一律允许、逐行登记」 | §3.3 |
| R13 | 行号三处不准（writeComposerDraft 实为 :27、ChatPreferencesHandle 实为 :23、scope.service 使用点到 :100） | 成立，采纳。三处订正 | §7.2、§3.2 scope 行 |
| R14 | W2 工单 chatPromptTokens 重复列两次 | 成立，订正 | §12 W2 |
| R15 | B 组 desktop 波及口径自相矛盾（§8.4 说压缩/workplace 两处 handler 是联动面，B1-2/B11 落定后端口签名保持则 handler 不用改） | 成立，采纳。**B 组总纲②落定**：对外入口签名不变（Compaction.run/端口面），desktop handler 是每次现拼调端口（compaction.ts:83-86,:100 实读）、无可固定 deps 的持有者，**不改**；§8.4 联动面删压缩与 workplace 两项，缩为 agentTurn 装配 + agent-run.service + createBundle×2 | §8.2 总纲②、§8.4、§1.2 |
| R16 | B 组 core 测试适配面零字提及（约 12 文件：Compaction.run 5 处、decideShortCircuit 族 4 文件、RestorePath 3 件、RuleSnapshot 2 件、search-config 2 件） | 成立，采纳。§8.2 加 B 组测试适配段（~12 文件随 C7；B11 不动则 RuleSnapshot 2 件不断；逐件核对口径） | §8.2 B 组测试段、§12 W7 |
| R17 | novel-master.ts createBundle 行号 :75 实为 :78 | 成立，实读订正（:75 是注释行首） | §8.1 |
| R18 | agentTurn 工厂名前后不一（createAgentTurnService vs AgentServiceFactory.createTurnService） | 成立，采纳。统一为 `AgentServiceFactory.createTurnService(deps)`（core 现名改签名） | §3.2 agentTurn 行、§8.2 第 2 条 |
| R19 | preload 暴露面漏 startDrag（9 成员） | 成立，实读 preload.ts:28 确认。§1.2 清单补 | §1.2 |
| R20 | §8.3 形态计数与底账不一致（应为 16 类/20 namespace） | 成立，按 inventory-core.md:161-162 订正 | §8.3 |
| R21 | §8.1 desktop 装配行没列全（:124/:132/:189/:190，workplace 是运行期工厂闭包） | 成立，采纳。§8.1 调用点列全 4 行并注明 workplace 行体 `create({conn, rootPath})`；7 个候选中 5 改 2 不动（api/factory 全量扫描口径沿用） | §8.1 |
| R22 | 规则十正则两处声称不符（无尾斜杠 barrel 不命中；screens 相对带 lib 段不命中——node 实测） | 成立，采纳。正则改 `/from\s+['"](?:@\/lib\/service\/|(?:\.\.\/)+(?:lib\/)?service\/)[a-z-]+\/(?:impl|port)(?:\/|['"])/`（`(?:lib\/)?` 双兼容 + `(?:\/|['"])` 结尾）；反例补两个盲区样本 | §9.1 规则十 |
| R23 | 规则十一③双向精确相等不可执行（无 UI 消费的行会常红） | 成立，采纳审查员问题 10 建议：降为**单向 ⊆ 断言（清单外即红需登记）+ 白名单条目单独成员锁** | §9.1 规则十一③、§16.7 |
| R24 | 「T-U1 不扫 lib/service 自身」与现状不符（:926 扫描面含 lib/service）；C5-C6 之间拦截归属出现空窗或 registry 二次撞击 | 成立，采纳。与 B4 合并：扫描面保留 + W0 registry 豁免 + C6 规则十二②接管后 T-U1 拦截面保留双保险（写明不退役防空窗） | §9.2 T-U1 行 |
| R25 | B 组 ops 落点层没写：ops 住 api/service impl 则 manager import 它是 R4 反向边（domain-layer-direction.test.ts:162-163、:474-485 夹具实测） | 成立，采纳。**B 组总纲①落定：ops 工厂落 internal/domain/manager 层**（先例 checkpoint-repo-deps.manager.ts:35、session-repo-deps.manager.ts:27）；service impl 的 namespace 转调 ops；§9.2 补 domain-layer-direction 账本动作（ops 落 manager 层不触发 R4） | §8.2 总纲①、§9.2 core 行 |
| R26 | §10.1 mock 示例有 jest hoisting TDZ bug（mockServices 在工厂执行时处于 TDZ） | 成立，采纳。fake-services.ts 重写为**模块槽版**（slots Map + fakeServices 填槽 + fakeGet 读槽抛错），测试文件工厂内 require（`require('../../test-utils/fake-services').fakeGet(name)`），beforeEach 填槽；§10.1 示例与说明同步 | §10.1 |
| R27 | W5 的 port 路径引用方清单没盘（21 个生产文件引 '@/lib/repository/port/…'，含多个域 port 文件） | 成立，采纳。§6 加「W5 执行前先跑全量 grep（别名 + 相对）落清单」+ 21 文件口径与 repositories.port.ts 消费方去向（RepositorySet → service-set.port、RepositoryDeps/StatelessRepositories 删） | §6 W5 清单段、§12 W5 |

## 三、审查员标注的负责人问题（11 条）与方案的对应

| # | 问题 | 方案落点 |
|---|---|---|
| 1 | C1 薄壳形态（桥接 vs 双写） | 采纳建议双写：三段式（C1 双轨原样 → C2 service-factory 转发行实例 → C4 末删）；§3.3、§16.1 关联确认 |
| 2 | 工厂体 deps 读取的验收口径 | 采纳建议：验收第 3 条改「允许一次性私有装配读 deps，禁解构收细粒度成员与构造副作用」；§2.3/§15.1/§16.2（待确认） |
| 3 | agentRun 接芯批次（豁免 vs 提前瘦身） | 采纳建议 (b)：agent-run.port/impl 签名瘦身提前 C3（与三件套同批）；§16.8（待确认） |
| 4 | useChatTabScope:513,525 的 projects 着落 | 采纳建议 chatProjects 行；§7.2 已改 |
| 5 | 决定 4 两处延伸（工厂签名类 deps + 无状态对象仍登记常量行） | 列 §16.17 待确认（方案按延伸口径写，§1.4 增补段） |
| 6 | 决定 8 单 conn 工厂包不包含 | 维持方案口径（不动），列 §16.18 待确认 |
| 7 | §1.4 对拍板口径的重述未列裁决 | 列 §16.16 待确认 |
| 8 | C2 删 services.ts 与薄壳存活期矛盾 | 采纳 a 变体：薄壳活到 C4、GONE_PATHS 推迟；薄壳实现 = 双轨→转发（对象字面量，非 Proxy）；§3.3/§13 |
| 9 | 规则十三 C6 全开撞 agents 两件 | 同问题 3：C3 瘦身提前，规则十三 C6 全开不红；§16.8 |
| 10 | 规则十一③断言强度 | 采纳建议：单向 ⊆ + 白名单成员锁；§16.7 |
| 11 | provide 4 文件替身路径 | 采纳建议：直接工厂调用 / registry mock 为主线，install 留给 bootstrap 链路测试；§10.2/§16.20 |

## 四、第 3 轮处理时新做的复核（本会话实跑清单）

- 逐行 sed：agent-run.port.ts:8-28（import type :10、run(runtime,…) :27）；projects.service.ts:20-31（工厂体 repo + evictCtx 装配）；sessions.service.ts:20-30 + deps 消费 grep（:22/:39/:52/:56-58，确认 deps.sessions 唯一使用点 :22）；T-U1 守卫 :555-560 与 :924-932（IMPL_IMPORT_PATH、扫描面含 lib/service、MIGRATION_DEBT continue 豁免）；skills.service.ts:39（vfsIo.import 第二消费点）；vfs-entry.service.ts:31（runtime.userVfsTurn.delete）。
- grep 实测：4 个直接 import '@/lib/service/services' 的测试文件（另命中 chat-sessions-static-guard.test.ts 自身——守卫扫字符串，不计）。
- 逐行 sed：tsconfig.base.json:3（target ES2022，TS2729 前提）、packages/core/test/helpers/novel-master.ts:75-79（createBundle 实为 :78）、preload.ts（startDrag :28）、domain-layer-direction.test.ts:160-165 与 :472-485（R4 判定与夹具）、desktop compaction.ts:83-86,:100（handler 现拼 deps）。
- TS2729 本身未独立复现（审查员以仓库 TypeScript 6.0.3 实测），本会话只核了配置前提——如实记录 §17.9。
- 未实跑：typecheck/test/build（只读修订）。

---

# 第四轮审查意见的处理记录（spec v4 → v5）

- 第 4 轮审查共 5 条阻断 + 19 条其余 + 审查员标注的负责人问题 4 条。本轮主题：批次时间轴按消费方逐条对齐。
- 证据口径：阻断项与关键其余意见逐点复核（mobile 工厂调用点、workplace 可空分支、守卫两条 C1-C3 即红断言、T-U1 port 纯度断言、AgentTurnRuntimePort 必需成员逐行 sed），下文标注「实读/实测」。

## 一、阻断项（5 条，全部成立并整改）

### B1 C1 双轨的 app-entry 新取件清单三处矛盾
- **原文**：:307 写「registry 行此时只被 app-entry 的新取件（scope/ui/sessionRepo/fileIoRepo）消费」，但 scope 行归 W3、C1 首批行表无清单、§13 C1 不含取件切换；MobileScope 现状静态对象收 runtime 形参，四种过渡行体没给包装方式。
- **处理**：成立，采纳审查员问题 1 建议 A：**C1 只切 StartupCleanup 链的 sessionRepo/fileIoRepo 两件**（app-entry.ts:105 现状改 `Services.get('sessionRepo'), ui, Services.get('fileIoRepo')`——两行 C1 已就绪、改动最小）；scope 取件随 W3/C3（scope 行真化同批）、ui 取件随 W1/C2（uiPref fold 同批）；§4.2 步骤 6/7 加批次注（C1-C2 保持 MobileScope.load(runtime) 与旧 ui 构造）。**方案已选定，待确认（§16.2）**。
- **改在**：§3.3 薄壳三段式、§4.2 步骤 6/7/9、§13 C1、§16.2。

### B2 vfs-entry/vfs-list 的 workplace 可空语义未处理
- **原文**：非工作区宿主（技能目录、全部文件页）传 null 是真实运行分支——vfs-entry.port.ts:33/:48/:60 可空、service :55/:82 行为分支、vfs-list.port.ts:17-18「不传退化为纯 VFS 排序」、vfs-list.service.ts:25 分叉、hook :28/:158/:214 条件构造与 null 早退；Params 无 rootPath 字段（仅 DeleteEntryParams:24），「服务内部现建」没有 rootPath 来源；cycleFileInclusion/toggleDirRuleEnabled（port:94,:96）衔接零交代。
- **处理**：成立，采纳审查员问题 3 建议 A：**Params 删 workplace 字段、改可空 rootPath 业务参数**（`workplaceRootPath?: string`——rootPath 是业务参数非依赖对象，与决定 2 兼容）——非工作区宿主不传、服务内部 null 保持既有跳过分支（行为零变化）；有值时 `deps.workplace(rootPath)` 现建；DeleteEntryParams 已有 rootPath?: :24 沿用改名统一；cycleFileInclusion/toggleDirRuleEnabled 改收 rootPath、内部现建。**方案已选定，待确认（§16.5）**。
- **改在**：§3.2 vfsEntries/vfsList 行、§5.2 两行（含行注）、§7.1 useVfsEntryActions 行、§15 第 6 条、§16.5。

### B3 §8.1 漏 mobile 装配点 5 处 + C7 全绿清单不含 mobile typecheck
- **原文**：create-mobile-runtime.ts:82（createRegistry）、:99（ProviderServiceFactory.create）、:151/:153/:154（workplace×3 含 forProject/forSession 包装）、:186（createIoService）不在 §8.1 调用点清单；§13 C7 全绿只有 desktop/core。
- **处理**：成立，采纳。§8.1 调用点表补 mobile 5 处（本会话逐行 sed 实测全部命中）；§13 C7 全绿清单加「mobile typecheck + mobile 全量测试」（工厂签名改动波及 mobile，v4 缺失会让 mobile 红着收批）；§12 W7 工单补。
- **改在**：§8.1、§12 W7、§13 C7。

### B4 runtime-holder.ts 删除批次（C3 末）与 6 个 W4 域消费方不闭合
- **原文**：13 个生产 import 文件中 W0-W3 只清 7 个，C3 末剩 6 个（useChatTabController/useVfsDirNavigation/useVfsEntryActions/file-history/files/vfs-repository 全在 W4）；C3 末删文件则 typecheck 必断。
- **处理**：成立，采纳审查员问题 4 建议 a：**删除连同 GONE_PATHS/DEAD_PATH_TOKENS/规则十一①整体推迟到 C4 末**（与 services.ts/service-factory.ts 同批；薄壳多活一批、改动最小）；§7.1 表加批次列与对表结论。**方案已选定，待确认（§16.22）**。
- **改在**：§3.1、§3.3 薄壳段、§7.1（批次列）、§9.1 规则十一①、§9.2、§10.3、§12 W3/W4、§13 C3/C4、§16.22。

### B5 「W0 只加一项守卫改动」不成立：设置页块两条现存断言 C1-C3 窗口期即红
- **原文**：① REGISTRY_CONSUMERS 断言（:1030-1039）collectFiles(SRC) 全仓扫、排除面只有 lib/service 与 components/app——C1 起 app-entry 的 Services.get 进 consumers 而 bootstrap 不在排除面，toEqual 红；C3 起 useChatTabScope 改 get 同样红。② DOMAIN_SERVICE_IMPORT（:1028）豁免集无 registry/域出口形态，C2 起界面 import 即命中（node 实测 4 样本全过）。
- **处理**：成立，采纳。**W0 的守卫豁免扩为两项**：① REGISTRY_CONSUMERS 排除面纳 src/bootstrap/ + registry 形态从过滤中豁免；② DOMAIN_SERVICE_IMPORT 豁免集加 `registry|service-set\.port`。§9.2 设置页块行改三段（W0 豁免 → C4 末切换重盘 → C6 退役）；W0 工单同步。
- **改在**：§9.2 设置页块行、§12 W0、§13 C1。

## 二、其余意见（19 条；成立改方案 18 条，1 条重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| R1 | ◆ 标记与 §3.3 清单不一致（agentRun 标 ◆ 但懒解析；sessionLifecycle 构造期绑定没标 ◆；两清单 8 vs 9 行） | 成立，采纳。判定标准统一为「行体内 spread pick 或 get 直接赋值」；agentTurn/agentRun 改 lazySlice/懒载体去 ◆；两清单一致 = 7 行 | §3.2 引导语与行标、§3.3 清单 |
| R2 | AgentRunServiceDeps = AgentTurnRuntimePort 形状含实现类窄切片（Pick<DefaultSessionManager,…>），与决定 4 字面冲突，延伸解读未申报 | 成立，采纳审查员问题 2 建议 A：算（core「实现宿主+结构化兼容」既定口径 inventory-core.md:37），写进 §1.4 延伸②（第三种）、验收第 3 条补口径；§16.18 并入 | §1.4、§3.2 agentRun 行、§15 第 3 条、§16.18 |
| R3 | §8.1 漏 mobile 装配点 5 处 | 同 B3 | 同 B3 |
| R4 | syncAppVersionForRichRender 调用形态与 fold 矛盾（步骤 7 仍双参）；ui-pref.port 行号偏一位（:19-22 实为 :20-23） | 成立，采纳。§4.2 步骤 7 改单参新形态 + C1/C2 批次注；§6 行号订正 | §4.2 步骤 7、§6.1 |
| R5 | agentTurn 行注「C1-C6 过渡形态见 §3.3」悬空 | 成立，采纳。明确「C1-C6 不进 ServiceRows（行表只声明工厂就绪的行），C7 随 core 工厂化加入」 | §3.2 agentTurn 行 |
| R6 | §7.2 保留触点④裁决编号引错（§16.11 → §16.14） | 成立，订正 | §7.2 |
| R7 | mapResolveError「拆独立无状态导出」没写落点与 desktop 引用通道 | 成立，采纳。落点 = impl 文件内独立导出（错误转码实现不合 port 纪律）+ AgentServiceFactory 挂静态成员转出（desktop 经 @novel-master/core/factory 引，无需新子路径） | §8.2 第 1/3 条、§8.4 第 2 条 |
| R8 | 行依赖无环无机器校验（环要首次 get 才炸；人工核对无环但无防回退） | 成立，采纳。行表纪律加⑤「行依赖入图查环」（W0 自校验脚本附带）；§15 第 2 条补 | §3.2 纪律⑤、§15 第 2 条 |
| R9 | vfsApi 行 W4/C4 依赖 §6.2 收拢 W5/C5——批次矛盾（skills 可自救、vfsApi 无自救通道） | 成立，采纳。§6.2 第 2 条的 vfsRepo/vfsIoRepo 真化与收拢**提前进 W4**（与 vfsApi/skills 消费方同批），C5 只搬家 | §3.2 vfsApi/vfsIoRepo 行注、§6.2、§12 W4/W5、§13 C4/C5 |
| R10 | 规则十迁移清单计数三方不一致（实测 65 条/33 文件：port 24/21 + impl 41/22）且 ChatTabProvider:50 重复登记 | 成立，采纳审查员实测数订正；清单去重 | §9.1 规则十 |
| R11 | agentRun 的 lazySlice 是第四处编译器查不到形态，§14.9 没登记且无类型签名（必需成员漏键不报、运行时 undefined） | 成立，采纳。lazySlice 键列表用 satisfies 校验的必需成员字面量防呆（漏必需成员编译红）；§14.9 核销清单改四处 | §3.2 agentRun 行注、§3.3 第 4 条、§14.10 |
| R12 | desktop agentTurn deps 必须与 runtime 成员同实例（vfs 在 create-desktop-runtime.ts:188 是 IIFE 进程内单例，照字形重写会造第二实例） | 成立，采纳。§8.4 第 1 条补同实例约束 | §8.4 第 1 条 |
| R13 | 类型安全第 3 条宣称过强（pick 多列不报错——excess check 只对字面量；tsc 兜不了「多列」型） | 成立，采纳。§3.3 写明两形态差异（少列/错型红、多列靠纪律④ grep 兜底） | §3.3 第 3 条 |
| R14 | T-U1 port 纯度断言（:914-920）按 lib/repository/port 记键，C5 删目录后 collectFiles ENOENT 必红，方案没列 | 成立，采纳。实读 :913-921 确认。§9.2 加 T-U1 port 纯度行（C5 改遍历 `<功能>/port`）+ §12 W5 | §6 守卫同步段、§9.2、§12 W5 |
| R15 | 规则十二④会误红 4 个 impl 文件的注释（Services.get 字样全在注释，grep 实测） | 成立，采纳。④写明语句级抽取（同 T-U1 :930 惯例，剥注释）+ 反例加注释形态绿样本 | §9.1 规则十二④ |
| R16 | fake-services 示例 require 相对路径错（../../ 解析到仓根，应 ../） | 成立，采纳。实查仓根无 test-utils；§10.1 订正 | §10.1 |
| R17 | 迁移清单行首计数三方不一致（同 R10） | 同 R10 | 同 R10 |
| R18 | 规则十三 C6 全绿缺 MobileNovelMasterRuntime 命中全量清单作收口对照（实测 23 文件 72 处，含 8 个 port 文件方案未点名） | 成立，采纳。§9.1 规则十三加「W6 前必跑全量 grep 落核销清单」+ 8 个 port 文件列名 | §9.1 规则十三、§12 W6 |
| R19 | dup 基线失真从 C2-C4 开始（方案只标 C5）；批内全绿不含 gate dup | 成立，采纳。§11 dup 行与 §13 批次表改「C4 起每批跑 gate dup」 | §11、§13 C4-C7 |

## 三、审查员标注的负责人问题（4 条）与方案的对应

| # | 问题 | 方案落点 |
|---|---|---|
| 1 | C1 取件切哪几个 | 采纳建议 A：只切 StartupCleanup 链 sessionRepo/fileIoRepo；scope/ui 随域批次；§16.2 待确认 |
| 2 | core 实现类窄切片算不算决定 4 许可形态 | 采纳建议 A：算，写进 §1.4 延伸②与验收第 3 条；§16.18 待确认 |
| 3 | vfs workplace 可空语义 | 采纳建议 A：Params 保留可空 rootPath 业务字段；§16.5 待确认 |
| 4 | runtime-holder 删除批次修复方向 | 采纳建议 a：推迟 C4 末同批；§16.22 待确认 |

## 四、第 4 轮处理时新做的复核（本会话实跑清单）

- 逐行 sed：create-mobile-runtime.ts:82,99,151,153,154,186（mobile 工厂调用点 5 处全部确认）；vfs-entry.port.ts:33,48,60,94,96（workplace 可空与两方法实例形参）；vfs-entry.service.ts:55,82（可空行为分支）；vfs-list.port.ts:17-18 与 vfs-list.service.ts:25（可空分叉）；useVfsEntryActions.ts:28,158,214（条件构造与 null 早退）；守卫 :1030-1039（REGISTRY_CONSUMERS collectFiles 全仓扫、排除面仅 lib/service 与 components/app）、:1051-1056（DOMAIN_SERVICE_IMPORT it.each）、:913-921（T-U1 port 纯度断言 collectFiles 直 readdir）；ui-pref.port.ts:18-24（行号订正依据）；run-agent-turn.service.ts:121-135（AgentTurnRuntimePort 必需成员为实现类 Pick 切片）。
- 沿用审查员本轮实测并标注（未独立复现）：规则十迁移清单 65 条/33 文件全量扫描、MobileNovelMasterRuntime 23 文件 72 处命中（含 8 个 port 文件）、TS2729（第 3 轮）、设置页两断言的 node 样本判定。
- 未实跑：typecheck/test/build（只读修订）。

---

# 第五轮审查意见的处理记录（spec v5 → v6）

- 第 5 轮审查共 2 条阻断 + 24 条其余 + 审查员标注的负责人问题 7 条。
- 处理策略变化：**§16 用追加编号（23-30）不重排既有 1-22**——第 4 轮 R1 的 5 处引用漂移正是重排造成的，本轮从机制上避免；追加后全文 §16.x 引用经 grep 校验（正文引用集合 {1,2,3,6,7,8,10-30} 全部落在实际条目内，五处漂移点逐一复验 §16.6/§16.8/§16.2/§16.22 正确）。

## 一、阻断项（2 条，全部成立并整改）

### B1 决定 8 指定的「core 是否建登记表」裁决项在 §16 缺失，§8.3 引用错位
- **原文**：决定 8 明确要求该裁决列进待负责人裁决，§16 的 22 条里没有；§8.3 末句「选项见 §16.3」指向「工厂体 deps 口径」。
- **处理**：成立，采纳。§16 追加 **§16.23「core 是否建懒创建登记表」**（A 不建——建议；B 建），§8.3 引用改 §16.23，§2.6 补指引。
- **改在**：§16.23（新增）、§8.3、§2.6。

### B2 测试替身漏盘 33 处/24 文件的域 impl jest.mock
- **原文**：jest.mock('@/lib/service/…') 总 83 处 = holder 41 + runtime-holder 9 + **域 impl 33**；域 impl 33 处跨 24 个测试文件（files.service 5、project-composer-status 5、db-backup 4、vfs-markdown-preview-engine 3、log-export/cloud-sync-config/prompt-preview/message-rollback/chat-prompt-tokens 各 2、workplace-block/mcp/file-history/session-stream-unit-manager/session-prompt-input/chat-transcript-engine 各 1）；域工厂化后这些测试必红且无批次收编。
- **处理**：成立，采纳。本会话 grep 复测：域 impl mock 33 处（正则含双引号形态）、holder 41 处 ✓。§10 现状行补盘；§10.3 批次表收编（C2：storage 域件 + W1 域相关件 12 处；C3：chat 域 8 处；C4：vfs/files 域 13 处）；§12 W1-W4 工单补；§13 批内适配清单补。
- **改在**：§10 现状行、§10.3、§11 mock 行、§12 W1/W2/W3/W4、§13 C2/C3/C4。

## 二、其余意见（24 条；成立改方案 23 条，1 条重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| R1 | v4→v5 重排 §16 编号后正文 5 处交叉引用错位（:26/:28/:305/:363/:470） | 成立，采纳。五处全部修正（§16.5→§16.6、§16.6→§16.8、§16.4→§16.2、§16.6→§16.8、§16.7→§16.22）；追加编号机制防止复现；全文 grep 校验 | §1.3.1/§1.3.3/§3.3/§4.3/§7.1 |
| R2 | 测试适配账不闭合：W2/W3 具名化后 mock services 测试必须同批迁移（真空参 get 抛 AssertionError）；「随域批次逐文件」缺整树具名化前置 | 成立，采纳。§10.3 加第 4 条「整树迁移规则」：mock services 与 mock registry 可并存（双 jest.mock），树内任一组件切 registry 该测试同批加 fake-services 槽填充，C4 全删；W2/W3 工单补 | §10.3 第 4 条、§12 W2/W3 |
| R3 | v5 的行号「订正」把对的改错了（ui-pref.port create 实为 :18、helpers 恰在 :19-22——v4 原行号正确；agent-run.service run :15 非 :17；agent-run.port :26 非 :27） | 成立，采纳。本会话 grep 实测恢复正确值；§6.1 删「v4 误写」的错误声称。教训：第 4 轮 sed '18,24p' 的首行误判为 :19 | §6.1、§3.2/§5.2 agentRun 行、§17.6 |
| R4 | 懒创建第 5 个行为边界点：行工厂抛错的失败呈现位置从「失败终屏」变「渲染崩溃」 | 成立，采纳审查员问题 2 建议：§1.3.4 等价前提补「工厂体不抛」+ 派生边界点；§2.3 禁项④；§16.25 待确认（建议接受） | §1.3.4、§2.3、§3.2 纪律②、§16.25 |
| R5 | C1 首批 22 行只给数量没点名清单 | 成立，采纳。§12 W0 工单点名 22 行（12 服务行 + 2 常量行 + 8 仓储行逐名列出） | §12 W0 |
| R6 | hook 内行实例换代纪律缺失（get 结果包进 useMemo([]) 会攥死旧 ◆ 行实例，运行时才炸） | 成立，采纳审查员问题 3 建议 A：§3.3/§7.2 补纪律「get 结果不得缓存进 useMemo/useRef/模块变量，render body 或回调内现取」；§16.26 待确认（不立机器门，review 把关） | §3.3、§7.2 着落原则、§15 第 3 条、§16.26 |
| R7 | appearance 域：persist 是模块级 helper 读 Repositories（:16 是 write 实参、:30 才是 read），改法未交代；fold 后 :38/:41/:44/:47/:50-52 六处调用点联动没列 | 成立，采纳。§5.1 appearance 行补「persist 挪进工厂体闭包（捕获 deps 懒取）+ 六处 writeXxx 去 store 实参」 | §5.1 appearance 行、§12 W1 |
| R8 | skills 行 :42 的 W1 改写与 §6.2 W4 时序矛盾（io 形参 W4 才消除）；且 vfsIo 行体去掉了求值（现状 :38 是 `runtime.vfsIo()`） | 成立，采纳。行体恢复 `vfsIo: get('vfsIo')()`（每代一实例，对齐现状）；:39 改 `deps.vfsIo.import(req)`；**:42 W1 过渡保持 `{io: deps.vfsIo, …}`**（W4 收拢后才去 io）——v5 的 W1 直改编译不过已订正 | §3.2 skills 行、§5.1 skills 行 |
| R9 | chatPromptTokens 行使用点漏 :312（第二处 sessions） | 成立，采纳。实读确认，行号补 | §3.2/§5.2 chatPromptTokens 行 |
| R10 | UpgradeRequest.runtime 字段（chat-prompt-tokens.port.ts:37）没有显式着落 | 成立，采纳。§5.2 两行注点名「字段随方法去 runtime 退役」 | §5.2 chatPromptTokens/promptUpgrade 行 |
| R11 | app-ui-keys.ts 4 个消费方的 import 改路径没进批次工单（不在 21 文件 port 清单口径内） | 成立，采纳。§6 补段（挪 ui-pref/ 随 W1，4 消费方 chat-config/updates W1、chat-transcript-engine/vfs-markdown-preview W2）+ §12 W1 | §6、§12 W1 |
| R12 | 规则十认领段漏 skills 域（SkillDetailScreen.tsx:23） | 成立，采纳。认领段补 skills 类型 W4 | §9.1 规则十、§12 W4 |
| R13 | assertSavedModelUuid 端口方法收仓储参数是真 B 形态、两表皆无（port:60、impl :235-237 单行转调而 deps :35 已持有、desktop handler :256 唯一消费、test :79-84） | 成立，采纳审查员问题 4 建议 A：**并入 W7**（四处小改：port 删参、impl 改 this.deps.savedModels、handler :256 去实参、test 替身同步；行为与错误码 PROVIDER_INVALID_SAVED_MODEL_ID 不变）；§16.27 待确认 | §8.2 B 表第 13 组、§8.4 第 4/5 条、§15 第 6 条、§16.27 |
| R14 | assembleSearchToolContext（:258/:363，收 SearchConfigStore）漏列 | 成立，采纳。C 组配套第 4 条补 | §8.2 C 组第 4 条 |
| R15 | 「底账 66 组」不可对账（三表合计 56 行；差 10 组无清单支撑） | 成立，采纳。§8.2 口径诚实化：「66 组」为底账自称、三表实列 56 行；W7 对账以可枚举清单（三表 + 新增组）为准；散漏例证（vfs-parts.port 四方法、smart-sort-rule 私有 rules(conn)）归 A/C 注明 | §8.2 口径段、§17.11 |
| R16 | createRegistry 测试面 15 文件已含 helpers，总数多计 1 | 成立，采纳审查员口径（14 测试文件 + 装置 :53） | §8.1 |
| R17 | 守卫 :752 是 vfs 域根整目录锁（toEqual(['impl','port'])），域出口 index.ts 落进后必红；方案当「impl 五件清单」漏了域根层 | 成立，采纳。§6 守卫同步段 + §9.2 T-U0 行 + §12 W4：W4 建 vfs 出口同批改 :752 `['impl','port','index.ts']`；W0 建 12 域出口前先 grep 全部域根 readdir 锁逐域随批改（chat 域根无整目录锁不受影响） | §6、§9.2、§12 W0/W4、§13 C4 |
| R18 | 设置页块 C6 退役后界面层 RUNTIME_TOKEN 断言无人承接（规则十三不含 screens/components/ui/shell） | 成立，采纳审查员问题 6 建议 A：**规则十三扫描面扩界面层四目录 + App.tsx**，豁免 AppHandle 回传点与 §16.11 保留项；§16.29 已选定 | §9.1 规则十三、§15 第 1 条、§16.29 |
| R19 | REGISTRY_CONSUMERS C4 末「切换重盘」目标形态未定义（消费方集合≈全部界面文件，封闭清单失去约束力） | 成立，采纳审查员问题 7 建议 A：**C4 末退役**（消费方封闭交给规则十一③ ⊆ 断言 + 规则十出口限制）；§16.30 已选定 | §9.2 T-U1 行/设置页块行、§16.30 |
| R20 | session-stream-unit-manager.port.ts:23/:205 的 MobileNovelMasterRuntime 引用在规则十三 C6 无豁免落点（不在 8 文件清单、§16.11 选 A 后仍存在） | 成立，采纳。规则十三豁免清单补该文件（§16.11 选 A 保留项的组成部分，grep 实测 :23/:205 两处） | §9.1 规则十三 |
| R21 | B 组 ops 的 deps 参数类型 import 层方向没盘（type-only 不豁免，引 api/service 侧类型是 manager→api/service 红边 + boundary ②） | 成立，采纳。总纲①扩写：**ops 的 deps 类型真源随 ops 迁 manager 层**；port 从 manager type-import 是 service→manager 向下合法（judgeRule 对 service 恒放行实读）；boundary ② 不触发 | §8.2 总纲① |
| R22 | 规则十一③清单来源与同步机制未写 | 成立，采纳。清单真源 = service-set.port.ts 的 ServiceRows 键集合（守卫内清单注释标注真源，ServiceRows 改名时同步——W6 维护纪律） | §9.1 规则十一③ |
| R23 | iife 基线 mobile 键实测 4 个（另有 bottom-capsule-occupancy/useBatchDeleteConfirm），方案写 2 键口径不准 | 成立，采纳。node 解析确认 4 键；§11 iife 行订正（结论不变：均不在改造面） | §11 |
| R24 | dup「133 行值」与规则十三底数「23 文件 72 处」口径与实测不符（dup 实为 named 56 + shaped 139 = 195 组；扫描面内实为 21 文件 64 处） | 成立，采纳。两处底数按实测订正 | §11 dup 行、§9.1 规则十三 |

## 三、审查员标注的负责人问题（7 条）与方案的对应

| # | 问题 | 方案落点 |
|---|---|---|
| 1 | 决定 6 根枢纽通道确认 | §16.24 待确认（建议确认放行——8 文件现存消费 + 守卫 :1025 现存口径） |
| 2 | 行工厂抛错呈现位置 | 采纳接受：§1.3.4 等价前提补「工厂体不抛」+ §16.25 待确认 |
| 3 | hook 换代纪律 | 采纳建议 A：纪律条款（零新机制）；§16.26 待确认 |
| 4 | assertSavedModelUuid 并入 | 采纳建议 A：并入 W7 四处小改；§16.27 待确认 |
| 5 | C-4 族存续 | §16.28 待确认（建议 A 随桌面豁免保留，下迭代首批整改） |
| 6 | 规则十三界面层扩面 | 采纳建议 A：已落 §9.1；§16.29 待确认 |
| 7 | REGISTRY_CONSUMERS 退役 | 采纳建议 A：C4 末退役；§16.30 待确认 |

## 四、第 5 轮处理时新做的复核（本会话实跑清单）

- grep/sed 实测：域 impl jest.mock 33 处（正则补双引号形态后）与 holder 41 处；守卫 :750-755（vfs 域根 `toEqual(['impl','port'])` 实读确认，:753 才是 impl 五件）；ui-pref.port.ts:17-23（:17 interface/:18 create/:19-22 helpers——**v5 的「:20-23 实读」确系误订正，v4 原行号正确**）；agent-run.service.ts:15 与 agent-run.port.ts:26；assertSavedModelUuid 四处（provider-model.port.ts:60、impl:235-237 与 :35 的 deps 持有、desktop handlers/agent.ts:256）；assembleSearchToolContext :258/:363 与调用点 :954；iife 4 键 node 解析；session-stream-unit-manager.port.ts:23/:205；chat-prompt-tokens.service.ts:312。
- 全文 §16.x 引用 grep 校验：正文引用集合全部落在 §16 实际条目 1-30 内；第 5 轮点名的五处漂移（:26/:28/:305/:363/:470）逐一复验为 §16.6/§16.8/§16.2/§16.8/§16.22。
- 未实跑：typecheck/test/build（只读修订）。



---

# 第六轮（裁决复审）意见的处理记录（spec v7 → v8）

- 负责人裁决复审共 34 条意见（无阻断/其余分层，按严重度混排：high 2、medium 14、low 18）。处理原则不变：成立的改方案、不成立的写明理由、逐条记录。
- 证据口径：阻断与关键意见逐点复核（ui-pref.port cat -n 定分晓、run-agent-turn 三重交叉逐行、desktop C-4 五处 grep、域 impl mock/holder grep），下文标注「实读/实测」。

## 一、high（2 条，全部成立并整改）

### H1 §4.2 manager 注入清单漏 sessionKkv——末值速率静默失效
- **原文**：注入清单无 sessionKkv；port:205-210 注释「缺省即速率不落库」为测试/极简面，现状生产实参全量 runtime 恒有值（app-entry.ts:74-82），照清单注入则冻结末值速率不再落 session KKV、跨重启读不回——静默行为变化。
- **处理**：成立，采纳。§4.2 步骤 4 补 `sessionKkv: rt.sessionKkv`；§5.2 params 清单的 sessionKkv 标注「生产必传，? 保留给测试面」；§15 第 6 条验收边界补「sessionKkv 末值速率读写」。
- **改在**：§4.2 步骤 4、§5.2 manager 行、§15 第 6 条。

### H2 B12（search-config deps 统一）整改项在 v7 整体消失
- **原文**：v7 §8.2 只点名 B1-10、B11（设计豁免）、B13（账外并入），B12 search-config.manager.ts:285/349 vs :176 既无整改指令也无豁免理由——是重写时遗漏，非工作量保留项。
- **处理**：成立，采纳。B 表恢复第 11 行（重编号后）「search-config.manager.ts:285/349 vs :176——依赖通道统一为 deps 对象（manager 层内部）」，标注「v7 漏列本轮恢复，W7 整改项无豁免」；B 组测试适配面同步补 search-config 2 件。
- **改在**：§8.2 B 表第 11 行、B 组测试适配段、§12 W7。

## 二、medium 与 low（32 条；成立改方案 31 条，1 条重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| M1 | §7.3 漏三处 setRuntime 链（:58/:71/:186）+ 九处守卫行改法 + :312-314 注释 | 成立，采纳。实读确认。§7.3 表补第 1-3 处（setRuntime 链）与第 13 处（注释）；九处的守卫列统一补「守卫行改 `if (generation === 0) return`」（首帧 generation=0 不取，防 getEntry AssertionError 渲染崩溃） | §7.3 全表 |
| M2 | 界面壳改写无工单认领，C3 typecheck 硬前提无人负责 | 成立，采纳。§12 W3 单点认领「novel-master-context 九处 + 三处 setRuntime 链 + AppHandle.runtime 字段删除 + RebootWaiter/Rebootstrap 类型改写」；§13 C3 验收加两条（AppHandle 无 runtime 字段 + novel-master-context 零 runtime 引用） | §12 W3、§13 C3 |
| M3 | §4.3 db-backup 调用方引用错误（实为 StorageConfigScreen.tsx:202 传 retry 无需改）+ CloudSyncProgressScreen:133-136 注释过时 | 成立，采纳。实读确认（grep importViaPicker 唯一生产调用 StorageConfigScreen:202）。§4.3 订正调用方；§14.7 补注释更新 | §4.3、§14.7 |
| M4 | 行号三处（ui-pref create/helpers、agent-run :15/:16 与 :26、primeModelHint :282、listByProject :233） | 成立，采纳。**ui-pref 行号冲突定分晓：cat -n 实读 :17 interface、:18 create、:19-22 helpers——第 5 轮我方 grep 输出（:18 create/:19-22）系 sed 相对行号误读，第 6 轮审查员（:17/:18-21）正确，v5 的「v4 误写」声称撤回**；agent-run impl run :16（:15 是 export 行）、port :26；novel-master-context :233（listByProject）与 :282（primeModelHint）按本轮实读订正 | §6.1、§3.2/§5.2 agentRun 行、§7.2 |
| M5 | registry-rows grep 缺 setInterval；环检测无落点（stub accessor 走不到真 getEntry） | 成立，采纳。grep 符号补 setInterval；环检测落点写明：registry-rows 测试 (b) 档用真 accessor + stub 条目表，经真 getEntry 链路走构造期绑定行的 get/spread，creating 防重入抛 AssertionError 即环红 | §3.4 第 1 条 (b)、第 2 条 |
| M6 | §4.2 `createSessionRunStateService(rt.conn)` 与单 conn 族 {conn} 目标签名矛盾 | 成立，采纳。步骤 4 改 `createSessionRunStateService({conn: rt.conn})`（C7 随单 conn 族目标签名） | §4.2 步骤 4 |
| M7 | 「同 v6」引用未声明 v6 获取方式与提交顺序；v6 行体与 v7 行表有出入 | 成立，采纳。文档头加「v8 先行提交后开工；v6 = git show HEAD:…（1050fbea6）；v6 只取骨架代码，行体以本版 §3.2 行表为准」 | 文档头、§3.3 |
| M8 | RebootOutcome.resolve 字段名 runtime: T 在 T=number 后语义错位 | 成立，采纳。§7.3 第 6 处补「字段名 runtime → generation 随 W3 改名并同步 reboot-waiter.test 三处断言」；§17.12 同步 | §7.3 第 6 处、§17.12 |
| M9 | Rebootstrap 改 () => Promise<void> 与 retryAndWait 的 Promise<number> 是 TS2345（tsc 实测） | 成立，采纳。**Rebootstrap 改 `() => Promise<unknown>`**（Promise<number> 对 unknown 协变 ✓），§4.3/§7.3 第 3 处与 cloud-sync-transfer.ts:27 落点同步；本会话未独立复现 tsc（沿用审查员实测，如实标注 §17.6） | §4.3、§7.3 第 3 处 |
| M10 | §16 重构后 11 处旧编号引用漂移（§16.25/§16B-12/§16B-13/§16B-14/§16B 前言/§10.3/§10.4/§14.9/§14.11/「以下 12 条」） | 成立，采纳。**§16 引用体系统一**：全文 §16B-x 改 §16.2-N（按 16.2 实际条目 1-19 对齐：§16B-1→16.2-1、§16B-2→16.2-2、§16B-5→16.2-5、§16B-7→16.2-7、§16B-12→16.2-15、§16B-13→16.2-14、§16B-19→16.2-19、§16B-14 已裁决口径措辞改写）；「以下 12 条」→「以下 19 条」；§14.9→§14.8、§14.11→§14.10；:455 点名清单落 §12 W0 正文（不再引 §16B 前言） | 全文（§1.3/§1.4/§2.2/§2.3/§2.6/§3.3/§3.4/§8.3/§8.4/§12/§16.2） |
| M11 | §10 底数：runtime-holder「9」实为 set 17 处/17 文件（mock 9 另算）；repository「12」实为 8±；「C4 vfs/files 13 处」口径错（实为生产 get 19 处/5 文件） | 成立，采纳。§10 现状行与批次表按实测订正：runtime-holder 拆两口径（mock 9 文件随 C3、set 17 文件随 C4）；repository 8 处（ui-pref 4+repositories 2+vfs-io 1+require 1）随 C2；C4 域 impl mock 13 处维持、RuntimeHolder 生产 get 19 处/5 文件口径补注 | §10 |
| M12 | C4 末删 runtime-holder 对表清单把 useChatTabController 算进 W4（§7.1 批次列它在 W3） | 成立，采纳。对表清单修正：13 文件 = W0 1 + W2 5 + W3 2（useChatTabController/useChatTabScope）+ W4 5（useVfsEntryActions/useVfsDirNavigation/files/vfs-repository/file-history）；§7.1 批次结论与 §3.3 同步 | §3.3 薄壳段、§7.1 批次结论 |
| M13 | isSettled 调用点清单不闭合（manager 内部 8 处 + UI :54 调用行 + 测试文件） | 成立，采纳。§5.2 SessionStreamUnit 行补 manager 8 处（:319,694,721,1201,1249,1259,1583,1799）、UI :24,:54、测试文件；方向合法性（impl → lib/logic 值引先例 :114-121）已核 | §5.2 SessionStreamUnit 行 |
| M14 | 行号 ±2（loadAgentMeta :427、listByProject :233、primeModelHint :282） | 成立，采纳。§7.2/§7.3 订正 | §7.2、§7.3 |
| M15 | §8.2 表 #3 AgentTurnMessages 三重交叉只处理 Pick 成分（ConstructorParameters<typeof ChatAgentSession>[0] 与 AgentRunnerMessages 未处理）；§14.1 grep 抓不到 | 成立，采纳。表 #3 重写：① Pick 成分换 MessageRuntimeService；② ConstructorParameters 成分提 manager 层导出接口（api 层 type-import manager 向下合法）；③ AgentRunnerMessages 本体保留（已是 manager 层类型 type-import）；§14.1 验收 grep 扩 `Pick<Default|ConstructorParameters<typeof|DefaultMessageManager|…` api 层 0 命中 | §8.2 窄切片表 #3、§14.1 |
| M16 | C-4 窄化 desktop 波及面论证缺失（五处调用点未列；:158 收窄而 :167/:408 不收窄无从判断） | 成立，采纳。§8.2 C-4 段列全五处（agent.ts:158、prompt.ts:98、agent-run.service :43/:49、prompt-preview:33、session-prompt-input:54）并论证「四方法收窄后传整包 rt 结构兼容（rt.sessions/agentRegistry/state 声明类型即端口，desktop-runtime-singleton.ts:34-35）→ 五处零改动」；§8.4 第 5 项支撑第 7 项 | §8.2 C-4 段、§8.4 第 5 项 |
| M17 | §8.2 表 #1/#2/#3/#5「端口扩集」实为 no-op（成员已在现有端口，「扩」会撞重复声明） | 成立，采纳。四行改写为「换引用为 XX 端口（成员已在端口——no-op 扩集，不重复声明）」并附成员已在端口的实读证据（runtime-slice.port.ts:36-41、message-checkpoint.port.ts:19/21/29、message.port.ts:37/48/85/88） | §8.2 窄切片表 #1/#2/#3/#5 |
| M18 | 表 #6 ModelRequestService 端口不存在需新建，落点缺失 | 成立，采纳。表 #6 写明落点：api/service/provider/port/ 新 port 文件 + 进包出口（public-subpath allowlist 快照 C7 对齐） | §8.2 窄切片表 #6 |
| M19 | §16B-x 体系断链 + 编号错位（同 M10） | 同 M10 | 同 M10 |
| M20 | :28/:211「已裁决口径」虚构裁决状态（裁决 8 只说硬规则化） | 成立，采纳。两处措辞改「按违规处理（非可接受行为）」，去掉「已裁决」标记；§16.1 裁决 8 内容维持原批示（硬规则 + 核对），不添加方案自定口径 | §1.3.4、§3.4 失败呈现段 |
| M21 | :339「§16B 已裁决确认」与 §16.2 条 18 待确认矛盾；:431/:435「§16B 已选定」同构 | 成立，采纳。正文状态与 §16.2 统一：runtime-holder/规则十三扩面/REGISTRY_CONSUMERS 三处改「§16.2-18/16/17 待确认」 | §3.3、§9.1 规则十三/§9.2、§16.2 |
| M22 | §15.4「规则十五」全文无定义 | 成立，采纳。§15 第 4 条改「规则十 + 规则十一③ + 规则十二的样本全红、放行样本绿」 | §15 第 4 条 |
| M23 | 「12 域出口」无出处（实际 17 域、深引 6 域）；W0 工单无建出口任务 | 成立，采纳。§2.1 改「17 个域目录全部新增域出口，随各域批次 W1-W4 创建，无 W0 统一建出口动作」；§3.4/§9.2 同步（域根锁由 W0 摸底、逐域随出口批次改） | §2.1、§3.4、§9.2、§12 |
| M24 | W0 首批 22 行清单悬空 + §3.3 拆分对不上（5+12+3=20≠22） | 成立，采纳。§3.3 点名清单直接列 22 行（形态③ 12 服务 + 常量 2 服务 + 形态③ 3 仓储 + 形态② 5 仓储）；拆分表述把常量行计入口径 | §3.3 C1 首批清单 |
| M25 | 四处「同 v6」+ v6 在 git HEAD 未声明获取方式 | 成立，采纳。文档头「文档获取说明」（先提交 v8；v6 = git show HEAD 1050fbea6；行体以 v8 §3.2 为准） | 文档头、§3.3 |
| M26 | §16.2 前言「以下 12 条」实列 19 条 | 同 M10 | §16.2 |
| M27 | 裁决 5「五项」实列 6 项（12/13/14/19/28/25） | 成立，采纳。文档头与 §16.1 裁决 5 行的计数改「条目全部整改干净」不再写死五/六（列名已全） | 文档头、§16.1 裁决 5 |
| M28 | Pick<Default「15 行」算术混写（实测 14 行：api 6 声明+1 注释 + manager 7） | 成立，采纳。§8.2 复核段改「14 行（api 6 声明 + 1 注释 + manager 7）」；第 7 处改点（bundle 本体非 Pick 形态）保持列全 | §8.2 复核段 |
| M29 | §16.2 条 6 白名单未点名 messageTranscriptEffects | 成立，采纳。条 6 补名字 | §16.2 条 6 |
| M30 | 条 14 论据「与 demotion-stage2 撞车」按裁决 5 口径不能作为理由 | 成立，采纳。主理由改「core 无重建生命周期」，撞车改排期说明 | §8.3、§16.2 条 14 |
| R33 | 规则十底数 W6 重扫（alias 60/29 与 65/33 差额为相对与 mock 形态） | 成立，采纳。§9.1/§17.10 写明 W6 开工全量重扫落底数 | §9.1、§17.10 |
| R34 | desktop 底数 32 处无法复现（实测类型标注 34 处/全部引用 58 处） | 成立，采纳。§1.2/§17.13 按 34 处改写 | §1.2、§17.13 |
| L-其余 | 行号 ±（loadAgentMeta :427、listByProject :233、primeModelHint :282、agent-run :16/:26、desktop :22、app-entry :54-65） | 同 M4/M14 合并订正 | 同 M4/M14 |

## 三、第 6 轮处理时新做的复核（本会话实跑清单）

- cat -n / sed 实读：ui-pref.port.ts:15-23（**:17 interface、:18 create、:19-22 helpers——第 5 轮与第 6 轮审查行号矛盾以本次 cat -n 定分晓，第 5 轮我方「:18 create/:19-22」系 sed 相对行号误读**）；run-agent-turn.service.ts:90-95（AgentTurnMessages 三重交叉原文）与 :64（AgentRunnerMessages type-import 自 manager）；`interface ModelRequestService` 全仓 grep 零命中 + `class DefaultModelRequestService` 仅 model-request.manager.ts:153；desktop C-4 五处 grep
; `interface ModelRequestService` 全仓 grep 零命中 + `class DefaultModelRequestService` 仅 model-request.manager.ts:153；desktop C-4 五处 grep（agent.ts:158、prompt.ts:98、agent-run.service.ts:43/:49、prompt-preview.service.ts:33、session-prompt-input.service.ts:54——prompt-preview/session-prompt-input 两处以审查员行号为准）；session-stream-unit-manager.service.ts this.runtime 17 处与 :288/:289（tokenEstimatorFactory/yieldQuantum）；manager port:327-345 全字段；session-stream-unit-manager.port.ts:205-210（sessionKkv 缺省注释）；app-entry.ts:101-107 与 :54-65；novel-master-context.tsx:58/:71/:186/:216/:233/:238/:245/:269/:282/:287/:303/:312-314；守卫 :750-755 域根锁；StorageConfigScreen.tsx:202（importViaPicker 唯一生产调用）。
- grep 实测：域 impl jest.mock 33 处/24 文件、holder mock 41、runtime-holder mock 9 + set 17、repository mock 8±、DesktopRuntimeSingleton.get 148、DesktopNovelMasterRuntime 类型标注 34。
- 未实跑：typecheck/test/build（只读修订）；TS2345（Promise<number> ≠ Promise<void>）沿用审查员 tsc 实测（§17.6 如实标注）。

---

# 第七轮（裁决复审第二轮）意见的处理记录（spec v8 → v9）

- 第 7 轮审查共 30 条意见（high 3、medium 17、low 10）。处理原则不变。
- 证据口径：新发现项逐点复核（4 处漏网 Pick<manager 类> grep、单 conn desktop 12 处 grep、StreamTokenEstimator 消费面 :88/:95/:102 与模型成员 :5-15、isSettled 消费面 grep、端口成员覆盖 grep），两轮审查员行号冲突处（ui-pref.port、appearance persist、vfs-repository、loadAgentMeta、yieldQuantum）以本会话实读定分晓并留痕。

## 一、high（3 条，全部成立并整改）

### H1 裁决 4 收集/验收 grep 结构性漏网：api 层还有 4 处 Pick<manager 实现类>
- **原文**：run-agent-turn.service.ts:121（Pick<AgentRegistryManager, "list"|"listAgentIds"|"get">）、:148（Pick<SkillsManager, …>）、:154（Pick<PersistentPreferencesManager, …>）、resolve-preview-thinking-context.service.ts:29（Pick<PersistentPreferencesManager, …>）——方案的收集 grep（Pick<Default）与验收 grep（只列 Default 系类名）在结构上都抓不到；前三处恰是 AgentTurnRuntimePort 成员，会原样继承进手机端登记表 deps。
- **处理**：成立，采纳。本会话 grep 复核四处全部命中、三个实现类均在 manager 层（agent-registry.manager.ts:33、skills.manager.ts:119、persistent-preferences.manager.ts:27）。清零清单扩至 **11 处**（原 7 + 新 4），逐条映射：#4 AgentRegistryService 端口（agent-registry.port.ts:37/:47 已含 listAgentIds/list，get 待 W7 核对）、#8 SkillService 端口（skill.port.ts:48/:42 已含 effectiveSkills/listSkills，readSkillFile 待核对）、#9/#10 PersistentPreferences 接口（扩 getThinkingContextEnabled/getSubagentStreamEnabled）；**收集 grep 改 Pick<[A-Z]（全量实现类 Pick 形态）**；验收 grep 扩实现类标识符清单（AgentRegistryManager/SkillsManager/PersistentPreferencesManager/ChatAgentSession）。前三处随 AgentTurnRuntimePort 进入 mobile agentRun/agentTurn 行 deps（裁决 4 联动）。
- **改在**：§8.2 清零表 #4-#10、收集/验收 grep 口径、§12 W7、§14.1、§15 第 3 条。

### H2 验收 grep「DefaultXxx 在 api 层 0 命中」按字面不可满足
- **原文**：api 层工厂必须 new 实现类（chat-service-factory :29/:30/:109/:119/:166、message.service :20/:28/:31、session.service :15/:23/:26、user-vfs-turn.service :19/:49、provider-service-factory :15/:23/:58、message-checkpoint-factory :12/:19/:22/:25-26），照方案跑验收永远红。
- **处理**：成立，采纳。**验收 grep 收窄为三档口径**：① Pick<[A-Z] 与 ConstructorParameters<typeof 在 api 层 0；② 实现类标识符在 api/service/*/port/ 0；③ 实现类标识符的类型标注形态（: Default[A-Z]）在 api/service/*/impl/ 0；**豁免：工厂 new 行与 import 行**（核心包组装根的必要形态）。**同口径新增 4 处字段类型清零改点**：message.service.ts:28、session.service.ts:23、user-vfs-turn.service.ts:19、provider-service-factory.ts:23 的字段类型换端口（provider-service-factory :23 随 #7 新端口）。
- **改在**：§8.2 末段验收三档 + 字段清零清单、§14.1 第 1 条、§15 第 3 条。

### H3 单 conn 族 desktop 装配调用点未逐处列（违反裁决 1 落实要求）
- **原文**：§1.2 声称「单 conn 族的 desktop 装配行已逐处列全」，实际 §8.1 单 conn 段只有 19 个工厂定义位置无调用点行号；本轮 grep 实测 desktop 装配调用 12 处。
- **处理**：成立，采纳。§8.1 单 conn 段补 **desktop 12 处逐处行号**（create-desktop-runtime.ts:38/:39/:40/:46/:131/:154/:155/:156/:183/:184/:188/:191）与 **mobile 调用点清单**（create-mobile-runtime.ts:74/:75/:76/:81/:120/:131/:133/:181/:185/:188 + app-entry.ts:77，本会话 grep 实测）——§1.2/§8.4 第 6 项同步。
- **改在**：§8.1 单 conn 段、§1.2、§8.4 第 6 项。

## 二、medium 与 low（27 条；成立改方案 26 条，1 条重复合并）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| M1 | §1.3.3「重建只由云同步拉取与备份导入触发」不成立——App.tsx 失败屏 retry 是第三触发方（App.tsx:41 → novel-master-context:121-129 → rebuild 分支）；§14.11 手测链未覆盖 | 成立，采纳。实读确认。§1.3.3 事实补全（三条触发方，失败态业务界面全部卸载所以拆卸+懒解析对该路径同样成立）；§14.11 手测链补失败屏重试路径；§16.1 裁决 6 内容同步 | §1.3.3、§14.11、§16.1 裁决 6 |
| M2 | §4.2 estimator 声明式成员示例写错（savedModelRepo 不在消费面；实际 sessions/agentRegistry/providerModels @ stream-token-estimator.ts:88/:95/:102、模型 :5-15） | 成立，采纳。grep 复核消费面确认。步骤 4 示例改三成员并补 agentRegistry/providerModels；§7.3 第 11 处的 primeModelHint 承接对应 | §4.2 步骤 4、§7.3 第 11 处 |
| M3 | RebootOutcome 字段改名测试断言 5 处非 3 处（runtime/reboot-waiter.test.ts :49,:72,:84,:106,:174） | 成立，采纳审查员 grep 口径。§7.3 第 6 处订正 | §7.3 第 6 处 |
| M4 | §7.3 第 7 处（refreshScope）没写守卫改法，与同表不一致 | 成立，采纳。守卫行保留并改 if (generation === 0) return（screens 虽仅 ready 后挂载使守卫实际不可达，保留作一致性防线，理由写明） | §7.3 第 7 处 |
| M5 | 第 12 处 setCurrentSession 守卫丢 scope.projectId 判空（业务守卫） | 成立，采纳。守卫改合并形态 if (generation === 0 || scope.projectId == null) return | §7.3 第 12 处 |
| M6 | §1.3.4 机制引用错位（ServiceFactory.create 抛错走 promise reject → catch → failBootstrap，非 Result.err；:66-69 是 MobileRuntimeFactory 的 Result 路径） | 成立，采纳。实读 novel-master-context:189 确认。§1.3.4 写准「两类装配错误终点相同、通道不同」 | §1.3.4 |
| M7 | 第 8 处守卫理由「get('chatMessages') 会抛」不准确（懒行构造不抛、抛点在成员解析；◆ 行 spread 才在 get 时抛） | 成立，采纳。守卫理由修正（get() 构造懒行不抛、抛点在 .streamUnits() 读 deps 时刻；◆ 行 spread 才在 get() 当刻抛） | §7.3 第 8 处 |
| M8 | chatSessions 行体与「工厂体私有装配保留」冲突（sessions.service.ts:22 无从保留，应像 chatProjects 一样写明改直用 deps.sessionRepo） | 成立，采纳。§3.2 chatSessions 行补「工厂体私有装配改直用 deps.sessionRepo（同 chatProjects 口径）」 | §3.2 chatSessions 行 |
| M9 | §10 repository mock 底数订正方向反了（实测 12 jest.mock + 1 require；spec 写 7+1≈8） | 成立，采纳。审查员实测采纳（ui-pref×4、repositories×3、vfs-io×5 + require 1）；§10.3 C2 批适配 12+1 | §10、§10.3、§13 C2 |
| M10 | §10.3 域 impl mock 分域账与实测不齐（chat 9、files 9、projects 5、storage 6、cloud-sync 2、mcp 1、vfs 1） | 成立，采纳。分域账按实测改写，批次映射：C2 = storage 6 + mcp 1（W1 域）；C3 = chat 9 + projects 5（W2/W3 域）；C4 = files 9 + vfs 1（W4 域）；合计 33 ✓ | §10.3、§12 W2/W3/W4、§13 |
| M11 | C1 首批批次缝隙：storage/cloudSync/agents/smartSortRule 四行的最终态行体引用 W1 才登记的行（dbBackup/yamlDocumentManager），C1 键集不含则编译不过 | 成立，采纳。四行的 C1 中间态行体用现 deps 成员名（形态 3 现工厂 + 现成员名 + get 现取）；dbBackup/yamlDocumentManager 两行提前进 C1（dbBackup 现工厂现签名可直接登记；yamlDocumentManager 静态直包形态 2）——首批从 22 行改 24 行 | §3.3 C1 清单、§12 W0、§13 C1 |
| M12 | isSettled 测试消费面多列（实测仅 1 条注释无实际调用） | 成立，采纳。审查员 grep 采纳；测试文件项从清单删、注释提及如实记录 | §5.2 SessionStreamUnit 行 |
| M13 | notifications 改 deps 在 manager 内 7 个使用点未逐处列（:426/:431/:1505/:1512/:1559/:1564/:1816，另 :1172 注释） | 成立，采纳。grep 复核确认。§5.1/§5.2 manager 行补使用点枚举 | §5.1 notifications 行、§5.2 manager 行 |
| M14 | §16.2-12 乱码注释实测不存在（iconv 通过、replacement 0，可能已修复） | 成立，采纳审查员实测。乱码项从 §16.2-12 撤下（该条只剩 eslint 死 glob），§8.2 同步撤下 | §8.2 末段、§16.2 条 12 |
| M15 | §16.2-8 替代做法「豁免不改（组件继续拿 runtime）」与裁决 2 矛盾 | 成立，采纳。替代项改「无（裁决 2 已排除）」 | §16.2 条 8 |
| M16 | YamlDocumentManager 工厂化未进 §5 清单（静态对象 @ yaml-document.manager.ts:17） | 成立，采纳。§5.2 补行（静态对象 → 工厂 + 行 yamlDocumentManager；消费方 agents:16、smart-sort-rule:8） | §5.2 新行 |
| M17 | 行号漂移组（ui-pref create/helpers、appearance persist、vfs-repository :19、yieldQuantum :287） | 成立，采纳。ui-pref 定分晓：cat -n 与审查员 sed 证据一致（create :18、helpers :19-22——第 5 轮我方与第 7 轮审查员意见正文的 :17/:18-21 均系行窗误读，v9 按证据恢复）；appearance persist 签名 :15（:14 为空行——审查员 :14 系区间首行误读，本会话 sed :13-17 实读留痕）；vfs-repository 首处 :19；yieldQuantum 默认 :287（tokenEstimatorFactory :288） | §3.2/§5.1/§5.2/§6.1/§7.1 行号订正、review-record 第七节留痕 |
| M18 | 单 conn 族 mobile 调用点缺（同 H3 的 mobile 侧） | 同 H3 | 同 H3 |
| M19 | 行号 ±2（desktop agent-run :20 非 :22、OrThrow :42-43/:48-49、runChildAgent :281 非 :282） | 成立，采纳审查员实测。三处订正 | §8.2 第 3 条、§8.4 第 2 项 |
| M20 | 守卫 W0 豁免漏「域出口裸引」形态：C2-C6 窗口 PORT_CONSUMERS 断言打红按决定 6 主通道写的引用（ChatTabProvider:47 现引 port 靠 chat/ 前瞻放行；该断言 C4 才退役） | 成立，采纳。W0 豁免第三项：DOMAIN_SERVICE_IMPORT 改只拦 (impl|port)/ 深引形态（域出口裸引放行）——该断言与规则十对齐；C4 REGISTRY_CONSUMERS 退役后此适配随块退役 | §9.2 T-U1 行、§13 C1 |
| M21 | §14.10 三处指错（手工键映射在 §14.9 非 §14.10） | 成立，采纳。三处（:136/:161/:208）改 §14.9 | §3.2/§3.3 行注 |
| M22 | §9.1 三处悬空（v8 §9 无 9.1 小节） | 成立，采纳。§9 恢复 9.1/9.2 小节结构 | §9 |
| M23 | §16.2 条 16/17 措辞违背裁决 9 人话要求；条 4/18 依赖批次代号 | 成立，采纳。条 16/17 人话展开；条 4/18 减批次代号改人话 | §16.2 条 4/16/17/18 |
| M24 | §16.2-6 错引（assertSavedModelUuid 行尾引界面名单条目） | 成立，采纳。行尾引用改指向新确认条目 §16.2-20 | §8.2 第 12 组行、§16.2-20（新增） |
| M25 | assertSavedModelUuid 代号三叫法矛盾（表行 12/§8.4 B12/§16.1 B13） | 成立，采纳。统一称「账外组（assertSavedModelUuid）」——删 B12/B13 代号，表行序号不作为代号 | §8.2/§8.4/§12 W7/§16.1 |
| M26 | §16.1 裁决 3 落点 §10.4 指不对（80 处在 §10 第 5 条） | 成立，采纳。落点改「§10 第 5 条」 | §16.1 裁决 3 |
| M27 | novel-master-context:40-47 过时注释未列文档同步 | 成立，采纳。§14.7 补 | §14.7 |
| M28 | §16B 体系断链（同 M10 的旧记号清残留） | 同 M10 | 同 M10 |
| M29 | §16.2 条 16/17 措辞（同 M23） | 同 M23 | 同 M23 |
| M30 | :28/:211 已裁决口径虚构（同 M20） | 同 M20 | 同 M20 |
| M31 | :339/:431/:435 状态矛盾（同 M21） | 同 M21 | 同 M21 |
| M32 | §15.4 规则十五不存在（同 M22） | 同 M22 | 同 M22 |
| M33 | 「12 域出口」（同 M23） | 同 M23 | 同 M23 |
| M34 | 首批 22 行（同 M11/M24） | 同 M11/M24 | 同 M11/M24 |
| L1 | 裁决 5 计数「五项」实列 6 项 | 成立，采纳。措辞改「裁决 5 点名的条目全部整改干净」不写死数字 | 文档头、§16.1 |
| L2 | Pick<Default 15 行口径（实测 14 行） | v8 已订正（确认） | — |
| L3 | 条 6 白名单点名 | v8 已修（确认） | — |
| L4 | 条 14 撞车论据 | v9 按 M30 修订 | §8.3/§16.2 条 14 |
| L5 | 规则十 W6 重扫 | v8 已写（确认） | — |

## 三、第 7 轮处理时新做的复核（本会话实跑清单）

- grep 实测：Pick<(AgentRegistryManager|SkillsManager|PersistentPreferencesManager) 四处漏网（run-agent-turn:121/:148/:154、resolve-preview-thinking-context:29）；三实现类 class 声明行（agent-registry.manager.ts:33、skills.manager.ts:119、persistent-preferences.manager.ts:27）；端口成员覆盖（agent-registry.port.ts:37/:47 已含 listAgentIds/list、skill.port.ts:42/:48 已含 listSkills/readSkillFile——effectiveSkills :48）；desktop 单 conn 12 处（create-desktop-runtime.ts:38/:39/:40/:46/:131/:154/:155/:156/:183/:184/:188/:191）；mobile 单 conn 调用点（create-mobile-runtime.ts:74/:75/:76/:81/:120/:131/:133/:181/:185/:188、app-entry:77）；desktop C-4 五处 grep；域 impl mock 分域账 grep；isSettled 消费面 grep（manager 8 处 + UI :24/:54 + 测试仅注释）；AgentFinishedNotification 在 manager impl 的 7 个使用点 grep。
- 行号冲突定分晓：ui-pref.port（cat -n :17/:18/:19-22——第 7 轮审查员意见正文 :17/:18-21 与其自身 sed 证据 :18/:19-22 矛盾，以证据为准）、appearance.service（sed :13-17——persist 签名 :15、:16 是 write 实参；第 7 轮审查员的 :14 为区间首行误读）、vfs-repository.service（:19 首处）、useChatTabScope（:427 loadAgentMeta）、session-stream-unit-manager（:287 yieldQuantum 默认/:288 estimator）。
- 未实跑：typecheck/test/build（只读修订）。

---

# 第八轮（裁决复审第三轮）意见的处理记录（spec v9 → v10）

- 第 8 轮审查共 31 条意见（high 5、medium 13、low 13——含多条基于 v7 快照的重复项，已按 v8/v9 现文本核对后归类）。
- 证据口径：冲突点逐点复核（ui-pref.port sed :16-22 cat -n、projects.service sed :19-29、session-fs.service sed :13-17、chat-service-factory od -c 字节级、desktop-runtime-singleton 行号），下文标注「实读/实测」。

## 一、high（5 条，全部成立并整改）

### H1 C1 首批 24 行的行体缺口：8 行最终态行体与 W1 前 impl 签名对不上 + 勘误残句
- **原文**：C1 首批只给四行「现成员名」中间态，其余八行（appearance/chatConfig/updates/usageStats/providers/search/mcp/skills）按最终态行体登记与现行 impl deps 签名对不上（service-factory.ts:27-38 实读：appearance {store}、chatConfig {preferences, compaction, store}…）；清单正文残留自相矛盾的勘误残句（promptPreview/sessionLifecycle 不在 C1 却被引用）。
- **处理**：成立，采纳。§3.3 C1 清单重写为逐行行体表：12 服务行全部「现成员名 + get 现取」（appearance {store: get('uiPref')}、chatConfig 三成员现名、updates {store}、usageStats {usageStats}、providers 五成员现名、search {store}、mcp 现名、skills 现四成员——不含 W4 才加入的 vfsIoRepo）；删除勘误残句；24 行构成理顺（12 形态 3 + 2 常量 + 8 仓储）。
- **改在**：§3.3 C1 首批清单（重写）。

### H2 工单批次互斥：workplaceBlock 行 W4 才真化，useChatTabController 的清零定死 W3
- **原文**：useChatTabController.ts:28 的 RuntimeHolder 清零定死 W3，但着落服务 workplaceBlock 行在 §12 W4 才真化；C1 首批也不含 workplaceBlock——ServiceRows 锁死后 W3 时 get('workplaceBlock') 无法编译。
- **处理**：成立，采纳审查员建议前者：**workplaceBlock 行提前进 W3 真化**（deps sessionKkv 是 C1 条目、projectComposerStatus W3 同批真化，依赖可满足）；§13 C3 批内动作同步；W4 工单去 workplaceBlock。
- **改在**：§3.2 workplaceBlock 行注、§12 W3/W4、§13 C3。

### H3 实现类引用清零的验收三档按字面不可执行 + 漏第 5 处字段（session-fs.service.ts:15）
- **原文**：① Pick<[A-Z] 会命中大量合法模型 Pick（attachment-chip:63/:132、agent-prompt-layout:56/:63、provider:33、preset-templates:108）与端口仓储 Pick（count-prompt-llm-input-params:15、run-agent-turn:131、resolve-preview-thinking-context:31/:33）；② port 目录断言命中注释文字（session-fs/port:24）；③ 类型标注形态命中本文件声明的 Default* 类型名（provider-model.service:50 的 deps、vfs-io.service:49 的 options）。
- **处理**：成立，采纳。三档精确化：**实现类标识符枚举清单**（九个：DefaultSessionManager/DefaultMessageManager/DefaultMessageCheckpointService/DefaultModelRequestService/DefaultMessageRollbackService/AgentRegistryManager/SkillsManager/PersistentPreferencesManager/ChatAgentSession）；**档 1 废弃 Pick<[A-Z] 字面**（模型 Pick 与端口仓储 Pick 是决定 4 明文许可形态）；**档 2 = 九标识符在 api/service/*/port/ 剥注释后 0**；**档 3 = 类型标注形态（: DefaultXxx）在 impl/bundle 声明 0，豁免 new/import 与本文件声明类型名**。**补第 5 处字段清零**：session-fs.service.ts:**:15**（readonly messageRollback: DefaultMessageRollbackService——本会话 sed 实读确认，实现类 @ message-rollback.manager.ts:61）；api 层字段清零清单从 4 处扩 **5 处**。
- **改在**：§8.2 末段三档 + 字段清单 5 处、§14.1 第 1 条、§15 第 3 条、§16.1 裁决 4。

## 二、medium 与 low（29 条；成立改方案 28 条，1 条重复）

| # | 原文（摘） | 处理 | 改在 |
|---|---|---|---|
| M1 | manager params 漏 tokenEstimatorFactory 与 yieldQuantum（impl:288/:289 实读） | v8 §5.2 已补两者（本轮意见基于 v7 快照——核对 v8 文本确认已含）；本轮补充：yieldQuantum 默认值行号订正 :287（v8 写 :289 偏一） | §5.2 manager 行、§3.2 |
| M2 | §7.3 九处守卫行 + :312-314 注释 | v8 §7.3 已补（本轮意见基于 v7 快照）；本轮补充：第 7 处守卫、第 12 处 projectId 合并守卫、第 8 处理由修正（见 M4/M5/M7 合并行） | §7.3 |
| M3 | 界面壳改写无工单认领 | v8 已修（W3 单点认领 + C3 验收两条——确认） | — |
| M4 | db-backup 调用方引用错误 + CloudSyncProgressScreen 注释 | v8 已修（确认）；行号订正 :132-134 | §4.3、§14.7 |
| M5 | RebootOutcome 测试 5 处非 3 处 | 同 M3（第 7 轮意见） | §7.3 第 6 处 |
| M6 | §1.3.4 机制引用错位 | 成立，采纳（第 7 轮遗漏，本轮补）：写准「ServiceFactory.create 抛错沿 Promise reject → catch → failBootstrap；:66-69 是 MobileRuntimeFactory 的 Result.err 路径——终点相同通道不同」 | §1.3.4 |
| M7 | 第 8 处守卫理由不准确 | 成立，采纳（第 7 轮遗漏，本轮补）：get() 构造懒行不抛、抛点在成员解析；◆ 行 spread 才在 get() 当刻抛 | §7.3 第 8 处 |
| M8 | chatSessions 行体缺「改直用 deps.sessionRepo」句 | 成立，采纳（第 7 轮遗漏，本轮补） | §3.2 chatSessions 行 |
| M9 | repository mock 底数反了 | 同 M9（第 7 轮 H 表已订 12+1；本轮审查员实测一致确认） | §10/§10.3 |
| M10 | 域 impl mock 分域账不齐（chat 9/files 9/projects 5/storage 6/cloud-sync 2/mcp 1/vfs 1） | 成立，采纳审查员分域实测。批次映射重排：C2 = storage 6 + mcp 1；C3 = chat 9 + projects 5 + **cloud-sync 2**；C4 = files 9 + vfs 1（合计 33 ✓，v8 的 C3 8/C4 13 与分域实测不齐已订正） | §10.3、§12 W2/W3/W4、§13 C2-C4 |
| M11 | C1 批次缝隙（storage/cloudSync/agents/smartSortRule 引 W1 行） | 同 H1（四行 C1 中间态行体已点名） | §3.3 |
| M12 | isSettled 测试消费面多列 | 成立，采纳（第 7 轮遗漏，本轮补删） | §5.2 SessionStreamUnit 行 |
| M13 | manager notifications 7 使用点未列 | 成立，采纳（第 7 轮遗漏，本轮补枚举） | §5.1/§5.2 manager 行 |
| M14 | mojibake 实测不存在 | **反转**：第 8 轮审查员 od -c 字节级证实乱码仍在（第 7 轮审查员的 iconv 校验只验 UTF-8 合法性）。乱码项恢复为「存在，随 W7 同文件重写修复（裁决 5 点名整改在同文件，零额外成本）」；§16.2-12 恢复乱码项 | §8.2 末段、§16.2 条 12 |
| M15 | 条 8 替代与裁决 2 矛盾 | 成立，采纳（第 7 轮遗漏，本轮补）：替代改「无（裁决 2 已排除）」 | §16.2 条 8 |
| M16 | YamlDocumentManager 工厂化未进 §5 清单 | 成立，采纳（v9 已在 §5.2 末行——确认；本轮补充消费方行号 agents:16/smart-sort:8 已在） | §5.2 |
| M17 | 行号漂移组（ui-pref create :18、persist :14-21、vfs-repository :19、yieldQuantum :287） | 成立，采纳审查员本轮 grep 实测（与第 6 轮 cat -n 一致——**第 7 轮审查员正文的 :17/:18-21 与其自身 sed 证据 :18/:19-22 矛盾，以证据为准**）；appearance persist 签名 :15（:14 空行）、vfs-repository :19、yieldQuantum :287 全部订正 | §6.1、§3.2/§5.1/§5.2/§7.1 行注、review-record 第七节留痕 |
| M18 | 单 conn mobile 调用点缺 | 同 H3（mobile 清单已列） | 同 H3 |
| M19 | 行号 ±2（desktop :20、OrThrow :42-43/:48-49、runChildAgent :281） | 成立，采纳审查员实测。三处订正 | §8.2 第 3 条、§8.4 第 2 项 |
| M20 | W0 豁免漏域出口裸引形态（node 实测域出口裸引判 RED） | 成立，采纳。W0 第三项豁免：DOMAIN_SERVICE_IMPORT 改只拦 (impl|port)/ 深引（域出口裸引放行）；C4 随 REGISTRY_CONSUMERS 退役 | §9.2 T-U1 行、§13 C1 |
| M21 | §14.10 三处指错 | 成立，采纳。三处改 §14.9 | §3.2/§3.3 行注 |
| M22 | §9.1 悬空 | 成立，采纳。§9 恢复 9.1/9.2 小节 | §9 |
| M23 | 条 16/17 措辞违背裁决 9；条 4/18 批次代号 | 成立，采纳。条 16/17 人话展开；条 4/18 去批次代号 | §16.2 条 4/16/17/18 |
| M24 | §16.2-6 错引 | 成立，采纳。行尾引用改 §16.2-20 | §8.2 第 12 组行、§16.2-20 |
| M25 | 代号三叫法矛盾（表 12/§8.4 B12/§16.1 B13） | 成立，采纳。统一「账外组（assertSavedModelUuid）」，删 B12/B13 代号 | §8.2/§8.4/§12 W7/§16.1 |
| M26 | §10.4 指错 | 成立，采纳。落点改「§10 第 5 条」 | §16.1 裁决 3 |
| M27 | :40-47 注释未列文档同步 | 成立，采纳。§14.7 补 | §14.7 |
| M28 | §16B 断链 | v9 已统一 §16.2-N（确认——本轮 grep §16B = 1 处在文档头历史描述，非活引用） | — |
| M29 | 条 16/17 措辞 | 同 M23 | 同 M23 |
| M30 | :28/:211 已裁决口径虚构 | 同 M20（v8 已改「按违规处理非可接受行为」——确认无「已裁决」字样） | — |
| M31 | :339/:431/:435 状态矛盾 | 同 M21（v9 已统一「§16.2-N 待确认」） | — |
| M32 | §15.4 规则十五 | v9 已改「规则十+十一③+十二」（确认） | — |
| M33 | 「12 域出口」 | v9 已改「17 域随批次」+ W0 无建出口任务（确认） | — |
| M34 | 首批 22 行 | 同 H1/M11（v10 改 24 行点名） | §3.3 |
| L1 | 裁决 5 计数 | v10 文档头改「裁决 5 点名的条目」不写死数字 | 文档头 |
| L2 | Pick<Default 15 行口径 | v8 已订 14 行（确认） | — |
| L3-L5 | 条 6 白名单/条 14 撞车/规则十重扫 | v8/v9 已修（确认） | — |

## 三、第 8 轮处理时新做的复核（本会话实跑清单）

- cat -n / sed 实读：ui-pref.port.ts:16-22（**:17 interface、:18 create、:19-22 helpers——第 7 轮审查员意见正文 :17/:18-21 与其自身 sed 证据 :18/:19-22 矛盾，以证据为准，维持 v9 现写法**）；projects.service.ts:19-29（工厂 :20、私有装配 :21——v7/v8 写 :25-31 系早期版本行号，订正）；session-fs.service.ts:13-17（**:15** readonly messageRollback: DefaultMessageRollbackService——第 5 处字段清零点，实现类 @ message-rollback.manager.ts:61）；chat-service-factory.ts:73-76 od -c（**乱码字节级证实仍在**：e6 9d a9 e6 96 bf e6 b4 96 e9 8d 8a e7 ac ba e2 82 ac 3f = UTF-8 编码的「杩斿洖鍊笺€?」——第 7 轮审查员的 iconv 校验只验 UTF-8 合法性、验不出 GBK 误解码回存的语义乱码，第 7 轮审查员的「已不存在」结论撤回）。
- 沿用审查员本轮实测并标注：域 impl mock 分域账（chat 9/files 9/projects 5/storage 6/cloud-sync 2/mcp 1/vfs 1 = 33）、repository mock 12+1、isSettled 测试仅注释、desktop C-4 五处、AgentFinishedNotification 7 使用点。
- 未实跑：typecheck/test/build（只读修订）。