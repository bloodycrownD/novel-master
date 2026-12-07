/**
 * 只读文件/目录选择器（at-ref）样式（exp/unistyles 迁入 src/styles）。
 * 遮罩原硬编码 rgba(0,0,0,0.4)，改走底部卡片遮罩 token（亮色 0.16 / 暗色 0.4）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const fileReferencePickerStyles = StyleSheet.create(theme => ({
    overlay: {
        flex: 1,
        // 遮罩沿用原固定值（主题没有同值的 scrim token，换 token 会改变观感）。
        backgroundColor: 'rgba(0,0,0,0.4)',
        justifyContent: 'flex-end',
    },
    panel: {
        maxHeight: '80%',
        padding: theme.spaceLg,
        borderTopLeftRadius: theme.radiusLg,
        borderTopRightRadius: theme.radiusLg,
        backgroundColor: theme.surface,
    },
    title: {fontSize: theme.fontTitle, fontWeight: '600', marginBottom: theme.spaceXs, color: theme.text},
    hint: {color: theme.textSecondary, marginBottom: theme.spaceSm},
    navBar: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        gap: theme.spaceSm,
        marginBottom: theme.spaceSm,
    },
    cwd: {flexGrow: 1, flexShrink: 1, fontSize: theme.fontMd, color: theme.text},
    navBtn: {paddingVertical: theme.spaceXs, paddingHorizontal: theme.spaceXs},
    /** 上翻钮：可上翻主色、到根置灰。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    navUp: (enabled: boolean) => ({color: enabled ? theme.primary : theme.textSecondary}),
    navAction: {color: theme.primary},
    errorText: {color: theme.danger, marginBottom: theme.spaceSm},
    list: {maxHeight: 360},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: theme.spaceSm,
        paddingHorizontal: theme.spaceXs,
        borderRadius: theme.radiusSm,
    },
    checkHit: {paddingVertical: theme.spaceSm, paddingHorizontal: theme.spaceSm},
    rowBody: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: theme.spaceSm,
        paddingRight: theme.spaceSm,
    },
    checkMark: {color: theme.text},
    rowLabel: {color: theme.text, flex: 1},
    rowChevron: {color: theme.textSecondary},
    emptyText: {color: theme.textSecondary},
    foot: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: theme.spaceMd,
        marginTop: theme.spaceMd,
    },
    footBtn: {
        paddingHorizontal: theme.spaceLg,
        paddingVertical: 10,
        borderRadius: theme.radiusSm,
    },
    /** 确认钮：可确认主色实底，否则灰底。
     * nm-style: keep-local — 同上：unistyles 动态函数不能内联出样式表。 */
    footBtnPrimary: (enabled: boolean) => ({backgroundColor: enabled ? theme.primary : theme.border}),
    footBtnText: {color: theme.text},
    footBtnTextOnPrimary: {color: theme.alwaysWhite},
}));
