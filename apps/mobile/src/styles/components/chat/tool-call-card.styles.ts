/**
 * 工具调用卡样式（exp/unistyles 迁入 src/styles）。
 * status 色（primary/danger/textSecondary）与可点卡描边（primary）按运行时
 * 参数派生；底色统一 surface。
 */
import {StyleSheet} from 'react-native-unistyles';

export const toolCallCardStyles = StyleSheet.create(theme => ({
    card: {
        marginHorizontal: theme.spaceMd,
        marginVertical: 6,
        padding: theme.spaceMd,
        borderRadius: theme.radiusSm,
        borderWidth: StyleSheet.hairlineWidth,
    },
    groupItem: {
        alignSelf: 'stretch',
        width: '100%',
        padding: 10,
        borderRadius: theme.radiusSm,
        borderWidth: StyleSheet.hairlineWidth,
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: theme.spaceSm,
    },
    name: {flex: 1, fontWeight: '600', fontSize: theme.fontLg, color: theme.text},
    status: (tone: 'primary' | 'danger' | 'textSecondary') => ({fontSize: theme.fontSm, fontWeight: '500', color: {primary: theme.primary, danger: theme.danger, textSecondary: theme.textSecondary}[tone]}),
    summary: {marginTop: 6, fontSize: theme.fontMd, color: theme.textSecondary},
    openHint: {marginTop: theme.spaceSm, fontSize: theme.fontSm, fontWeight: '500', color: theme.primary},
    /** 可点卡：primary 描边 + 按压降透明。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    openCard: (pressed: boolean) => ({backgroundColor: theme.surface, borderColor: theme.primary, opacity: pressed ? 0.85 : 1}),
    /** 不可点卡：普通描边。 */
    plainCard: {backgroundColor: theme.surface, borderColor: theme.border},
}));
