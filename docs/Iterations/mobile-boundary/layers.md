# mobile-boundary/layers：lib 内分层归位方案（hooks 禁引 manager/repository + lib/common 解散 + lib/platform 新建）

> 迭代目录：`docs/Iterations/mobile-boundary/`；工作分支 `refactor/2.0-mobile-api`（worktree `D:/worktree/mobile-api`）。
> 本文件是 plan.md（v3，界面层↔核心包边界）的下一层：负责人已定 lib 五层规则（service / manager / repository / logic / hooks / platform），本轮把「界面与 hooks 直引 lib/manager、lib/repository」和「lib/common 解散」一次收口。hooks 层守卫范围是 plan.md §8 开放问题 2 预告的「下一轮」，本文即那一轮。

## 0. 负责人已定规则（本轮输入，不得更改）

- `lib/service`：业务层，界面调服务的唯一入口。
- `lib/manager`：有业务规则且要读写或编排仓储；`lib/repository`：存取。两层是业务/数据层的内部结构，**界面和 hooks 都不许直接引用**。
- `lib/logic`：纯函数业务工具，不读写、不存状态。
- `lib/hooks`：表现层助手，只许引 service / hooks / logic / platform。
- `lib/platform`：新建，只放手机上才有意义的平台工具（让出事件循环、导航回调槽、开发期耗时打点、内嵌网页资源地址）；**不许引 service、manager、repository**。
- 界面层（screens、components、ui、shell）只许引 `@/lib/service`、`@/lib/hooks`、`@/lib/logic`、`@/lib/platform`。
- `lib/common` 目录解散：业务纯函数→logic 对应功能目录；平台工具→platform；html.ts 是 core `Text.escapeHtml` 的镜像，挪到输入框网页桥接代码旁并注明镜像来源。
- 判定口径：叫 manager 但不带读写、不带状态、只服务界面 = 放错位置的表现层逻辑，搬 hooks/logic；真有业务规则并读写仓储 = 界面改走 lib/service 去用它。
- 硬约束：不改运行行为；不删测试不弱断言；替身改替身包内文件；守卫只能加严；不 git 写操作；packages/core 只读。

## 1. 结论摘要

- 违规盘点实测（2026-12-08 本 worktree，rg 全量扫描）：界面层直引 `@/lib/manager` **8 文件**（shell 1、screens 4、components 3）、直引 `@/lib/repository` **3 文件**（其中 ChatTabProvider 与 SubagentSessionScreen 的两条是**死引用**——richText 已改道 `Services.get().chatConfig.richText.read`，正文零使用，直接删）；lib/hooks 引 manager **15 处 / 10 文件**、引 repository **4 处 / 3 文件**——与前盘点 8+3、15+4 吻合。`lib/common` 实测 **10 个文件**（比前盘点的 8 多出 `app-log.ts`、`model-key.ts`，以实测为准），src 引用方 35 文件、`__tests__` 21 文件、web 源 1 文件。
- 处置总形态：**不造薄门面、全部硬切**（nm-code-style §9.7）。10 件 lib/common 按性质搬 platform（6 件）/logic（4 件）；lib/manager 里 7 件**整文件搬迁**进 service 层（namespace、类型名、签名全部原样保留，纯文件搬家，调用点只改 import 路径）；`agent-activity` 与 `agent-finished-notification` 保留 manager（真业务单例），前者经 `ServiceSet` 加窄成员出口、后者已有 `Services.get().notifications`；`runtime.port.ts` 保留 manager（契约类型，bootstrap/service 合法消费，界面经既有 `AppHandle` 取类型）。`lib/common` 目录清空删除。
- 新增守卫（片6，一次落地）：界面层与 lib/hooks 禁 import `@/lib/manager|repository`（含 type）、lib/platform 禁引 service/manager/repository、`src/lib/common` 目录不存在；三处既有迁移债登记**清账退役**（webview-asset-uri 的 impl 直引债、session-lifecycle 与 user-vfs-turn 的 manager→service 债）——全部是加严方向。
- 行为不变性：搬迁件的 namespace 与成员签名逐字不动；hooks 继续经 holder 取 runtime 构造老式服务（plan.md §10-5、评审新7 认可的形态，holder 只是换了家）；唯一的表达式级改动是 webview-asset-uri 内联 `RnFileIo.toFileUri` 的两行等价实现（platform 禁引 repository，镜像并注明来源，与 html.ts 同款先例）。

## 2. 盘点证据（本次实跑的命令与结果）

- 界面层 manager：`rg -n "from '@/lib/manager" src/{screens,components,ui,shell,bootstrap} src/App.tsx` → 界面 8 文件 + bootstrap 3 文件（bootstrap 是装配起点，红线允许，不算违规，见 plan.md §3.5）。
- 界面层 repository：同上命令 → 3 文件；`rg -n "Repositories\.|APP_UI_KEY_CHAT_RICH_TEXT"` 对 ChatTabProvider / SubagentSessionScreen 零命中 → 两条 import 为死引用。
- hooks：`rg -n "lib/manager" src/lib/hooks`（15 条 import）/ `rg -n "lib/repository" src/lib/hooks`（4 条）。
- lib/common：`find src/lib/common -type f`（10 文件）；`rg -l "lib/common/<模块>" src __tests__ test-utils scripts` 逐模块列引用方。
- 相对路径形态：`rg "from\s+['\"](\.\./)+(manager|common)/" src` 零命中——全部引用走 `@/` 别名，引用方清单无遗漏。
- 守卫现状：`__tests__/chat-sessions-static-guard.test.ts:1124-1174`（mobile-boundary §8 四规则 describe）、`:547`（MIGRATION_DEBT_MOVED_IMPL 含 webview-asset-uri）、`:536`（MIGRATION_DEBT_MANAGER_SERVICE 含 session-lifecycle / user-vfs-turn / runtime.port）、`:620`/`:708-709`（lib/common 清单断言）、`:711`（lib/service/vfs toEqual 清单）；`__tests__/lib/placement-rules.test.ts:72-79`（ALLOWED_RN_API_FILES 含 lib/common/webview-asset-uri）；`__tests__/settings-copy-static-guard.test.ts:45,58`（两条文案登记按路径点名）。

## 3. 逐项判定

### 3.1 界面层直引 manager（8 文件）

| 文件:行 | 引什么 | 判定 | 处置 |
|---|---|---|---|
| `shell/navigation/RootNavigator.tsx:10,162` | `navigationContainerRef`（挂到 NavigationContainer） | 导航回调槽，平台工具（负责人 platform 清单点名） | 文件搬 `lib/platform/navigation-container-ref.ts`，改 import 路径 |
| `screens/cloud-sync/CloudSyncStorageScreen.tsx:15,165-166`、`screens/storage/StorageConfigScreen.tsx:24,69-70`、`screens/chat/SessionDetailScreen.tsx:34,149`、`components/chat/ChatTabProvider.tsx:57,375-376` | `agentActivity.isActive()/subscribe()` | 真业务进程级标记：storage/cloud-sync 服务同用（`lib/service/storage/storage.service.ts`、`db-backup.service.ts`、`cloud-sync-coordinator.ts`、`session-stream-unit-manager.service.ts`），不是「只服务界面」→ 留 manager，界面走 service | `ServiceSet` 加窄成员 `agentActivity: Pick<typeof agentActivity,'isActive'\|'subscribe'>`（service-factory 装配，notifications 同款），四文件改 `Services.get().agentActivity.*`；四文件均已在守卫 REGISTRY_CONSUMERS 清单内，注册表双向 toEqual 不动 |
| `screens/chat/ChatTabScreen.tsx:24,293,302`、`components/vfs/FileMarkdownPreview.tsx:16,181,208,228` | `ChatComposerDraft.readState / refreshComposerAnnotateChips` | 真业务（内存 Map + `composer_draft_json` 落库 + 订阅链，`chat-composer-draft.ts` 头注）→ 留业务层，界面走 service | 整文件搬 `lib/service/chat/composer-draft.service.ts`（namespace `ChatComposerDraft` 原样），界面/hook 改 import 路径即用（它本来就是参数注入形态，签名不动） |
| `components/app/novel-master-context.tsx:12-13,19` | `MobileScope`+`MobileScopeSnapshot`、`MobileNovelMasterRuntime`（type）、`AgentFinishedNotification` | MobileScope 是真业务（读写 `runtime.state` 指针，`mobile-scope.manager.ts:37-95`）→ 搬 service；runtime 契约留 manager，类型经 `AppHandle`（`bootstrap/app-entry.ts:32` 已导出「界面壳据此点亮 React 状态」）；AgentFinishedNotification 已在 `ServiceSet.notifications`（`service-set.port.ts:36`、`service-factory.ts:3`） | MobileScope 整文件搬 `lib/service/scope/scope.service.ts`（namespace 与 `MobileScopeSnapshot` 类型名原样，`load(runtime)` 参数注入形态不动，context 继续传自己的 state runtime，零行为差）；:19 改 `Services.get().notifications`（:251 调用点同步）；:11/:13 的类型 import 改 `AppHandle['appUi']` / `AppHandle['runtime']`（规则二唯一 bootstrap 入口自带类型，见开放问题 2） |

### 3.2 界面层直引 repository（3 文件）

| 文件:行 | 引什么 | 判定 | 处置 |
|---|---|---|---|
| `components/chat/ChatTabProvider.tsx:62-63`、`screens/chat/SubagentSessionScreen.tsx:43-44` | `APP_UI_KEY_CHAT_RICH_TEXT`、`Repositories` | **死引用**：richText 读已改道 `Services.get().chatConfig.richText.read()`（ChatTabProvider:406、SubagentSessionScreen:135），正文对两符号零使用（实跑 `rg "Repositories\.|APP_UI_KEY_CHAT_RICH_TEXT"` 零命中） | 删两条 import（nm-code-style §4.1 假引用清零），同时 mobile-boundary 规则四的现存违规归零 |
| `components/app/novel-master-context.tsx:11` | `UiPrefStore`（type，context value 的 `appUi` 字段） | port 契约类型，界面不该直引 repository | `service-set.port.ts` 尾部 `export type {UiPrefStore} from '@/lib/repository/port/ui-pref.port'`（「类型走 port」既有口径，service-factory:5 已有同款 type import），context 改从 port 取；或直接 `AppHandle['appUi']`，两择一、实现取一 |

### 3.3 lib/hooks 引 manager（15 处 / 10 文件）

| 文件:行 | 引什么 | 判定 | 处置 |
|---|---|---|---|
| `hooks/chat/useChatComposerController.ts:47`、`useChatTabController.ts:18`、`useChatTabMessageActions.ts:20`、`useChatTabScope.ts:19`、`hooks/vfs/useVfsDirNavigation.ts:12`、`useVfsEntryActions.ts:14`、`useVfsTransfer.ts:19` | `RuntimeHolder`（lib 取 runtime 唯一口，src 消费方实测仅 bootstrap/service/hooks，**无 manager 消费方**） | holder 本体不是业务编排，是 lib 层取 runtime 的基础设施；hooks→service 合法而 hooks→manager 违规 → 整文件搬 service | `lib/manager/runtime-holder.ts` → `lib/service/runtime-holder.ts`（namespace `RuntimeHolder` 原样；七 hook + bootstrap + 五个 service 文件改 import 路径；hooks 经 holder 用 core 值的形态是 plan.md 评审新7 明示合法，不在本轮重写） |
| `hooks/chat/useChatComposerController.ts:49`、`useChatTabMessageActions.ts:19` | `ChatComposerDraft`（readState/writeState/hydrateFromDb/subscribe/applyComposerStatusAttachmentsReplace/clear） | 业务层内部件，hooks 走 service | 随 3.1 搬 `lib/service/chat/composer-draft.service.ts`，hook 改 import 路径，调用形态零改动（`runtime.sessions` 装配实参照旧，chat-tab-provider-static-guard 的「恰 3 处」断言不受影响） |
| `hooks/chat/useChatTabScope.ts:27,118` | `SessionLifecycleManager.evict`（删除流清内存） | 真业务编排（标记→清内存→后台清理）→ 搬 service | `lib/manager/session-lifecycle.manager.ts` → `lib/service/chat/session-lifecycle.service.ts`（namespace 原样）；hook 与 `sessions.service.ts:11` 改 import；**manager→service 迁移债 `MIGRATION_DEBT_MANAGER_SERVICE` 对应行退役（加严）** |
| `hooks/vfs/useVfsDirNavigation.ts:13`、`useVfsEntryActions.ts:15` | `VfsListManager` / `VfsEntryManager`（列表装配、条目写编排） | 真业务（vfs-entry 直引 `Repositories`，头部自述「写操作编排」）→ 搬 service（消费方仅这两 hook + 各自测试） | → `lib/service/vfs/vfs-list.service.ts`、`lib/service/vfs/vfs-entry.service.ts`（namespace 原样；vfs-entry 内部 `Repositories`/`user-vfs-turn` 引用随搬改路径） |
| `hooks/vfs/useVfsFileManager.ts:24,164` | `navigationContainerRef`（编程式导航） | 平台导航回调槽 | 随片1 搬 platform，改路径 |
| `hooks/common/use-bottom-capsule-occupancy.ts:6` | `bottomCapsuleOccupancy`（底部胶囊占用登记） | 无读写、无业务规则、只服务界面（MainTabBar 让位 / 批量胶囊替换）= 负责人口径里「放错位置的表现层逻辑」；有状态（owner + listeners）故不入 logic，入 hooks（rn-style：回调登记处住 `lib/hooks/<功能>`） | `lib/manager/bottom-capsule-occupancy.ts` → `lib/hooks/common/bottom-capsule-occupancy.ts`（零 import，纯搬）；消费方 `BatchMode.tsx`、`MainTabBar.tsx`、同目录 hook 改路径 |
| `hooks/common/useMobileScope.ts:5` | `MobileScopeSnapshot`（type） | 类型随 MobileScope 搬 service | 改 `import type {MobileScopeSnapshot} from '@/lib/service/scope/scope.service'` |

### 3.4 lib/hooks 引 repository（4 处 / 3 文件）

| 文件:行 | 引什么 | 判定 | 处置 |
|---|---|---|---|
| `hooks/vfs/useVfsDirNavigation.ts:11,143` | `Repositories.get().vfs.refreshRuleSnapshot({sessionId, sessionKkv, workplace})` | hooks 直捅仓储盲口 | 新建 `lib/service/vfs/vfs-repository.service.ts`（namespace `VfsRepositoryApi`）：`refreshRuleSnapshot({sessionId, rootPath})` 内部经 holder 取 `sessionKkv`/`workplace` 后委托仓储，同参委托、返回值与错误通道不变；hook 改调服务 |
| `hooks/vfs/useVfsTransfer.ts:18,118,143,155,194-195` | `Repositories.get().vfsIo.{importBytes, pickImportBytes, exportBytes}` | 同上 | 并入 `VfsRepositoryApi`：`importBytes({format, targetDir, bytes, fileName, confirmed})` / `pickImportBytes(format)` / `exportBytes(params)`，io 由服务内经 holder 取（评审新7：io 参数是 core 类型，服务内取 core 值合法） |
| `hooks/vfs/useVfsTransfer.ts:21` | `ExportBytesParams`（type，repository/port） | 类型不外漏 | `vfs-repository.service.ts` 内 `export type {ExportBytesParams} from '@/lib/repository/port/vfs-io.port'`（service→repository type 合法，service-factory:5 先例），hook 改从服务取 |
| `hooks/chat/useChatTabScope.ts:34` | `UiPrefStore`（type，props 形参） | 类型不外漏 | 同 3.2：`service-set.port.ts` re-export，hook 改从 port 取 |

### 3.5 lib/common 解散（实测 10 文件，比前盘点多 2）

| 文件 | 定性依据 | 去处 |
|---|---|---|
| `yield-quantum.ts` | 量子化让出事件循环原语（头部自述防 ANR），零依赖 | `lib/platform/yield-quantum.ts`（负责人 platform 清单点名） |
| `run-timing.ts` | `__DEV__` 门控的开发期耗时打点 | `lib/platform/run-timing.ts`（点名） |
| `webview-asset-uri.ts` | android_asset / MainBundle 内嵌网页资源地址 | `lib/platform/webview-asset-uri.ts`（点名）；**唯一冲突**：:8 引 `RnFileIo.toFileUri`（repository/impl），platform 禁引 repository → 就地内联两行等价表达式 `path.startsWith('file://') ? path : \`file://${path}\``（`rn-file-io.repository.ts:21-23` 逐字镜像）并注明镜像来源，`MIGRATION_DEBT_MOVED_IMPL` 对应行退役；见开放问题 1 |
| `callback-slot.ts` | React Navigation「函数不进路由参数」的单槽回调（头部自述适用场景），零依赖 | `lib/platform/callback-slot.ts`（导航回调槽，点名） |
| `app-log.ts` | 界面日志入口，隔离核心 LogFactory（sink 装配住 bootstrap/infra） | `lib/platform/app-log.ts`（日志是平台基建；三个界面消费方改路径） |
| `navigation-container-ref.ts`（在 manager） | 编程式导航 container ref，React 树外导航槽 | `lib/platform/navigation-container-ref.ts` |
| `atomic-range-delete.ts` | 纯字符串算法（给数据出数据，无 IO 无状态）；消费方 = `src/web/composer-input/webview/runtime/editor.ts` + 单测 | `lib/logic/webview-host/composer-input/atomic-range-delete.ts`（输入框网页宿主纯函数区，与它的唯一 src 消费方同域） |
| `html.ts` | `Text.escapeHtml` 镜像（composer-input 打包门 B 禁 core，必须保留复制） | `lib/logic/webview-host/composer-input/html.ts`（输入框网页桥接代码旁；镜像注释文件里已有，保留；消费方 editor.ts 走 `@` 别名照常解析——`build-webview.mjs:194` `webAlias = {'@web': webRoot, '@': src}`，门 B 只拦 core dist 模块，lib 不在拦截面）；同目录落位才能同时满足 `lib/logic/vfs/build-front-matter-document-html.ts` 的 logic→logic 引用（logic 禁引 hooks，故不能放 hooks） |
| `model-key.ts` | 服务商×模型组合键纯函数 | `lib/logic/providers/model-key.ts`（四个消费方跨 providers/usage-stats，按主域归 providers） |
| `reboot-waiter.ts` | 重建等待者代际归属纯函数（头部自述无 React/RN） | `lib/logic/app/reboot-waiter.ts`（消费方是 components/app 的 boot 状态机，功能域 app） |
| `vfs-row-mapper.ts` | core 条目 → UI 行映射纯函数（含 coreT 文案，给数据出数据） | `lib/logic/vfs/vfs-row-mapper.ts`（七处消费方：components/vfs ×2、ui VfsRow（type）、hooks/vfs ×3、vfs-list（搬 service/vfs 后 service→logic 合法）） |

## 4. 新增 / 搬迁文件总表

**lib/platform 新建（6 件）**：`callback-slot.ts`、`run-timing.ts`、`webview-asset-uri.ts`、`yield-quantum.ts`、`app-log.ts`、`navigation-container-ref.ts`。
**lib/logic 新址（4 件）**：`webview-host/composer-input/html.ts`、`webview-host/composer-input/atomic-range-delete.ts`、`providers/model-key.ts`、`app/reboot-waiter.ts`、`vfs/vfs-row-mapper.ts`（5 件）。
**lib/hooks 新址（1 件）**：`common/bottom-capsule-occupancy.ts`。
**lib/service 搬迁 + 新建（8 件）**：`runtime-holder.ts`（←manager）、`scope/scope.service.ts`（←manager/mobile-scope.manager.ts）、`chat/session-lifecycle.service.ts`（←manager）、`chat/composer-draft.service.ts`（←manager/chat-composer-draft.ts）、`vfs/user-vfs-turn.service.ts`（←manager，消费方 vfs-entry.service 与 files.service 均 service 合法，manager→service 债退役）、`vfs/vfs-list.service.ts`、`vfs/vfs-entry.service.ts`（←manager）、`vfs/vfs-repository.service.ts`（新建，仓储盲口的服务口）。
**lib/manager 保留（6 件）**：`agent-activity.ts`（ServiceSet 窄成员出口）、`agent-finished-notification.manager.ts`（既有 `Services.get().notifications`）、`runtime.port.ts`（契约，bootstrap/manager/service 合法消费）、`startup-cleanup.manager.ts`、`mcp-runtime.port.ts`、`agent-finished-notification` 的依赖全部不变。
**`lib/common/` 目录清空删除。**

## 5. 守卫修订（片6 一次落地，全部加严或清账）

1. `chat-sessions-static-guard.test.ts`：
   - mobile-boundary describe 追加规则五/六/七/八：界面四目录+App.tsx 禁 import `@/lib/manager|repository`（值与 type，含相对形态）；`lib/hooks` 同禁；`lib/platform` 禁引 `@/lib/(service|manager|repository)`；`src/lib/common` 目录不存在 + 搬家后新址存在断言（platform 6 件、logic 5 件、hooks/common 登记）。
   - 规则三 `RUNTIME_HOLDER_FROM` 正则同步新路径（语义不变：界面禁 holder）。
   - `:620`/`:708-709` lib/common 清单断言改写为解散断言；`:711` `lib/service/vfs` 的 toEqual 清单更新为新真值（workplace-block + vfs-list/vfs-entry/vfs-repository/user-vfs-turn 四件）。
   - `MIGRATION_DEBT_MOVED_IMPL` 删 webview-asset-uri 行（impl 直引债清零）；`MIGRATION_DEBT_MANAGER_SERVICE` 删 session-lifecycle、user-vfs-turn 两行（runtime.port 行保留）——「清掉一项删一项」机制自带通道，净加严。
2. `placement-rules.test.ts`：`ALLOWED_RN_API_FILES` 的 `lib/common/webview-asset-uri.ts` 行改路径为 `lib/platform/webview-asset-uri.ts`（Platform 登记不变）；头部「lib 纯逻辑区」注释补 platform 层一句。
3. `settings-copy-static-guard.test.ts:45,58`：两条文案登记路径改新址（断言文案逐字不动）。
4. `src/lib/repository/README.md`：webview-asset-uri 债说明同步；nm-rn-style §6 目录树与 placement 头注释的文字同步顺带做（文档级）。

## 6. 分片与波次

片1–片5 文件互斥、可并行派工；**typecheck 绿的最小合入单元是波次**：波1 = 片1+片5（搬件与其独立消费方），波2 = 片2+片3+片4（服务出口与 hooks/界面改道），波3 = 片6（守卫收口，须全绿后落）。单片单独合入必然红（移动后旧路径引用未改），主代理按波次合入即可。

## 7. 行为不变性核对

1. 七件 service 搬迁：namespace、类型名、成员签名逐字不动，调用点只改 import 路径；`useChatTabScope` 的 `runtime.sessions` 装配实参仍是恰 3 处（chat-tab-provider-static-guard T-M8 断言不破）。
2. webview-asset-uri 内联 toFileUri：与 `rn-file-io.repository.ts:21-23` 逐字同式，输入输出相同。
3. agentActivity 改 `Services.get().agentActivity`：同一单例（service-factory 直接装配 manager 实例），isActive/subscribe 语义不变。
4. novel-master-context：装配仍在 `startMobileApp`（片1 既有）；`MobileScope.load(runtime)` 继续传 context 自己的 state runtime，与现行为逐字同参；`Services.get().notifications` 与直引 manager 是同一 namespace 对象（service-set.port 注释明示「成员直接是那个 namespace 对象」）。
5. 删除的两条 repository 死引用：正文零使用，删后无任何执行路径变化。
6. 测试替身：`use-chat-composer-controller.test.tsx:26` 的 `jest.mock('../src/lib/common/run-timing')` 改 mock `../src/lib/platform/run-timing`；其余 runtime-holder 测试 setup（约 24 个文件）改 import 路径；模块单测（atomic-range-delete / yield-quantum / reboot-waiter / vfs-row-mapper / vfs-row / webview-asset-guard）改 import 路径——断言意图全部不动。

## 8. 开放问题（需负责人裁定）

1. **webview-asset-uri 的 toFileUri 镜像**：platform 禁引 repository，建议内联两行等价实现并注明「镜像 `RnFileIo.toFileUri`（repository/impl/rn-file-io.repository.ts:21），改一处同步另一处」（html.ts 镜像先例同款）。若不允许镜像复制，此件缓搬、等 repository 侧把 toFileUri 下放 platform——请拍板。
2. **AppHandle 类型形态**：novel-master-context 的 runtime/UiPrefStore 类型经 `AppHandle['runtime']` / `AppHandle['appUi']` 取（bootstrap/app-entry 既有导出，规则二唯一入口自带类型）。UI 命名面上仍出现 runtime 类型；若要求界面彻底不见 runtime 类型，需重设计 `retryAndWait` 契约（本迭代不做）。这是 plan.md §10-4 的延伸，请确认。
3. **hooks 经 holder 取 runtime 的保留**：RuntimeHolder 搬 service 后 hooks 仍可经它构造老式服务（plan.md §10-5 / 评审新7 认可）。若负责人要 hooks 完全不碰 runtime（服务内自取），useChatTabScope / useVfsEntryActions 需更大规模服务化重写，建议另立迭代。
4. **lib/app-toast 与 lib/errors**：useChatTabScope 等在用 `@/lib/app-toast`、`@/lib/errors/toast-message`，不在「service/hooks/logic/platform」四允许内，但不在本轮违规盘点范围、未改动。守卫按四允许清单加严时会撞上——是否把 app-toast 并入 platform、errors 作为跨界工具豁免，请拍板。
5. **SessionDetailScreen 注册表消费**：该屏在守卫 SETTINGS_SOURCES 清单内但当前无 `Services.get(` 调用（注册表双向 toEqual 的现状真值以实跑为准）；本方案让它经 `Services.get().agentActivity` 成为真实消费方，与清单方向一致，不产生新登记。
