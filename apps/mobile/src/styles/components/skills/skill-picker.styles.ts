/**
 * 技能引用选择器样式（exp/unistyles 迁入 src/styles）。
 * 领域徽标色由 lib 的 SkillUi.domainBadgeColor 出值（global→textSecondary、其余→primary），
 * 经动态函数传入；描边统一 border。
 */
import {StyleSheet} from 'react-native-unistyles';

export const skillPickerStyles = StyleSheet.create(theme => ({
    // 覆盖 PickerListModal 默认 sheet（70%/圆角 12），还原旧 SkillPicker 观感；圆角 16 走通用圆角大档。
    sheetOverride: {
        maxHeight: '80%',
        borderTopLeftRadius: theme.radiusLg,
        borderTopRightRadius: theme.radiusLg,
    },
    rowBody: {flex: 1, gap: theme.spaceXs},
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: theme.spaceSm,
        flexWrap: 'wrap',
    },
    rowTitle: {color: theme.text, fontSize: theme.fontXl, fontWeight: '600'},
    rowMeta: {color: theme.textSecondary, fontSize: theme.fontSm},
    rowDescription: {color: theme.textSecondary, fontSize: theme.fontMd},
    /** 领域徽标：色值由 lib 的 SkillUi.domainBadgeColor 出值，描边统一 border。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    domainBadge: (color: string) => ({
        fontSize: theme.fontXs,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        overflow: 'hidden',
        color,
        borderColor: theme.border,
    }),
    disabledBadge: {
        fontSize: theme.fontXs,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        overflow: 'hidden',
        color: theme.textSecondary,
        borderColor: theme.border,
    },
}));
