/** nm Button（paper 封装）样式：紧凑高度档；色面是 paper 的 buttonColor/textColor props，不在样式表。 */
import {StyleSheet} from 'react-native-unistyles';

export const buttonStyles = StyleSheet.create(theme => ({
    /** 紧凑高度（36），用于顶栏附属行这类高度受限的位置。 */
    compact: {height: 36},
}));
