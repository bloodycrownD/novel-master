import React, {useState} from 'react';
import {Modal, Pressable, StyleSheet, Text, TextInput, View} from 'react-native';
import {KeyboardAvoidingView} from 'react-native-keyboard-controller';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {coreT} from '@/i18n/core';
import {Button} from '@/ui/button/Button';
import {BackIcon} from '@/ui/icons/TabIcons';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    visible: boolean;
    title: string;
    initialValue: string;
    /** 输入区占位文案，不传不显示。 */
    placeholder?: string;
    /** 输入区自动大写策略 / 是否自动更正；地址这类字段传 'none' / false。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    autoCorrect?: boolean;
    /** 返回键 / 系统返回：不保存，直接关。 */
    onRequestClose: () => void;
    /** 点「完成」：交出当前全文（校验与落盘由调用方做）。 */
    onSubmit: (value: string) => void;
    testID?: string;
};

export function PreferenceTextEditorScreen({visible, ...rest}: Props) {
    // 可见才挂载编辑部分：草稿 state 随它卸载清空，上一次的输入不会漏到下一次。
    if (!visible) {
        return null;
    }
    return <EditorBody {...rest} />;
}

// nm-style: keep-local — React rules of hooks：hooks 不能挂在早退 return 之后；visible=false
// 时整个卸载 EditorBody 以重置草稿 state。
function EditorBody({title, initialValue, placeholder, autoCapitalize, autoCorrect, onRequestClose, onSubmit, testID}: Omit<Props, 'visible'>) {
    const {tokens} = useTheme();
    const insets = useSafeAreaInsets();
    const [value, setValue] = useState(initialValue);

    return (
        <Modal visible transparent={false} animationType="fade" statusBarTranslucent onRequestClose={onRequestClose} testID={testID}>
            {/* 两个平台都走 keyboard-controller 的 KeyboardAvoidingView（padding）：Android 的 RN Modal 对窗口 adjustResize
                不总生效，而底部「完成」是绝对定位的。与窗口 adjustResize 是否叠加成双重上移未经真机验证。 */}
            <KeyboardAvoidingView behavior="padding" style={styles.fill}>
                <View style={[styles.root, {backgroundColor: tokens.background, paddingTop: insets.top, paddingBottom: insets.bottom}]}>
                    <View style={styles.bar}>
                        <View style={styles.side} />
                        <Text numberOfLines={1} style={[styles.title, {color: tokens.text}]}>{title}</Text>
                        <Pressable onPress={onRequestClose} style={styles.backBtn} role="button" accessibilityLabel={coreT({key: 'ui.common.back'})} testID={`${testID}-back`}>
                            <BackIcon color={tokens.text} />
                        </Pressable>
                    </View>
                    <TextInput value={value} onChangeText={setValue} multiline textAlignVertical="top" placeholder={placeholder} autoCapitalize={autoCapitalize} autoCorrect={autoCorrect} placeholderTextColor={tokens.textTertiary} accessibilityLabel={title} testID={`${testID}-input`} style={[styles.area, {backgroundColor: tokens.surface, borderColor: tokens.borderLight, color: tokens.text}]} />
                    <View style={[styles.foot, {backgroundColor: tokens.background}]}>
                        <Button mode="contained" onPress={() => onSubmit(value)} testID={`${testID}-done`}>{coreT({key: 'ui.common.done'})}</Button>
                    </View>
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    root: {flex: 1},
    bar: {height: 56, flexDirection: 'row', alignItems: 'center'},
    side: {width: 40},
    title: {flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '600'},
    backBtn: {width: 40, height: 40, marginRight: 8, borderRadius: 20, alignItems: 'center', justifyContent: 'center'},
    area: {flex: 1, marginTop: 4, marginHorizontal: 12, marginBottom: 100, paddingVertical: 12, paddingHorizontal: 14, borderWidth: 1, borderRadius: 16, fontSize: 15, lineHeight: 22},
    foot: {position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 20},
});
