# S6 片替换记录：vfs / 供应商 / 项目 / 统计组件（12 文件）

铁律执行口径：只换与档位值完全相等的数值；不在档位上的（10、14、6、5、3、2、字号 20/22、行高 17/19/21/22/28、圆角 10/14/18/23/26、尺寸类数字）一律保持字面量。
预设只替换属性集合与取值逐项完全一致的条目（5 处）。-theme 引用与 hairlineWidth 不动。

| # | 文件 | 条目.属性 | 原值 | 换成 |
|---|---|---|---|---|
| 1 | components/projects/project-drawer.styles.ts | header.paddingLeft | 16 | theme.spaceLg |
| 2 | ″ | titleTag.paddingVertical | 8 | theme.spaceSm |
| 3 | ″ | listContent.paddingHorizontal | 12 | theme.spaceMd |
| 4 | ″ | listContent.paddingTop | 4 | theme.spaceXs |
| 5 | ″ | empty（textAlign center + marginTop 32 + color textSecondary） | 三属性整条 | sharedTextStyles.emptyHint |
| 6 | components/provider/api-key-status-tag.styles.ts | tag.paddingHorizontal | 8 | theme.spaceSm |
| 7 | ″ | tagText.fontSize | 12 | theme.fontSm |
| 8 | components/provider/builtin-tag.styles.ts | tag.paddingHorizontal | 8 | theme.spaceSm |
| 9 | ″ | tagText.fontSize | 12 | theme.fontSm |
| 10 | components/provider/key-value-list-screen.styles.ts | rowLabel.fontSize | 14 | theme.fontLg |
| 11 | ″ | rowValue.fontSize | 13 | theme.fontMd |
| 12 | components/provider/model-picker-modal.styles.ts | rowSubtitle（fontSize 12 + color textSecondary） | 两属性整条 | sharedTextStyles.caption |
| 13 | components/usage-stats/metric-detail-sheet.styles.ts | sheet.paddingHorizontal | 16 | theme.spaceLg |
| 14 | ″ | sheet.paddingTop | 16 | theme.spaceLg |
| 15 | ″ | sheet.paddingBottom | 20 | theme.spaceXl |
| 16 | ″ | heading.fontSize | 18 | theme.fontTitle |
| 17 | ″ | hint.fontSize | 13 | theme.fontMd |
| 18 | ″ | hint.paddingVertical | 12 | theme.spaceMd |
| 19 | ″ | body.marginTop | 4 | theme.spaceXs |
| 20 | ″ | row.gap | 12 | theme.spaceMd |
| 21 | ″ | sectionLabel.fontSize | 12 | theme.fontSm |
| 22 | ″ | sectionLabel.marginTop | 12 | theme.spaceMd |
| 23 | ″ | sectionLabel.marginBottom | 4 | theme.spaceXs |
| 24 | ″ | rowLabel.fontSize | 13 | theme.fontMd |
| 25 | ″ | rowValue.fontSize | 13 | theme.fontMd |
| 26 | ″ | emptyRow.fontSize | 13 | theme.fontMd |
| 27 | components/usage-stats/pie-chart.styles.ts | pieMainRow.gap | 16 | theme.spaceLg |
| 28 | ″ | pieSideDetailLabel.fontSize | 13 | theme.fontMd |
| 29 | ″ | pieSideDetailLabel.marginBottom | 4 | theme.spaceXs |
| 30 | ″ | pieSideDetailLine.fontSize | 12 | theme.fontSm |
| 31 | ″ | pieSideDetailLine.lineHeight | 18 | theme.lineHeightSm |
| 32 | ″ | pieLegend.marginTop | 8 | theme.spaceSm |
| 33 | ″ | pieLegend.gap | 4 | theme.spaceXs |
| 34 | ″ | pieLegendItem.gap | 8 | theme.spaceSm |
| 35 | ″ | pieLegendItem.paddingVertical | 4 | theme.spaceXs |
| 36 | ″ | pieLegendLabel.fontSize | 13 | theme.fontMd |
| 37 | ″ | pieLegendPercent.fontSize | 13 | theme.fontMd |
| 38 | components/usage-stats/usage-stats.styles.ts | loader.marginVertical | 8 | theme.spaceSm |
| 39 | ″ | errorBar.borderRadius | 8 | theme.radiusSm |
| 40 | ″ | errorBar.paddingHorizontal | 12 | theme.spaceMd |
| 41 | ″ | empty.padding | 20 | theme.spaceXl |
| 42 | ″ | empty.gap | 8 | theme.spaceSm |
| 43 | ″ | emptyText.fontSize | 13 | theme.fontMd |
| 44 | ″ | emptyText.lineHeight | 20 | theme.lineHeightMd |
| 45 | ″ | tile.borderRadius | 12 | theme.radiusMd |
| 46 | ″ | tile.paddingVertical | 12 | theme.spaceMd |
| 47 | ″ | tile.gap | 4 | theme.spaceXs |
| 48 | ″ | reqRow.gap | 4 | theme.spaceXs |
| 49 | ″ | reqRowHead.gap | 12 | theme.spaceMd |
| 50 | ″ | reqRowDetail.fontSize | 12 | theme.fontSm |
| 51 | ″ | reqPager.gap | 8 | theme.spaceSm |
| 52 | ″ | reqPager.marginTop | 8 | theme.spaceSm |
| 53 | ″ | reqPagerBtn.borderRadius | 8 | theme.radiusSm |
| 54 | ″ | reqPageNum.borderRadius | 8 | theme.radiusSm |
| 55 | ″ | reqPageNum.paddingHorizontal | 4 | theme.spaceXs |
| 56 | ″ | reqPageGap.fontSize | 12 | theme.fontSm |
| 57 | ″ | reqPageGap.lineHeight | 18 | theme.lineHeightSm |
| 58 | ″ | tileLabel.fontSize | 12 | theme.fontSm |
| 59 | ″ | tileLabel.lineHeight | 16 | theme.lineHeightXs |
| 60 | ″ | pieMainRow.gap | 16 | theme.spaceLg |
| 61 | ″ | pieSideDetailLabel.fontSize | 13 | theme.fontMd |
| 62 | ″ | pieSideDetailLabel.marginBottom | 4 | theme.spaceXs |
| 63 | ″ | pieSideDetailLine.fontSize | 12 | theme.fontSm |
| 64 | ″ | pieSideDetailLine.lineHeight | 18 | theme.lineHeightSm |
| 65 | ″ | pieLegend.marginTop | 8 | theme.spaceSm |
| 66 | ″ | pieLegend.gap | 4 | theme.spaceXs |
| 67 | ″ | pieLegendItem.gap | 8 | theme.spaceSm |
| 68 | ″ | pieLegendItem.paddingVertical | 4 | theme.spaceXs |
| 69 | ″ | pieLegendLabel.fontSize | 13 | theme.fontMd |
| 70 | ″ | pieLegendPercent.fontSize | 13 | theme.fontMd |
| 71 | ″ | dayDetailSummary.fontSize | 12 | theme.fontSm |
| 72 | ″ | dayDetailSummary.marginBottom | 8 | theme.spaceSm |
| 73 | ″ | inspectText.fontSize | 12 | theme.fontSm |
| 74 | ″ | inspectText.lineHeight | 18 | theme.lineHeightSm |
| 75 | ″ | pickerSheet.borderTopLeftRadius | 16 | theme.radiusLg |
| 76 | ″ | pickerSheet.borderTopRightRadius | 16 | theme.radiusLg |
| 77 | ″ | pickerSheet.paddingTop | 16 | theme.spaceLg |
| 78 | ″ | pickerSheet.paddingBottom | 8 | theme.spaceSm |
| 79 | ″ | pickerListContent.paddingBottom | 24 | theme.spaceXxl |
| 80 | ″ | pickerTitle.fontSize | 16 | theme.fontXxl |
| 81 | ″ | pickerTitle.marginBottom | 8 | theme.spaceSm |
| 82 | ″ | pickerRow.paddingHorizontal | 20 | theme.spaceXl |
| 83 | ″ | pickerRow.gap | 8 | theme.spaceSm |
| 84 | components/vfs/directory-rule-sheet.styles.ts | header.paddingLeft | 16 | theme.spaceLg |
| 85 | ″ | header.paddingBottom | 8 | theme.spaceSm |
| 86 | ″ | title.fontSize | 18 | theme.fontTitle |
| 87 | ″ | subtitle.gap | 4 | theme.spaceXs |
| 88 | ″ | subtitleText.fontSize | 12 | theme.fontSm |
| 89 | ″ | helpBtn（40×40 + radius 20 + 居中） | 五属性整条 | sharedControlStyles.roundIconButton |
| 90 | ″ | helpMark.fontSize | 14 | theme.fontLg |
| 91 | ″ | cards.paddingHorizontal | 16 | theme.spaceLg |
| 92 | ″ | cards.paddingTop | 4 | theme.spaceXs |
| 93 | ″ | row.gap | 12 | theme.spaceMd |
| 94 | ″ | rowLabel.fontSize | 15 | theme.fontXl |
| 95 | ″ | helpScroll.paddingBottom | 4 | theme.spaceXs |
| 96 | ″ | helpTitle.fontSize | 18 | theme.fontTitle |
| 97 | ″ | helpTitle.paddingHorizontal | 16 | theme.spaceLg |
| 98 | ″ | helpTitle.marginTop | 8 | theme.spaceSm |
| 99 | ″ | helpTitle.marginBottom | 8 | theme.spaceSm |
| 100 | ″ | helpCardTop.gap | 8 | theme.spaceSm |
| 101 | ″ | helpCardTitle.fontSize | 15 | theme.fontXl |
| 102 | ″ | helpCardBody.fontSize | 12 | theme.fontSm |
| 103 | ″ | helpCardBody.lineHeight | 18 | theme.lineHeightSm |
| 104 | ″ | actions.paddingHorizontal | 16 | theme.spaceLg |
| 105 | ″ | actions.marginTop | 8 | theme.spaceSm |
| 106 | ″ | actionTextMuted.fontSize | 15 | theme.fontXl |
| 107 | ″ | actionTextOnPrimary.fontSize | 15 | theme.fontXl |
| 108 | components/vfs/file-markdown-preview.styles.ts | root.gap | 16 | theme.spaceLg |
| 109 | ″ | empty.fontSize | 14 | theme.fontLg |
| 110 | ″ | plain（monospace + 14/20 + color text） | 四属性整条 | sharedTextStyles.monoText |
| 111 | ″ | fmCard.padding | 12 | theme.spaceMd |
| 112 | ″ | fmCard.gap | 8 | theme.spaceSm |
| 113 | ″ | fmTitle.fontSize | 12 | theme.fontSm |
| 114 | ″ | fmKey.fontSize | 12 | theme.fontSm |
| 115 | ″ | fmValue.fontSize | 15 | theme.fontXl |
| 116 | ″ | mdEmptyBody.fontSize | 14 | theme.fontLg |
| 117 | ″ | fmEmpty.fontSize | 13 | theme.fontMd |
| 118 | components/vfs/file-reference-picker.styles.ts | panel.padding | 16 | theme.spaceLg |
| 119 | ″ | panel.borderTopLeftRadius | 16 | theme.radiusLg |
| 120 | ″ | panel.borderTopRightRadius | 16 | theme.radiusLg |
| 121 | ″ | title.fontSize | 18 | theme.fontTitle |
| 122 | ″ | title.marginBottom | 4 | theme.spaceXs |
| 123 | ″ | hint.marginBottom | 8 | theme.spaceSm |
| 124 | ″ | navBar.gap | 8 | theme.spaceSm |
| 125 | ″ | navBar.marginBottom | 8 | theme.spaceSm |
| 126 | ″ | cwd.fontSize | 13 | theme.fontMd |
| 127 | ″ | navBtn.paddingVertical | 4 | theme.spaceXs |
| 128 | ″ | navBtn.paddingHorizontal | 4 | theme.spaceXs |
| 129 | ″ | errorText.marginBottom | 8 | theme.spaceSm |
| 130 | ″ | row.paddingVertical | 8 | theme.spaceSm |
| 131 | ″ | row.paddingHorizontal | 4 | theme.spaceXs |
| 132 | ″ | row.borderRadius | 8 | theme.radiusSm |
| 133 | ″ | checkHit.paddingVertical | 8 | theme.spaceSm |
| 134 | ″ | checkHit.paddingHorizontal | 8 | theme.spaceSm |
| 135 | ″ | rowBody.paddingVertical | 8 | theme.spaceSm |
| 136 | ″ | rowBody.paddingRight | 8 | theme.spaceSm |
| 137 | ″ | foot.gap | 12 | theme.spaceMd |
| 138 | ″ | foot.marginTop | 12 | theme.spaceMd |
| 139 | ″ | footBtn.paddingHorizontal | 16 | theme.spaceLg |
| 140 | ″ | footBtn.borderRadius | 8 | theme.radiusSm |
| 141 | components/vfs/vfs-file-manager.styles.ts | header.paddingHorizontal | 8 | theme.spaceSm |
| 142 | ″ | header.paddingVertical | 8 | theme.spaceSm |
| 143 | ″ | navGroup.gap | 8 | theme.spaceSm |
| 144 | ″ | path.fontSize | 13 | theme.fontMd |
| 145 | ″ | listContent.paddingHorizontal | 16 | theme.spaceLg |
| 146 | ″ | listContent.paddingTop | 8 | theme.spaceSm |
| 147 | ″ | listContent.paddingBottom | 16 | theme.spaceLg |
| 148 | ″ | empty（textAlign center + marginTop 32 + color textSecondary） | 三属性整条 | sharedTextStyles.emptyHint |

合计 148 处：143 处数值 → token，5 处整条 → 共享预设（emptyHint ×2、caption ×1、roundIconButton ×1、monoText ×1）。

有意保留的字面量（不在档位上，铁律禁取整）：间距 2/3/5/6/10/14、圆角 2/10/14/18/23/26、字号 20/22、行高 17/19/21/22/28、尺寸类（40/46/60/96/360/420 等）、offset 复位 0、borderWidth 1、hairlineWidth、backdrop/overlay 的 rgba(0,0,0,0.4)（主题无同值 scrim token，深浅两套取值不同，换 token 会改观感）。

与 scale.md 第三节清单的差异：vfs-file-manager 的 root（=screenFill）、iconBtn（=squareIconButton）、file-markdown-preview 的 fillRoot/webBody/rnBodyScroll（=fillMinHeight）、project-drawer 的 body/grow（=fill）逐项匹配这些预设，但本片任务只授权 caption/monoText/emptyHint/roundIconButton/rowHeader 五个预设，超出清单的未替换。
