# S8 屏幕·设置侧与 shell —— 替换记录（2026-12）

铁律：只有数值恰好等于档位值才换 token；不在档位上的原样保留。每行 = 文件 · 原值 · 换成的 token。

## 数值 → token（37 处）

| 文件 | 条目.属性 | 原值 | 换成 |
|---|---|---:|---|
| `styles/screens/mcp/McpServerDetailScreen.styles.ts` | statusLine.fontSize | 14 | `theme.fontLg` |
| 同上 | statusLine.lineHeight | 20 | `theme.lineHeightMd` |
| 同上 | statusLine.paddingHorizontal | 16 | `theme.spaceLg` |
| 同上 | statusLine.paddingVertical | 8 | `theme.spaceSm` |
| `styles/screens/mcp/McpServersScreen.styles.ts` | list.paddingTop | 8 | `theme.spaceSm` |
| `styles/screens/providers/ProviderFetchModelsScreen.styles.ts` | addedTag.fontSize | 12 | `theme.fontSm` |
| 同上 | saveError.fontSize | 12 | `theme.fontSm` |
| 同上 | saveError.lineHeight | 16 | `theme.lineHeightXs` |
| 同上 | saveError.marginTop | 8 | `theme.spaceSm` |
| `styles/screens/providers/ProvidersScreen.styles.ts` | list.paddingTop | 8 | `theme.spaceSm` |
| `styles/screens/search/SearchEnginesScreen.styles.ts` | list.paddingTop | 8 | `theme.spaceSm` |
| `styles/screens/skills/SkillPanelScreen.styles.ts` | list.paddingTop | 8 | `theme.spaceSm` |
| `styles/screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` | helpBody.fontSize | 13 | `theme.fontMd` |
| 同上 | fieldLabel.fontSize | 13 | `theme.fontMd` |
| 同上 | fieldLabel.marginBottom | 4 | `theme.spaceXs` |
| 同上 | testInput.paddingHorizontal | 12 | `theme.spaceMd` |
| 同上 | testInput.fontSize | 15 | `theme.fontXl` |
| 同上 | tupleList.marginTop | 8 | `theme.spaceSm` |
| 同上 | tupleRow.fontSize | 12 | `theme.fontSm` |
| 同上 | tupleRow.lineHeight | 16 | `theme.lineHeightXs` |
| 同上 | resultBox.borderRadius | 12 | `theme.radiusMd` |
| 同上 | resultText.fontSize | 14 | `theme.fontLg` |
| 同上 | resultText.lineHeight | 20 | `theme.lineHeightMd` |
| 同上 | resultCount.fontSize | 12 | `theme.fontSm` |
| 同上 | resultCount.lineHeight | 16 | `theme.lineHeightXs` |
| 同上 | resultCount.marginTop | 8 | `theme.spaceSm` |
| `styles/screens/smart-sort/SmartSortRulesScreen.styles.ts` | list.paddingTop | 8 | `theme.spaceSm` |
| 同上 | rowMeta.gap | 8 | `theme.spaceSm` |
| `styles/shell/providers/ToastHost.styles.ts` | toast.left | 16 | `theme.spaceLg` |
| 同上 | toast.right | 16 | `theme.spaceLg` |
| 同上 | toast.borderRadius | 16 | `theme.radiusLg` |
| 同上 | toast.paddingHorizontal | 16 | `theme.spaceLg` |
| 同上 | toast.shadowColor | `'#000'` | `theme.shadowColor` |
| 同上 | text.fontSize | 14 | `theme.fontLg` |
| 同上 | text.lineHeight | 20 | `theme.lineHeightMd` |
| 同上 | action.paddingVertical（动态函数） | 4 | `theme.spaceXs` |
| 同上 | actionText.fontSize | 14 | `theme.fontLg` |

随行改动：`ProvidersScreen` / `SkillPanelScreen` / `SmartSortRulesScreen` 三个文件的工厂签名从 `() =>` 改为 `theme =>`（unistyles 标准形态，组件侧按键名消费不受影响）；`ToastHost` 的 toast 圆角注释同步（原注释「主题里没有对应 token」在 radiusLg 收档后已不成立）。

## 保留字面量（不在档位，铁律不动）

- `ProviderFetchModelsScreen` searchWrap.paddingBottom: 10
- `SmartSortRuleEditorScreen` helpScroll.maxHeight: 420、helpBody.lineHeight: 19、testInput.borderRadius: 10、testInput.paddingVertical: 10、testInput.minHeight: 72 / maxHeight: 140、testInput.marginBottom: 10、tupleList.gap: 2、resultBox.padding: 14、resultBox.minHeight: 56
- `MainTabBar` wrap 的 left/right/bottom: 0（复位语义）与 paddingTop: `MainTabBarMetrics.TOP_PADDING`（常量引用）
- `ToastHost` toast.paddingVertical: 13、gap: 10、borderWidth: 1、elevation: 4、shadowOpacity/shadowRadius/shadowOffset（本轮只收阴影色）、action.paddingHorizontal: 10、zIndex: 999
- `SkillDetailScreen` pathWrap.paddingHorizontal: 5 / paddingTop: 6
- `DetailTab` / `RequestsTab` / `StatsFilterBar` / `SummaryTab` / `TokenUsageStatsScreen`：纯颜色补样，无数值字面量，零改动

## 预设替换（10 条目，工厂形态）

落位方式经主代理拍板（escalate 答复）：shared 现有三个 `StyleSheet.create` 形态文件不动（8 片并行防撞车），本片**纯新增** `shared/s8-screens-settings-shell.styles.ts`——「接收主题、返回片段」的工厂函数（`screenFill` / `helpPanel` / `sectionTitle`，函数体与共享预设逐项同值，无模块加载期读 theme 的对象）；消费侧在自己的工厂内展开 `{...预设函数(theme)}`，主题切换时随消费方工厂重算、响应完整。原因（unistyles v3 源码验证，见下节）与收口合并（收口人统一去重成正式 shared 文件）记录在案。

| 文件 | 条目 | 原值（= 完全一致的共享预设，combos.md 口径） | 换成 |
|---|---|---|---|
| `styles/shell/navigation/RootNavigator.styles.ts` | navHost | `{flex:1, backgroundColor:theme.background}`（`layout.screenFill`） | `{...screenFill(theme)}` |
| `styles/shell/navigation/StackScreenLayout.styles.ts` | root | 同上 | `{...screenFill(theme)}` |
| `styles/screens/skills/SkillDetailScreen.styles.ts` | root | 同上 | `{...screenFill(theme)}` |
| `styles/screens/skills/SkillFormScreen.styles.ts` | fill | `{flex:1, backgroundColor:theme.background}`（`layout.screenFill`） | `{...screenFill(theme)}` |
| `styles/screens/mcp/McpServersScreen.styles.ts` | helpPanel | `{borderRadius:16, width:'100%', paddingHorizontal:20, paddingTop:20, paddingBottom:8}`（`panel.helpPanel`；16=radiusLg、8=spaceSm） | `{...helpPanel(theme)}` |
| 同上 | helpTitle | `{fontSize:17, fontWeight:'600', marginBottom:14, color:theme.text}`（`text.sectionTitle`） | `{...sectionTitle(theme)}` |
| `styles/screens/search/SearchEnginesScreen.styles.ts` | helpPanel / helpTitle | 同上两组 | `{...helpPanel(theme)}` / `{...sectionTitle(theme)}` |
| `styles/screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` | helpPanel / helpTitle | 同上两组 | `{...helpPanel(theme)}` / `{...sectionTitle(theme)}` |

预设文件本身（`shared/s8-screens-settings-shell.styles.ts`）不记入本表——它是共享函数真源，不是替换点；文件名后缀按守卫 `chat-sessions-static-guard`（src/styles/ 下只允许 `.styles.ts`）取 `.styles.ts`，未用主代理示例里的 `.presets.ts`。

不匹配预设、维持原样的：`McpServerDetailScreen.centered`、`SearchEngineDetailScreen.centered`（比 `centerFill` 多一项 backgroundColor）；`SkillDetailScreen.center`；`SkillFormScreen.headerActions`（比 `rowHeader` 少 gap）；`SmartSortRulesScreen.rowMeta`（即 `rowHeader` 形态但预设不在本片授权清单，仅做 gap → spaceSm 的 token 替换）。

## 为什么不能直接引用 `shared/*.styles.ts`（落位依据）

`shared/*.styles.ts` 导出的是 `StyleSheet.create(theme => ({...}))` 的 unistyles 样式表。在消费样式表里直接赋值或 spread 其条目（`helpPanel: sharedPanelStyles.helpPanel`）会破坏主题响应性：unistyles v3 的 create 包装会给条目挂 secrets（指向所属工厂），消费侧包装时**覆盖**条目的 secrets；工厂随主题重算时拿到的仍是 shared 模块首次求值的快照对象，dark/light 切换后颜色停留旧值（依据：`node_modules/react-native-unistyles/lib/module/web/create.js` 的 addSecrets 覆盖链 + `registry.js` 的 `addDependenciesToStylesheet` → `callStylesheet` 重算机制）。scale.md 第 5 节第 5 条的担忧成立，故走「片内工厂预设」落位。

## 断言写死数值的测试

`__tests__/` 全量 grep 20 个样式表导出名（`mcpServerDetailStyles` … `toastStyles`）：**零引用**。唯一需要同步的是 `navigation-flash-fix.test.tsx` 的 T-PF10——readFileSync 源码正则断言（不 import 样式表，grep 导出名搜不到）：原断言锁 `navHost: {flex: 1, backgroundColor: theme.background}` 字面形态，预设替换后同步为两段等值断言——消费点锁 `navHost: {...screenFill(theme)}` + 值源锁预设工厂体 `screenFill = (theme: ThemeTokens) => ({flex: 1, backgroundColor: theme.background})`，防线意图（navHost = 占满 + 主题背景色）不变、值源补锁，无削弱。其余涉及本片页面的测试均走组件 props 渲染断言，不受影响。

## 验证

- `cd apps/mobile && npx tsc --noEmit -p tsconfig.build.json`：exit 0，通过（token 替换后、预设替换后各复跑一次均通过；预设工厂的 `'100%'` / `'600'` 需 `as const` 收窄、不能标宽 ViewStyle/TextStyle，否则 unistyles 映射类型在组件侧不收）。
- token 替换后：同批 23 个测试文件 = 23 suites / 241 tests 全过。
- 预设替换 + navigation-flash-fix 断言同步后：同批 23 个文件 + `chat-sessions-static-guard`（src/styles 文件名守卫）+ `settings-copy-static-guard` = **25 suites / 531 tests 全过**（`npx jest <上述 25 个文件>`）。
