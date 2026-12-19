/**
 * 服务商配置表单的 API Key 弹窗样式：输入框与行尾动作（眼睛切换 / 显示已存密钥）横向排，
 * 底部取消与确定按钮靠右；错误提示沿用输入框下方的红字。
 */
import {StyleSheet} from 'react-native-unistyles';

export const providerConfigFormStyles = StyleSheet.create(theme => ({
    apiKeyDialogRow: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceXs},
    apiKeyField: {flex: 1},
    apiKeyActions: {flexDirection: 'row', alignItems: 'center', gap: theme.spaceXs},
    tailButton: {height: 28, minWidth: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: theme.spaceXs},
    showText: {fontSize: theme.fontMd, color: theme.primary},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: theme.spaceXs, marginTop: 14},
}));
