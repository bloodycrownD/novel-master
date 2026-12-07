/**
 * 共享文字预设（2026-12 档位收口）：跨文件逐字重复的字号 / 颜色组合。
 * 形态：接收主题、返回样式片段的函数，由消费方样式表的 create(theme => ...)
 * 工厂在体内展开消费（`{...dialogTitle(theme)}`）——工厂随主题切换重算，预设片段永远拿
 * 当前主题的值（直接引用共享样式表条目会拿到首次求值的快照、换主题
 * 不刷新，故不用那种形态）。
 * 替换规则：只有某处样式条目与本预设属性完全一致（多一项少一项都不算）时才替换，
 * 规则与用量依据见 docs/Iterations/style-scale/scale.md、usage.md。
 * 注：19、17、14、2、32 等不在档位上的数值按铁律保持字面量（档位表见 scale.md）。
 * 注意：返回类型不标注 ViewStyle/TextStyle（宽类型会被 unistyles 的映射类型撑成
 * 全属性断点 union，组件侧 style 反而不收）；字符串字面量逐个 as const 收窄，
 * 不然 '600' / 'center' / 'monospace' 推断成 string，展开进 create 工厂过不了检查。
 */
import type {ThemeTokens} from '@/ui/theme/tokens';

/** 列表行标题：15 号加粗主文字（3 处，skill-picker / ListRow / PreferenceLongTextBoxRow 的 rowTitle）。 */
export const rowTitle = (theme: ThemeTokens) => ({color: theme.text, fontSize: theme.fontXl, fontWeight: '600' as const});

/** 小号辅助文字：12 号次级灰（6 处 / 6 个文件，label / rowMeta / rowSubtitle / legendLabel / statsText / placeholderText）。 */
export const caption = (theme: ThemeTokens) => ({color: theme.textSecondary, fontSize: theme.fontSm});

/** 说明正文：13 号次级灰、行高 19（2 处，smart-sort helpBody / HelpSection helpBody）。 */
export const mutedBody = (theme: ThemeTokens) => ({color: theme.textSecondary, fontSize: theme.fontMd, lineHeight: 19});

/** 行内三级提示：12 号三级灰、行高 18、上距 2（3 处，ListRow / PreferenceLongTextBoxRow / PreferenceRow 的 help）。 */
export const rowHint = (theme: ThemeTokens) => ({color: theme.textTertiary, fontSize: theme.fontSm, lineHeight: theme.lineHeightSm, marginTop: 2});

/** 空态提示：上距 32 居中（3 处，session-list-panel / project-drawer / vfs-file-manager 的 empty）。 */
export const emptyHint = (theme: ThemeTokens) => ({color: theme.textSecondary, marginTop: 32, textAlign: 'center' as const});

/** 设置页分节标题：17 号加粗、下距 14（4 处，McpServers / SearchEngines / SmartSortRuleEditor / mcp-delete-confirm-dialog 的 helpTitle·title；原 S8 片内同名函数并入于此）。 */
export const sectionTitle = (theme: ThemeTokens) => ({color: theme.text, fontSize: 17, fontWeight: '600' as const, marginBottom: 14});

/** 对话框标题：18 号加粗、下距 12、居中（3 处，message-edit-modal / update-check-result-modal / TextPromptModal 的 title）。 */
export const dialogTitle = (theme: ThemeTokens) => ({color: theme.text, fontSize: theme.fontTitle, fontWeight: '600' as const, marginBottom: theme.spaceMd, textAlign: 'center' as const});

/** 等宽正文：14 号 monospace、行高 20（2 处，file-markdown-preview plain / SmartSortRuleEditor resultText）。 */
export const monoText = (theme: ThemeTokens) => ({color: theme.text, fontFamily: 'monospace' as const, fontSize: theme.fontLg, lineHeight: theme.lineHeightMd});
