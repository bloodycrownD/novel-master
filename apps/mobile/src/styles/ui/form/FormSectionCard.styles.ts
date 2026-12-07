/** 表单分组卡片（FormSectionCard）的标题/提示/内容排版。 */
import {StyleSheet} from 'react-native-unistyles';

export const formSectionCardStyles = StyleSheet.create(theme => ({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
        gap: 8,
    },
    flex: {flex: 1},
    title: {fontSize: 17, fontWeight: '600', color: theme.text},
    hint: {fontSize: 13, lineHeight: 18, marginBottom: 12, color: theme.textSecondary},
    body: {gap: 10},
}));
