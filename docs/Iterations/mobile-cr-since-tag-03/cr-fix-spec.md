# 修复说明书：mobile-03-vfs-manager → HEAD 首轮 CR must-fix

## 元信息

| 项 | 值 |
|---|---|
| 仓库 | `D:\Dev\Js\novel-master`，分支 `refactor/mobile` |
| BASE | `mobile-03-vfs-manager` |
| HEAD | `eb1bc1637a0e7cd1ba070c6cb2021052a2bc4baa`（`git rev-parse HEAD`，提交「chore(core): 留下两个会话删除耗时的诊断脚本」） |
| 评审范围 | `git log mobile-03-vfs-manager..HEAD` 的全部提交 + 工作区未提交改动（`git diff HEAD`） |
| 评审轮次 | 首轮（first-pass CR） |
| 状态 | **draft** |
| 撰写日期 | 2026-12-05（撰写人：修复说明书撰写员子代理；全部内容整理自首轮评审提交的 must-fix 清单） |
| 严重度分布 | P0 ×0 ／ P1 ×2（uivfs-CO-1、s-tests-G-1）／ P2 ×17 |

本说明书收录首轮评审认定的 19 条 must-fix，全部写入、无跳过。每条都给出问题、改法、触达文件与验收要点，没有参加过评审的人也可以按条独立执行。执行时一次只动一条的触达文件，改完跑该条验收要点里列的最小验证（单个测试文件或 lint），不跑全量构建。

## Must-fix

本轮没有 P0 条目。以下先列 P1，再按评审清单顺序列 P2。

### [P1] uivfs-CO-1 ｜ 维度：C-orch（编排收敛）

- **文件**：`apps/mobile/src/screens/stack/GlobalTemplateScreen.tsx:52-55`
- **问题**：同一屏对 header 覆盖（stackOverride）存在两条并行写入路径：写入点一在 `useVfsBackNavigation.ts:31-40`（hook 内），写入点二在 `GlobalTemplateScreen.tsx:51-55`（屏幕本体的 effect，写 `{blendWithPage: true}`）。而 `HeaderContext.tsx:68-71` 的 setStackOverride 是用 `{...override, ownerRouteKey}` 整体替换 state、不与旧值合并。当前两处没有互相覆盖，全靠 exitFromHeader=true 时 hook 内 `return undefined` 的早退分支把 hook 那条写路停掉——将来若有人去掉 exitFromHeader，或在 hook 写 title/onBack 的同时屏幕另写 blendWithPage，两个 effect 会按注册顺序互相覆盖、先写的字段丢失。当前两处互斥、无活 bug，属编排不收敛的结构风险。
- **改法**：首选方案：给 useVfsBackNavigation 的 options 新增 `blendWithPage` 字段，在该 hook 唯一的 setStackOverride 调用处把它一并写进 override 对象；然后删除 `GlobalTemplateScreen.tsx:51-55` 的第二个 effect，让 hook 成为该屏唯一的 stackOverride 写入方。若执行时发现 hook 签名改动波及面过大，允许降级为最低要求：在 `useVfsBackNavigation.ts` 文件头注明「本 hook 是屏幕唯一的 stackOverride 写入方」，但首选方案应优先尝试。
- **触达文件**：`apps/mobile/src/lib/hooks/vfs/useVfsBackNavigation.ts`、`apps/mobile/src/screens/stack/GlobalTemplateScreen.tsx`
- **验收要点**：grep 确认 GlobalTemplateScreen.tsx 内不再有对 setStackOverride 的直接调用；头部返回直接退出本页、系统返回子目录逐级上翻、侧滑手势三条既有行为不回归；标题与 blendWithPage 同时生效时字段不丢（手动进入一个子目录页确认头牌展示正常）。
- **来源**：首轮评审 must-fix 清单；评审证据：`HeaderContext.tsx:68-71`、`useVfsBackNavigation.ts:31-40`、`GlobalTemplateScreen.tsx:51-55`。

### [P1] s-tests-G-1 ｜ 维度：G（测试）

- **文件**：`apps/mobile/__tests__/profile-tab-screen.test.tsx:190`
- **问题**：通知权限行的 denied 手动申请流与 checking 防重入，在 ChatConfig→Profile 页迁移后失去全部覆盖。旧测试 `chat-config-screen-switch.test.tsx` 的三个 T-K10 用例（denied 时点击权限行走 requestAgentNotificationPermissionManually 并按回执翻新文案／checking 态防重入／权限行三态文案）随页面迁移被删；新的 `profile-tab-screen.test.tsx` 只测 authorized 文案与 iOS 不渲染；为这条路径准备的 mockRequestPermissionManually 在 :102 定义、:110 与 :190 装配，却从头到尾没有任何断言。对应生产逻辑在 `apps/mobile/src/screens/tabs/ProfileTabScreen.tsx:146-154`（denied 才放行、checking 防重入、回执翻新）。
- **改法**：在 `profile-tab-screen.test.tsx` 的 describe 末尾补三个用例：① mock getPermissionStatus 返回 denied，点击 profile-notification-permission 行，断言 requestPermissionManually 被调用一次，且回执变 authorized 后行文案翻新（对齐基线标签里 `chat-config-screen-switch.test.tsx:488-508` 被删的 T-K10 用例）；② requestPermissionManually 挂起期间再点第二次，断言仍只被调用一次（防重入，对齐被删的 :510-516 用例）；③ 断言 denied 与 pending 两态的行文案（perm_denied / perm_pending）。
- **触达文件**：`apps/mobile/__tests__/profile-tab-screen.test.tsx`（只加测试，不改生产代码）
- **验收要点**：该测试文件全部通过；三个新用例的断言确实命中调用次数与文案变化，而不是只渲染不抛错（可用一次性改坏 ProfileTabScreen 的防重入逻辑来确认用例会变红，验后还原）。
- **来源**：首轮评审 must-fix 清单；评审证据：生产逻辑 `ProfileTabScreen.tsx:146-154`；旧用例 `git show mobile-03-vfs-manager:apps/mobile/__tests__/chat-config-screen-switch.test.tsx` 行 488-516；新文件内 grep mockRequestPermissionManually 仅有定义（:102）与装配（:110、:190）、零断言。

### [P2] core-C-1 ｜ 维度：C（质量）

- **文件**：`packages/core/test/session-purge-profile.perf.ts:71,129`
- **问题**：:71 的 `let sessionRow = { id: s.id, projectId: s.project_id } as never` 与 :129 的 `sessionRow = sessionRow;` 是纯占位死代码：sessionRow 在全脚本没有任何真实消费点，自赋值只为骗过 unused 检查，`as never` 断言同样是噪音。
- **改法**：删除 :71 的 sessionRow 声明与 :129 的 `sessionRow = sessionRow;` 两行；删除后跑一次 lint，确认不再报 unused（若报，说明还有别的引用，回头核对再删）。
- **触达文件**：`packages/core/test/session-purge-profile.perf.ts`
- **验收要点**：grep `sessionRow` 在该文件无命中；lint 通过。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查：`grep -n "sessionRow"` 仅命中 :71 与 :129。

### [P2] core-C-2 ｜ 维度：C（质量）

- **文件**：`packages/core/test/session-delete-checkpoint.perf.ts:2`
- **问题**：头注释写「诊断脚本（不提交）」，但该文件已随 eb1bc1637「留下两个会话删除耗时的诊断脚本」提交入库，注释与事实矛盾；同批的 `session-purge-profile.perf.ts` 头注释写「临时诊断脚本，.perf.ts 不入常规套件」则无矛盾。
- **改法**：把 :2 的「诊断脚本（不提交）」改为「临时诊断脚本，.perf.ts 不入常规套件，tsx 手动运行」，与同批脚本措辞一致。
- **触达文件**：`packages/core/test/session-delete-checkpoint.perf.ts`
- **验收要点**：读该文件头 4 行确认措辞已改、不再出现「不提交」字样。
- **来源**：首轮评审 must-fix 清单（该文件由 eb1bc1637 引入，`git log mobile-03-vfs-manager..HEAD -- <该文件>` 可复核）；撰写时已抽查 :1-4，注释现状与问题描述一致。

### [P2] core-C-3 ｜ 维度：C（质量）

- **文件**：`tools/nm-style/known-false-positives.json:244-251`
- **问题**：4d2dfdafa 新登记的 line-icons.tsx 豁免条目，basis 里写「唯一的读取点是 LineIcon 里的 LINE_ICON_PATHS[name](color)（:148）」，行号失真——在 4d2dfdafa 时点该调用就已经在 :162（`git show 4d2dfdafa:apps/mobile/src/ui/icons/line-icons.tsx` 验证；当前工作区同为 :162）。豁免本身是 symbol=null 的整文件级登记、不影响门禁行为，纯登记文档失真。
- **改法**：把该条 basis 中的 `（:148）` 改为 `（:162）`。
- **触达文件**：`tools/nm-style/known-false-positives.json`
- **验收要点**：改后该 JSON 仍能正常解析（无语法破坏）；条目内不再出现 :148；豁免范围不动。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查：当前文件 :251 的 basis 里确实写着 `（:148）`。

### [P2] core-G-1 ｜ 维度：G（测试）

- **文件**：`packages/core/test/chat/background-purge.test.ts`
- **问题**：BackgroundPurge 骨架的「同一次 run 内重列队列续清」这条非空路径没有用例：while 循环第二轮 `listQueue()` 返回新标记项并在本次清掉（`packages/core/src/service/chat/impl/background-purge.ts:60-63`，本轮核心新逻辑之一）未被锁定。现有 7 个用例只覆盖了跨 run 续清（interrupted 用例）与重列后为空的退出路径。
- **改法**：补一例：软删 a、b；用 failTxAtWith 同款包装在第一个事务回调内偷偷再软删 c（对 chat_session 补一条 UPDATE deleted_at_ms），断言本次 purgeDeleted 返回 3，且 c 的数据在这一次 run 里被清空。受影响行见 `session.service.ts:297` 与 `project.service.ts:134` 两侧共用同一骨架，任一侧补齐即可。
- **触达文件**：`packages/core/test/chat/background-purge.test.ts`（或另一侧共用骨架的测试文件）
- **验收要点**：新用例通过；可一次性临时去掉 background-purge.ts:60-63 的二轮重列（第二轮直接返回空队列）确认该用例会失败，证明锁住的正是这条路径，验后还原。
- **来源**：首轮评审 must-fix 清单；评审证据：通读 background-purge.test.ts 全文（7 用例）无任何「run 进行中追加软删标记」的用例；background-purge.ts:60-63 的二轮非空分支无断言覆盖。撰写时已定位文件路径：`packages/core/src/service/chat/impl/background-purge.ts` 与 `packages/core/test/chat/background-purge.test.ts`。

### [P2] s2-B-1 ｜ 维度：B（行为）

- **文件**：`apps/mobile/src/lib/service/storage/db-backup.service.ts:292`
- **问题**：importViaPicker 里用户在系统选择器取消（picked == null）时返回 `Result.ok('reloaded')`，页面据此弹「正在重载」toast——用户取消了导入却被告知正在重载。同一函数里另一条用户退出路径（确认后、选择器前取消，:281）返回的是 `'cancelled'`，两条路径语义不一致；`'reloaded'` 的语义是「库已换、runtime 已重建」，取消时两者都没发生。该问题为 base 既有（`git show mobile-03-vfs-manager:apps/mobile/src/services/db-backup.service.ts` 的 :292-293 相同），本轮 R057 整文件迁移+i18n 改写时原样带入，按上一轮 MF-13 同类「迁移带入旧遗留」口径定 P2。
- **改法**：`db-backup.service.ts:292` 的 picked == null 分支改返回 `Result.ok('cancelled')`，与 :281 对齐；`StorageConfigScreen.tsx:209-211` 处按 result.value 分支——value 为 `'cancelled'` 时不弹 `ui.storage.reloading`、也不给任何提示，其余 ok 结果照旧。
- **触达文件**：`apps/mobile/src/lib/service/storage/db-backup.service.ts`、`apps/mobile/src/screens/stack/StorageConfigScreen.tsx`
- **验收要点**：选择器取消 → 无 toast、页面状态不变、busy 位复位；正常导入完成 → 照旧弹 reloading 并完成重载；grep 确认 `'reloaded'` 的其他消费方未被波及。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查两处现场：`db-backup.service.ts:280-293`（:281 返回 `'cancelled'`、:291-293 picked==null 返回 `'reloaded'`）与 `StorageConfigScreen.tsx:208-215`（对一切 ok 结果无条件 showToast(ui.storage.reloading)），均与问题描述一致。

### [P2] s2-C-1 ｜ 维度：C（质量）

- **文件**：`apps/mobile/src/lib/service/cloud-sync/map-cloud-sync-sdk-error.ts:65`
- **问题**：auth 分支里的 `!isPathStyleForbidden(name, lowerMessage) &&` 是恒真死条件：:50 已对同一谓词早退（`if (isPathStyleForbidden(...)) return ...`），能走到 :64 的输入该值必为 false，取反后恒为 true。该结构在 base 里就存在（`git show mobile-03-vfs-manager:apps/mobile/src/services/map-cloud-sync-sdk-error.ts` 的 :46/:63 同构），本轮 R065 大改该文件（cause 链、coreT 化）时保留了下来。
- **改法**：删掉 `!isPathStyleForbidden(name, lowerMessage) &&` 这一行；:64-72 的条件保留其余判据。
- **触达文件**：`apps/mobile/src/lib/service/cloud-sync/map-cloud-sync-sdk-error.ts`
- **验收要点**：该文件既有测试（如有）全部通过；grep 确认 isPathStyleForbidden 在函数内只剩 :50 一处调用。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查 ：44-73，:50 早退与 :65 取反同函数的现场与描述一致。

### [P2] s2-C-2 ｜ 维度：C（质量）

- **文件**：`apps/mobile/src/lib/service/README.md:20`
- **问题**：README 的成员表写 storage 域有「闭包成员（cloudSyncLocalStatus / cancelBackup）」且「core 成员直露（logExport）」，与实现不符：storage.service.ts 的返回对象（:93-105）只有 backup/maintenance/logExport/cancelBackup 四个成员，没有 cloudSyncLocalStatus——云同步本地状态实际住在 cloudSync.config.getLocalStatus（grep cloudSyncLocalStatus 全 src 只命中 cloud-sync-config.store.ts:113,235 与 cloud-sync-coordinator.ts:235,320,472）；LogExport 是手机侧 IO 管线，不是 core 服务。migration-plan §2.6 原计划把该能力放进 storage 域，实现改挂 cloudSync 域但文档未跟。
- **改法**：按 storage.service.ts:93-105 的现成员改写 README 第 20 行：storage 为「域工厂构造（backup / maintenance）+ 域内 IO 管线成员（logExport）+ 闭包成员（cancelBackup）」；云同步本地状态归 cloudSync.config.getLocalStatus。
- **触达文件**：`apps/mobile/src/lib/service/README.md`
- **验收要点**：改写后 README 的 storage 行与 storage.service.ts 返回对象逐成员对得上；storage 名下不再出现 cloudSyncLocalStatus 的说法。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查 `README.md:15-23`，第 20 行现状与描述一致。

### [P2] uivfs-C-1 ｜ 维度：C（质量）

- **文件**：`apps/mobile/src/shell/navigation/AppHeader.tsx:63`
- **问题**：`blendWithPage: false,` 一行缩进多出 4 格（20 空格），兄弟字段都是 16 空格，破坏 3bf7e013a 定下的 4 空格缩进基线。该行是 f96e378b1 加 blendWithPage 字段时带入的。
- **改法**：把该行缩进对齐到与相邻字段一致（16 空格）；或对整个文件跑一次 prettier/nm-style 格式化。
- **触达文件**：`apps/mobile/src/shell/navigation/AppHeader.tsx`
- **验收要点**：:61-64 四行缩进一致；`git diff` 里只有这一处空白变化。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查 ：55-66，:63 的缩进确实深于兄弟字段。

### [P2] uivfs-C-2 ｜ 维度：C（质量）

- **文件**：`apps/mobile/src/screens/stack/GlobalTemplateScreen.tsx:18`
- **问题**：`import {type VfsCrumb} from '@/lib/hooks/vfs/types'` 全文件零使用，是路径卡片改造后残留的死 import（grep VfsCrumb 只命中 import 本身）。fm.crumbs/goTo 的类型由 hook 推断，无需显式标注。
- **改法**：删除该行 import。
- **触达文件**：`apps/mobile/src/screens/stack/GlobalTemplateScreen.tsx`
- **验收要点**：grep VfsCrumb 在该文件无命中；lint / tsc 通过。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查：`grep -n "VfsCrumb"` 仅命中第 18 行的 import。

### [P2] uivfs-G-1 ｜ 维度：G（测试）

- **文件**：`apps/mobile/src/ui/vfs-file-manager/VfsCrumbs.tsx:22-49`
- **问题**：a6926ea36 把面包屑从 ChatSubrow 内联代码抽成共享组件 VfsCrumbs，但抽取后没有带来任何测试：根级点击、中间级跳转、当前级不可点、超长省略全部零覆盖（grep `chat-crumb|VfsCrumbs` 在 `apps/mobile/__tests__` 下仅命中 chat-sessions-static-guard.test.ts 的路径登记表；chat-subrow.test.tsx 的用例清单（:95-213）无任何面包屑断言）。
- **改法**：仿 `apps/mobile/__tests__/ui/vfs-path-card.test.tsx:63-74` 的写法补 vfs-crumbs 测试（或并入 chat-subrow.test.tsx）：断言点根级上报 `onGoTo('/')`、点中间级上报对应 path、当前级 Text 的 onPress 为 undefined。
- **触达文件**：`apps/mobile/__tests__/` 下新增测试文件（或既有 chat-subrow.test.tsx）
- **验收要点**：三条断言全部落在 onPress 行为上；该测试文件通过。
- **来源**：首轮评审 must-fix 清单（评审证据为 grep 与用例清单通读结果，撰写时未重跑）。

### [P2] uivfs-G-2 ｜ 维度：G（测试）

- **文件**：`apps/mobile/src/lib/hooks/vfs/useVfsBackNavigation.ts:31-40,63-73`
- **问题**：c71c9b4b2 的头牌行为（exitFromHeader：头部返回直接退出、系统返回子目录逐级上翻、侧滑手势保持开启）没有任何测试锁定，三条分支全靠注释表达契约。grep `useVfsBackNavigation` 在 `apps/mobile/__tests__` 下无命中；`__tests__` 下也没有引用 GlobalTemplateScreen 渲染路径的测试（profile-tab-screen.test.tsx 只覆盖入口标签）。
- **改法**：补 hook 级测试：mock navigation 与 fileRef（canGoUp 返回 true/false 两态），断言四条分支——exitFromHeader=true 时 setStackOverride 未被调用；BackHandler 回调在 canGoUp=true 时消费事件并调 goUp；根目录时放行（回调返回 false）；exitFromHeader=false 时 setStackOverride 带 onBack。
- **触达文件**：`apps/mobile/__tests__/` 下新增 hook 测试文件
- **验收要点**：四条分支各有断言；可一次性改坏任一分支确认对应断言变红，验后还原。
- **来源**：首轮评审 must-fix 清单（评审证据为 grep 无命中，撰写时未重跑）。

### [P2] s-tests-G-2 ｜ 维度：G（测试）

- **文件**：`apps/mobile/__tests__/use-auto-update-check.test.tsx:92`
- **问题**：snooze 的过期与非法值边界失去覆盖：旧用例 isSnoozedActual(past)=false / (future)=true（基线标签 use-auto-update-check.test.tsx:342-350）删除后，hook 级只剩「snooze 生效期内不弹窗」（:103）一个方向，「过期 snooze 照常弹窗」与「不可解析日期串 → 视为未 snooze」没有用例钉住。该逻辑现内联在 `apps/mobile/src/lib/service/updates/updates.service.ts:103-104`（`Number.isFinite(Date.parse(...)) && Date.now() < snoozeUntil`）。
- **改法**：在 use-auto-update-check.test.tsx 补一例：mockGet 对 APP_UI_KEY_UPDATES_SNOOZE_UNTIL 返回过去时间戳 → flushAutoCheck 后断言 modalProps.visible 为 true（过期 snooze 照常弹窗）；再补一例非法串（如 `'garbage'`）同样断言弹窗，把 `Number.isFinite(Date.parse(...))` 与 `Date.now() <` 两处边界重新钉住。
- **触达文件**：`apps/mobile/__tests__/use-auto-update-check.test.tsx`
- **验收要点**：两个新用例通过；现行 12 个用例（:92、:103、:117、:139、:154、:167、:189、:215、:230、:248、:261、:277）不回归。
- **来源**：首轮评审 must-fix 清单（评审证据为旧用例 `git show mobile-03-vfs-manager:...` 与现行例清单，撰写时未重跑）。

### [P2] s-tests-C-1 ｜ 维度：C（质量）

- **文件**：`apps/mobile/__tests__/chat-sessions-static-guard.test.ts:474`
- **问题**：RUNTIME_TOKEN 声称「成员访问 runtime.x 都算碰 runtime」（:475 注释），但正则第一段 `(?<![.\w])runtime\.` 不匹配可选链 `runtime?.x`；页面若写 `const {runtime} = useNovelMaster()` 后用 `runtime?.provider`，会静默绕过守卫。当前全仓无现实绕过（screens/components 下无 `runtime?.`，仅 def.runtime?.x 属意放行），属守卫强度缺口。
- **改法**：把 :474 正则第一段改为 `(?<![.\w])runtime\??\.`，把可选链并入成员访问；def.runtime?.x 因 lookbehind 排除点号前缀仍不会误伤，:475 注释声明的豁免意图不变。
- **触达文件**：`apps/mobile/__tests__/chat-sessions-static-guard.test.ts`
- **验收要点**：守卫测试通过；可在临时样例文件里写 `runtime?.provider` 确认能被新正则匹配（验后删除样例）；`def.runtime?.x` 场景不误报。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查 ：474，现行正则第一段确为 `(?<![.\w])runtime\.`、无可选链分支。

### [P2] s-tests-C-2 ｜ 维度：C（质量）

- **文件**：`apps/mobile/__tests__/settings-copy-static-guard.test.ts:20`
- **问题**：SCAN_DIRS 里的 `'components/profile'` 目录已不存在——该目录在 47b7dd299 退役 ProfileMenuItem/ProfileStatusCard 时被删（`git diff mobile-03-vfs-manager..HEAD --diff-filter=D` 可见；工作树 ls src/components 无 profile），而守卫是其后（9b4e4c59d→4bc260f49）新增的；collectFiles 对 existsSync 为假的目录直接 return acc（:39），死条目让扫描清单虚高一个域、目录改名类覆盖丢失无法被发现。
- **改法**：从 :20 的 SCAN_DIRS 删除 `'components/profile'`；推荐更进一步：在「扫描清单非空且含预期条目」用例里对每个 SCAN_DIRS 断言 existsSync，让目录再被改名/删除时守卫自己报警而不是静默缩水。
- **触达文件**：`apps/mobile/__tests__/settings-copy-static-guard.test.ts`
- **验收要点**：守卫测试通过；若采用 existsSync 断言方案，人为把某个 SCAN_DIRS 改成不存在路径时测试必须失败，验后还原。
- **来源**：首轮评审 must-fix 清单（评审证据为 git diff/ls 与 :39 代码路径，撰写时未重跑）。

### [P2] s-tests-C-3 ｜ 维度：C（质量）

- **文件**：`apps/mobile/__tests__/chat-config-pref.test.ts:9`
- **问题**：内存 KKV 替身 createMemoryKkv 在 chat-config-pref.test.ts:9-42 与 ui-pref.repository.test.ts:17-55 逐字重复（同轮新增的两份 ~35 行，含相同的 KKV_NOT_FOUND 错误构造）。
- **改法**：提到 `apps/mobile/__tests__/helpers/`（该目录已有 ui-test-utils.tsx、vfs-file-manager-fakes.ts 等共享假件）下共享一份，chat-config-pref.test.ts 与 ui-pref.repository.test.ts 改为 import。
- **触达文件**：`apps/mobile/__tests__/helpers/`（新增共享文件）、`apps/mobile/__tests__/chat-config-pref.test.ts`、`apps/mobile/__tests__/ui-pref.repository.test.ts`
- **验收要点**：两份本地副本删除、import 生效；两个测试文件全部通过，KKV_NOT_FOUND 行为不变。
- **来源**：首轮评审 must-fix 清单（评审证据为两份代码逐字比对，撰写时未重跑）。

### [P2] g-K-1 ｜ 维度：K（仓库卫生）

- **文件**：`nul`（仓库根，未跟踪文件）
- **问题**：仓库根混入一个名为 nul 的意外产物文件。Windows 保留设备名将来误提交会污染仓库、并在 Windows 检出时出问题。现场：`git status --porcelain` 含 `?? nul`；文件 119 字节、生成于 2026-12-03 23:03（恰为本轮 preference-row 改版期间）；内容是一次误跑的 `dir /b src/ui/preference-row` 报错输出——bash 里 `nul` 不是 NUL 设备而是真实文件名，`> nul` 重定向落成了实体文件。
- **改法**：直接删除该文件，不需要改 .gitignore。bash 下执行 `rm ./nul`（带 `./` 前缀，避免 MSYS 把裸名 nul 解析成 NUL 设备）；若仍失败，在 cmd 里用 `del \\.\D:\Dev\Js\novel-master\nul`。
- **触达文件**：仓库根 `nul`（仅删除，无代码改动）
- **验收要点**：`git status --porcelain` 不再出现 `?? nul`；仓库根 ls 无该文件。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查：`ls -la ./nul` 显示 119 字节、Dec 3 23:03，`cat ./nul` 输出 `dir: cannot access '/b'...` 两行误跑报错，与描述一致。

### [P2] g-C-1 ｜ 维度：C（质量）

- **文件**：`apps/mobile/src/ui/vfs-file-manager/DirectoryRuleSheet.tsx:3`
- **问题**：头注释引用的风格稿 `examples/ui-style-demos/dir-rule-sheet.html` 在仓库里从未存在（`git log --all -- examples/ui-style-demos/dir-rule-sheet.html` 无任何输出；`examples/ui-style-demos/` 现只剩 file-browser-breadcrumb.html、file-browser.html、settings.html）。examples 清理的两个提交都没扫到这一处：d63b95c52（desktop 侧注释+冒烟测试）与 8020a4a60（mobile 侧 5 个组件注释）的文件清单都不含 DirectoryRuleSheet.tsx，提交说明「源码注释同步去掉对原型的引用」未兑现完整。
- **改法**：把第 3 行的「布局照 examples/ui-style-demos/dir-rule-sheet.html 风格 5 / 5b」改成纯文字描述（抓手条 + 标题行 + 三张分组卡），或删掉该行引用；不要新建那个风格稿文件。
- **触达文件**：`apps/mobile/src/ui/vfs-file-manager/DirectoryRuleSheet.tsx`
- **验收要点**：全仓 grep `ui-style-demos` 在代码侧不再命中该文件（examples/README.md 对现存 settings.html 的引用除外）；注释仍讲清布局意图。
- **来源**：首轮评审 must-fix 清单；撰写时已抽查 ：1-6，:3 的引用现场与描述一致。

## Spec deviations

本轮评审记录到两处「实现与文档/基线不一致」，处置口径如下，均不要求回改实现：

1. **云同步本地状态的域归属**：migration-plan §2.6 原计划把 cloudSyncLocalStatus 放进 storage 域，实现时改挂到 cloudSync 域（cloudSync.config.getLocalStatus），文档未跟上。评审按实现现状为准，处置是修 README（见 s2-C-2）让文档对齐实现，不要求把能力搬回 storage 域。
2. **迁移带入的 base 既有问题**：s2-B-1（取消导入返回 'reloaded'）与 s2-C-1（恒真死条件）在 BASE 标签时点就已存在，本轮整文件迁移/改写时原样带入。按上一轮 MF-13 的同类口径，这类「迁移带入旧遗留」定 P2，不算本轮实现偏离 spec，但仍在 must-fix 里修掉。

## Open questions / 待拍板

无。19 条 must-fix 全部是「已认定有问题且提得出改法」的条目，改法已经评审定案，不需要发起人再拍板。uivfs-CO-1 虽给了首选与降级两档，但首选（blendWithPage 收进 hook）是明确的执行方向，降级档只在执行时发现波及过大才启用，属执行期判断、不是待拍板项。

## 已豁免

本轮评审没有宣布正式豁免的条目。两处与「豁免」相关的语境要求执行时保持原样，不要顺手扩大或缩小范围：

1. **s-tests-C-1**：`chat-sessions-static-guard.test.ts:475` 注释声明 `def.runtime?.x` 属意放行。改正则时必须保持不误伤该形态——这是既有豁免意图，不是本轮新增豁免。
2. **core-C-3**：known-false-positives.json 里 line-icons.tsx 的豁免本身有效（symbol=null 整文件级），本轮只修 basis 里的行号失真（:148 → :162），不动豁免范围。

## 合并后 QA（manual_user）

以下人工验证与行为类修复一一对应，单测锁不住的部分靠真机手动过一遍；纯文档/死代码/测试类条目不在此列：

1. **备份导入取消不误报**（对应 s2-B-1）：手机上进 设置→存储→导入备份，在确认弹窗点「继续选择文件」后于系统选择器里取消——页面不应弹「正在重载」toast，原库不受影响；再正常导入一次，确认 reloading toast 与重载行为与改造前一致。
2. **文件浏览器头牌**（对应 uivfs-CO-1）：进入文件浏览器子目录，确认头部标题、返回键展示正常，与页面内容混合（blendWithPage）的表现与改造前一致；头部返回直接退出本页、系统返回逐级上翻、侧滑手势可用（c71c9b4b2 的三条契约）。
3. **面包屑交互**（对应 uivfs-G-1）：点根级回根目录、点中间级跳对应目录、点当前级无响应、超长路径省略正常。
4. **仓库卫生**（对应 g-K-1）：合并前 `git status --porcelain` 干净、无 `nul` 残留。

## K 节建议

- 本轮唯一的 K 项是 g-K-1（仓库根的 `nul` 残留文件），处置已列在 must-fix。
- 根因是成员在 bash 环境里沿用了 Windows 的 `dir /b ... > nul` 丢弃输出写法——bash 里 `nul` 是真实文件名，重定向就落成实体文件。建议在团队约定里明确一句：bash 下丢弃输出用 `> /dev/null`，不要用 `> nul`。
- 可选（不入 must-fix）：在提交前检查或 CI 卫生检查里加一条「仓库根不得存在名为 nul 的文件」，挡住同类误重定向再次落盘。

## Fix-Spec Closure

| id | 严重度 | 状态 | 修复提交/PR | 验证方式 | 验证结果 |
|---|---|---|---|---|---|
| uivfs-CO-1 | P1 | 待修复 | | 手动 QA + grep | |
| s-tests-G-1 | P1 | 待修复 | | 单测文件 | |
| core-C-1 | P2 | 待修复 | | grep + lint | |
| core-C-2 | P2 | 待修复 | | 读文件头 | |
| core-C-3 | P2 | 待修复 | | JSON 解析 + 读条目 | |
| core-G-1 | P2 | 待修复 | | 单测文件 | |
| s2-B-1 | P2 | 待修复 | | 手动 QA + 单测 | |
| s2-C-1 | P2 | 待修复 | | grep + 既有测试 | |
| s2-C-2 | P2 | 待修复 | | 对照 storage.service.ts | |
| uivfs-C-1 | P2 | 待修复 | | 读缩进 + git diff | |
| uivfs-C-2 | P2 | 待修复 | | grep + lint/tsc | |
| uivfs-G-1 | P2 | 待修复 | | 新增测试文件 | |
| uivfs-G-2 | P2 | 待修复 | | 新增测试文件 | |
| s-tests-G-2 | P2 | 待修复 | | 单测文件 | |
| s-tests-C-1 | P2 | 待修复 | | 守卫测试 + 临时样例 | |
| s-tests-C-2 | P2 | 待修复 | | 守卫测试 + 临时样例 | |
| s-tests-C-3 | P2 | 待修复 | | 两个测试文件 | |
| g-K-1 | P2 | 待修复 | | git status | |
| g-C-1 | P2 | 待修复 | | 全仓 grep | |

### 撰写时抽查记录（2026-12-05，撰写人执行，全部只读）

撰写时对 19 条中的 11 条重跑了关键证据，全部与评审清单一致：`git rev-parse HEAD` → `eb1bc1637a0e7cd1ba070c6cb2021052a2bc4baa`（元信息）；`git status --porcelain` / `ls -la ./nul` / `cat ./nul`（g-K-1）；`grep -n "VfsCrumb"`（uivfs-C-2）；`grep -n "sessionRow"`（core-C-1）；`grep -n "RUNTIME_TOKEN"`（s-tests-C-1）；读 `session-delete-checkpoint.perf.ts:1-4`（core-C-2）、`map-cloud-sync-sdk-error.ts:44-73`（s2-C-1）、`known-false-positives.json:240-253`（core-C-3）、`AppHeader.tsx:55-66`（uivfs-C-1）、`DirectoryRuleSheet.tsx:1-6`（g-C-1）、`lib/service/README.md:14-23`（s2-C-2）、`db-backup.service.ts:268-305` 与 `StorageConfigScreen.tsx:200-217`（s2-B-1）；`git ls-files | grep background-purge` 定位 core-G-1 的文件路径。

其余 8 条（core-G-1 的用例清单通读、uivfs-CO-1、uivfs-G-1、uivfs-G-2、s-tests-G-1、s-tests-G-2、s-tests-C-2、s-tests-C-3）撰写时未重跑，直接采信首轮评审清单所附证据，已在各条「来源」里注明。
