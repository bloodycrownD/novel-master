# 跨文件完全一致的属性组合（候选预设）

只列出现于 ≥2 个文件的完全一致条目（属性集合与取值逐项相同，顺序无关；含函数 / variants 的动态形态不参与比对）。

## flex=n:1

键名：`body`, `chartScroll`, `fill`, `flex`, `flexFill`, `grow`, `itemMain`, `leftBackdrop`, `list`, `menuAnchor`, `primary`, `root`, `rows`, `scroll`, `titleWithExtra`, `toolbarSpacer`, `wrapper`（24 处，21 个文件）

```ts
    flex=n:1
```

文件：`components/batch/batch-mode.styles.ts`, `components/chat/chat-conversation-panel.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/session-list-panel.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/provider/key-value-list-screen.styles.ts`, `screens/chat/RealPromptScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/profile/ProfileTabScreen.styles.ts`, `screens/skills/SkillDetailScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/dialog/ModalShell.styles.ts`, `ui/dialog/OptionPickerDialog.styles.ts`, `ui/drawer/Drawer.styles.ts`, `ui/form/FormOverlayHost.styles.ts`, `ui/form/FormSectionCard.styles.ts`, `ui/preference-row/SettingsFooter.styles.ts`, `ui/preference-row/SettingsPage.styles.ts`, `ui/sheet/ActionSheet.styles.ts`

## color=x:theme.textSecondary

键名：`actionText`, `btnMuted`, `cancelText`, `crumbPart`, `dayDetailSummary`, `emptyText`, `inspectText`, `loadingText`, `placeholderText`, `resultTextMuted`, `rowChevron`, `rowDetail`, `tileLabel`（19 处，17 个文件）

```ts
    color=x:theme.textSecondary
```

文件：`components/chat/chat-conversation-panel.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `screens/chat/RealPromptScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `screens/usage-stats/DetailTab.styles.ts`, `screens/usage-stats/RequestsTab.styles.ts`, `screens/usage-stats/SummaryTab.styles.ts`, `screens/usage-stats/TokenUsageStatsScreen.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts`, `ui/vfs-file-manager/VfsCrumbs.styles.ts`

## backgroundColor=x:theme.background;flex=n:1

键名：`fill`, `navHost`, `root`（16 处，16 个文件）

```ts
    backgroundColor=x:theme.background
    flex=n:1
```

文件：`components/vfs/vfs-file-manager.styles.ts`, `screens/agents/AgentEditorScreen.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `screens/chat/RealPromptScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `screens/files/GlobalTemplateScreen.styles.ts`, `screens/files/VfsMoveTargetScreen.styles.ts`, `screens/skills/SkillDetailScreen.styles.ts`, `screens/skills/SkillFormScreen.styles.ts`, `shell/navigation/RootNavigator.styles.ts`, `shell/navigation/StackScreenLayout.styles.ts`, `ui/editor-shell/EditorScreenShell.styles.ts`, `ui/form/ScreenFormLayout.styles.ts`, `ui/preference-row/SettingsPage.styles.ts`

## flex=n:1;minHeight=n:0

键名：`composerWrap`, `editor`, `fill`, `fillRoot`, `keyboardLiftBody`, `rnBodyScroll`, `subviewFill`, `transcriptHost`, `webBody`（15 处，12 个文件）

```ts
    flex=n:1
    minHeight=n:0
```

文件：`components/chat/chat-conversation-panel.styles.ts`, `components/chat/composer-input-web-view.styles.ts`, `components/chat/session-list-panel.styles.ts`, `components/chat/workspace-panel.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `screens/chat/PromptEditorScreen.styles.ts`, `screens/files/FileEditorScreen.styles.ts`, `ui/editor-shell/AndroidKeyboardClipBody.styles.ts`, `ui/form/ScreenFormLayout.styles.ts`, `ui/webview-host/code-editor/CodeEditorWebView.styles.ts`, `ui/webview-host/rich-document/RichDocumentWebView.styles.ts`

## color=x:theme.primary

键名：`cancelText`, `matchedSegment`, `monthNavArrow`, `navAction`, `pagerLabel`, `pickerRowSelected`, `rowSelected`（8 处，8 个文件）

```ts
    color=x:theme.primary
```

文件：`components/agents/agent-picker-modal.styles.ts`, `components/provider/model-picker-modal.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `screens/usage-stats/RequestsTab.styles.ts`, `screens/usage-stats/StatsFilterBar.styles.ts`, `ui/sheet/ActionSheet.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`

## flex=n:1;minWidth=n:0

键名：`headerText`, `heading`, `main`, `trail`（8 处，8 个文件）

```ts
    flex=n:1
    minWidth=n:0
```

文件：`components/chat/chat-subrow.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/card/CollapsibleCard.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts`

## paddingTop=n:8

键名：`list`（6 处，6 个文件）

```ts
    paddingTop=n:8
```

文件：`components/agents/agent-list.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/providers/ProvidersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/skills/SkillPanelScreen.styles.ts`, `screens/smart-sort/SmartSortRulesScreen.styles.ts`

## color=x:theme.textSecondary;fontSize=n:12

键名：`label`, `legendLabel`, `rowMeta`, `rowSubtitle`, `statsText`（6 处，6 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:12
```

文件：`components/provider/model-picker-modal.styles.ts`, `components/skills/skill-picker.styles.ts`, `screens/files/FileEditorScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`

## opacity=n:0.45

键名：`cardDisabled`, `disabled`, `rowDisabled`, `slotDisabled`（6 处，6 个文件）

```ts
    opacity=n:0.45
```

文件：`ui/list-card/ListCard.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/stepper/Stepper.styles.ts`

## color=x:theme.text

键名：`checkMark`, `errorText`, `footBtnText`, `pickerRowLabel`, `pickerTitle`, `rowLabel`, `rowTime`（7 处，5 个文件）

```ts
    color=x:theme.text
```

文件：`components/chat/chat-conversation-web-view.styles.ts`, `components/provider/model-picker-modal.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/usage-stats/RequestsTab.styles.ts`, `screens/usage-stats/StatsFilterBar.styles.ts`

## gap=n:10

键名：`body`, `cells`, `group`, `invalidText`（5 处，5 个文件）

```ts
    gap=n:10
```

文件：`components/agents/agent-editor/agent-editor-form.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `ui/form/FormSectionCard.styles.ts`, `ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/SettingsCard.styles.ts`

## flex=n:1;gap=n:2

键名：`cardBody`, `pieSideDetail`, `rowMain`, `rowText`（5 处，5 个文件）

```ts
    flex=n:1
    gap=n:2
```

文件：`components/provider/model-picker-modal.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`

## display=s:'none'

键名：`hidden`, `panelHidden`（4 处，4 个文件）

```ts
    display=s:'none'
```

文件：`components/chat/chat-conversation-panel.styles.ts`, `components/chat/session-list-panel.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `shell/navigation/MainTabBar.styles.ts`

## alignItems=s:'center';flex=n:1;justifyContent=s:

键名：`center`, `placeholder`, `previewLoading`（4 处，4 个文件）

```ts
    alignItems=s:'center'
    flex=n:1
    justifyContent=s:'center'
```

文件：`components/chat/chat-conversation-panel.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `screens/files/FileEditorScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`

## borderRadius=n:16;paddingBottom=n:8;paddingHoriz

键名：`helpPanel`, `panel`（4 处，4 个文件）

```ts
    borderRadius=n:16
    paddingBottom=n:8
    paddingHorizontal=n:20
    paddingTop=n:20
    width=s:'100%'
```

文件：`components/mcp/mcp-delete-confirm-dialog.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`

## color=x:theme.text;fontSize=n:17;fontWeight=s:'6

键名：`helpTitle`, `title`（4 处，4 个文件）

```ts
    color=x:theme.text
    fontSize=n:17
    fontWeight=s:'600'
    marginBottom=n:14
```

文件：`components/mcp/mcp-delete-confirm-dialog.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';gap=

键名：`header`, `rowMeta`, `titleRow`（4 处，4 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    gap=n:8
```

文件：`components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRulesScreen.styles.ts`, `ui/card/CollapsibleCard.styles.ts`

## color=x:theme.textSecondary;fontSize=n:14

键名：`empty`, `mdEmptyBody`, `valueText`, `version`（4 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:14
```

文件：`components/vfs/file-markdown-preview.styles.ts`, `screens/about/AboutScreen.styles.ts`, `ui/list-card/ListRow.styles.ts`

## color=x:theme.textSecondary;fontSize=n:14;fontWe

键名：`banner`, `model`, `percent`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:14
    fontWeight=s:'600'
```

文件：`components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`

## color=x:theme.textSecondary;fontSize=n:13;lineHe

键名：`body`, `helpBody`, `invalidReason`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:13
    lineHeight=n:19
```

文件：`components/agents/agent-editor/agent-editor-form.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/help-section/HelpSection.styles.ts`

## color=x:theme.text;flex=n:1;fontSize=n:15;fontWe

键名：`blockName`, `helpCardTitle`, `title`（3 处，3 个文件）

```ts
    color=x:theme.text
    flex=n:1
    fontSize=n:15
    fontWeight=s:'600'
```

文件：`components/agents/agent-editor/agent-editor-form.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/preference-row/PreferenceGroupHeader.styles.ts`

## opacity=n:0.55

键名：`chipDisabled`, `disabled`, `openBtnDisabled`（3 处，3 个文件）

```ts
    opacity=n:0.55
```

文件：`components/agents/expandable-prompt-input.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `ui/form/FormTextInput.styles.ts`

## color=x:theme.textSecondary;fontSize=n:12;fontWe

键名：`chipLabel`, `title`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:12
    fontWeight=s:'600'
```

文件：`components/agents/prompt-macro-text-input.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`

## flex=n:1;minHeight=n:0;overflow=s:'hidden'

键名：`fill`, `keyboardClip`（3 处，3 个文件）

```ts
    flex=n:1
    minHeight=n:0
    overflow=s:'hidden'
```

文件：`components/chat/chat-conversation-web-view.styles.ts`, `ui/editor-shell/AndroidKeyboardClipBody.styles.ts`, `ui/form/ScreenFormLayout.styles.ts`

## opacity=n:0.5

键名：`pressed`, `rowDisabled`（3 处，3 个文件）

```ts
    opacity=n:0.5
```

文件：`components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `ui/tabs/Tabs.styles.ts`

## color=x:theme.textTertiary;fontSize=n:12

键名：`itemHelp`, `optional`, `tokens`（3 处，3 个文件）

```ts
    color=x:theme.textTertiary
    fontSize=n:12
```

文件：`components/chat/chat-meta-bar.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/dialog/OptionPickerDialog.styles.ts`

## color=x:theme.text;fontSize=n:18;fontWeight=s:'6

键名：`title`, `titleCenter`（3 处，3 个文件）

```ts
    color=x:theme.text
    fontSize=n:18
    fontWeight=s:'600'
    marginBottom=n:12
    textAlign=s:'center'
```

文件：`components/chat/message-edit-modal.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`

## color=x:theme.danger

键名：`btnDelete`, `errorBarText`, `resultTextError`（3 处，3 个文件）

```ts
    color=x:theme.danger
```

文件：`components/chat/message-edit-modal.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `screens/usage-stats/TokenUsageStatsScreen.styles.ts`

## color=x:theme.textSecondary;fontSize=n:16

键名：`cancelText`, `composerToolBtnText`, `toolGlyph`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:16
```

文件：`components/chat/native-chat-composer.styles.ts`, `screens/chat/PromptEditorScreen.styles.ts`, `ui/sheet/BottomSheetMenu.styles.ts`

## color=x:theme.textSecondary;marginTop=n:32;textA

键名：`empty`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    marginTop=n:32
    textAlign=s:'center'
```

文件：`components/chat/session-list-panel.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`

## alignItems=s:'center';borderRadius=n:10;height=n

键名：`iconBtn`（3 处，3 个文件）

```ts
    alignItems=s:'center'
    borderRadius=n:10
    height=n:40
    justifyContent=s:'center'
    width=n:40
```

文件：`components/chrome/app-header.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `ui/vfs-file-manager/TemplateSyncButton.styles.ts`

## backgroundColor=x:theme.background

键名：`drawerPanel`, `flashCover`, `rowSelected`（3 处，3 个文件）

```ts
    backgroundColor=x:theme.background
```

文件：`components/projects/project-drawer.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/webview-host/rich-document/RichDocumentWebView.styles.ts`

## color=x:theme.text;fontSize=n:15;fontWeight=s:'6

键名：`rowTitle`, `title`（3 处，3 个文件）

```ts
    color=x:theme.text
    fontSize=n:15
    fontWeight=s:'600'
```

文件：`components/skills/skill-picker.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`

## color=x:theme.textSecondary;fontSize=n:13

键名：`fmEmpty`, `rowDescription`, `rowLabel`（3 处，3 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:13
```

文件：`components/skills/skill-picker.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`

## alignItems=s:'center';flexDirection=s:'row'

键名：`headerActions`, `rowControl`, `step`（3 处，3 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
```

文件：`components/vfs/directory-rule-sheet.styles.ts`, `screens/skills/SkillFormScreen.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts`

## alignItems=s:'center';flex=n:1;justifyContent=s:

键名：`center`（3 处，3 个文件）

```ts
    alignItems=s:'center'
    flex=n:1
    justifyContent=s:'center'
    padding=n:24
```

文件：`screens/chat/SessionDetailScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `ui/dialog/ModalShell.styles.ts`

## alignItems=s:'center';backgroundColor=x:theme.ba

键名：`center`, `centered`（3 处，3 个文件）

```ts
    alignItems=s:'center'
    backgroundColor=x:theme.background
    flex=n:1
    justifyContent=s:'center'
```

文件：`screens/files/FileEditorScreen.styles.ts`, `screens/mcp/McpServerDetailScreen.styles.ts`, `screens/search/SearchEngineDetailScreen.styles.ts`

## paddingHorizontal=n:5;paddingTop=n:6

键名：`pathWrap`（3 处，3 个文件）

```ts
    paddingHorizontal=n:5
    paddingTop=n:6
```

文件：`screens/files/GlobalTemplateScreen.styles.ts`, `screens/files/VfsMoveTargetScreen.styles.ts`, `screens/skills/SkillDetailScreen.styles.ts`

## color=x:theme.textTertiary;fontSize=n:12;lineHei

键名：`help`（3 处，3 个文件）

```ts
    color=x:theme.textTertiary
    fontSize=n:12
    lineHeight=n:18
    marginTop=n:2
```

文件：`ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`

## color=x:theme.text;flex=n:1

键名：`rowLabel`（2 处，2 个文件）

```ts
    color=x:theme.text
    flex=n:1
```

文件：`components/agents/agent-picker-modal.styles.ts`, `components/vfs/file-reference-picker.styles.ts`

## gap=n:6

键名：`fileBlock`, `root`（2 处，2 个文件）

```ts
    gap=n:6
```

文件：`components/agents/expandable-prompt-input.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';gap=

键名：`header`, `labelRow`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    gap=n:8
    justifyContent=s:'space-between'
```

文件：`components/agents/expandable-prompt-input.styles.ts`, `components/chat/tool-call-card.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';flex

键名：`chipRow`, `titleRow`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    flexWrap=s:'wrap'
    gap=n:8
```

文件：`components/agents/prompt-macro-text-input.styles.ts`, `components/skills/skill-picker.styles.ts`

## flexDirection=s:'row'

键名：`row`, `weekRow`（2 处，2 个文件）

```ts
    flexDirection=s:'row'
```

文件：`components/batch/batch-mode.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`

## color=x:theme.text;fontSize=n:14;fontWeight=s:'6

键名：`agent`, `rowVersion`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:14
    fontWeight=s:'600'
```

文件：`components/chat/chat-meta-bar.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`

## color=x:theme.textSecondary;fontSize=n:13;margin

键名：`label`（2 处，2 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:13
    marginBottom=n:6
```

文件：`components/chat/message-edit-modal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`

## paddingHorizontal=n:4;paddingVertical=n:8

键名：`btn`（2 处，2 个文件）

```ts
    paddingHorizontal=n:4
    paddingVertical=n:8
```

文件：`components/chat/message-edit-modal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`

## color=x:theme.primary;fontWeight=s:'600'

键名：`btnEdit`, `retryText`（2 处，2 个文件）

```ts
    color=x:theme.primary
    fontWeight=s:'600'
```

文件：`components/chat/message-edit-modal.styles.ts`, `ui/dialog/PickerListModal.styles.ts`

## borderColor=x:theme.borderLight

键名：`pagerButton`, `toolBtnTint`（2 处，2 个文件）

```ts
    borderColor=x:theme.borderLight
```

文件：`components/chat/native-chat-composer.styles.ts`, `screens/usage-stats/RequestsTab.styles.ts`

## alignItems=s:'center';borderRadius=n:20;height=n

键名：`helpBtn`, `sendBtn`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    borderRadius=n:20
    height=n:40
    justifyContent=s:'center'
    width=n:40
```

文件：`components/chat/native-composer/dock.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`

## backgroundColor=x:theme.bgSecondary;borderColor=

键名：`card`（2 处，2 个文件）

```ts
    backgroundColor=x:theme.bgSecondary
    borderColor=x:theme.borderLight
    borderRadius=n:10
    borderWidth=x:StyleSheet.hairlineWidth
    marginVertical=n:4
    maxWidth=s:'85%'
    paddingHorizontal=n:12
    paddingVertical=n:10
```

文件：`components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`

## alignSelf=s:'stretch'

键名：`embedded`（2 处，2 个文件）

```ts
    alignSelf=s:'stretch'
```

文件：`components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';gap=

键名：`actionGroup`, `toolbarActions`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    gap=n:2
```

文件：`components/chrome/app-header.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`

## gap=n:2

键名：`fmRow`, `list`（2 处，2 个文件）

```ts
    gap=n:2
```

文件：`components/prompt/prompt-workplace-card.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`

## color=x:theme.text;fontSize=n:18;fontWeight=s:'6

键名：`heading`, `title`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:18
    fontWeight=s:'600'
```

文件：`components/usage-stats/metric-detail-sheet.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`

## marginTop=n:4

键名：`actionsTight`, `body`（2 处，2 个文件）

```ts
    marginTop=n:4
```

文件：`components/usage-stats/metric-detail-sheet.styles.ts`, `ui/dialog/ConfirmDialog.styles.ts`

## alignItems=s:'center';alignSelf=s:'stretch';flex

键名：`pieMainRow`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    alignSelf=s:'stretch'
    flexDirection=s:'row'
    gap=n:16
```

文件：`components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`

## color=x:theme.textSecondary;fontSize=n:12;lineHe

键名：`helpCardBody`, `pieSideDetailLine`（2 处，2 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:12
    lineHeight=n:18
```

文件：`components/usage-stats/pie-chart.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`

## alignSelf=s:'stretch';gap=n:4;marginTop=n:8

键名：`pieLegend`（2 处，2 个文件）

```ts
    alignSelf=s:'stretch'
    gap=n:4
    marginTop=n:8
```

文件：`components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';gap=

键名：`pieLegendItem`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    gap=n:8
    paddingVertical=n:4
```

文件：`components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`

## marginTop=n:14

键名：`fieldRow`, `tabRow`（2 处，2 个文件）

```ts
    marginTop=n:14
```

文件：`components/usage-stats/usage-stats.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`

## backgroundColor=s:'rgba(0,0,0,0.4)';flex=n:1;jus

键名：`backdrop`, `overlay`（2 处，2 个文件）

```ts
    backgroundColor=s:'rgba(0,0,0,0.4)'
    flex=n:1
    justifyContent=s:'flex-end'
```

文件：`components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-reference-picker.styles.ts`

## flexGrow=n:1

键名：`pickerList`, `rnBodyContent`（2 处，2 个文件）

```ts
    flexGrow=n:1
```

文件：`components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`

## padding=n:14

键名：`card`, `helpCard`（2 处，2 个文件）

```ts
    padding=n:14
```

文件：`components/vfs/directory-rule-sheet.styles.ts`, `ui/preference-row/SettingsCard.styles.ts`

## color=x:theme.text;fontFamily=s:'monospace';font

键名：`plain`, `resultText`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontFamily=s:'monospace'
    fontSize=n:14
    lineHeight=n:20
```

文件：`components/vfs/file-markdown-preview.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`

## alignItems=s:'center';flex=n:1;flexDirection=s:'

键名：`navGroup`, `tabDock`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flex=n:1
    flexDirection=s:'row'
    gap=n:8
```

文件：`components/vfs/vfs-file-manager.styles.ts`, `ui/tabs/Tabs.styles.ts`

## color=x:theme.text;fontSize=n:16;fontWeight=s:'6

键名：`cardValue`, `monthTitle`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:16
    fontWeight=s:'600'
```

文件：`screens/chat/SessionDetailScreen.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`

## color=x:theme.primary;fontSize=n:13

键名：`label`, `restoreText`（2 处，2 个文件）

```ts
    color=x:theme.primary
    fontSize=n:13
```

文件：`screens/files/FileHistoryScreen.styles.ts`, `ui/vfs-file-manager/VfsTransferBanner.styles.ts`

## backgroundColor=x:theme.surface

键名：`pickerSheet`, `searchField`（2 处，2 个文件）

```ts
    backgroundColor=x:theme.surface
```

文件：`screens/providers/ProviderFetchModelsScreen.styles.ts`, `screens/usage-stats/StatsFilterBar.styles.ts`

## color=x:theme.textTertiary

键名：`crumbSep`, `pageGap`（2 处，2 个文件）

```ts
    color=x:theme.textTertiary
```

文件：`screens/usage-stats/RequestsTab.styles.ts`, `ui/vfs-file-manager/VfsCrumbs.styles.ts`

## color=x:theme.text;fontSize=n:17;fontWeight=s:'6

键名：`title`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:17
    fontWeight=s:'600'
```

文件：`ui/dialog/AppDialog.styles.ts`, `ui/form/FormSectionCard.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';gap=

键名：`actions`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    gap=n:4
    justifyContent=s:'flex-end'
    marginTop=n:14
```

文件：`ui/dialog/FormInputDialog.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`

## flex=n:1;justifyContent=s:'flex-end'

键名：`bottom`, `container`（2 处，2 个文件）

```ts
    flex=n:1
    justifyContent=s:'flex-end'
```

文件：`ui/dialog/ModalShell.styles.ts`, `ui/sheet/ActionSheet.styles.ts`

## flex=n:1;flexDirection=s:'row'

键名：`left`, `root`（2 处，2 个文件）

```ts
    flex=n:1
    flexDirection=s:'row'
```

文件：`ui/dialog/ModalShell.styles.ts`, `ui/drawer/Drawer.styles.ts`

## color=x:theme.text;fontSize=n:18;fontWeight=s:'6

键名：`title`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:18
    fontWeight=s:'600'
    textAlign=s:'center'
```

文件：`ui/dialog/TextPromptModal.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`

## backgroundColor=s:'#000000'

键名：`scrim`（2 处，2 个文件）

```ts
    backgroundColor=s:'#000000'
```

文件：`ui/drawer/Drawer.styles.ts`, `ui/sheet/ActionSheet.styles.ts`

## flexShrink=n:0

键名：`action`, `toolbarBtn`（2 处，2 个文件）

```ts
    flexShrink=n:0
```

文件：`ui/editor-shell/EditorScreenShell.styles.ts`, `ui/tabs/FloatingTabRow.styles.ts`

## alignItems=s:'center';flexShrink=n:0;height=n:24

键名：`bare`, `chevronBox`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexShrink=n:0
    height=n:24
    justifyContent=s:'center'
    width=n:24
```

文件：`ui/icon-tile/IconTile.styles.ts`, `ui/list-card/ListRow.styles.ts`

## color=x:theme.textSecondary;fontSize=n:12;fontWe

键名：`title`（2 处，2 个文件）

```ts
    color=x:theme.textSecondary
    fontSize=n:12
    fontWeight=s:'600'
    letterSpacing=n:0.2
    paddingHorizontal=n:6
```

文件：`ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/SettingsCard.styles.ts`

## color=x:theme.textTertiary;fontSize=n:12;lineHei

键名：`hint`（2 处，2 个文件）

```ts
    color=x:theme.textTertiary
    fontSize=n:12
    lineHeight=n:18
    paddingHorizontal=n:6
```

文件：`ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/SettingsCard.styles.ts`

## color=x:theme.text;fontSize=n:15;lineHeight=n:22

键名：`itemText`, `plainText`（2 处，2 个文件）

```ts
    color=x:theme.text
    fontSize=n:15
    lineHeight=n:22
```

文件：`ui/rich-content/RichContentBody.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts`

## alignItems=s:'center';flexDirection=s:'row';just

键名：`monthNav`, `row`（2 处，2 个文件）

```ts
    alignItems=s:'center'
    flexDirection=s:'row'
    justifyContent=s:'space-between'
```

文件：`ui/sheet/MonthRangePickerSheet.styles.ts`, `ui/tabs/FloatingTabRow.styles.ts`

## backgroundColor=x:theme.background;flex=n:1;minH

键名：`webview`（2 处，2 个文件）

```ts
    backgroundColor=x:theme.background
    flex=n:1
    minHeight=n:0
```

文件：`ui/webview-host/code-editor/CodeEditorWebView.styles.ts`, `ui/webview-host/rich-document/RichDocumentWebView.styles.ts`

