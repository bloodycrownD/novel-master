/** 帮助弹窗的一段说明排版：小标题（主文字色）+ 正文（次级灰）。 */
import {StyleSheet} from 'react-native-unistyles';

export const helpSectionStyles = StyleSheet.create(theme => ({
    section: {marginBottom: 12},
    title: {fontSize: 14, fontWeight: '600', marginBottom: 2, color: theme.text},
    body: {fontSize: 13, lineHeight: 19, color: theme.textSecondary},
}));
