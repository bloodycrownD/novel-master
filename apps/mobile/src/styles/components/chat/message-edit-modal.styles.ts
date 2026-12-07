/**
 * 消息编辑弹窗样式（exp/unistyles 迁入 src/styles）。
 * 遮罩原硬编码 rgba(0,0,0,0.4)，改走居中对话框遮罩 token（亮色 0.32 / 暗色 0.55）。
 */
import {StyleSheet} from 'react-native-unistyles';

export const messageEditModalStyles = StyleSheet.create(theme => ({
    backdrop: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
        // 遮罩沿用原固定值（主题没有同值的 scrim token，换 token 会改变观感）。
        backgroundColor: 'rgba(0,0,0,0.4)',
        paddingHorizontal: 24,
    },
    panel: {
        width: '100%',
        maxWidth: 360,
        borderRadius: 16,
        padding: 20,
        maxHeight: '85%',
        overflow: 'hidden',
        backgroundColor: theme.surface,
    },
    title: {
        fontSize: 18,
        fontWeight: '600',
        marginBottom: 12,
        textAlign: 'center',
        color: theme.text,
    },
    label: {
        fontSize: 13,
        marginBottom: 6,
        color: theme.textSecondary,
    },
    input: {
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: theme.border,
        borderRadius: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        fontSize: 16,
        color: theme.text,
        backgroundColor: theme.background,
    },
    actions: {
        flexDirection: 'row',
        justifyContent: 'flex-end',
        gap: 16,
        marginTop: 16,
    },
    actionsRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 16,
    },
    actionsEnd: {
        flexDirection: 'row',
        gap: 16,
    },
    btn: {
        paddingVertical: 8,
        paddingHorizontal: 4,
    },
    btnDelete: {color: theme.danger},
    btnMuted: {color: theme.textSecondary},
    btnEdit: {color: theme.primary, fontWeight: '600'},
    /** 确认钮：可提交 primary、不可提交灰。
     * nm-style: keep-local — unistyles 动态函数必须注册在 StyleSheet.create 里（主题依赖追踪靠它），内联进渲染会失去主题响应。 */
    btnConfirm: (enabled: boolean) => ({color: enabled ? theme.primary : theme.textTertiary, fontWeight: '600'}),
}));
