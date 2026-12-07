/**
 * 共享面板预设（2026-12 档位收口）：跨文件逐字重复的容器底组合。
 * 形态：接收主题、返回样式片段的函数，由消费方样式表的 create(theme => ...)
 * 工厂在体内展开消费（`{...chatBubble(theme)}`）——工厂随主题切换重算，预设片段永远拿
 * 当前主题的值（直接引用共享样式表条目会拿到首次求值的快照、换主题
 * 不刷新，故不用那种形态）。
 * 替换规则：只有某处样式条目与本预设属性完全一致（多一项少一项都不算）时才替换，
 * 规则与用量依据见 docs/Iterations/style-scale/scale.md、usage.md。
 * 注意：返回类型不标注 ViewStyle/TextStyle（宽类型会被 unistyles 的映射类型撑成
 * 全属性断点 union，组件侧 style 反而不收）；字符串字面量逐个 as const 收窄，
 * 不然 '85%' / '100%' 推断成 string，展开进 create 工厂过不了检查。
 */
import {StyleSheet} from 'react-native-unistyles';
import type {ThemeTokens} from '@/ui/theme/tokens';

/** 聊天思考 / 工具组气泡底：bgSecondary + hairline 边 + 10 圆角 + 限宽 85%（2 处，thinking-block-card / tool-call-group-card 的 card）。 */
export const chatBubble = (theme: ThemeTokens) => ({maxWidth: '85%' as const, marginVertical: theme.spaceXs, paddingHorizontal: theme.spaceMd, paddingVertical: 10, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, backgroundColor: theme.bgSecondary, borderColor: theme.borderLight});

/** 设置页帮助面板：16 圆角、满宽、上与左右 20 下 8 内边距（4 处，McpServers / SearchEngines / SmartSortRuleEditor 的 helpPanel、mcp-delete-confirm-dialog 的 panel；原 S8 片内同名函数并入于此）。 */
export const helpPanel = (theme: ThemeTokens) => ({borderRadius: theme.radiusLg, width: '100%' as const, paddingHorizontal: 20, paddingTop: 20, paddingBottom: theme.spaceSm});
