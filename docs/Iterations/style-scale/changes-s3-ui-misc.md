# S3 片替换记录（ui 其余通用控件，23 文件）

每行一处替换：文件 → 键名 · 原值 → 换成的 token / 预设。档位见 scale.md §2，预设见 §3；
不在档位的字面量（3、5、6、10、14、17、22、28、radius 10/20/24、gap 2、size 36/40/48 等）原样保留。

## Badge.styles.ts

- chip · paddingHorizontal: 8 → theme.spaceSm
- chip · fontSize: 11 → theme.fontXs
- chip · lineHeight: 16 → theme.lineHeightXs

## BatchActionCapsule.styles.ts

- host · paddingHorizontal: 16 → theme.spaceLg
- capsule · padding: 4 → theme.spaceXs
- capsule · shadowColor: 'black' → theme.shadowColor（scale.md §2：'#000'/'black' 同一黑色收口）
- label · fontSize: 12 → theme.fontSm

## BatchBar.styles.ts

- bar · paddingHorizontal: 4 → theme.spaceXs
- count · marginLeft: 12 → theme.spaceMd

## BatchHeader.styles.ts

- count · marginLeft: 12 → theme.spaceMd
- count · fontSize: 15 → theme.fontXl

## CollapsibleCard.styles.ts

- header · {flexDirection:'row', alignItems:'center', gap:8} → sharedLayoutStyles.rowHeader（逐项一致）
- divider · marginBottom: 8 → theme.spaceSm
- divider · paddingBottom: 8 → theme.spaceSm

## card.styles.ts

- card · marginBottom: 12 → theme.spaceMd
- card · padding: 16 → theme.spaceLg
- card · borderRadius: 16 → theme.radiusLg
- card · shadowColor: '#000' → theme.shadowColor

## StackedBars.styles.ts

- legendLabel · {fontSize:12, color:theme.textSecondary} → sharedTextStyles.caption（逐项一致）
- chartScroll · {flex:1} → sharedLayoutStyles.fill（逐项一致）
- legendRow · marginBottom: 8 → theme.spaceSm
- gridLabelColumn · marginLeft: 4 → theme.spaceXs
- barCol · gap: 4 → theme.spaceXs
- barLabel · fontSize: 11 → theme.fontXs

## EditorScreenShell.styles.ts

- root · {flex:1, backgroundColor:theme.background} → sharedLayoutStyles.screenFill（逐项一致）
- toolbar · gap: 8 → theme.spaceSm
- toolbar · paddingHorizontal: 16 → theme.spaceLg
- toolbar · paddingVertical: 12 → theme.spaceMd
- toolbarText · fontSize: 14 → theme.fontLg
- preview · padding: 12 → theme.spaceMd

## SegmentedControl.styles.ts

- row · gap: 8 → theme.spaceSm
- row · paddingHorizontal: 12 → theme.spaceMd
- row · paddingVertical: 8 → theme.spaceSm
- segment · paddingVertical: 8 → theme.spaceSm
- segmentActive · shadowColor: '#000' → theme.shadowColor（同步修正「token 无阴影色角色」的过时注释）
- label · fontSize: 13 → theme.fontMd

## Tabs.styles.ts

- rowFloating · shadowColor: 'black' → theme.shadowColor
- rowDock · marginHorizontal: 16 → theme.spaceLg
- row · padding: 4 → theme.spaceXs
- thumb · top: 4 → theme.spaceXs
- thumb · bottom: 4 → theme.spaceXs
- tabDock · gap: 8 → theme.spaceSm
- label · fontSize: 14 → theme.fontLg
- labelCompact · fontSize: 13 → theme.fontMd

## AnnotatePickModal.styles.ts

- card · borderRadius: 12 → theme.radiusMd（普通容器用通用档，不借 menuCornerRadius 语义档）
- card · paddingTop: 16 → theme.spaceLg
- card · paddingBottom: 8 → theme.spaceSm
- title · marginBottom: 8 → theme.spaceSm
- title · paddingHorizontal: 16 → theme.spaceLg
- list · paddingHorizontal: 4 → theme.spaceXs
- item · paddingHorizontal: 16 → theme.spaceLg
- itemText · fontSize: 15 → theme.fontXl

## TemplateSyncButton.styles.ts

- iconBtn · {width:40, height:40, alignItems:'center', justifyContent:'center', borderRadius:10} → sharedControlStyles.squareIconButton（逐项一致）

## VfsCrumbs.styles.ts

- crumbs · marginLeft: 8 → theme.spaceSm
- crumb · fontSize: 15 → theme.fontXl

## VfsPathCard.styles.ts

- card · borderRadius: 16 → theme.radiusLg
- card · marginBottom: 8 → theme.spaceSm
- card · paddingLeft: 12 → theme.spaceMd
- trailInner · paddingRight: 12 → theme.spaceMd
- chip · fontSize: 14 → theme.fontLg
- chip · lineHeight: 20 → theme.lineHeightMd

## VfsTransferBanner.styles.ts

- banner · gap: 8 → theme.spaceSm
- banner · marginHorizontal: 16 → theme.spaceLg
- banner · marginTop: 8 → theme.spaceSm
- banner · paddingHorizontal: 12 → theme.spaceMd
- banner · paddingVertical: 8 → theme.spaceSm
- label · fontSize: 13 → theme.fontMd

## 核对后未改动的文件（8 个）

- Avatar.styles.ts — 全是动态 props（size/4）与已有 token，无档位数值。
- BatchCheckbox.styles.ts — box 与 squareIconButton 差 borderRadius 一项，多一项少一项都不换（铁律）；40 是 size。
- Button.styles.ts — height: 36 是 size 档，无对应 token。
- AndroidKeyboardClipBody.styles.ts — keyboardLiftBody {flex:1, minHeight:0} 与 fillMinHeight 一致，但 fillMinHeight 不在本片可用预设清单（ask 只点名 screenFill/fill/rowHeader/caption/squareIconButton）；keyboardClip 多 overflow 一项不换。
- IconTile.styles.ts — 圆角已是 menuCornerRadius，40×40/24×24 是 size，margin: 0 是复位语义。
- FloatingTabRow.styles.ts — row 与 rowHeader 多 justifyContent:'space-between' 少 gap，不换；无档位数值。
- CodeEditorWebView.styles.ts / RichDocumentWebView.styles.ts — fill/webview {flex:1, minHeight:0} 同 fillMinHeight，不在本片可用预设清单；无档位数值。
