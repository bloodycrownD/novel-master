# S7 屏幕·聊天与文件侧 改动记录（2026-12 档位收口）

替换口径：数值恰好等于档位值才换 theme token；属性组合与预设完全一致（集合相同、顺序无关）才换预设引用。
不在档位的字面量（6/10/14/20/22/24 字号、5/6/10/14/20/32/40 间距、圆角 4/10/14/20 等）全部保持原样。

## apps/mobile/src/styles/screens/about/AboutScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| header.paddingTop | 24 | `theme.spaceXxl` |
| header.paddingBottom | 8 | `theme.spaceSm` |
| header.gap | 8 | `theme.spaceSm` |
| logoBox.borderRadius | 16（`LOGO_BOX_RADIUS` 常量） | `theme.radiusLg`（常量与「token 待补」过时注释一并删除） |
| version.fontSize | 14 | `theme.fontLg` |

## apps/mobile/src/styles/screens/agents/AgentEditorScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| missingText.padding | 16 | `theme.spaceLg` |

## apps/mobile/src/styles/screens/appearance/ThemePickerScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| value.fontSize | 15 | `theme.fontXl` |
| value.marginBottom | 16 | `theme.spaceLg` |

## apps/mobile/src/styles/screens/chat/ChatTabScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| fill | `{flex:1, minHeight:0}` | `sharedLayoutStyles.fillMinHeight` |
| placeholder | `{flex:1, justifyContent:'center', alignItems:'center'}` | `sharedLayoutStyles.centerFill`（属性集合相同，顺序无关） |

## apps/mobile/src/styles/screens/chat/PromptEditorScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| composerWrap | `{flex:1, minHeight:0}` | `sharedLayoutStyles.fillMinHeight` |
| actionRow.gap | 8 | `theme.spaceSm` |
| actionRow.paddingHorizontal | 12 | `theme.spaceMd` |
| composerToolBtnText.fontSize | 16 | `theme.fontXxl` |

## apps/mobile/src/styles/screens/chat/RealPromptScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| list | `{flex:1}` | `sharedLayoutStyles.fill` |
| error.padding | 16 | `theme.spaceLg` |
| error.fontSize | 14 | `theme.fontLg` |
| content.padding | 16 | `theme.spaceLg` |

## apps/mobile/src/styles/screens/chat/SessionDetailScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| scroll | `{flex:1}` | `sharedLayoutStyles.fill` |
| titleRow | `{flexDirection:'row', alignItems:'center', gap:8}` | `sharedLayoutStyles.rowHeader` |
| scrollContent.paddingHorizontal | 16 | `theme.spaceLg` |
| center.padding | 24 | `theme.spaceXxl`（比 centerFill 多 padding，预设不换） |
| titleBlock.marginBottom | 24 | `theme.spaceXxl` |
| titleBlock.paddingHorizontal | 4 | `theme.spaceXs` |
| titleEditGlyph.fontSize | 16 | `theme.fontXxl` |
| titleInput.paddingHorizontal | 12 | `theme.spaceMd` |
| titleInput.paddingVertical | 8 | `theme.spaceSm` |
| card.gap | 12 | `theme.spaceMd` |
| card.shadowColor | `'#000'` | `theme.shadowColor`（`'#000'` 与 token 值 `'#000000'` 同一黑色；文件头注释同步更新） |
| cardLabel.fontSize | 13 | `theme.fontMd` |
| cardValue.fontSize | 16 | `theme.fontXxl` |
| chevron.fontSize | 18 | `theme.fontTitle` |
| cancelAction.fontSize | 15 | `theme.fontXl` |
| lockHint.fontSize | 12 | `theme.fontSm` |
| lockHint.marginTop | 4 | `theme.spaceXs` |
| lockHint.lineHeight | 16 | `theme.lineHeightXs` |

## apps/mobile/src/styles/screens/chat/SubagentSessionScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| center.padding | 24 | `theme.spaceXxl`（比 centerFill 多 padding，预设不换） |
| interruptedBanner.marginTop | 8 | `theme.spaceSm` |
| interruptedBanner.paddingHorizontal | 12 | `theme.spaceMd` |
| interruptedBanner.paddingVertical | 4 | `theme.spaceXs` |
| interruptedBanner.borderRadius | 8 | `theme.radiusSm` |
| interruptedText.fontSize | 12 | `theme.fontSm` |
| stopBtn.right | 16 | `theme.spaceLg` |
| stopBtn.bottom | 24 | `theme.spaceXxl` |
| stopBtn.paddingHorizontal | 16 | `theme.spaceLg` |
| stopBtnText.fontSize | 14 | `theme.fontLg` |

## apps/mobile/src/styles/screens/files/FileEditorScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| statsRow.paddingHorizontal | 16 | `theme.spaceLg` |
| statsText | `{fontSize:12, color:theme.textSecondary}` | `sharedTextStyles.caption`（集合与取值完全一致） |
| previewLoading | `{flex:1, justifyContent:'center', alignItems:'center'}` | `sharedLayoutStyles.centerFill` |
| editor | `{flex:1, minHeight:0}` | `sharedLayoutStyles.fillMinHeight` |

## apps/mobile/src/styles/screens/files/FileHistoryScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill` |
| pathHeader.fontSize | 12 | `theme.fontSm` |
| pathHeader.paddingHorizontal | 16 | `theme.spaceLg` |
| pathHeader.paddingVertical | 8 | `theme.spaceSm` |
| center | `{flex:1, justifyContent:'center', alignItems:'center'}` | `sharedLayoutStyles.centerFill` |
| listContent.paddingHorizontal | 16 | `theme.spaceLg` |
| listContent.paddingBottom | 24 | `theme.spaceXxl` |
| row.gap | 8 | `theme.spaceSm` |
| row.paddingVertical | 12 | `theme.spaceMd` |
| rowVersion.fontSize | 14 | `theme.fontLg` |
| rowMeta | `{fontSize:12, color:theme.textSecondary}` | `sharedTextStyles.caption` |
| restoreText.fontSize | 13 | `theme.fontMd` |
| tag.fontSize | 11 | `theme.fontXs` |
| restoreBtn.borderRadius | 8 | `theme.radiusSm` |
| restoreBtn.paddingVertical | 4 | `theme.spaceXs` |

## apps/mobile/src/styles/screens/files/GlobalTemplateScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill`（theme 不再被引用，`create` 改 `() =>` 纯布局形态） |

## apps/mobile/src/styles/screens/files/VfsMoveTargetScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1, backgroundColor:theme.background}` | `sharedLayoutStyles.screenFill`（同上改 `() =>`） |

## apps/mobile/src/styles/screens/profile/ProfileTabScreen.styles.ts

| 处 | 原值 | 换成 |
|---|---|---|
| root | `{flex:1}` | `sharedLayoutStyles.fill` |

## 保留字面量（不在档位，铁律不许取整）

- 字号：20（About title、SessionDetail titleValue/iconGlyph）、22（titleInput）、24（titleValue）
- 间距：32（RealPrompt loader marginTop / content paddingBottom、SessionDetail scrollContent paddingTop）、40（scrollContent paddingBottom）、6（FileEditor statsRow、PromptEditor actionRow 的 paddingVertical）、10（FileHistory restoreBtn paddingHorizontal、SubagentSession stopBtn paddingVertical）、5（FileHistory tag paddingHorizontal、GlobalTemplate/VfsMoveTarget pathWrap paddingHorizontal）、1（tag paddingVertical）、2（SessionDetail cardBody gap、FileHistory rowMain gap）、6（FileHistory rowTail gap）、14（SessionDetail card 的 radius/padding/marginBottom）
- 圆角：4（FileHistory tag）、10（SessionDetail titleInput）、14（card）、20（iconBox 圆形直径的一半，radiusFull 数值不等不换）
- 阴影参数（offset/opacity/radius/elevation）、borderWidth 1、hairlineWidth：本轮范围外

## 测试同步

`__tests__` 下没有任何测试写死本片样式数值：profile-tab-screen 只断言 `shadowColor != null`（非空，token 同样非空）、session-detail-screen 只断言 `marginBottom` 是 number（键盘避让 clipStyle，非本片样式）。无测试需要同步。
