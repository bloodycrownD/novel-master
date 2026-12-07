# S2（ui 列表与设置行）替换记录

2026-12 档位收口第 2 轮，范围 `ui/help-section`(1)、`ui/list-card`(3)、`ui/preference-row`(10)、`ui/rich-content`(1)、`ui/stepper`(1) 共 16 文件。规则：数值恰等于档位值才换 token，档位外字面量不动；属性组合与预设逐项一致才引用预设（可用的 6 个：`text.rowTitle`、`text.rowHint`、`text.caption`、`text.mutedBody`、`control.disabledOpacity`、`layout.fillMinHeight`）。

**统计**：54 处数值 → token，12 处条目 → 共享预设（`rowTitle` ×2、`rowHint` ×3、`mutedBody` ×1、`disabledOpacity` ×6）；`caption`、`fillMinHeight` 在本片没有逐项一致的条目，未用。

**预设落位方式（偏离说明，需主代理复核）**：scale.md §5-5 的待裁定项在本片按「样式文件内嵌引用」落地，但 unistyles 3.9.0 源码核过（`node_modules/react-native-unistyles/lib/module/web/create.js` + `utils/unistyle.js:18-50` + `utils/common.js:3`）后**不能把预设条目内嵌进另一个 `StyleSheet.create` 工厂**：`createStyleSheetStyles` 对每条做 `addSecrets(removeInlineStyles(value), …)`，`removeInlineStyles` 用 `Object.entries` 拷属性且把拷出的属性设为非枚举——已包装的预设条目再包装一次时 `Object.entries` 只看得到 secrets 容器，样式属性整个丢失（视觉直接坏）；即便属性不丢，条目取自模块级常量快照，主题变化后也不会重算。因此预设条目一律落在**导出面组装**：`const styles = StyleSheet.create(theme => ({…}))` 后 `export const xxxStyles = {...styles, key: sharedTextStyles.rowTitle}`——条目对象原样进出（自身 secrets 指回共享表），视图解析走 `getComputedStylesheet(共享表工厂)` 取到随主题重算的新值，与仓库既有先例 `dock.styles.ts` 的整表 re-export 同机制；消费方全部是单条目取用（ListCard.tsx:59、PreferenceRow.tsx:54-92、Stepper.tsx:94-115 等），即插即用。

## HelpSection.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| section | `marginBottom: 12` | `theme.spaceMd` |
| title | `fontSize: 14` | `theme.fontLg` |
| body | `{fontSize: 13, lineHeight: 19, color: theme.textSecondary}` | 预设 `sharedTextStyles.mutedBody` |

## ListCard.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| card | `gap: 12` | `theme.spaceMd` |
| card | `borderRadius: 16` | `theme.radiusLg` |
| card | `marginBottom: 8` | `theme.spaceSm` |
| slot | `gap: 12` | `theme.spaceMd` |
| title | `fontSize: 15` | `theme.fontXl` |
| sub | `fontSize: 13` | `theme.fontMd` |
| cardDisabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：`paddingHorizontal: 14` / `paddingVertical: 10` / `minHeight: 70`（档位外）；`cardSelected` 的 2/13/9；`subRow` 的 gap 6、marginTop 2；title 的 fontWeight '400'（与 rowTitle 不同，不换预设）。

## ListRow.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| row | `gap: 12` | `theme.spaceMd` |
| row | `paddingLeft: 16` | `theme.spaceLg` |
| row | `paddingRight: 8` | `theme.spaceSm` |
| valueText | `fontSize: 14` | `theme.fontLg` |
| title | `{fontSize: 15, fontWeight: '600', color: theme.text}` | 预设 `sharedTextStyles.rowTitle` |
| help | `{fontSize: 12, lineHeight: 18, marginTop: 2, color: theme.textTertiary}` | 预设 `sharedTextStyles.rowHint` |
| rowDisabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：`minHeight: 60`、`paddingVertical: 10`；`check` 的 borderRadius 4（radiusSm=8，4 不在档位）、borderWidth 1.5、18×18 尺寸；chevronBox 24×24 尺寸。

## ListStateView.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| root | `gap: 8` | `theme.spaceSm` |
| root | `paddingHorizontal: 24` | `theme.spaceXxl` |
| message | `fontSize: 14` | `theme.fontLg` |
| message | `lineHeight: 20` | `theme.lineHeightMd` |

保留：`marginTop: 32`（观察名单，不在档位）。

## PreferenceGroup.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| title | `fontSize: 12` | `theme.fontSm` |
| hint | `fontSize: 12` | `theme.fontSm` |
| hint | `lineHeight: 18` | `theme.lineHeightSm` |
| divider | `marginLeft: 16` | `theme.spaceLg` |

保留：group gap 10、title/hint 的 paddingHorizontal 6、letterSpacing 0.2。

## PreferenceGroupHeader.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| header | `gap: 12` | `theme.spaceMd` |
| header | `paddingLeft: 16` | `theme.spaceLg` |
| title | `fontSize: 15` | `theme.fontXl` |
| status | `fontSize: 12` | `theme.fontSm` |

保留：minHeight 44、paddingRight 18。title 带 `flex: 1`，与 rowTitle 多一项，按铁律不换预设。

## PreferenceLongTextBoxRow.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| row | `paddingLeft: 16` | `theme.spaceLg` |
| head | `gap: 12` | `theme.spaceMd` |
| box | `paddingHorizontal: 12` | `theme.spaceMd` |
| boxText | `fontSize: 14` | `theme.fontLg` |
| title | `{fontSize: 15, fontWeight: '600', color: theme.text}` | 预设 `sharedTextStyles.rowTitle` |
| help | `{fontSize: 12, lineHeight: 18, marginTop: 2, color: theme.textTertiary}` | 预设 `sharedTextStyles.rowHint` |
| rowDisabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：paddingRight 18、paddingVertical 10、gap 6；editBox 28×28；box minHeight 42、paddingVertical 10（`borderRadius: theme.fieldCornerRadius` 已是 token 不动）；boxText lineHeight 21。

## PreferenceMetricCard.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| metric | `borderRadius: 12` | `theme.radiusMd`（普通容器，不借用语义档 fieldCornerRadius） |
| metric | `paddingHorizontal: 12` | `theme.spaceMd` |
| metric | `gap: 4` | `theme.spaceXs` |
| metricLabel | `fontSize: 12` | `theme.fontSm` |
| metricLabel | `lineHeight: 16` | `theme.lineHeightXs` |
| message | `fontSize: 14` | `theme.fontLg` |
| message | `lineHeight: 20` | `theme.lineHeightMd` |
| notice | `paddingHorizontal: 12` | `theme.spaceMd` |
| notice | `fontSize: 13` | `theme.fontMd` |
| notice | `lineHeight: 18` | `theme.lineHeightSm` |

保留：metricRow gap 10；metric paddingVertical 10；metricValue 22/28（低于阈值不收）；notice marginTop 2、paddingVertical 10、borderRadius 10。

## PreferenceRow.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| row | `gap: 12` | `theme.spaceMd` |
| row | `paddingLeft: 16` | `theme.spaceLg` |
| title（动态函数） | `fontSize: 15` | `theme.fontXl` |
| valueText（动态函数） | `fontSize: 14` | `theme.fontLg` |
| help | `{fontSize: 12, lineHeight: 18, marginTop: 2, color: theme.textTertiary}` | 预设 `sharedTextStyles.rowHint` |
| rowDisabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：minHeight 60、paddingRight 18、paddingVertical 10；chevronBox 18×24、marginLeft -6（负值不在档位）；maxWidth '62%'。

## PreferenceSwitch.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| disabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：track 46×28、padding 3（radiusFull 已是 token）；thumb 22×22、`shadowColor: theme.text`（深浅两套不同值，不是字面量 '#000000'，不换 `theme.shadowColor`）、shadowOpacity 0.25 / shadowRadius 3 / offset / elevation 2（本轮只收阴影色，参数组合跨文件不一致、无预设）。

## SettingsCard.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| title | `fontSize: 12` | `theme.fontSm` |
| hint | `fontSize: 12` | `theme.fontSm` |
| hint | `lineHeight: 18` | `theme.lineHeightSm` |

保留：group gap 10、paddingHorizontal 6、letterSpacing 0.2、card padding 14（档位外）。title/hint 与 PreferenceGroup 同形但含 fontWeight/letterSpacing 等额外属性，无逐项一致的预设。

## SettingsFooter.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| bar | `paddingHorizontal: 12` | `theme.spaceMd` |
| bar | `paddingBottom: 20` | `theme.spaceXl` |

保留：gap 10、paddingTop 10；secondary flexBasis 96。

## SettingsPage.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| content | `paddingHorizontal: 12` | `theme.spaceMd` |
| headerActionRow | `paddingHorizontal: 4` | `theme.spaceXs` |
| topOverlayWrap | `paddingHorizontal: 12` | `theme.spaceMd` |
| topOverlayWrap | `paddingTop: 8` | `theme.spaceSm` |

保留：groups gap 22、headerActionRow paddingBottom 2、footerWrap hairline。root `{flex: 1, backgroundColor: theme.background}` 即共享 `screenFill`、fill `{flex: 1}` 即共享 `fill`，但两预设不在本片可用清单（任务给定的 6 个），不换。

## group-card.styles.ts（零替换）

borderRadius 18 无档位（文件头注释已注明「圆角 token 待补」）；`shadowColor: theme.text` 是深浅两套各有明暗的语义取法，不等于字面量黑 `theme.shadowColor`；Platform.select 阴影参数本轮不收。一个都不动。

## RichContentBody.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| plainText | `fontSize: 15` | `theme.fontXl` |
| hint | `fontSize: 12` | `theme.fontSm` |

保留：plainText lineHeight 22、hint marginTop 6（档位外）。

## Stepper.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| count | `fontSize: 15` | `theme.fontXl` |
| slotDisabled | `{opacity: 0.45}` | 预设 `sharedControlStyles.disabledOpacity` |

保留：slot height 38、paddingVertical 1（radiusFull 已是 token）；button 36×36、borderRadius 18（radiusLg=16、dialogCornerRadius=20，18 不在档位）；count minWidth 44。

## 断言同步与验证

- **测试断言**：全仓搜索未发现任何测试直接 import 这 16 个样式模块或对其写死数值断言（`grep -rln` 各导出名于 `*.test.*` 零命中）；渲染相关组件的测试经 Jest unistyles 替身就地解析，token 值与原字面量相等，断言无需同步。
- **运行**：`npx tsc --noEmit -p tsconfig.build.json` 干净通过；`npx jest` 跑直接 import 本片组件/样式的 14 个套件（preference-controls / preference-list / preference-long-text-box / preference-page / preference-row-core / preference-text / preference-value / stepper / icon-tile / cloud-sync-config-screen / code-block-render / skill-form-screen / storage-config-screen-cancel / chat-sessions-static-guard）共 512 用例全过，含「src/styles 专区只放 .styles.ts」守卫。
- **复扫**：python 逐属性扫描 16 文件，档位上的间距/字号/行高/圆角字面量 0 残留；其余字面量均在观察名单（2/6/10/14/32、圆角 4/10/18、字号 22、行高 19/21/22/28 等）或尺寸/描边/阴影参数类（本轮不收）。
