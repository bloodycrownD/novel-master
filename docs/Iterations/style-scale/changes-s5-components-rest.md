# S5 片（其余业务组件 agents/prompt/chrome 等）替换记录

2026-12 档位收口第 5 片：18 个样式文件，只做「数值恰好等于档位值 → theme token」的等值替换，
不在档位上的字面量一律原样保留。规则见 scale.md 第 5 节；逐处记录如下。

## 预设落位裁定（先读）

主代理 2026-12-08 裁定：共享预设应为「接收 theme 的函数」（`{...sectionTitle(theme)}` 展开落位），
因为 `shared/*.styles.ts` 现在导出的是 unistyles 注册时求值的快照对象——本项目经
`UnistylesRuntime.setTheme + updateTheme` 运行时热换主题（深浅切换 / 换种子色），快照在换主题后
不重算，深色 / 自定义种子色用户会拿到浅色默认值，破坏「视觉不变」铁律
（证据：`react-native-unistyles` v3.9 web 端 `create.js`/`registry.js` 只更新 registry 内部缓存不回写
模块导出对象；官方文档确认依赖追踪只认 factory 自己读的 theme；本项目 `src/ui/theme/unistyles.ts`
注释载明热换主题路径）。shared 文件不归本片改，故**与预设完全一致的 8 处条目本轮不替换、保持原样**，
待收口修复者把 shared 统一改成函数形态后下一轮替换：

| 文件 | 条目 | 匹配的预设 |
|---|---|---|
| agents/agent-editor/agent-editor-form.styles.ts | invalidReason | `text.mutedBody` |
| chrome/app-header.styles.ts | iconBtn | `control.squareIconButton` |
| mcp/mcp-delete-confirm-dialog.styles.ts | panel | `panel.helpPanel` |
| mcp/mcp-delete-confirm-dialog.styles.ts | title | `text.sectionTitle` |
| prompt/prompt-turn-card.styles.ts | header | `layout.rowHeader` |
| skills/skill-picker.styles.ts | rowTitle | `text.rowTitle` |
| skills/skill-picker.styles.ts | rowMeta | `text.caption` |
| updates/update-check-result-modal.styles.ts | title | `text.dialogTitle` |

（其中已按档位做等值 token 替换的属性——如 panel 的 radiusLg/spaceXl/spaceSm、title 的
fontTitle/spaceMd——等预设可替换时由预设承载，值不变。）

## 逐处替换记录

### components/agents/agent-editor/agent-editor-form.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| banner.fontSize | 14 | theme.fontLg |
| invalidTitle.fontSize | 15 | theme.fontXl |
| invalidReason.fontSize | 13 | theme.fontMd |
| invalidDetail.fontSize | 11 | theme.fontXs |
| invalidDetail.lineHeight | 16 | theme.lineHeightXs |
| invalidActions.gap | 4 | theme.spaceXs |
| invalidActions.marginTop | 4 | theme.spaceXs |
| blockList.gap | 12 | theme.spaceMd |
| blockHeader.gap | 8 | theme.spaceSm |
| blockHeader.paddingHorizontal | 12 | theme.spaceMd |
| blockName.fontSize | 15 | theme.fontXl |
| blockContent.paddingHorizontal | 12 | theme.spaceMd |
| blockContent.paddingBottom | 12 | theme.spaceMd |
| emptyHint.fontSize | 12 | theme.fontSm |
| emptyHint.lineHeight | 18 | theme.lineHeightSm |
| emptyHint.paddingHorizontal | 12 | theme.spaceMd |
| emptyHint.borderRadius | 8 | theme.radiusSm |

保留字面量：invalidText.gap 10、invalidTitle.lineHeight 21、invalidReason.lineHeight 19、
blockCard.borderRadius 10、blockCard.gap 10、emptyHint.paddingVertical 10（均不在档位）。

### components/agents/agent-editor/prompt-block-actions.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| actions.gap | 4 | theme.spaceXs |

### components/agents/agent-editor/prompt-section-head.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| label.fontSize | 12 | theme.fontSm |

### components/agents/agent-list.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| list.paddingTop | 8 | theme.spaceSm |

### components/agents/agent-picker-modal.styles.ts

无替换（全部已是颜色 token）。

### components/agents/expandable-prompt-input.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| labelRow.gap | 8 | theme.spaceSm |
| labelText.fontSize | 13 | theme.fontMd |

保留字面量：root.gap 6、openGlyph.fontSize 20、openGlyph.lineHeight 24、openBtn 尺寸 28、
openBtnDisabled.opacity 0.55（均不在档位；disabledOpacity 预设是 0.45 不同值不替换）。

### components/agents/prompt-macro-text-input.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| root.gap | 8 | theme.spaceSm |
| chipRow.gap | 8 | theme.spaceSm |
| chipLabel.fontSize | 12 | theme.fontSm |
| chipText.fontSize | 13 | theme.fontMd |

保留字面量：chip.paddingHorizontal 10、chip.paddingVertical 5、chipDisabled.opacity 0.55。

### components/appearance/seed-color-panel.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| picker.gap | 16 | theme.spaceLg |
| panel.borderRadius | 12 | theme.radiusMd |

保留字面量：hue.borderRadius 20、panel.height 220、hue.height 40（圆角档位只有 8/12/16，注释已同步）。

### components/batch/batch-mode.styles.ts

无替换（fill 的 `{flex: 1}` 与 `layout.fill` 一致但预设未落位；row 无数值）。

### components/chrome/app-header.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| row.paddingHorizontal | 8 | theme.spaceSm |
| rowSplit.paddingTop | 20 | theme.spaceXl |
| title.fontSize | 18 | theme.fontTitle |

保留字面量：row.paddingBottom 10、actionGroup.gap 2、actionSlot.margin -6、iconBtn.borderRadius 10
（均不在档位）。

### components/cloud-sync/cloud-sync-progress-panel.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| body.gap | 12 | theme.spaceMd |
| body.paddingVertical | 12 | theme.spaceMd |
| title.marginTop | 4 | theme.spaceXs |
| phase.fontSize | 15 | theme.fontXl |
| track.marginTop | 8 | theme.spaceSm |
| percent.fontSize | 14 | theme.fontLg |
| hint.fontSize | 13 | theme.fontMd |
| hint.lineHeight | 18 | theme.lineHeightSm |
| hint.marginTop | 4 | theme.spaceXs |

保留字面量：title.fontSize 20、phase.lineHeight 22、track/fill/indeterminateFill.borderRadius 5。

### components/mcp/mcp-delete-confirm-dialog.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| panel.borderRadius | 16 | theme.radiusLg |
| panel.paddingHorizontal | 20 | theme.spaceXl |
| panel.paddingTop | 20 | theme.spaceXl |
| panel.paddingBottom | 8 | theme.spaceSm |
| body.fontSize | 14 | theme.fontLg |
| body.marginBottom | 8 | theme.spaceSm |
| actions.gap | 4 | theme.spaceXs |

保留字面量：title.fontSize 17、title.marginBottom 14、body.lineHeight 21（17/14 是 sectionTitle
预设专用值，不在档位）。

### components/prompt/prompt-tool-group-card.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| card.gap | 8 | theme.spaceSm |
| head.gap | 8 | theme.spaceSm |
| name.fontSize | 14 | theme.fontLg |
| parallel.paddingHorizontal | 4 | theme.spaceXs |
| statusLabel.fontSize | 11 | theme.fontXs |
| chevron.fontSize | 14 | theme.fontLg |
| cell.borderRadius | 8 | theme.radiusSm |
| cell.paddingVertical | 8 | theme.spaceSm |
| code.fontSize | 11 | theme.fontXs |
| code.lineHeight | 16 | theme.lineHeightXs |

保留字面量：card.borderRadius 10、card.padding 10、headLeft.gap 6、dot 8×8/borderRadius 4、
parallel.fontSize 10、parallel.borderRadius 4、cells.gap 10、cell.paddingHorizontal 10、cell.gap 6、
cellLabel 全部（10/6/1/6 均不在档位）。

### components/prompt/prompt-turn-card.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| card.marginBottom | 12 | theme.spaceMd |
| card.padding | 16 | theme.spaceLg |
| card.borderRadius | 16 | theme.radiusLg |
| card.shadowColor | '#000' | theme.shadowColor |
| header.gap | 8 | theme.spaceSm |
| role.fontSize | 11 | theme.fontXs |
| role.paddingHorizontal | 8 | theme.spaceSm |
| summary.fontSize | 13 | theme.fontMd |
| summary.lineHeight | 18 | theme.lineHeightSm |
| meta.fontSize | 11 | theme.fontXs |
| meta.lineHeight | 16 | theme.lineHeightXs |
| chevron.fontSize | 16 | theme.fontXxl |
| body.marginTop | 12 | theme.spaceMd |
| body.gap | 12 | theme.spaceMd |

保留字面量：card 阴影参数（offset {0,1}、opacity 0.08、radius 3、elevation 2）、
role.paddingVertical 2、role.borderRadius 6（头注释已同步：shadowColor 走 token、参数保留）。

### components/prompt/prompt-turn-leaf-card.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| card.padding | 12 | theme.spaceMd |
| preview.fontSize | 12 | theme.fontSm |

保留字面量：card.borderRadius 10、preview.lineHeight 17。

### components/prompt/prompt-workplace-card.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| fileRow.gap | 8 | theme.spaceSm |
| path.fontSize | 12 | theme.fontSm |
| fileChevron.fontSize | 13 | theme.fontMd |
| preview.borderRadius | 8 | theme.radiusSm |
| preview.paddingVertical | 8 | theme.spaceSm |
| code.fontSize | 11 | theme.fontXs |
| code.lineHeight | 16 | theme.lineHeightXs |

保留字面量：card.borderRadius 10、card.padding 10、list.gap 2、fileBlock.gap 6、
fileRow.paddingVertical 2、display 全部（10/6/1/6）、preview.paddingHorizontal 10。

### components/skills/skill-picker.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| sheetOverride.borderTopLeftRadius | 16 | theme.radiusLg |
| sheetOverride.borderTopRightRadius | 16 | theme.radiusLg |
| rowBody.gap | 4 | theme.spaceXs |
| titleRow.gap | 8 | theme.spaceSm |
| rowTitle.fontSize | 15 | theme.fontXl |
| rowMeta.fontSize | 12 | theme.fontSm |
| rowDescription.fontSize | 13 | theme.fontMd |
| domainBadge.fontSize | 11 | theme.fontXs |
| disabledBadge.fontSize | 11 | theme.fontXs |

保留字面量：badge 类的 borderRadius 4、paddingHorizontal 5、paddingVertical 1（不在档位）。
断言同步：`__tests__/ui-parity-regressions.test.ts` 的 SkillPicker 面板断言
`/borderTopLeftRadius:\s*16/` → `/borderTopLeftRadius:\s*theme\.radiusLg/`（等值，意图不变）。

### components/updates/update-check-result-modal.styles.ts

| 属性 | 原值 | 换成 |
|---|---:|---|
| backdrop.padding | 24 | theme.spaceXxl |
| panel.padding | 20 | theme.spaceXl |
| title.fontSize | 18 | theme.fontTitle |
| title.marginBottom | 12 | theme.spaceMd |
| message.fontSize | 15 | theme.fontXl |
| message.marginBottom | 20 | theme.spaceXl |
| actions.gap | 8 | theme.spaceSm |

保留字面量：backdrop.backgroundColor 'rgba(0,0,0,0.4)'（注释载明主题无同值 scrim token）、
panel.maxWidth 360、message.lineHeight 22。

## 自查

- `python docs/Iterations/style-scale/check_s5.py`：18 个文件中间距/圆角/字号/行高四类已无
  「值在档位上但仍写字面量」的残留（脚本只报违例，输出 `scan done` 即全部合规）。
