/** 表单分组卡片（FormSectionCard）的标题/提示/内容排版。 */
import {StyleSheet} from 'react-native-unistyles';
import {fill} from '@/styles/shared/layout.styles';

export const formSectionCardStyles = StyleSheet.create(theme => ({
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: theme.spaceMd,
        gap: theme.spaceSm,
    },
    flex: {...fill(theme)},
    title: {fontSize: 17, fontWeight: '600', color: theme.text},
    hint: {fontSize: theme.fontMd, lineHeight: theme.lineHeightSm, marginBottom: theme.spaceMd, color: theme.textSecondary},
    body: {gap: 10},
}));
