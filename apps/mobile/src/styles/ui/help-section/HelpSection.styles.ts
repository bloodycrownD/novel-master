/** 帮助弹窗的一段说明排版：小标题（主文字色）+ 正文（次级灰，走共享预设 mutedBody）。 */
import {StyleSheet} from 'react-native-unistyles';
import {mutedBody} from '@/styles/shared/text.styles';

// body 与共享预设 mutedBody 逐项一致 → 工厂体内展开预设函数（函数形态随主题重算，
// 形态约定见 shared/text.styles 头注）。
export const helpSectionStyles = StyleSheet.create(theme => ({
    section: {marginBottom: theme.spaceMd},
    title: {fontSize: theme.fontLg, fontWeight: '600', marginBottom: 2, color: theme.text},
    body: {...mutedBody(theme)},
}));
