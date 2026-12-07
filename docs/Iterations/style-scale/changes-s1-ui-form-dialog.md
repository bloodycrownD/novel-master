# S1 ui-表单与对话框底座：替换明细（2026-12-08）

片范围：`src/styles/ui/dialog`(9)、`ui/drawer`(1)、`ui/form`(4)、`ui/popover-menu`(1)、`ui/sheet`(3)，共 18 文件。
规则（铁律）：数值恰等于档位才换 token；条目属性组合与预设完全一致才换预设；不在档位/组合差一项的字面量原样保留。
档位表与预设见 scale.md；本片改动同步的断言测试：`ui-parity-regressions.test.ts`、`modal-shell-variant.test.tsx`（文末）。

## ui/dialog/AppDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| fill | `{flex: 1}` | `sharedLayoutStyles.fill` |
| card (ios shadowColor) | `'black'` | `theme.shadowColor` |
| titleWithExtra | `{flex: 1}` | `sharedLayoutStyles.fill` |

不动：scrim paddingHorizontal 28、card paddingVertical 22 / paddingHorizontal 18 / maxWidth 420、titleRow marginBottom 14、title fontSize 17（均不在档位）；阴影参数（offset/opacity/radius）本轮不收。

## ui/dialog/ChoiceDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| item.gap | `12` | `theme.spaceMd` |
| label（动态函数）.fontSize | `15` | `theme.fontXl` |

不动：item.height 50、iconSlot.width 20（size 类）；label 的 flex: 1（条目组合非纯 fill，不换预设）。

## ui/dialog/ConfirmDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| message.fontSize | `14` | `theme.fontLg` |
| actions.gap | `4` | `theme.spaceXs` |
| actionsTight | `{marginTop: 4}` → marginTop | `theme.spaceXs` |

不动：message.lineHeight 21（行高档只有 16/18/20）、actions.marginTop 18。

## ui/dialog/FormInputDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| label | `{fontSize: 12, color: theme.textSecondary}` | `sharedTextStyles.caption` |
| optional.fontSize | `12` | `theme.fontSm` |
| actions.gap | `4` | `theme.spaceXs` |

不动：fieldRow/labelRow/actions 的 14、6、2（均不在档位）。label 按 scale.md 第 3 节 caption 清单（6 处含 FormInputDialog）替换。

## ui/dialog/ModalShell.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| root | `{flex: 1}` | `sharedLayoutStyles.fill` |
| center.padding | `24` | `theme.spaceXxl` |
| leftBackdrop | `{flex: 1}` | `sharedLayoutStyles.fill` |

不动：center 条目整体不换 centerFill（多一项 padding，差一项不换）；bottom/left/panel 组合无匹配。

## ui/dialog/OptionPickerDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| itemMain | `{flex: 1}` | `sharedLayoutStyles.fill` |
| itemTitle（动态函数）.fontSize | `15` | `theme.fontXl` |
| itemHelp.fontSize | `12` | `theme.fontSm` |

不动：sheet 顶部圆角 24（圆角档只有 8/12/16，24 未收档）、maxHeight '75%'。

## ui/dialog/PickerListModal.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| sheet.borderTopLeftRadius | `12` | `theme.radiusMd` |
| sheet.borderTopRightRadius | `12` | `theme.radiusMd` |
| sheet.paddingTop | `16` | `theme.spaceLg` |
| sheet.paddingBottom | `24` | `theme.spaceXxl` |
| title.fontSize | `18` | `theme.fontTitle` |
| title.marginBottom | `8` | `theme.spaceSm` |
| subtitle.fontSize | `13` | `theme.fontMd` |
| subtitle.marginBottom | `8` | `theme.spaceSm` |
| subtitle.paddingHorizontal | `16` | `theme.spaceLg` |
| loader.marginVertical | `24` | `theme.spaceXxl` |
| center.gap | `12` | `theme.spaceMd` |
| center.padding | `24` | `theme.spaceXxl` |
| error.lineHeight | `20` | `theme.lineHeightMd` |
| empty.padding | `24` | `theme.spaceXxl` |
| searchInput.fontSize | `14` | `theme.fontLg` |
| row.paddingHorizontal | `16` | `theme.spaceLg` |
| row.gap | `8` | `theme.spaceSm` |
| cancelBtn.paddingTop | `12` | `theme.spaceMd` |

不动：search 的 gap 10 / height 40 / marginVertical 2 / borderRadius 20 / paddingHorizontal 14、searchInput 的 padding 0（offset 复位）与 height 40、row.paddingVertical 14（均不在档位）；title 条目不换 dialogTitle（marginBottom 8 ≠ 12）。

## ui/dialog/TextInputDialog.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| input.fontSize | `15` | `theme.fontXl` |
| input.paddingVertical | `8` | `theme.spaceSm` |
| mono.fontSize | `13` | `theme.fontMd` |
| paste.fontSize | `13` | `theme.fontMd` |
| paste.paddingHorizontal | `4` | `theme.spaceXs` |
| subtitle.fontSize | `12` | `theme.fontSm` |
| subtitle.lineHeight | `18` | `theme.lineHeightSm` |
| subtitle.marginBottom | `12` | `theme.spaceMd` |
| tail.paddingHorizontal | `4` | `theme.spaceXs` |
| hint.fontSize | `12` | `theme.fontSm` |
| hint.marginLeft | `4` | `theme.spaceXs` |
| actions.gap | `4` | `theme.spaceXs` |

不动：field.minHeight 46 / borderWidth 1.5（borderWidth 本轮不收）、input.paddingHorizontal 14、subtitle 的 marginTop **-8**（负值不等于档位值 8，按铁律保留字面量）、hint.marginTop 6、actions.marginTop 14。

## ui/dialog/TextPromptModal.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| panelCenter.borderRadius | `16` | `theme.radiusLg` |
| panelCenter.padding | `20` | `theme.spaceXl` |
| panelBottom.borderTopLeftRadius | `12` | `theme.radiusMd` |
| panelBottom.borderTopRightRadius | `12` | `theme.radiusMd` |
| panelBottom.padding | `20` | `theme.spaceXl` |
| panelBottom.gap | `8` | `theme.spaceSm` |
| title.fontSize | `18` | `theme.fontTitle` |
| titleCenter | `{fontSize: 18, fontWeight: '600', textAlign: 'center', marginBottom: 12, color: theme.text}` | `sharedTextStyles.dialogTitle` |
| label.fontSize | `13` | `theme.fontMd` |
| input.paddingHorizontal | `12` | `theme.spaceMd` |
| input.fontSize | `16` | `theme.fontXxl` |
| input.marginBottom | `8` | `theme.spaceSm` |
| actionsCenter.gap | `16` | `theme.spaceLg` |
| actionsCenter.marginTop | `8` | `theme.spaceSm` |
| actionsBottom.gap | `16` | `theme.spaceLg` |
| btn.paddingVertical | `8` | `theme.spaceSm` |
| btn.paddingHorizontal | `4` | `theme.spaceXs` |

不动：panelBottom.paddingBottom 32（在 4 网格但低于 ≥15 阈值，观察名单）、input.borderRadius 10 / paddingVertical 10、label.marginBottom 6、actionsBottom.marginTop 0（offset 复位）。panelCenter 不换 dialogCornerRadius（该语义档值是 20 ≠ 16，换了会改视觉）。

## ui/drawer/Drawer.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| fill | `{flex: 1}` | `sharedLayoutStyles.fill` |

不动：scrim `#000000`（历史拍板保留字面量，且 scrimDialog/scrimMenu 是带 alpha 的另一色，值不同）；root/panel/end 组合无匹配。

## ui/form/FormOverlayHost.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| wrapper | `{flex: 1}` | `sharedLayoutStyles.fill` |

不动：host/layer 的 absoluteFill 展开（zIndex/elevation 附加属性，组合不一致）。

## ui/form/FormSectionCard.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| header.marginBottom | `12` | `theme.spaceMd` |
| header.gap | `8` | `theme.spaceSm` |
| flex | `{flex: 1}` | `sharedLayoutStyles.fill` |
| hint.fontSize | `13` | `theme.fontMd` |
| hint.lineHeight | `18` | `theme.lineHeightSm` |
| hint.marginBottom | `12` | `theme.spaceMd` |

不动：title.fontSize 17（未收档，sectionTitle 预设亦要求 marginBottom 14、组合不一致）、header 条目不换 rowHeader（多 justifyContent 与 marginBottom）、body.gap 10。

## ui/form/FormTextInput.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| input.borderRadius | `12` | `theme.fieldCornerRadius` |
| input.paddingVertical | `12` | `theme.spaceMd` |
| input.fontSize | `16` | `theme.fontXxl` |

不动：input.paddingHorizontal 14、multiline.minHeight 88、disabled.opacity 0.55（disabledOpacity 预设是 0.45，值不同不换）。

## ui/form/ScreenFormLayout.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| root | `{flex: 1, backgroundColor: theme.background}` | `sharedLayoutStyles.screenFill` |
| scroll.paddingTop | `16` | `theme.spaceLg` |
| scroll.paddingBottom | `24` | `theme.spaceXxl` |
| keyboardLiftBody | `{flex: 1, minHeight: 0}` | `sharedLayoutStyles.fillMinHeight` |

不动：keyboardClip（{flex:1, minHeight:0, overflow:'hidden'} 比 fillMinHeight 多一项，差一项不换）。

## ui/popover-menu/PopoverMenu.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| card (ios shadowColor) | `'black'` | `theme.shadowColor` |
| item.gap | `12` | `theme.spaceMd` |
| label（动态函数）.fontSize | `15` | `theme.fontXl` |

不动：card.paddingVertical 6、item 的 height 44 / paddingHorizontal 14；card.borderRadius 已是 menuCornerRadius（锚定菜单语义档，保持）。

## ui/sheet/ActionSheet.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| fill | `{flex: 1}` | `sharedLayoutStyles.fill` |
| padX.paddingHorizontal | `24` | `theme.spaceXxl` |
| title.paddingTop | `20` | `theme.spaceXl` |
| title.paddingBottom | `8` | `theme.spaceSm` |
| item.paddingVertical | `16` | `theme.spaceLg` |
| cancel.marginTop | `8` | `theme.spaceSm` |

不动：scrim `#000000`（同 Drawer，历史拍板）；sheet 顶部圆角 28（未收档）；container 组合无匹配。

## ui/sheet/BottomSheetMenu.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| sheet.borderTopLeftRadius | `12` | `theme.radiusMd` |
| sheet.borderTopRightRadius | `12` | `theme.radiusMd` |
| title.paddingVertical | `12` | `theme.spaceMd` |
| title.fontSize | `13` | `theme.fontMd` |
| item.gap | `12` | `theme.spaceMd` |
| item.paddingVertical | `16` | `theme.spaceLg` |
| item.paddingHorizontal | `20` | `theme.spaceXl` |
| itemText（动态函数）.fontSize | `16` | `theme.fontXxl` |
| cancelText.fontSize | `16` | `theme.fontXxl` |

sheet 顶角说明：虽名带 Menu，但形态是 bottom sheet 容器（非锚定浮窗），按 scale.md「普通容器不借语义档」走通用 radiusMd（=12，视觉不变；锚定菜单 PopoverMenu 的 menuCornerRadius 保持）。

## ui/sheet/MonthRangePickerSheet.styles.ts

| 条目 | 原值 | 换成 |
|---|---|---|
| sheet.borderTopLeftRadius | `12` | `theme.radiusMd` |
| sheet.borderTopRightRadius | `12` | `theme.radiusMd` |
| sheet.paddingTop | `16` | `theme.spaceLg` |
| sheet.paddingHorizontal | `16` | `theme.spaceLg` |
| sheet.paddingBottom | `24` | `theme.spaceXxl` |
| title.fontSize | `18` | `theme.fontTitle` |
| monthTitle.fontSize | `16` | `theme.fontXxl` |
| weekLabel.fontSize | `12` | `theme.fontSm` |
| dayCell（动态函数）.borderRadius | `8` | `theme.radiusSm` |
| dayText（动态函数）.fontSize | `14` | `theme.fontLg` |
| hint.fontSize | `13` | `theme.fontMd` |
| actionRow.marginTop | `4` | `theme.spaceXs` |
| actionBtn.paddingVertical | `12` | `theme.spaceMd` |

不动：sheet.gap 10、monthBtn 的 6/14、dayCell 的 width '14.2857%' / aspectRatio 1、actionBtn.borderRadius 10（均不在档位）。

## 同步的断言测试（数值换等值取法，意图不变）

- `__tests__/ui-parity-regressions.test.ts`：titleCenter 正则改锁 `titleCenter: sharedTextStyles.dialogTitle`（marginBottom 12 由预设 spaceMd 承载）；title 的 `fontSize: 18` 改锁 `theme.fontTitle`；actionsCenter 的 `marginTop: 8` 改锁 `theme.spaceSm`。其余断言（panelCenter 无 gap、actionsBottom marginTop 0、组件分派）未受影响。
- `__tests__/modal-shell-variant.test.tsx`：leftBackdrop 正则改锁 `leftBackdrop: sharedLayoutStyles.fill`（flex:1 由预设承载）。
