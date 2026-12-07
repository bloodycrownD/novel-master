# 样式档位与共享预设（refactor/2.0-styles2）

2026-12 档位收口的结论：档位从 `apps/mobile/src/styles` 现有用量里量出来，不是拍脑袋定网格。
配套文件：`usage.md`（逐值频率统计）、`combos.md`（跨文件完全一致的属性组合）、`scan_styles.py`（可重跑的扫描脚本）。

## 1 方法与口径

- `python docs/Iterations/style-scale/scan_styles.py` 扫描 `src/styles` 下全部 **136 个 `.styles.ts`**（含 6 个 `() =>` 纯布局形态与 1 个 `create(theme => {…; return {…}})` 形态，无一漏统），按属性类别统计**数字字面量**出现次数；函数式样式与 `variants` 里的数值照算；`theme.*` 与 `StyleSheet.hairlineWidth` 不算字面量、另列。
- 类别：padding / margin / gap / offset（top/left/right/bottom）/ fontSize / lineHeight / radius / shadow 参数 / shadowColor / borderWidth / size / other。
- 跨文件重复形态：把每个样式条目序列化成「属性=取值」签名（顺序无关，含函数 / variants 的动态形态不参与比对），只有**属性集合与取值逐项相同**才记为同一组合。
- 主题现状基线：颜色已经全走 token（`theme.textSecondary` ×118、`theme.text` ×97、`theme.primary` ×65 等，全表见 usage.md），剩下的重复全是**数值**；`radiusFull` ×11、`menuCornerRadius` ×5、`fieldCornerRadius` ×4、`dialogCornerRadius` ×2 这四个圆角 token 已有人用。

## 2 档位（已加进主题）

**收档规则**（两条阈值，写在明处）：

- 间距（padding+margin+gap+offset 合并计）与圆角：出现 **≥15 次**且落在 **4 网格**（4 的倍数）上才收档。
- 字号与行高：出现 **≥10 次**即收档（字号没有网格概念，纯按频率）。
- 阴影色：现状全部字面量同一黑色，收一个 token。

**深浅两套**：逐值统计显示数值字面量没有任何按明暗模式分叉的写法（阴影色深浅两套同为黑；模式差异全部已经由颜色 token 表达），所以数值档位**两套主题同值**。`Scheme.tokens()` 是唯一工厂（scheme.ts），深浅两套同时拿到值；类型在 `ThemeTokens`（tokens.ts）。

| token | 值 | 依据（出现次数） | 占该类字面量 |
|---|---:|---|---:|
| `spaceXs` | 4 | 61 处（padding 26 + margin 18 + gap 15 + offset 2） | 间距合计 590 处中收 353 处（60%） |
| `spaceSm` | 8 | 118 处（padding 49 + margin 32 + gap 37），全仓最高频间距 | ↑ |
| `spaceMd` | 12 | 72 处（38 + 15 + 19） | ↑ |
| `spaceLg` | 16 | 64 处（46 + 7 + 8 + 3） | ↑ |
| `spaceXl` | 20 | 20 处（19 + 1） | ↑ |
| `spaceXxl` | 24 | 18 处（15 + 2 + 1） | ↑ |
| `radiusSm` | 8 | 15 处 | 圆角字面量 115 处中收 48 处（42%） |
| `radiusMd` | 12 | 16 处 | ↑ |
| `radiusLg` | 16 | 17 处 | ↑ |
| `fontXs` | 11 | 12 处（Badge、图表角标） | 字号字面量 221 处中收 199 处（90%） |
| `fontSm` | 12 | 56 处，最高频字号 | ↑ |
| `fontMd` | 13 | 44 处 | ↑ |
| `fontLg` | 14 | 34 处 | ↑ |
| `fontXl` | 15 | 28 处 | ↑ |
| `fontXxl` | 16 | 13 处 | ↑ |
| `fontTitle` | 18 | 12 处（卡片 / 对话框标题） | ↑ |
| `lineHeightXs` | 16 | 11 处，配 11/12 号字 | 行高字面量 61 处中收 37 处（61%） |
| `lineHeightSm` | 18 | 16 处，配 12/13 号字（配对表见 usage.md 末尾） | ↑ |
| `lineHeightMd` | 20 | 10 处，配 14 号字 | ↑ |
| `shadowColor` | `'#000000'` | 9 处（`'#000'` ×5 + `'black'` ×4，同一黑色） | 阴影色字面量 9 处全收（100%） |

命名遵循现有扁平 camelCase（`radiusFull` 一脉）。`radiusMd` 与 `menuCornerRadius`/`fieldCornerRadius` 同值**不同义**：后两个是部件语义档（菜单、输入框），普通容器不要借用。

### 未收档观察名单（铁律：保持字面量，不许就近取整）

| 值 | 次数 | 不收的理由 |
|---|---:|---|
| 间距 10 | 55 | 不在 4 网格；收进来档位名无语义（sm=8 后面紧跟一个 10 的档？），铁律又禁取整到 8/12。留字面量。 |
| 间距 6 | 47 | 同上。 |
| 间距 14 | 31 | 同上。 |
| 间距 2 | 26 | 同上（微间距：gap 2 ×13 为主）。 |
| 圆角 10 | 19 | 同上，最大的未收圆角（气泡、40×40 图标按钮）。 |
| 字号 17 | 7 | 低于 ≥10 阈值；设置页分节标题专用，已由 `sectionTitle` 预设收口（预设内保持 17 字面量）。 |
| 字号 20 / 22 / 10 | 6 / 3 / 5 | 低于阈值。 |
| 行高 19 / 22 / 21 | 6 / 6 / 5 | 低于阈值。 |
| 间距 32 | 8（margin 5 + padding 3） | 在 4 网格上但低于 ≥15 阈值。 |
| offset 0 | 25 | 复位语义（`top: 0` 等），不是间距节奏。 |
| 阴影参数（opacity 0.08/0.06、radius 3、elevation 2、offset {0,1}） | 各 4~8 | 本轮只收阴影色；且跨文件**不存在**完全一致的阴影条目（各处参数组合互有出入），无法抽预设。 |
| borderWidth 1 ×15、hairlineWidth ×47 | — | 不在本轮范围（间距/字号/圆角/阴影色）。 |

## 3 共享预设（已建 `src/styles/shared/`）

四个类别文件，均按 `.styles.ts` 约定（守卫 `chat-sessions-static-guard` 只放行 `.styles.ts`）。

**落位形态（主代理 2026-12-07 裁定，函数工厂形态）**：每个预设是「接收主题、返回样式片段」的函数——`export const fill = (theme: ThemeTokens) => ({flex: 1})`，消费方样式表在 `StyleSheet.create(theme => ...)` 工厂体内展开调用（`fill: {...fill(theme)}`）。工厂随主题切换重算，预设片段永远拿当前主题的值；**不许**直接引用 `StyleSheet.create` 形态的共享样式表条目（`sharedLayoutStyles.fill` 这类模块级直接引用拿到的是首次求值快照，换主题不刷新）。原 S8 片内预设工厂 `shared/s8-screens-settings-shell.styles.ts` 的 `screenFill` / `helpPanel` / `sectionTitle` 与共享表逐项相同，已并入 `layout` / `panel` / `text` 三个类别文件，该文件退役删除；`shared/` 下只保留函数形态的预设文件。

| 文件 | 预设（均为 `(theme: ThemeTokens) =>` 函数） |
|---|---|
| `shared/layout.styles.ts` | `fill`、`screenFill`、`fillMinHeight`、`centerFill`、`rowHeader` |
| `shared/text.styles.ts` | `rowTitle`、`caption`、`mutedBody`、`rowHint`、`emptyHint`、`sectionTitle`、`dialogTitle`、`monoText` |
| `shared/control.styles.ts` | `squareIconButton`、`roundIconButton`、`disabledOpacity` |
| `shared/panel.styles.ts` | `chatBubble`、`helpPanel` |

每个预设替代的文件与键名（全部经 combos.md 签名比对 + 人工抽查确认逐项一致，共约 **109 处条目**）：

- `fill` `{flex:1}` — 24 处 / 21 文件（fill / flex / root / scroll 等 17 个键名，清单见 combos.md 首节）。
- `screenFill` `{flex:1, backgroundColor:theme.background}` — 16 处 / 16 文件（vfs-file-manager、AgentEditor/ChatTab/RealPrompt/SessionDetail/SubagentSession 屏根、FileHistory/GlobalTemplate/VfsMoveTarget、SkillDetail/SkillForm、RootNavigator、StackScreenLayout、EditorScreenShell、ScreenFormLayout、SettingsPage）。
- `fillMinHeight` `{flex:1, minHeight:0}` — 15 处 / 12 文件（chat-conversation-panel、composer-input-web-view、session-list-panel、workspace-panel、file-markdown-preview、ChatTab/PromptEditor、FileEditor、AndroidKeyboardClipBody、ScreenFormLayout、CodeEditorWebView、RichDocumentWebView）。
- `centerFill` `{flex:1, alignItems:'center', justifyContent:'center'}` — 4 处（chat-conversation-panel、ChatTabScreen、FileEditor、FileHistory 的 loading / placeholder）。
- `rowHeader` `{flexDirection:'row', alignItems:'center', gap:8}` — 4 处（prompt-turn-card、SessionDetail、SmartSortRulesScreen、CollapsibleCard 的 header / titleRow）。
- `caption` `{color:theme.textSecondary, fontSize:12}` — 6 处 / 6 文件（model-picker-modal label、skill-picker、FileEditor、FileHistory、StackedBars legendLabel、FormInputDialog）。
- `rowTitle` `{color:theme.text, fontSize:15, fontWeight:'600'}` — 3 处（skill-picker rowTitle、ListRow rowTitle、PreferenceLongTextBoxRow rowTitle）。
- `mutedBody` `{color:theme.textSecondary, fontSize:13, lineHeight:19}` — 2 处（SmartSortRuleEditor helpBody、HelpSection helpBody；前轮清点里的 agent-editor-form body 在现树上不存在）。
- `rowHint` `{color:theme.textTertiary, fontSize:12, lineHeight:18, marginTop:2}` — 3 处（ListRow / PreferenceLongTextBoxRow / PreferenceRow 的 help）。
- `emptyHint` `{color:theme.textSecondary, marginTop:32, textAlign:'center'}` — 3 处（session-list-panel、project-drawer、vfs-file-manager 的 empty）。
- `sectionTitle` `{color:theme.text, fontSize:17, fontWeight:'600', marginBottom:14}` — 4 处（McpServers / SearchEngines / SmartSortRuleEditor 的 helpTitle、mcp-delete-confirm-dialog 的 title）。
- `dialogTitle` `{color:theme.text, fontSize:18, fontWeight:'600', marginBottom:12, textAlign:'center'}` — 3 处（message-edit-modal、update-check-result-modal、TextPromptModal 的 title）。
- `monoText` `{color:theme.text, fontFamily:'monospace', fontSize:14, lineHeight:20}` — 2 处（file-markdown-preview plain、SmartSortRuleEditor resultText）。
- `squareIconButton` `{width:40, height:40, borderRadius:10, alignItems:'center', justifyContent:'center'}` — 3 处（app-header iconBtn、vfs-file-manager iconBtn、TemplateSyncButton iconBtn）。
- `roundIconButton` `{width:40, height:40, borderRadius:20, …居中}` — 2 处（native-composer/dock sendBtn、directory-rule-sheet helpBtn）。
- `disabledOpacity` `{opacity:0.45}` — 6 处 / 6 文件（ListCard、ListRow、PreferenceLongTextBoxRow、PreferenceRow、PreferenceSwitch、Stepper 的 disabled / rowDisabled）。
- `chatBubble` 8 属性气泡底 — 2 处（thinking-block-card card、tool-call-group-card card）。
- `helpPanel` `{borderRadius:16, width:'100%', paddingHorizontal:20, paddingTop:20, paddingBottom:8}` — 4 处（McpServers / SearchEngines / SmartSortRuleEditor 的 helpPanel、mcp-delete-confirm-dialog 的 panel）。

任务点名的四类形态交代：**卡片**（chatBubble、helpPanel；卡片阴影底已在 `ui/card/card.styles.ts` 单源，跨文件无完全一致的阴影条目可抽）、**列表行**（rowTitle + rowHint + caption 覆盖行文字；行容器各文件 padding 互有差异、无完全一致组合）、**标题文字**（sectionTitle / dialogTitle / rowTitle）、**胶囊**：**没有可抽的**——Badge chip（paddingH 8/paddingV 3/fontSize 11/radiusFull）只有 Badge 一处这么写，ToastHost 的胶囊走动态函数变体，跨文件完全一致的胶囊组合为零，按铁律不硬抽。

## 4 并行分片（8 片，136 文件一片不重不漏）

`shared/*.styles.ts` 与 `ui/theme/**` 不归任何片（共享真源，分片轮不改）。

| 片 | 范围 | 文件数 | 主要用到的预设 |
|---|---|---:|---|
| S1 ui-表单对话框 | `ui/dialog`(9)、`ui/form`(4)、`ui/sheet`(3)、`ui/popover-menu`(1)、`ui/drawer`(1) | 18 | `fill`、`screenFill`、`fillMinHeight`、`dialogTitle`、`centerFill` |
| S2 ui-列表设置行 | `ui/preference-row`(10)、`ui/list-card`(3)、`ui/help-section`(1)、`ui/rich-content`(1)、`ui/stepper`(1) | 16 | `rowTitle`、`rowHint`、`caption`、`mutedBody`、`disabledOpacity`、`fillMinHeight` |
| S3 ui-其余控件 | `ui/vfs-file-manager`(5)、`ui/batch`(4)、`ui/card`(2)、`ui/tabs`(2)、`ui/editor-shell`(2)、`ui/webview-host`(2)、`ui/avatar`/`badge`/`button`/`charts`/`icon-tile`/`segmented-control`(各1) | 23 | `screenFill`、`fill`、`caption`、`squareIconButton`（TemplateSyncButton）、`rowHeader` |
| S4 聊天组件 | `components/chat`(16) | 16 | `chatBubble`、`screenFill`、`fillMinHeight`、`centerFill`、`dialogTitle`（message-edit-modal）、`rowHeader`、`roundIconButton`（dock sendBtn） |
| S5 其余业务组件 | `components/agents`(7)、`components/prompt`(4)、`components/chrome`/`mcp`/`updates`/`skills`/`appearance`/`batch`/`cloud-sync`(各1) | 18 | `sectionTitle`+`helpPanel`（mcp-delete-confirm-dialog）、`squareIconButton`（app-header）、`mutedBody`、`caption`、`rowTitle`（skill-picker）、`rowHint` |
| S6 vfs/供应/项目/统计组件 | `components/vfs`(4)、`components/provider`(4)、`components/projects`(1)、`components/usage-stats`(3) | 12 | `caption`、`monoText`（file-markdown-preview）、`emptyHint`（project-drawer）、`roundIconButton`（directory-rule-sheet helpBtn）、`rowHeader` |
| S7 屏幕·聊天文件侧 | `screens/chat`(5)、`screens/files`(4)、`screens/agents`/`profile`/`appearance`/`about`(各1) | 13 | `screenFill`、`fill`、`fillMinHeight`、`centerFill`、`rowTitle` |
| S8 屏幕·设置侧 + shell | `screens/usage-stats`(5)、`screens/skills`(3)、`screens/smart-sort`(2)、`screens/search`(2)、`screens/providers`(2)、`screens/mcp`(2)、`shell/navigation`(3)、`shell/providers`(1) | 20 | `sectionTitle`+`helpPanel`（McpServers / SearchEngines / SmartSortRuleEditor）、`caption`、`screenFill`、`fill`、`fillMinHeight` |

各片文件清单（机器生成，与上表一致）：见本文档同一提交里 `scan_styles.py` 输出的目录清单，或直接按上表范围 `find <dirs> -name '*.styles.ts'`。

## 5 下一轮替换守则（铁律）

1. **数值 → token**：只有样式里写的数值与档位值完全相等才换（`padding: 8` → `padding: theme.spaceSm`；`fontSize: 12` → `theme.fontSm`）。不在档位上的字面量**原样不动**，注释里的数字不用动。
2. **预设 → 条目**：属性集合与取值逐项相同才替换，多一项少一项都不换；`width`/`height` 等 size、阴影参数、`borderWidth` 不动。
3. 已是 token 的取法（`theme.radiusFull` 等 683 处 theme 引用）一律不动；`StyleSheet.hairlineWidth` 保持。
4. 7 个带 `variants` 的文件照常参与：variants / compoundVariants 里的数值同样适用第 1 条。
5. 预设的落位方式（已裁定，2026-12-07）：一律函数形态——`shared/<类>.styles.ts` 导出 `(theme: ThemeTokens) =>` 预设函数，消费方在 `StyleSheet.create(theme => ...)` 工厂体内 `{...preset(theme)}` 展开；禁止共享样式表条目的模块级直接引用（首次求值快照，换主题不刷新），`shared/` 下不许再有 `StyleSheet.create` 形态的共享样式表。
6. 每片改完跑 `cd apps/mobile && npx tsc --noEmit -p tsconfig.build.json`。
