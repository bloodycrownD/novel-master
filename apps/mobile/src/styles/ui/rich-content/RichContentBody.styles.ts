/** 回退纯文本正文样式；正文色可被 fallbackTextColor 覆盖（默认主题 text），超限提示次级灰。 */
import {StyleSheet} from 'react-native-unistyles';

export const richContentBodyStyles = StyleSheet.create(theme => ({
    plainText: {fontSize: theme.fontXl, lineHeight: 22, color: theme.text},
    hint: {fontSize: theme.fontSm, marginTop: 6, color: theme.textSecondary},
}));
