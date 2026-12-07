import {StyleSheet} from 'react-native-unistyles';
import {screenFill} from '../../shared/layout.styles';

/** Stack 页面屏根样式：不透明主题底（fix-E 防御，见 StackScreenLayout 注释）。 */
export const stackScreenLayoutStyles = StyleSheet.create(theme => ({
    root: {...screenFill(theme)},
}));
