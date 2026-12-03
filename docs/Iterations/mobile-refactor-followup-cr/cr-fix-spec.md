# CR Fix Spec: mobile 重构后续增量（a81fe2c13..5bf386203）

## 元信息

- repo：D:\worktree\refactor-mobile（分支 refactor/mobile）
- base_sha / head_sha：a81fe2c13 / 5bf386203（34 笔提交；apps/mobile + packages/core，241 文件）
- prd_path / spec_path：无独立 PRD。审查依据：`.agents/skills/nm-rn-style/SKILL.md` §6、`apps/mobile/src/lib/repository/README.md`、`__tests__` 下守卫测试（chat-sessions-static-guard / lib/placement-rules / repository 相关）、项目硬规则（i18n catalog、颜色走 token）
- review_round / dag_version：1 / 2（第 1 轮 review-scope×3 + review-global 同 wave；本文件为首轮 spec-fix 产物）
- 状态：fix-spec-ready（用户指示「无 P0 就停止」：第 1 轮审查无 P0，经 review-final 认证修订后收敛；待用户确认后开工）

审查者分工：review-scope-structure（结构重构）、review-scope-behavior（行为变更修复）、review-scope-ui（新 UI 与交互）、review-global（跨切面）。无 P0。

---

## Must-fix（按 P0 → P1 → P2）

### P1

#### MF-1 [P1] vfs-io 仓储契约持有整个 runtime，并反向依赖装配层类型
- 维度：C-orch（分层）
- 文件：`apps/mobile/src/lib/repository/port/vfs-io.port.ts:7,28`；`impl/vfs-io.repository.ts:27,199`；调用方 `lib/hooks/vfs/useVfsTransfer.ts:192`、`lib/service/files/files.service.ts:30`
- 问题：`ExportBytesParams.runtime: MobileNovelMasterRuntime`，impl 内 `p.runtime.projects.get(projectId)` 取 core 服务；port 因此 `import type {MobileNovelMasterRuntime} from '@/runtime/types'`（低层依赖装配层）。违反 nm-rn-style §6「repository 以参数只收它封装的那几个 core 服务对象，不持整个 runtime」。该形状 base 已有，但 f266addeb 把它固化进了新建的 port 契约。
- 改法：`ExportBytesParams.runtime` 改为 `projects?: Pick<ProjectService, 'get'>`（仅 zip 名回退分支用；`'file'` 格式不传）；port 删 `@/runtime/types` import；两处调用方改传 `runtime.projects`。
- 验收/测试：`grep -r MobileNovelMasterRuntime apps/mobile/src/lib/repository/` 无命中；vfs-io / document-io / vfs-character-card-menu 相关测试改参后全绿；tsc 0 错。
- 来源：review-scope-structure / round 1

#### MF-2 [P1] Tabs settle 定时器里 pending 落点在重负载下被丢弃
- 维度：B + C
- 文件：`apps/mobile/src/ui/tabs/Tabs.tsx:73-88`
- 问题：settle 回调里 `setLayouts(updater)` 的 updater 读 `pending.current`，而下一行同步 `pending.current = {}`。updater 不是同步执行的——只有 dispatch 时刻该 fiber 无待处理更新才走 eager 计算；在「退出对话」这类重负载场景 updater 推迟到渲染期执行，此时 pending 已被清空，过渡期量到的落点全部丢弃。缓存过期场景（对话页内改系统字号/旋转屏幕后退回列表重挂）滑块会停在过期落点且 onLayout 不再触发，**永久错位**。updater 还写模块级 `measuredCache`，非纯。
- 改法：dispatch 前把 pending 取进局部闭包变量 `const adopted = pending.current; pending.current = {};`，updater 只遍历 `adopted`；`measuredCache.set(cacheKey, next)` 移出 updater（updater 返回 next 后在 effect 里写缓存，或在 updater 外先算好 next 再 `setLayouts(next)`）。目标：updater 不读 ref、不写缓存。
- 验收/测试：`__tests__/ui-tabs-badge.test.tsx` 补用例——fake timers 下先挂载一次 fire onLayout 写入缓存 → 重挂 → 150ms 内 fire 与缓存不同的落点 → advance 150ms → 断言滑块落点等于 fire 的值、缓存条目已更新。
- 来源：review-scope-behavior / round 1

#### MF-3 [P1] 悬浮底栏「height: 0 假高度」四处约定零守护
- 维度：G
- 文件：`apps/mobile/src/navigation/RootNavigator.tsx:68`（随 MF-8 迁移后路径为 `shell/` 或原位，以迁移后为准）、`lib/screens/chat/ChatTabScreen.tsx:81`、`navigation/MainTabBar.tsx:24-27`（随 MF-8 迁到 `shell/navigation/`）、`ui/main-tab-bar-metrics.ts:13-19`
- 问题：悬浮胶囊依赖四处协同——screenOptions 报 `tabBarStyle: {height: 0}`、ChatTabScreen 两个分支都写 `{height: 0, display: 'none'}` / `{height: 0}`、MainTabBar 只从 `options.tabBarStyle` 读 `display` 而自身高度取 `MainTabBarMetrics.barHeight`、各页按 `bottomClearance` 留白。300a60496 删掉旧的 `main-tab-bar-style.test.ts` 后没有任何测试守护这条链；任何一处被改（例如清 lint 时简化 setOptions），导航库就按真实高度给页面让位，悬浮整体失效。
- 改法：新增静态守卫测试 `__tests__/main-tab-bar-contract.test.ts`（仓库已有读源码断言先例：`ui-tabs-badge.test.tsx` 读 Tabs.tsx 源码），断四点：① RootNavigator.tsx 的 `screenOptions` 含 `tabBarStyle: {height: 0}`；② ChatTabScreen.tsx 的 setOptions 两个分支均含 `height: 0`；③ MainTabBar.tsx 不把 `options.tabBarStyle` 整体铺进容器 style（源码中只以 `StyleSheet.flatten(...)?.display` 形式出现）、高度取 `MainTabBarMetrics.barHeight`；④ 纯函数直断 `MainTabBarMetrics.barHeight(b) === TOP_PADDING + 48 + Math.max(MIN_BOTTOM_PADDING, b)`、`bottomClearance(b) === barHeight(b) + 12`。
- 验收/测试：守卫用例过；人为删掉 screenOptions 的 `height: 0` 时用例变红（改完恢复）。
- 来源：review-scope-behavior / round 1

#### MF-4 [P1] 删除项目图标功能后，存量图标数据失去清理路径，存储侧留下死常量与死文件
- 维度：C-orch（功能删除与清理侧不一致）+ B
- 文件：`apps/mobile/src/lib/manager/startup-cleanup.manager.ts`（当前只剩 purgeDeleted + resumeCopies）；`storage/app-ui-keys.ts:30-32`（`APP_UI_KEY_PROJECT_ICON_EMOJI_PREFIX`，零消费）；`lib/icons/app-image-paths.ts`（`PROJECT_ICON_DIR`、`projectIcon()` 零生产消费，仅测试引用）；`__tests__/lib/app-image-paths.test.ts`
- 问题：2b3683195 删除功能时连同 `sweepIconFiles` / `listEmojiProjectIds` 一起删了。被删注释写明当初的动机是「桌面端或命令行删除项目不经过手机，图标会残留」；现在更严重：所有存量设备上的图标 KKV 键（前缀 `projectIconEmoji.`）与 `files/images/project-icon/` 下的文件没有任何清理路径，成为永久孤儿。同时 emoji 前缀常量、`projectIcon()` 成了零消费的死代码，注释还在描述已删除的机制。
- 改法：
  1. `startup-cleanup.manager` 恢复一段图标扫尾：枚举并清空 KKV `projectIconEmoji.` 前缀键 + 清空 `files/images/project-icon/` 目录。实现参考 `git show 2b3683195^` 的被删代码（`listEmojiProjectIds` 已证明 KKV 支持前缀枚举）。常驻（每次启动幂等执行，成本极低，失败只 warn），因为 desktop/命令行删项目造成孤儿的场景依旧存在——虽然功能已删不会再产生新图标，但常驻可覆盖「装了旧版 → 升级」的所有时点。
  2. 扫尾就位后同批删除：`APP_UI_KEY_PROJECT_ICON_EMOJI_PREFIX` 若扫尾不再需要则删（扫尾自己持有前缀字面量并注明来源）；`app-image-paths.ts` 只保留 `PROJECT_ICON_DIR`（扫尾用），删 `projectIcon()` 及其测试用例；删除描述「与图片图标二选一」的过期注释。
  3. 文件头 `app-image-paths.ts` 注明「仅为启动扫尾保留」。
- 验收/测试：`startup-cleanup.manager` 测试补「存量图标键与文件被清、目录不存在时不报错、再次启动幂等」用例；`grep -rn "projectIcon(\|APP_UI_KEY_PROJECT_ICON" apps/mobile/src` 仅剩扫尾实现与 `PROJECT_ICON_DIR`；nm-style 门禁过。
- 来源：review-global G-1 + review-scope-structure MF-2/MF-3 / round 1
- 备注：扫尾常驻还是只清一轮——见「待拍板」Q1；本 spec 默认常驻。

#### MF-5 [P1] 新建的 MainTabBar 落在老目录 navigation/，违反同增量刚重写的 nm-rn-style §6
- 维度：C-orch / spec_deviations
- 文件：`apps/mobile/src/navigation/MainTabBar.tsx`（新增）、`navigation/RootNavigator.tsx:13,66`、`navigation/types.ts`
- 问题：d79b2caeb 把 §6 重写为「shell/navigation/ 收根导航、tab 配置、页面标题配置，重构做到哪一层才建它」。本次 tab 栏重构正属「导航块被动到了」，新文件却落回老目录 `navigation/`，与已在 `shell/navigation/` 的 AppHeader 形成两个导航壳位置平行并存。
- 改法：`MainTabBar.tsx` 用 `git mv` 挪到 `apps/mobile/src/shell/navigation/MainTabBar.tsx`；RootNavigator 的引用改 `'./MainTabBar'` → `'@/shell/navigation/MainTabBar'`。TabIcons 是纯 SVG 图标，按 §6 属 ui 层：同批 `git mv components/icons/TabIcons.tsx` → `ui/icons/TabIcons.tsx`，改写全部 6 个消费者的 import（纯搬家，不改内容）；随后 MainTabBar 改 `import {ChatTabIcon, ProfileTabIcon} from '@/ui/icons/TabIcons'`。
- 验收/测试：`grep -rn "components/icons/TabIcons" apps/mobile/src apps/mobile/__tests__` 无命中；placement-rules / chat-sessions-static-guard 过；真机启动后底栏正常显示、切换两个 tab 正常、进对话隐藏/退回恢复（两个方向各切一次并截图核对内容）。
- 来源：review-global G-2 / round 1

### P2

#### MF-6 [P2] shell 层引老目录界面层无守卫覆盖
- 维度：G
- 文件：`apps/mobile/__tests__/lib/placement-rules.test.ts:32-38`；被守对象 `shell/navigation/AppHeader.tsx:8-13`
- 问题：placement-rules 只扫 lib/；AppHeader 引 `@/navigation/HeaderContext`、`@/navigation/ChatTabNavContext`、`@/theme/ThemeProvider`（TabIcons 随 MF-5 迁走后不再计入）无任何守卫覆盖，§6 要求「仍在还的债要在守卫测试里显式登记」。
- 改法：placement-rules 增加 shell/ 扫描；登记 `MIGRATION_DEBT_SHELL_OLD_UI = ['shell/navigation/AppHeader.tsx']`（MF-5 完成后核实 MainTabBar 不再引老目录界面层，若引则一并登记）。两处内联命名的迁移债（`useChatTabController` 的 inline filter、ModalShell 键盘避让的 EXEMPT）顺手统一为 `MIGRATION_DEBT_*` 命名。
- 验收/测试：改守卫前旧 import 全部命中（红）、登记后绿，两个方向都验证一次。
- 来源：review-scope-structure MF-4 / round 1

#### MF-7 [P2] 层方向守卫漏了 manager 层
- 维度：G
- 文件：`apps/mobile/__tests__/chat-sessions-static-guard.test.ts:309-351`
- 问题：screens/components/hooks/service/repository 五层都有「不引上层」断言，唯独 manager 没有；manager import 上层不会红（已核实当前 manager 零上行 import）。
- 改法：补一条 `it('lib/manager 不 import screens、components、hooks、service 四层', …)`，用现成的 `layerOffenders(['manager'], importing('(?:screens|components|hooks|service)'))`。
- 验收/测试：加上即绿；临时塞一条违规 import 能红（验证后撤掉）。
- 来源：review-scope-structure MF-5 / round 1

#### MF-8 [P2] 「不直接 import impl」守卫只匹配单行别名形态
- 维度：G
- 文件：`apps/mobile/__tests__/chat-sessions-static-guard.test.ts:335`
- 问题：守卫只匹配 `@/lib/repository/impl/` 别名的单行 import；相对路径 `../../../repository/impl/…` 或多行 import 都测不到。同文件 166-173 已有语句抽取 + `isTypeOnlyImport`（ui 守卫在用），这里没用上。
- 改法：改用同文件 ui 守卫的语句抽取法；路径正则放宽为 `(?:@/lib/repository/impl/|(?:\.\./)+repository/impl/)`，`!isTypeOnlyImport(stmt)` 即违规。
- 验收/测试：造一个相对路径值 import 的临时文件能红（验证后撤掉）；现网全绿。
- 来源：review-scope-structure MF-6 / round 1

#### MF-9 [P2] 老目录直引 impl 的 8 个文件未进守卫登记
- 维度：G
- 文件：`apps/mobile/src/db/db-file-path.ts:7`；`services/db-backup.service.ts:26,28`、`db-maintenance.service.ts:23`、`log-export.ts:9-10`、`log-sink.mobile.ts:18`、`yaml-document-pick.ts:5`、`yaml-shared.ts:10,12`；`webview-host/webview-asset-uri.ts:13`
- 问题：只在 `lib/repository/README.md:33` 记了一句话，没按 §6 进守卫登记——老目录再长出新直引不会红，清掉也没有「删一项」的动作点。
- 改法：在 placement-rules（或 T-U2 旁）加 `MIGRATION_DEBT_OLD_DIR_IMPL` 精确集合断言：扫描 db/、services/、webview-host/ 对 impl 的非 type import，offenders 与登记集合不相等即红。本次只登记、不清债（清债随各自重构）。
- 验收/测试：集合与当前 8 文件（11 处）完全一致；老目录新增一处直引会红。
- 来源：review-scope-structure MF-7 / round 1

#### MF-10 [P2] ChatTabScreen useLayoutEffect 的 eslint exhaustive-deps 报错
- 维度：A + B
- 文件：`apps/mobile/src/lib/screens/chat/ChatTabScreen.tsx:78-84`
- 问题：唯一 error 是缺 `navigation`；依赖里的 `insets.bottom / tokens.borderLight / tokens.tabBarBackground` 是 effect 体已不用的残留（旧 tabBarStyle 带背景/描边）。无真实 stale closure（navigation 对象按 screen 实例稳定），残留 deps 只在主题变化时多跑一次幂等 setOptions。
- 改法：解构 `const {setOptions} = navigation;`，effect 改调 `setOptions`，依赖 `[setOptions, ctx.chatSubview]`，删三个残留依赖与「勿列入 deps」注释。
- 验收/测试：`npx eslint src/lib/screens/chat/ChatTabScreen.tsx` error 清零；chat-tab-screen 集成测试全绿。
- 来源：review-scope-behavior MF-3 / round 1

#### MF-11 [P2] `navigation.navigate(name as never)` 类型绕过可直接消除
- 维度：A / 类型安全
- 文件：`apps/mobile/src/navigation/MainTabBar.tsx:36`（随 MF-5 迁移）
- 问题：`MainTabParamList = {Chat: undefined; Profile: undefined}`，本地 options 就是这两个字面量，`as never` 纯属没标类型。
- 改法：options 标 `ReadonlyArray<TabOption<keyof MainTabParamList>>`（`TabOption` 当前未导出，需从 Tabs.tsx 导出类型）；`value={current.name}` 是 string 会把泛型放宽，`onChange` 里需收窄后再 `navigate`：`onChange={name => navigation.navigate(name === 'Chat' || name === 'Profile' ? name : current.name as keyof MainTabParamList)}`，或把 options 数组的 value 字面量直接断言为 `keyof MainTabParamList`；删 `as never`。
- 验收/测试：tsc 无新错；行为不变。
- 来源：review-scope-behavior MF-4 / round 1

#### MF-12 [P2] Tabs 落点缓存键缺 variant
- 维度：B + C
- 文件：`apps/mobile/src/ui/tabs/Tabs.tsx:55`
- 问题：落点由 variant 决定（dock 平分宽度随容器、inline/card 随内容），cacheKey 只含 compact 与 labels。当前无同文案不同 variant 的实例，无现实碰撞；一旦并存会互串落点。
- 改法：cacheKey 改为 `` `${variant}|${compact ? 'c' : 'n'}|${labels}` ``。
- 验收/测试：ui-tabs-badge 测试内同 labels 不同 variant 渲染两实例、各 fire onLayout 不同落点，断言互不污染。
- 来源：review-scope-behavior MF-5 + review-scope-ui OQ / round 1

#### MF-13 [P2] 目录规则保存失败仍关面板、丢编辑
- 维度：C-orch
- 文件：`apps/mobile/src/lib/hooks/vfs/useVfsEntryActions.ts:370-381`；`ui/vfs-file-manager/DirectoryRuleSheet.tsx:83-99`
- 问题：`saveDirRule` 在 `workplace.setDirRule` 失败时只 showToast 后 return（Promise 正常 resolve），`handleSave` 在 `await onSave()` 后无条件 `onClose()`——写规则失败时面板照关，用户刚改的排序/数量全部丢失（旧版遗留，本轮整文件重写后原样带入）。
- 改法：`onSave` 签名改 `Promise<boolean>`；`saveDirRule` 成功返回 true、失败返回 false；`handleSave` 改为 `if (await onSave(...)) onClose();`。失败时面板保持打开、`saving` 复位、编辑保留。
- 验收/测试：directory-rule-sheet 测试补一例：mock onSave 走失败分支，断言 `onClose` 未被调用、面板仍可再次点保存；成功路径既有用例照过。
- 来源：review-scope-ui MF-UI-1 / round 1

#### MF-14 [P2] 目录规则面板改版孤儿化 4 个 ui.vfs.* i18n 键
- 维度：G
- 文件：`packages/core/resources/i18n/ui/zh-CN/vfs.yaml`（en-US 同位置）；`packages/core/src/i18n/keys.ts`；`generated-catalog.ts`
- 问题：`menu_status_change`、`sort_mode_picker`、`sort_mode_aria`、`sort_mode_empty` 四个键在 base 上的唯一消费者（旧 DirectoryRuleSheet / 底部状态菜单）在本轮被删除，HEAD 上 mobile 与 desktop 均 0 消费。**注意**：`sort_by_name` / `sort_by_created` / `sort_by_updated` / `header_count_label` / `tail_count_label` / `rest_fill_label` 仍被 desktop 活代码 `apps/desktop/renderer/features/workspace/DirectoryRuleModal.tsx` 使用（L21-23、L181/191/201），**不得删除**（review-final 修正了首轮「10 个键均为孤儿」的结论）。
- 改法：先全仓再 grep 一次确认四个键 0 消费（含 `apps/desktop`、`apps/cli`）；**按键名**从 zh-CN 与 en-US 的 vfs.yaml 删除这 4 个键（不要按行号区间删，区间内夹着活键 `sort_dir_label`、`sort_asc`）；跑 `packages/core/scripts/gen-i18n-catalog.mjs` 同步 generated-catalog.ts 与 keys.ts，随后在仓库根 `npm run build -w @novel-master/core` 重建 dist。
- 验收/测试：根目录 `scripts/check-dangling-keys.mjs` 通过；全仓 grep 无残留引用；core 构建通过；desktop 类型检查过；mobile 目录规则面板既有测试不受影响。
- 来源：review-scope-ui MF-UI-2 / round 1；review-final 修订

#### MF-15 [P2] 三个面板的显隐契约三种写法，且 ChatConversationPanel 有恒真死信号
- 维度：C-orch
- 文件：`lib/components/chat/SessionListPanel.tsx:17`（`visible`）；`WorkspacePanel.tsx:29,47`（同一概念叫 `active`）；`ChatTabScreen.tsx:299`（给 ChatConversationPanel 传字面量 `visible` 恒 true）；`ChatConversationPanel.tsx:488-489`（`!visible && styles.panelHidden` 死分支）
- 问题：prop 命名不齐；条件渲染（挂载即显示）与 opacity 显隐两套机制叠在同一组件上，其一恒真。机制分层本身没错（列表轻用常驻+opacity；聊天含 WebView 重用条件渲染），错在命名与死信号。
- 改法：`WorkspacePanel` 的 `active` 改名 `visible`（比较器同步）；`ChatConversationPanel` 删 `visible` prop 与 `panelHidden` 死分支，ChatTabScreen 删对应传参。**注意**：memo 比较器必须保持「之前隐藏且仍隐藏才跳过」语义（见项目记忆 #362），改完真机两个方向各切一次并截图核对内容。
- 验收/测试：chat-tab-screen 集成测试既有显隐用例照过。
- 来源：review-global G-3 / round 1

#### MF-16 [P2] 底部留白三处各自调用，无机制保证「该不该加」
- 维度：C-orch
- 文件：`SessionListPanel.tsx:141`、`WorkspaceVfsBrowser.tsx:66`、`ProfileTabScreen.tsx:118`；`ui/main-tab-bar-metrics.ts`
- 问题：数值已由单点 metrics 保证一致，但新建第四个 tab 页或新的根滚动容器时没有任何机制提醒加留白。
- 改法：在 MF-3 的守卫测试里追加一条断言：`MainTabParamList` 的每个 route（`navigation/types.ts`）至少在一个 tab 根滚动容器里调用了 `MainTabBarMetrics.bottomClearance`——实现为静态断言：扫描 `apps/mobile/src` 下调用 `bottomClearance` 的文件集合 ⊇ `{SessionListPanel.tsx, WorkspaceVfsBrowser.tsx, ProfileTabScreen.tsx}`，并在 `main-tab-bar-metrics.ts` 文件头注明「新增 tab 页必须在其根滚动容器调用 bottomClearance，否则末项被胶囊盖住」。
- 验收/测试：删掉任一处调用的副本（或人为改断言集合）用例变红。
- 来源：review-global G-4 / round 1

#### MF-17 [P2] breaking change（移除项目图标）未进 CHANGELOG
- 维度：交付完整性
- 文件：`CHANGELOG.md`
- 问题：2b3683195 带 `!` 标记；`git diff a81fe2c13..5bf386203 -- CHANGELOG.md` 为空，顶部停在 1.5.53，无 Unreleased 段。
- 改法：按 novel-master-changelog skill 的约定，在发版对应版本条目下补「变更」：侧边栏不再支持设置项目图标；存量图标不再显示，并会在启动时清掉（依赖 MF-4）。时机见「待拍板」Q2。
- 验收/测试：changelog skill 的发版前校验通过。
- 来源：review-global G-5 / round 1

#### MF-18 [P2] 两处注释腐化
- 维度：C
- 文件：`lib/components/projects/ProjectRowMenu.tsx:18`（仍写「设置图标」，实际只有重命名/复制/删除）；`lib/components/chat/ChatSubrow.tsx:4-6`（头注释断句错乱、片段重复）
- 改法：按当前实际修正两处注释。
- 验收/测试：人工核对；无行为变化。
- 来源：review-scope-ui MF-UI-3 / round 1

#### MF-19 [P2] MessageEditModal 的面板响应者仍是无条件认领（与 ModalShell 同类 bug 未跟修）
- 维度：B
- 文件：`apps/mobile/src/components/chat/MessageEditModal.tsx:121`
- 问题：`onStartShouldSetResponder={() => true}` 与 9034e0352 在 ModalShell 修掉的是同一类问题（项目记忆 #361）：面板内带 `maxHeight` 的多行 TextInput 慢拖滚动会被面板抢走。该文件本轮零改动（base 既有），非回归。
- 改法：照抄 ModalShell 的条件——`event => event.target === event.currentTarget`。
- 验收/测试：真机打开消息编辑弹窗，`adb shell input swipe x1 y1 x2 y2 1000`（≥800ms 慢拖）能滚、点面板空白处不关弹窗。
- 来源：review-final / round 1

#### MF-20 [P2] reloadQuiet 的「行集合不变」前提未固化
- 维度：C
- 文件：`apps/mobile/src/lib/hooks/vfs/useVfsDirNavigation.ts:117-127`
- 问题：逐行 diff 只 patch 已存在行——新行不补、被删行不摘。当前唯一调用点（纳入切换，行集合确实不变）安全，但函数作为通用「静默刷新」暴露在 controller 上，将来被行集合会变的场景复用会留脏行/丢新行。
- 改法：函数头注释写明「仅用于行集合不变的行状态刷新；行集合会变时走 reload」，不改名（改名牵连 controller 接口与测试，收益小）。
- 验收/测试：人工核对注释；无行为变化。
- 来源：review-scope-ui OQ → review-final 建议升 P2

---

## Spec deviations

- open → 写入本 fix-spec（视同待修）：MF-1（vfs-io port 持 runtime）、MF-5（MainTabBar 落位违反 §6）、MF-4（功能删除收尾不完整）
- 已核实为一致、不算偏差：placement-rules 的 `MIGRATION_DEBT_OLD_UI` 6 项与实际一致；repository README 登记的老目录直引 impl 与 grep 一致；五个无状态仓储无「双实例状态分叉」；i18n 新增 17 键三处同步；ui/vfs-file-manager 引 lib/hooks/vfs 类型、IconButton 引 lib/icons 值属守卫显式豁免范围。
- fixed：无（首轮）

## Open questions / 待拍板

- Q1 已定：图标扫尾按常驻幂等落地（MF-4）。
- Q2 已定：CHANGELOG 按项目惯例在发版时补（MF-17 随发版执行）。
- **Q3**：`Repositories.provide(null)` 在 bootstrap 失败重建路径无人调用——retry 失败时注册表仍指向上一代（DB 已关闭的）runtime。当前无可达消费者（错误屏不挂屏幕），审查者判为不构成问题，是否顺手补 `provide(null)` 由你定。
- **Q4（产品取舍）**：VfsFileManager 目录切换在途时旧行仍可点，最坏是用户在数据到达前把自己导进旧目录的子目录（数据安全由 reload 序号丢弃保证）。要不要在途时整表 `pointerEvents="none"`？
- **Q5（产品取舍）**：回退映射的文件行（`inclusionMode` 为 undefined）点「状态切换」菜单项会静默无反应（菜单收起、无提示）。要不要对这类行隐藏该项或给提示？base 行为相同，非本轮引入。
- Q6 并入 MF-13：改 onSave 签名时顺手给 saving 期间的表单容器加 `pointerEvents="none"`（可选）。
- **Q7**：深色模式下按名称取色的图标对比度无显式兜底（按 WCAG 图形 3:1 估算在边界附近）。建议真机深色模式切一批会话/项目行截图确认，偏灰再调 `NAME_MIN_CHROMA` 或 tone——列入合并后 QA。
- Q8 已升为 MF-20。原问题：`reloadQuiet`（逐行 diff 静默刷新）的前提是「行集合不变」；当前唯一调用点（纳入切换）满足，但函数暴露在 controller 上作为通用能力，被行集合会变的场景复用会留脏行/丢新行。建议加注释或改名（`patchRowStatesQuiet`）固化前提——是否纳入本批由你定。
- Q9（记录在案，无需处理）：MainTabBar 的显隐判据读的是**当前 route** 的 `tabBarStyle`；若将来 Profile 页也用 `display: 'none'` 隐藏底栏，会同样生效。当前只有会话态一个调用点，只是约定的脆弱面，无需处理，记录在案。

## 已豁免（用户确认不修）

- 无。

## 合并后 QA（manual_user，不阻塞）

- 深色模式下会话/项目行的名称取色图标对比度（Q7）。
- 真机验收 mobile-03 的 A9/A10/A12/A16 四项（tag `mobile-03-vfs-manager` 的前置条件，仍未做）。
- 升级路径：装过带图标功能旧版的设备，升级后启动一次，确认旧图标不再显示、`files/images/project-icon/` 被清空（MF-4）。

## K 节建议（下游执行时闭合）

- 调试残留：本轮增量范围内未发现遗留打点（临时 PERF 日志已全部清除，工作区干净）。
- lint：MF-10 落地后 `apps/mobile` eslint 0 error。
- 文档同步：MF-9 落地后更新 `lib/repository/README.md` 里「老目录直引 impl」一节，指向守卫登记；MF-5 落地后核对 nm-rn-style §6 中 TabIcons 的落位描述。
- 执行时的硬约束沿用项目记忆：子代理不做 git 写操作、不跑 gradle/adb/desktop 测试/根 npm test/nm-style 测试套件；改 i18n 后重建 core dist；验证「面板显隐」类改动必须两个方向各切一次并截图核对内容。

## Fix-Spec Closure

| 项 | 状态 |
|---|---|
| fix-spec-ready | yes（review-final 有条件通过，其提出的修订已全部落入 MF-11 / MF-14 / MF-19 / MF-20；按用户「无 P0 就停止」不再重派） |
| fix_spec_path | docs/Iterations/mobile-refactor-followup-cr/cr-fix-spec.md |
| dag_version / review_round | 2 / 1 |
| review-global 每轮参与 | yes |
| 末轮 review-final | 通过（有条件 → 条件已满足） |
| P0 / P1 / P2（已写入 fix-spec） | 0 / 5 / 15 |
| 未写入的开放 must-fix | 0 |
| spec_deviations | open: 3 项均已写入 must-fix（MF-1 / MF-4 / MF-5） |
| C-orch | ✅ |
| C 类合并后 QA | 见上，不阻塞 |
