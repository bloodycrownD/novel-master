/**
 * 居中弹窗卡片（风格稿 input-dialog 方案 1）：独立全屏窗口 + 半透明遮罩 + 居中的圆角卡片，
 * 卡片顶部是标题。确认框、输入框这类「问用户一句话」的弹窗都用它，不用组件库自带的 Dialog。
 * visible 为 false 时整个卸载。
 */
import React, {type ReactNode} from 'react';
import {KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View} from 'react-native';
import {useTheme} from '@/ui/theme/ThemeContext';
import {DialogWindow} from './DialogWindow';

type Props = {
    visible: boolean;
    title: string;
    /** 点遮罩、按返回键的落点（通常与取消同源）。 */
    onDismiss: () => void;
    /** 卡片的 testID。 */
    testID?: string;
    children: ReactNode;
};

export function AppDialog({visible, title, onDismiss, testID, children}: Props) {
    const {tokens} = useTheme();
    if (!visible) {
        return null;
    }
    return (
        <DialogWindow visible={visible} onRequestClose={onDismiss}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : 'height'} style={styles.fill}>
                <Pressable style={[styles.fill, styles.scrim]} onPress={onDismiss} accessibilityRole="button" accessibilityLabel={title}>
                    <View style={[styles.card, {backgroundColor: tokens.surfaceElevated, borderRadius: tokens.dialogCornerRadius}]} testID={testID}>
                        <Text style={[styles.title, {color: tokens.text}]} accessibilityRole="header">
                            {title}
                        </Text>
                        {children}
                    </View>
                </Pressable>
            </KeyboardAvoidingView>
        </DialogWindow>
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    scrim: {backgroundColor: 'rgba(0, 0, 0, 0.32)', alignItems: 'center', justifyContent: 'center', paddingHorizontal: 28},
    card: {
        alignSelf: 'stretch',
        paddingVertical: 22,
        paddingHorizontal: 18,
        ...Platform.select({
            android: {elevation: 12},
            ios: {shadowColor: 'black', shadowOffset: {width: 0, height: 12}, shadowOpacity: 0.2, shadowRadius: 32},
        }),
    },
    title: {fontSize: 17, fontWeight: '600', marginBottom: 14},
});
