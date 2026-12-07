# S4 聊天组件片：数值 → token / 条目 → 预设 替换记录（refactor/2.0-styles2）

铁律：视觉完全不变。只有数值恰好等于档位值才换 token；预设只在属性集合与取值逐项相同时替换。
档位见 `scale.md` §2，预设见 `scale.md` §3。共 74 处替换（14 条预设引用 + 60 处数值 token），1 个文件（composer-toolbar）无在档数值未动。

## 预设引用（14 处条目）

| 文件 | 条目 | 原值 | → 预设 |
|---|---|---|---|
| chat-conversation-panel.styles.ts | subviewFill | `{flex:1, minHeight:0}` | sharedLayoutStyles.fillMinHeight |
| chat-conversation-panel.styles.ts | transcriptHost | `{flex:1, minHeight:0}` | sharedLayoutStyles.fillMinHeight |
| chat-conversation-panel.styles.ts | flexFill | `{flex:1}` | sharedLayoutStyles.fill |
| chat-conversation-panel.styles.ts | placeholder | `{flex:1, justifyContent:'center', alignItems:'center'}` | sharedLayoutStyles.centerFill |
| composer-input-web-view.styles.ts | fill | `{flex:1, minHeight:0}` | sharedLayoutStyles.fillMinHeight |
| session-list-panel.styles.ts | fill | `{flex:1, minHeight:0}` | sharedLayoutStyles.fillMinHeight |
| session-list-panel.styles.ts | list | `{flex:1}` | sharedLayoutStyles.fill |
| session-list-panel.styles.ts | empty | `{textAlign:'center', marginTop:32, color:theme.textSecondary}` | sharedTextStyles.emptyHint |
| workspace-panel.styles.ts | fill | `{flex:1, minHeight:0}` | sharedLayoutStyles.fillMinHeight |
| message-edit-modal.styles.ts | title | `{fontSize:18, fontWeight:'600', marginBottom:12, textAlign:'center', color:theme.text}` | sharedTextStyles.dialogTitle |
| thinking-block-card.styles.ts | card | 8 属性气泡底（maxWidth 85% / marginVertical 4 / paddingH 12 / paddingV 10 / radius 10 / hairline / bgSecondary / borderLight） | sharedPanelStyles.chatBubble |
| tool-call-group-card.styles.ts | card | 同上 | sharedPanelStyles.chatBubble |
| native-composer/dock.styles.ts | sendBtn | `{width:40, height:40, borderRadius:20, alignItems:'center', justifyContent:'center'}` | sharedControlStyles.roundIconButton |
| native-composer/dock.styles.ts | toolbarSpacer | `{flex:1}` | sharedLayoutStyles.fill |

## 数值 → token（60 处）

| 文件 | 条目.属性 | 原值 | → token |
|---|---|---:|---|
| attachment-draft-chips.styles.ts | rowTransparent.marginBottom | 4 | theme.spaceXs |
| attachment-draft-chips.styles.ts | content.paddingRight | 8 | theme.spaceSm |
| attachment-draft-chips.styles.ts | label.fontSize | 12 | theme.fontSm |
| chat-conversation-web-view.styles.ts | hint.marginTop | 8 | theme.spaceSm |
| chat-conversation-web-view.styles.ts | hint.fontSize | 13 | theme.fontMd |
| chat-conversation-web-view.styles.ts | retry.marginTop | 16 | theme.spaceLg |
| chat-conversation-web-view.styles.ts | retry.fontSize | 15 | theme.fontXl |
| chat-meta-bar.styles.ts | bar.paddingHorizontal | 16 | theme.spaceLg |
| chat-meta-bar.styles.ts | bar.gap | 12 | theme.spaceMd |
| chat-meta-bar.styles.ts | fieldLabel.fontSize | 11 | theme.fontXs |
| chat-meta-bar.styles.ts | agent.fontSize | 14 | theme.fontLg |
| chat-meta-bar.styles.ts | model.fontSize | 14 | theme.fontLg |
| chat-meta-bar.styles.ts | tokens.fontSize | 12 | theme.fontSm |
| chat-stream-metrics-bar.styles.ts | bar.gap | 8 | theme.spaceSm |
| chat-stream-metrics-bar.styles.ts | bar.paddingHorizontal | 16 | theme.spaceLg |
| chat-stream-metrics-bar.styles.ts | badge.fontSize | 12 | theme.fontSm |
| chat-stream-metrics-bar.styles.ts | line.fontSize | 12 | theme.fontSm |
| chat-subrow.styles.ts | row.gap | 8 | theme.spaceSm |
| chat-subrow.styles.ts | row.paddingHorizontal | 16 | theme.spaceLg |
| chat-subrow.styles.ts | row.paddingBottom | 8 | theme.spaceSm |
| chat-subrow.styles.ts | tabsRow.paddingHorizontal | 16 | theme.spaceLg |
| chat-subrow.styles.ts | titleRow.gap | 4 | theme.spaceXs |
| chat-subrow.styles.ts | titleRow.paddingHorizontal | 8 | theme.spaceSm |
| message-edit-modal.styles.ts | backdrop.paddingHorizontal | 24 | theme.spaceXxl |
| message-edit-modal.styles.ts | panel.borderRadius | 16 | theme.radiusLg |
| message-edit-modal.styles.ts | panel.padding | 20 | theme.spaceXl |
| message-edit-modal.styles.ts | label.fontSize | 13 | theme.fontMd |
| message-edit-modal.styles.ts | input.paddingHorizontal | 12 | theme.spaceMd |
| message-edit-modal.styles.ts | input.fontSize | 16 | theme.fontXxl |
| message-edit-modal.styles.ts | actions.gap | 16 | theme.spaceLg |
| message-edit-modal.styles.ts | actions.marginTop | 16 | theme.spaceLg |
| message-edit-modal.styles.ts | actionsRow.marginTop | 16 | theme.spaceLg |
| message-edit-modal.styles.ts | actionsEnd.gap | 16 | theme.spaceLg |
| message-edit-modal.styles.ts | btn.paddingVertical | 8 | theme.spaceSm |
| message-edit-modal.styles.ts | btn.paddingHorizontal | 4 | theme.spaceXs |
| native-chat-composer.styles.ts | toolGlyph.fontSize | 16 | theme.fontXxl |
| native-composer/dock.styles.ts | dock.paddingHorizontal | 12 | theme.spaceMd |
| native-composer/dock.styles.ts | dock.paddingTop | 4 | theme.spaceXs |
| native-composer/dock.styles.ts | dock.paddingBottom | 8 | theme.spaceSm |
| native-composer/dock.styles.ts | box.paddingHorizontal | 8 | theme.spaceSm |
| native-composer/dock.styles.ts | box.paddingTop | 4 | theme.spaceXs |
| native-composer/dock.styles.ts | hintText.fontSize | 14 | theme.fontLg |
| native-composer/dock.styles.ts | error.fontSize | 13 | theme.fontMd |
| native-composer/dock.styles.ts | toolbar.marginTop | 4 | theme.spaceXs |
| native-composer/dock.styles.ts | toolbar.gap | 8 | theme.spaceSm |
| tool-call-card.styles.ts | card.marginHorizontal | 12 | theme.spaceMd |
| tool-call-card.styles.ts | card.padding | 12 | theme.spaceMd |
| tool-call-card.styles.ts | card.borderRadius | 8 | theme.radiusSm |
| tool-call-card.styles.ts | groupItem.borderRadius | 8 | theme.radiusSm |
| tool-call-card.styles.ts | header.gap | 8 | theme.spaceSm |
| tool-call-card.styles.ts | name.fontSize | 14 | theme.fontLg |
| tool-call-card.styles.ts | status.fontSize | 12 | theme.fontSm |
| tool-call-card.styles.ts | summary.fontSize | 13 | theme.fontMd |
| tool-call-card.styles.ts | openHint.marginTop | 8 | theme.spaceSm |
| tool-call-card.styles.ts | openHint.fontSize | 12 | theme.fontSm |
| thinking-block-card.styles.ts | title.fontSize | 12 | theme.fontSm |
| thinking-block-card.styles.ts | body.fontSize | 13 | theme.fontMd |
| tool-call-group-card.styles.ts | title.fontSize | 12 | theme.fontSm |
| session-list-panel.styles.ts | listContent.paddingHorizontal | 16 | theme.spaceLg |
| session-list-panel.styles.ts | listContent.paddingTop | 8 | theme.spaceSm |

## 保持字面量的决定（不在档位 / 差一点不换 / 语义例外）

- **6、10、14、2 间距**（scale.md 未收档观察名单）：chips row.marginBottom / content.gap / chip.paddingVertical·paddingLeft·paddingRight、chat-meta-bar bar.paddingVertical·agentCol.gap·metaRight.gap、chat-subrow row.paddingTop·titleRow.paddingTop(14)、chat-stream-metrics-bar bar.paddingVertical(6)、dock box.paddingBottom(6)·hintRow.marginBottom(6)·error.marginBottom(6)、tool-call-card card.marginVertical(6)·summary.marginTop(6)·groupItem.padding(10)、thinking-block-card body.lineHeight(19)·marginTop(6)、tool-call-group-card items(6/6)、message-edit-modal label.marginBottom(6)·input.paddingVertical(10)·input.borderRadius(10)——全部保持字面量。
- **size 不动**：chips row.maxHeight(36)·maxWidth(200/160)、message-edit-modal panel.maxWidth(360)、chat-subrow titleRow.minHeight(64)、composer-toolbar toolBtn width/height(36)。
- **圆角 10/14/18 不在档位**（8/12/16）：chips chip.borderRadius(14)、message-edit-modal input.borderRadius(10)、composer-toolbar toolBtn.borderRadius(18，36 的一半正圆)——保持。
- **预设差一点不换**：chat-conversation-panel.chatPanel（与 screenFill 差一项：`'transparent'` ≠ `theme.background`）、tool-call-card.header 与 dock.toolbar（与 rowHeader 差一项：多 `justifyContent:'space-between'` / `marginTop:4`）、message-edit-modal.backdrop（与 centerFill 多 `backgroundColor`+`paddingHorizontal`）。
- **同值不同义不借用**：native-chat-composer fullscreenGlyph 的 `fontSize:20, lineHeight:20`——fontSize 20 不在字号档位，lineHeight 20 虽等于 lineHeightMd 但注释钉死「lineHeight=字号」（真机居中修正），与 lineHeightMd 档「配 14 号字」语义不同，保持字面量。
- **非 StyleSheet 常量不 token 化**：dock.styles 的 `composerInputMetrics` / `composerTokenCapsule` / `DOCK_PADDING_BASE` 是 web 同构对照源（T-NC10 对账），纯数值对象非样式条目，保持。
- **offset 0 / opacity**：composer-input-web-view webview 四边 0（复位语义）、chat-meta-bar agentLocked(0.92)·pressed(0.5)、chat-stream-metrics-bar pressed(0.5)——不在本轮范围，保持。

## 验证

- `npx tsc --noEmit -p tsconfig.build.json` → 0 错误。
- `npx jest native-composer-dock native-composer attachment-draft-chips attachment-chip-label chat-conversation-panel chat-conversation-webview chat-stream-metrics-bar chat-subrow composer-input message-edit-modal thinking-block-card chat-sessions-static-guard` → 15 套件 / 532 测试全过。
- `npx jest chat-tab-provider-static-guard chat-tab-screen.integration composer-fullscreen main-tab-bar-contract workspace-vfs-browser.model-state` → 5 套件 / 38 测试全过。
- 测试未改：native-composer-dock 里写死的数值断言（`hintText.fontSize` 须 `toBe(14)`、`sendBtn.borderRadius` 须 `toBe(20)` 等）在等值替换后依然通过——unistyles 属性访问返回解析后数值，token 值与原字面量相等，断言意图（锁视觉数值）不变。
