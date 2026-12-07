/** 批量复选框样式：与 IconButton 同为 40 的方块，放进列表行尾替换菜单按钮时行高不变。 */
import {StyleSheet} from 'react-native-unistyles';

export const batchCheckboxStyles = StyleSheet.create(theme => ({
    box: {width: 40, height: 40, alignItems: 'center', justifyContent: 'center'},
}));
