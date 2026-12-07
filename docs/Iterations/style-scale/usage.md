# 样式数值用法统计（apps/mobile/src/styles，136 个 .styles.ts 文件）

统计口径：属性值是**数字字面量**的次数；`theme.*` 与 `StyleSheet.hairlineWidth` 不算字面量，另列。统计含函数式样式（变体、动态函数）里的数值。文件数 = 出现该值的不同文件数。

## 已有主题 token 的使用次数

- `theme.textSecondary` × 118
- `theme.text` × 97
- `theme.primary` × 65
- `theme.textTertiary` × 35
- `theme.borderLight` × 35
- `theme.danger` × 35
- `theme.border` × 31
- `theme.background` × 30
- `theme.surface` × 23
- `theme.bgSecondary` × 17
- `theme.radiusFull` × 11
- `theme.success` × 11
- `theme.surfaceElevated` × 11
- `theme.surfaceVariant` × 9
- `theme.alwaysWhite` × 6
- `theme.menuCornerRadius` × 5
- `theme.fieldCornerRadius` × 4
- `theme.onPrimary` × 4
- `theme.warning` × 4
- `theme.dialogCornerRadius` × 2
- `theme.primaryContainer` × 2
- `theme.onPrimaryContainer` × 2
- `theme.selection` × 2
- `theme.errorContainer` × 2
- `theme.onErrorContainer` × 2
- `theme.headerBackground` × 1
- `theme.successContainer` × 1
- `theme.onSuccessContainer` × 1
- `theme.onSurfaceVariant` × 1
- `theme.warningContainer` × 1
- `theme.onWarningContainer` × 1
- `theme.scrimDialog` × 1
- `theme.scrimMenu` × 1
- `theme.warningMuted` × 1
- `theme.tabBarBackground` × 1

`StyleSheet.hairlineWidth` 按属性：borderWidth × 31, borderBottomWidth × 12, borderTopWidth × 4

## 各类别数值频率

### padding（合计 312 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 8 | 49 | 38 | `components/agents/agent-list.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/session-list-panel.styles.ts`, `components/chrome/app-header.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts` 等 38 个 |
| 16 | 46 | 32 | `components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/chat/session-list-panel.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/agents/AgentEditorScreen.styles.ts` 等 32 个 |
| 12 | 38 | 30 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-markdown-preview.styles.ts` 等 30 个 |
| 10 | 36 | 27 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/chrome/app-header.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts` 等 27 个 |
| 4 | 26 | 19 | `components/chat/message-edit-modal.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `shell/providers/ToastHost.styles.ts` 等 19 个 |
| 6 | 21 | 18 | `components/chat/attachment-draft-chips.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/provider/key-value-list-screen.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/chat/PromptEditorScreen.styles.ts`, `screens/files/FileEditorScreen.styles.ts`, `screens/files/GlobalTemplateScreen.styles.ts`, `screens/files/VfsMoveTargetScreen.styles.ts` 等 18 个 |
| 14 | 20 | 15 | `components/chat/chat-subrow.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/form/FormTextInput.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/popover-menu/PopoverMenu.styles.ts`, `ui/preference-row/SettingsCard.styles.ts` 等 15 个 |
| 20 | 19 | 13 | `components/chat/message-edit-modal.styles.ts`, `components/chrome/app-header.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/preference-row/SettingsFooter.styles.ts`, `ui/sheet/ActionSheet.styles.ts` 等 13 个 |
| 24 | 15 | 13 | `components/chat/message-edit-modal.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/about/AboutScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/dialog/ModalShell.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/form/ScreenFormLayout.styles.ts`, `ui/list-card/ListStateView.styles.ts`, `ui/sheet/ActionSheet.styles.ts` 等 13 个 |
| 5 | 9 | 8 | `components/agents/prompt-macro-text-input.styles.ts`, `components/skills/skill-picker.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `screens/files/GlobalTemplateScreen.styles.ts`, `screens/files/VfsMoveTargetScreen.styles.ts`, `screens/skills/SkillDetailScreen.styles.ts` |
| 1 | 8 | 6 | `components/chat/native-composer/dock.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/skills/skill-picker.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/stepper/Stepper.styles.ts` |
| 2 | 5 | 5 | `components/chat/chat-subrow.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/preference-row/SettingsPage.styles.ts` |
| 18 | 5 | 5 | `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/preference-row/PreferenceGroupHeader.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts` |
| 3 | 4 | 4 | `components/provider/api-key-status-tag.styles.ts`, `components/provider/builtin-tag.styles.ts`, `ui/badge/Badge.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts` |
| 32 | 3 | 3 | `screens/chat/RealPromptScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/dialog/TextPromptModal.styles.ts` |
| 13 | 2 | 2 | `shell/providers/ToastHost.styles.ts`, `ui/list-card/ListCard.styles.ts` |
| 28 | 2 | 2 | `ui/dialog/AppDialog.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts` |
| 0 | 1 | 1 | `ui/dialog/PickerListModal.styles.ts` |
| 9 | 1 | 1 | `ui/list-card/ListCard.styles.ts` |
| 22 | 1 | 1 | `ui/dialog/AppDialog.styles.ts` |
| 40 | 1 | 1 | `screens/chat/SessionDetailScreen.styles.ts` |

### margin（合计 123 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 8 | 32 | 21 | `components/chat/chat-conversation-web-view.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/providers/ProviderFetchModelsScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/card/CollapsibleCard.styles.ts` 等 21 个 |
| 4 | 18 | 16 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` 等 16 个 |
| 12 | 15 | 13 | `components/chat/message-edit-modal.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `ui/batch/BatchBar.styles.ts`, `ui/batch/BatchHeader.styles.ts`, `ui/card/card.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/form/FormSectionCard.styles.ts` 等 13 个 |
| 6 | 14 | 12 | `components/chat/attachment-draft-chips.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/rich-content/RichContentBody.styles.ts` |
| 14 | 10 | 9 | `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/dialog/TextInputDialog.styles.ts` |
| 2 | 8 | 8 | `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/help-section/HelpSection.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts` |
| 16 | 7 | 6 | `components/chat/chat-conversation-web-view.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `screens/appearance/ThemePickerScreen.styles.ts`, `ui/preference-row/PreferenceGroup.styles.ts`, `ui/tabs/Tabs.styles.ts`, `ui/vfs-file-manager/VfsTransferBanner.styles.ts` |
| 32 | 5 | 5 | `components/chat/session-list-panel.styles.ts`, `components/projects/project-drawer.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/chat/RealPromptScreen.styles.ts`, `ui/list-card/ListStateView.styles.ts` |
| 0 | 3 | 3 | `ui/dialog/TextPromptModal.styles.ts`, `ui/icon-tile/IconTile.styles.ts`, `ui/vfs-file-manager/VfsCrumbs.styles.ts` |
| 10 | 3 | 3 | `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` |
| -6 | 2 | 2 | `components/chrome/app-header.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts` |
| 24 | 2 | 2 | `screens/chat/SessionDetailScreen.styles.ts`, `ui/dialog/PickerListModal.styles.ts` |
| -8 | 1 | 1 | `ui/dialog/TextInputDialog.styles.ts` |
| 5 | 1 | 1 | `ui/card/card.styles.ts` |
| 18 | 1 | 1 | `ui/dialog/ConfirmDialog.styles.ts` |
| 20 | 1 | 1 | `components/updates/update-check-result-modal.styles.ts` |

### gap（合计 123 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 8 | 37 | 32 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/expandable-prompt-input.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/skills/skill-picker.styles.ts`, `components/updates/update-check-result-modal.styles.ts` 等 32 个 |
| 12 | 19 | 18 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/dialog/ChoiceDialog.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/list-card/ListCard.styles.ts` 等 18 个 |
| 10 | 16 | 13 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/provider/key-value-list-screen.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/form/FormSectionCard.styles.ts`, `ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts`, `ui/preference-row/SettingsCard.styles.ts`, `ui/preference-row/SettingsFooter.styles.ts` 等 13 个 |
| 4 | 15 | 13 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/agent-editor/prompt-block-actions.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/skills/skill-picker.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/dialog/ConfirmDialog.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/dialog/TextInputDialog.styles.ts` 等 13 个 |
| 2 | 13 | 12 | `components/chat/chat-meta-bar.styles.ts`, `components/chrome/app-header.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/provider/model-picker-modal.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts` |
| 6 | 12 | 11 | `components/agents/expandable-prompt-input.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/dialog/FormInputDialog.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/vfs-file-manager/VfsCrumbs.styles.ts` |
| 16 | 8 | 6 | `components/appearance/seed-color-panel.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `ui/dialog/TextPromptModal.styles.ts` |
| 5 | 1 | 1 | `ui/charts/StackedBars.styles.ts` |
| 14 | 1 | 1 | `ui/charts/StackedBars.styles.ts` |
| 22 | 1 | 1 | `ui/preference-row/SettingsPage.styles.ts` |

### offset（合计 32 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 0 | 25 | 6 | `components/chat/composer-input-web-view.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `shell/navigation/MainTabBar.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/preference-row/SettingsPage.styles.ts` |
| 16 | 3 | 2 | `screens/chat/SubagentSessionScreen.styles.ts`, `shell/providers/ToastHost.styles.ts` |
| 4 | 2 | 1 | `ui/tabs/Tabs.styles.ts` |
| 18 | 1 | 1 | `components/vfs/directory-rule-sheet.styles.ts` |
| 24 | 1 | 1 | `screens/chat/SubagentSessionScreen.styles.ts` |

### fontSize（合计 221 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 12 | 56 | 40 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/agent-editor/prompt-section-head.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/provider/api-key-status-tag.styles.ts` 等 40 个 |
| 13 | 44 | 34 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/expandable-prompt-input.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `components/chat/chat-conversation-web-view.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/provider/key-value-list-screen.styles.ts` 等 34 个 |
| 14 | 34 | 29 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/provider/key-value-list-screen.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `screens/about/AboutScreen.styles.ts`, `screens/chat/RealPromptScreen.styles.ts` 等 29 个 |
| 15 | 28 | 24 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/chat-conversation-web-view.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/skills/skill-picker.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `screens/appearance/ThemePickerScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/batch/BatchHeader.styles.ts`, `ui/dialog/ChoiceDialog.styles.ts` 等 24 个 |
| 16 | 13 | 11 | `components/chat/message-edit-modal.styles.ts`, `components/chat/native-chat-composer.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/chat/PromptEditorScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/form/FormTextInput.styles.ts`, `ui/sheet/BottomSheetMenu.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts` |
| 11 | 12 | 9 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/skills/skill-picker.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/badge/Badge.styles.ts`, `ui/charts/StackedBars.styles.ts` |
| 18 | 12 | 10 | `components/chat/message-edit-modal.styles.ts`, `components/chrome/app-header.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/usage-stats/metric-detail-sheet.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts` |
| 17 | 7 | 7 | `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/form/FormSectionCard.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts` |
| 20 | 6 | 6 | `components/agents/expandable-prompt-input.styles.ts`, `components/chat/native-chat-composer.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/about/AboutScreen.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts` |
| 10 | 5 | 4 | `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `ui/card/CollapsibleCard.styles.ts`, `ui/charts/StackedBars.styles.ts` |
| 22 | 3 | 3 | `components/usage-stats/usage-stats.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts` |
| 24 | 1 | 1 | `screens/chat/SessionDetailScreen.styles.ts` |

### lineHeight（合计 61 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 18 | 16 | 14 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/form/FormSectionCard.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts` 等 14 个 |
| 16 | 11 | 10 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/providers/ProviderFetchModelsScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/badge/Badge.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts` |
| 20 | 10 | 10 | `components/chat/native-chat-composer.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `screens/mcp/McpServerDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/list-card/ListStateView.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts` |
| 19 | 6 | 6 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/help-section/HelpSection.styles.ts` |
| 22 | 6 | 6 | `components/chat/native-composer/dock.styles.ts`, `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `ui/rich-content/RichContentBody.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts` |
| 21 | 5 | 5 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `ui/dialog/ConfirmDialog.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts` |
| 17 | 4 | 3 | `components/chat/chat-stream-metrics-bar.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts` |
| 28 | 2 | 2 | `components/usage-stats/usage-stats.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts` |
| 24 | 1 | 1 | `components/agents/expandable-prompt-input.styles.ts` |

### radius（合计 115 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 10 | 19 | 19 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/message-edit-modal.styles.ts`, `components/chat/thinking-block-card.styles.ts`, `components/chat/tool-call-group-card.styles.ts`, `components/chrome/app-header.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` 等 19 个 |
| 16 | 17 | 14 | `components/chat/message-edit-modal.styles.ts`, `components/mcp/mcp-delete-confirm-dialog.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/skills/skill-picker.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/mcp/McpServersScreen.styles.ts`, `screens/search/SearchEnginesScreen.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/card/card.styles.ts`, `ui/dialog/TextPromptModal.styles.ts` 等 14 个 |
| 12 | 16 | 12 | `components/appearance/seed-color-panel.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/dialog/PickerListModal.styles.ts`, `ui/dialog/TextPromptModal.styles.ts`, `ui/form/FormTextInput.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts`, `ui/sheet/BottomSheetMenu.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts`, `ui/tabs/Tabs.styles.ts`, `ui/vfs-file-manager/AnnotatePickModal.styles.ts` |
| 8 | 15 | 11 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chat/tool-call-card.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/sheet/MonthRangePickerSheet.styles.ts` |
| 3 | 7 | 6 | `components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/card/card.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts` |
| 4 | 6 | 4 | `components/prompt/prompt-tool-group-card.styles.ts`, `components/skills/skill-picker.styles.ts`, `screens/files/FileHistoryScreen.styles.ts`, `ui/list-card/ListRow.styles.ts` |
| 20 | 6 | 6 | `components/appearance/seed-color-panel.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/dialog/PickerListModal.styles.ts` |
| 2 | 5 | 4 | `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/charts/StackedBars.styles.ts` |
| 18 | 4 | 4 | `components/chat/composer-toolbar.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/stepper/Stepper.styles.ts` |
| 5 | 3 | 1 | `components/cloud-sync/cloud-sync-progress-panel.styles.ts` |
| 6 | 3 | 3 | `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts` |
| 14 | 3 | 3 | `components/chat/attachment-draft-chips.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts` |
| 24 | 3 | 2 | `ui/batch/BatchActionCapsule.styles.ts`, `ui/dialog/OptionPickerDialog.styles.ts` |
| 23 | 2 | 1 | `components/vfs/directory-rule-sheet.styles.ts` |
| 26 | 2 | 1 | `components/vfs/directory-rule-sheet.styles.ts` |
| 28 | 2 | 1 | `ui/sheet/ActionSheet.styles.ts` |
| 30 | 1 | 1 | `ui/popover-menu/PopoverMenu.styles.ts` |
| 32 | 1 | 1 | `ui/dialog/AppDialog.styles.ts` |

### shadow-offset（合计 22 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 0 | 11 | 11 | `components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/card/card.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/popover-menu/PopoverMenu.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts`, `ui/tabs/Tabs.styles.ts` |
| 1 | 5 | 5 | `components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/card/card.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts` |
| 4 | 3 | 3 | `ui/batch/BatchActionCapsule.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/tabs/Tabs.styles.ts` |
| 3 | 1 | 1 | `shell/providers/ToastHost.styles.ts` |
| 10 | 1 | 1 | `ui/popover-menu/PopoverMenu.styles.ts` |
| 12 | 1 | 1 | `ui/dialog/AppDialog.styles.ts` |

### shadow-num（合计 24 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 2 | 8 | 8 | `components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/card/card.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts`, `ui/tabs/Tabs.styles.ts` |
| 0.08 | 4 | 4 | `components/prompt/prompt-turn-card.styles.ts`, `ui/card/card.styles.ts`, `ui/preference-row/group-card.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts` |
| 0.06 | 3 | 3 | `screens/chat/SessionDetailScreen.styles.ts`, `ui/batch/BatchActionCapsule.styles.ts`, `ui/tabs/Tabs.styles.ts` |
| 4 | 2 | 2 | `screens/chat/SubagentSessionScreen.styles.ts`, `shell/providers/ToastHost.styles.ts` |
| 0.12 | 1 | 1 | `shell/providers/ToastHost.styles.ts` |
| 0.16 | 1 | 1 | `ui/popover-menu/PopoverMenu.styles.ts` |
| 0.2 | 1 | 1 | `ui/dialog/AppDialog.styles.ts` |
| 0.25 | 1 | 1 | `ui/preference-row/PreferenceSwitch.styles.ts` |
| 8 | 1 | 1 | `ui/popover-menu/PopoverMenu.styles.ts` |
| 12 | 1 | 1 | `ui/dialog/AppDialog.styles.ts` |
| 100 | 1 | 1 | `ui/form/FormOverlayHost.styles.ts` |

### border-width（合计 24 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 1 | 15 | 12 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `screens/about/AboutScreen.styles.ts`, `screens/chat/SubagentSessionScreen.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts` |
| 3 | 6 | 4 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/prompt/prompt-turn-leaf-card.styles.ts`, `components/prompt/prompt-workplace-card.styles.ts` |
| 1.5 | 2 | 2 | `ui/dialog/TextInputDialog.styles.ts`, `ui/list-card/ListRow.styles.ts` |
| 2 | 1 | 1 | `ui/list-card/ListCard.styles.ts` |

### size（合计 147 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 0 | 33 | 24 | `components/chat/chat-conversation-panel.styles.ts`, `components/chat/chat-conversation-web-view.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/chat/composer-input-web-view.styles.ts`, `components/chat/session-list-panel.styles.ts`, `components/chat/workspace-panel.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `screens/chat/ChatTabScreen.styles.ts`, `screens/chat/PromptEditorScreen.styles.ts`, `screens/files/FileEditorScreen.styles.ts` 等 24 个 |
| 40 | 27 | 17 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/agent-editor/prompt-section-head.styles.ts`, `components/appearance/seed-color-panel.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chrome/app-header.styles.ts`, `components/provider/key-value-list-screen.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/vfs-file-manager.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `ui/batch/BatchCheckbox.styles.ts` 等 17 个 |
| 28 | 11 | 7 | `components/agents/expandable-prompt-input.styles.ts`, `components/prompt/prompt-tool-group-card.styles.ts`, `components/usage-stats/usage-stats.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts` |
| 36 | 8 | 6 | `components/chat/attachment-draft-chips.styles.ts`, `components/chat/composer-toolbar.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `ui/button/Button.styles.ts`, `ui/charts/StackedBars.styles.ts`, `ui/stepper/Stepper.styles.ts` |
| 8 | 6 | 2 | `components/prompt/prompt-tool-group-card.styles.ts`, `ui/charts/StackedBars.styles.ts` |
| 24 | 6 | 4 | `ui/icon-tile/IconTile.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`, `ui/vfs-file-manager/VfsCrumbs.styles.ts` |
| 10 | 5 | 3 | `components/cloud-sync/cloud-sync-progress-panel.styles.ts`, `components/usage-stats/pie-chart.styles.ts`, `components/usage-stats/usage-stats.styles.ts` |
| 360 | 5 | 5 | `components/chat/message-edit-modal.styles.ts`, `components/updates/update-check-result-modal.styles.ts`, `components/vfs/directory-rule-sheet.styles.ts`, `components/vfs/file-reference-picker.styles.ts`, `ui/dialog/TextPromptModal.styles.ts` |
| 46 | 4 | 3 | `components/vfs/directory-rule-sheet.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts` |
| 56 | 4 | 4 | `components/chat/native-composer/dock.styles.ts`, `components/projects/project-drawer.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/batch/BatchBar.styles.ts` |
| 18 | 3 | 2 | `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts` |
| 44 | 3 | 3 | `ui/popover-menu/PopoverMenu.styles.ts`, `ui/preference-row/PreferenceGroupHeader.styles.ts`, `ui/stepper/Stepper.styles.ts` |
| 48 | 3 | 3 | `components/chrome/app-header.styles.ts`, `ui/tabs/Tabs.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts` |
| 60 | 3 | 3 | `components/vfs/directory-rule-sheet.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts` |
| 64 | 3 | 2 | `components/chat/chat-subrow.styles.ts`, `screens/about/AboutScreen.styles.ts` |
| 420 | 3 | 3 | `components/usage-stats/usage-stats.styles.ts`, `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts`, `ui/dialog/AppDialog.styles.ts` |
| 22 | 2 | 1 | `ui/preference-row/PreferenceSwitch.styles.ts` |
| 30 | 2 | 2 | `components/usage-stats/usage-stats.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts` |
| 4 | 1 | 1 | `components/vfs/directory-rule-sheet.styles.ts` |
| 20 | 1 | 1 | `ui/dialog/ChoiceDialog.styles.ts` |
| 32 | 1 | 1 | `ui/tabs/Tabs.styles.ts` |
| 34 | 1 | 1 | `components/prompt/prompt-workplace-card.styles.ts` |
| 38 | 1 | 1 | `ui/stepper/Stepper.styles.ts` |
| 42 | 1 | 1 | `ui/preference-row/PreferenceLongTextBoxRow.styles.ts` |
| 50 | 1 | 1 | `ui/dialog/ChoiceDialog.styles.ts` |
| 52 | 1 | 1 | `components/provider/key-value-list-screen.styles.ts` |
| 70 | 1 | 1 | `ui/list-card/ListCard.styles.ts` |
| 72 | 1 | 1 | `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` |
| 88 | 1 | 1 | `ui/form/FormTextInput.styles.ts` |
| 122 | 1 | 1 | `components/chat/native-composer/dock.styles.ts` |
| 140 | 1 | 1 | `screens/smart-sort/SmartSortRuleEditorScreen.styles.ts` |
| 160 | 1 | 1 | `components/chat/attachment-draft-chips.styles.ts` |
| 200 | 1 | 1 | `components/chat/attachment-draft-chips.styles.ts` |
| 220 | 1 | 1 | `components/appearance/seed-color-panel.styles.ts` |

### other（合计 200 处）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| 1 | 159 | 84 | `components/agents/agent-editor/agent-editor-form.styles.ts`, `components/agents/agent-picker-modal.styles.ts`, `components/agents/expandable-prompt-input.styles.ts`, `components/batch/batch-mode.styles.ts`, `components/chat/attachment-draft-chips.styles.ts`, `components/chat/chat-conversation-panel.styles.ts`, `components/chat/chat-conversation-web-view.styles.ts`, `components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/chat/chat-subrow.styles.ts`, `components/chat/composer-input-web-view.styles.ts`, `components/chat/message-edit-modal.styles.ts` 等 84 个 |
| 0 | 17 | 12 | `components/agents/expandable-prompt-input.styles.ts`, `components/chat/native-composer/dock.styles.ts`, `components/chrome/app-header.styles.ts`, `components/provider/api-key-status-tag.styles.ts`, `screens/providers/ProviderFetchModelsScreen.styles.ts`, `ui/editor-shell/EditorScreenShell.styles.ts`, `ui/icon-tile/IconTile.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`, `ui/preference-row/SettingsFooter.styles.ts`, `ui/tabs/FloatingTabRow.styles.ts`, `ui/vfs-file-manager/VfsPathCard.styles.ts` |
| 0.45 | 6 | 6 | `ui/list-card/ListCard.styles.ts`, `ui/list-card/ListRow.styles.ts`, `ui/preference-row/PreferenceLongTextBoxRow.styles.ts`, `ui/preference-row/PreferenceRow.styles.ts`, `ui/preference-row/PreferenceSwitch.styles.ts`, `ui/stepper/Stepper.styles.ts` |
| 0.5 | 4 | 4 | `components/chat/chat-meta-bar.styles.ts`, `components/chat/chat-stream-metrics-bar.styles.ts`, `components/vfs/file-markdown-preview.styles.ts`, `ui/tabs/Tabs.styles.ts` |
| 0.55 | 3 | 3 | `components/agents/expandable-prompt-input.styles.ts`, `components/agents/prompt-macro-text-input.styles.ts`, `ui/form/FormTextInput.styles.ts` |
| 0.2 | 2 | 2 | `ui/preference-row/PreferenceGroup.styles.ts`, `ui/preference-row/SettingsCard.styles.ts` |
| 96 | 2 | 2 | `components/vfs/directory-rule-sheet.styles.ts`, `ui/preference-row/SettingsFooter.styles.ts` |
| 0.02 | 1 | 1 | `components/chat/chat-meta-bar.styles.ts` |
| 0.4 | 1 | 1 | `components/vfs/vfs-file-manager.styles.ts` |
| 0.92 | 1 | 1 | `components/chat/chat-meta-bar.styles.ts` |
| 4 | 1 | 1 | `components/chat/native-composer/dock.styles.ts` |
| 6 | 1 | 1 | `components/chat/native-composer/dock.styles.ts` |
| 100 | 1 | 1 | `ui/form/FormOverlayHost.styles.ts` |
| 999 | 1 | 1 | `shell/providers/ToastHost.styles.ts` |

### shadowColor 字符串（阴影色）

| 值 | 次数 | 文件数 | 文件 |
|---|---:|---:|---|
| `#000` | 5 | 5 | `components/prompt/prompt-turn-card.styles.ts`, `screens/chat/SessionDetailScreen.styles.ts`, `shell/providers/ToastHost.styles.ts`, `ui/card/card.styles.ts`, `ui/segmented-control/SegmentedControl.styles.ts` |
| `black` | 4 | 4 | `ui/batch/BatchActionCapsule.styles.ts`, `ui/dialog/AppDialog.styles.ts`, `ui/popover-menu/PopoverMenu.styles.ts`, `ui/tabs/Tabs.styles.ts` |

使用变体（variants）的文件（7 个）：`shell/providers/ToastHost.styles.ts`, `ui/badge/Badge.styles.ts`, `ui/dialog/TextInputDialog.styles.ts`, `ui/list-card/ListCard.styles.ts`, `ui/list-card/ListStateView.styles.ts`, `ui/preference-row/PreferenceGroupHeader.styles.ts`, `ui/preference-row/PreferenceMetricCard.styles.ts`

## 同一样式条目里的 fontSize → lineHeight 配对

| fontSize | lineHeight | 次数 | 文件数 |
|---|---|---:|---:|
| 12 | 18 | 12 | 10 |
| 12 | 16 | 6 | 5 |
| 13 | 19 | 6 | 6 |
| 14 | 20 | 5 | 5 |
| 11 | 16 | 4 | 4 |
| 12 | 17 | 4 | 3 |
| 13 | 18 | 4 | 4 |
| 15 | 22 | 4 | 4 |
| 14 | 21 | 2 | 2 |
| 15 | 21 | 2 | 2 |
| 13 | 20 | 1 | 1 |
| 20 | 20 | 1 | 1 |
| 20 | 22 | 1 | 1 |
| 20 | 24 | 1 | 1 |
| 22 | 28 | 1 | 1 |

（fontSize 与 lineHeight 至少一个取自 token 的条目不在此表。）
