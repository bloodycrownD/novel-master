/**
 * 文本输入弹窗（AppDialog + 填充式输入框）。visible 为 false 时整个卸载，输入值随之清空。
 *
 * 输入区按内容有两种形态（风格稿 provider-form 屏 2/3）：默认单行；长地址 / JSON / 密钥这类
 * 传 multiline + monospace（多行铺开、等宽字体），paste 在标题旁给「粘贴」，clearable 在行尾
 * 给一键清空，secureToggle 给眼睛图标切换遮挡。
 */
import React, {useState} from 'react';
import {Pressable, StyleSheet, Text, TextInput, View, type KeyboardTypeOptions, type StyleProp, type ViewStyle} from 'react-native';
import Clipboard from '@react-native-clipboard/clipboard';
import {Scheme} from '@/ui/theme/scheme';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {LineIcon} from '@/ui/icons/line-icons';
import {Button as AppButton} from '@/ui/button/Button';
import {AppDialog} from './AppDialog';

type Props = {
    visible: boolean;
    title: string;
    /** 标题下的说明小字（如 API Key 的「留空则不修改」）。 */
    subtitle?: string;
    label?: string;
    placeholder?: string;
    /** 输入框键盘类型，默认 default。 */
    keyboardType?: KeyboardTypeOptions;
    /** 自动大写策略；ID、地址这类字段传 'none'。不传用系统默认。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 是否自动更正；ID、地址这类字段传 false。不传用系统默认。 */
    autoCorrect?: boolean;
    initialValue?: string;
    confirmLabel?: string;
    loading?: boolean;
    /** 密码类字段：输入遮挡（行上不回显明文，只在弹窗里改）。 */
    secureTextEntry?: boolean;
    /** 密码类字段的行尾眼睛图标：默认遮挡，点一下切明文（隐含遮挡输入）。 */
    secureToggle?: boolean;
    /** 多行铺开的输入区（长地址 / JSON），rows 给行数（默认 3）。 */
    multiline?: boolean;
    /** 多行输入区的行数。 */
    rows?: number;
    /** 等宽字体（地址 / JSON / 密钥逐位核对）。 */
    monospace?: boolean;
    /** 标题旁「粘贴」按钮：读剪贴板回填输入区（地址基本都是复制来的）。 */
    paste?: boolean;
    /** 输入区行尾「×」一键清空。 */
    clearable?: boolean;
    /** 打开即聚焦输入框（新建 / 重命名文件这类「弹出来就是为了打字」的场景）。 */
    autoFocus?: boolean;
    /** 额外校验：返回错误文案即拒绝提交。空输入（纯空白）任何场景都不允许提交，不传也会拦。 */
    validate?: (value: string) => string | undefined;
    onSubmit: (value: string) => void;
    onCancel: () => void;
    testID?: string;
};

/** 弹窗输入区形态的可选能力（多行 / 等宽 / 粘贴 / 清空 / 眼睛切换），偏好行经 dialogOptions 整组透传。 */
export type TextInputDialogOptions = Pick<Props, 'subtitle' | 'multiline' | 'rows' | 'monospace' | 'paste' | 'clearable' | 'secureToggle'>;

export function TextInputDialog({visible, ...rest}: Props) {
    // 可见才挂载输入部分：草稿 state 随它卸载清空，上一次的输入不会漏到下一次。
    if (!visible) {
        return null;
    }
    return <TextInputDialogBody {...rest} />;
}

type BodyProps = Omit<Props, 'visible'>;

// nm-style: keep-local — React rules of hooks：useState 不能挂在早退 return 之后；visible=false
// 时整个卸载 Body 以重置草稿 state，内联会把 useState 变成条件调用。
function TextInputDialogBody({title, subtitle, label, placeholder, keyboardType, autoCapitalize, autoCorrect, initialValue = '', confirmLabel = coreT({key: 'ui.common.confirm'}), loading = false, secureTextEntry = false, secureToggle = false, multiline = false, rows = 3, monospace = false, paste = false, clearable = false, autoFocus = false, validate, onSubmit, onCancel, testID}: BodyProps) {
    const {tokens} = useTheme();
    const [value, setValue] = useState(initialValue);
    // 用户动过输入才算「填错了」：刚打开时空着只是不能提交，不描红、不出红字。
    const [touched, setTouched] = useState(false);
    // 空输入的提示：调用方的 validate 对空值有说法就用它的（更具体），否则用通用的「请输入内容」。
    const problem = validate?.(value) ?? (value.trim() ? undefined : coreT({key: 'ui.common.input_required'}));
    const error = touched ? problem : undefined;

    const submit = () => {
        if (problem == null && !loading) {
            onSubmit(value);
        }
    };

    return (
        <AppDialog
            visible
            title={title}
            testID={testID}
            titleExtra={
                paste ? (
                    <Pressable testID={testID == null ? undefined : `${testID}-paste`} role="button" accessibilityLabel={coreT({key: 'ui.common.paste'})} onPress={() => {
                        void Clipboard.getString().then(text => {
                            if (text) {
                                setValue(text);
                                setTouched(true);
                            }
                        });
                    }} hitSlop={8}>
                        <Text style={[styles.paste, {color: tokens.primary}]}>{coreT({key: 'ui.common.paste'})}</Text>
                    </Pressable>
                ) : null
            }
            onDismiss={onCancel}
        >
            {subtitle ? (
                <Text style={[styles.subtitle, {color: tokens.textTertiary}]} testID={testID == null ? undefined : `${testID}-subtitle`}>
                    {subtitle}
                </Text>
            ) : null}
            <DialogField
                testID={testID}
                value={value}
                onChangeText={next => {
                    setValue(next);
                    setTouched(true);
                }}
                error={error}
                placeholder={placeholder}
                label={label}
                keyboardType={keyboardType}
                autoCapitalize={autoCapitalize}
                autoCorrect={autoCorrect}
                secureTextEntry={secureTextEntry}
                secureToggle={secureToggle}
                autoFocus={autoFocus}
                multiline={multiline}
                rows={rows}
                monospace={monospace}
                clearable={clearable}
                onSubmitEditing={submit}
            />
            <View style={styles.actions}>
                <AppButton mode="text" tone="neutral" testID={testID == null ? undefined : `${testID}-cancel`} onPress={onCancel}>
                    {coreT({key: 'ui.common.cancel'})}
                </AppButton>
                <AppButton mode="contained" tone="primary" foreground={tokens.alwaysWhite} testID={testID == null ? undefined : `${testID}-submit`} loading={loading} disabled={problem != null} onPress={submit}>
                    {confirmLabel}
                </AppButton>
            </View>
        </AppDialog>
    );
}

export type DialogFieldProps = {
    value: string;
    onChangeText: (next: string) => void;
    /** 出错文案：非空时输入框描 danger 边、文字变 danger，输入框下方渲染这行红字。 */
    error?: string;
    placeholder?: string;
    /** 输入框的无障碍标签。 */
    label?: string;
    /** 输入框键盘类型，默认 default。 */
    keyboardType?: KeyboardTypeOptions;
    /** 自动大写策略；ID、地址这类字段传 'none'。不传用系统默认。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 是否自动更正；ID、地址这类字段传 false。不传用系统默认。 */
    autoCorrect?: boolean;
    /** 常态遮挡输入（密钥类）。 */
    secureTextEntry?: boolean;
    /** 行尾眼睛图标：默认遮挡，点一下切明文（隐含遮挡输入）。 */
    secureToggle?: boolean;
    /** 挂载即聚焦输入框。 */
    autoFocus?: boolean;
    /** 多行铺开的输入区，rows 给行数（默认 3）。 */
    multiline?: boolean;
    /** 多行输入区的行数。 */
    rows?: number;
    /** 等宽字体（地址 / JSON / 密钥逐位核对）。 */
    monospace?: boolean;
    /** 行尾「×」一键清空。 */
    clearable?: boolean;
    /** 键盘「完成」键的落点（单行弹窗接提交）。 */
    onSubmitEditing?: () => void;
    /** 行内各节点的 testID 前缀：`${testID}-field` / `${testID}-input` / `${testID}-clear` / `${testID}-reveal`。 */
    testID?: string;
    /** 追加到输入框容器上的样式（放在灰底页面里用，例如改成白底）。 */
    style?: StyleProp<ViewStyle>;
};

/**
 * 填充式输入框（TextInputDialog 与 FormInputDialog 共用的输入框体）：
 * 浅底圆角，聚焦时描主色边、底色微带主色；出错描 danger 边、文字变 danger，红字原因在框下方。
 */
export function DialogField({value, onChangeText, error, placeholder, label, keyboardType = 'default', autoCapitalize, autoCorrect, secureTextEntry = false, secureToggle = false, autoFocus = false, multiline = false, rows = 3, monospace = false, clearable = false, onSubmitEditing, testID, style}: DialogFieldProps) {
    const {tokens} = useTheme();
    const [focused, setFocused] = useState(false);
    const [revealed, setRevealed] = useState(false);
    const secure = secureToggle ? !revealed : secureTextEntry;

    let borderColor = 'transparent';
    let fieldBackground = tokens.surfaceVariant;
    if (error != null) {
        borderColor = tokens.danger;
    } else if (focused) {
        borderColor = tokens.primary;
        fieldBackground = Scheme.withAlpha(tokens.primary, 0.06);
    }

    return (
        <>
            <View testID={testID == null ? undefined : `${testID}-field`} style={[styles.field, multiline && styles.fieldMultiline, {borderColor, backgroundColor: fieldBackground, borderRadius: tokens.fieldCornerRadius}, style]}>
                <TextInput
                    value={value}
                    onChangeText={onChangeText}
                    placeholder={placeholder}
                    placeholderTextColor={tokens.textTertiary}
                    accessibilityLabel={label}
                    keyboardType={keyboardType}
                    autoCapitalize={autoCapitalize}
                    autoCorrect={autoCorrect}
                    secureTextEntry={secure}
                    autoFocus={autoFocus}
                    multiline={multiline}
                    numberOfLines={multiline ? rows : undefined}
                    textAlignVertical={multiline ? 'top' : undefined}
                    testID={testID == null ? undefined : `${testID}-input`}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    onSubmitEditing={onSubmitEditing}
                    returnKeyType={multiline ? 'default' : 'done'}
                    selectionColor={tokens.primary}
                    style={[styles.input, multiline && styles.inputMultiline, monospace && styles.mono, {color: error != null ? tokens.danger : tokens.text}]}
                />
                {clearable && value !== '' ? (
                    <Pressable testID={testID == null ? undefined : `${testID}-clear`} role="button" accessibilityLabel={coreT({key: 'ui.common.clear'})} onPress={() => onChangeText('')} style={styles.tail} hitSlop={6}>
                        <LineIcon name="x" size={18} color={tokens.textSecondary} />
                    </Pressable>
                ) : null}
                {secureToggle ? (
                    <Pressable testID={testID == null ? undefined : `${testID}-reveal`} role="button" accessibilityLabel={coreT({key: revealed ? 'ui.common.hide' : 'ui.common.show'})} onPress={() => setRevealed(prev => !prev)} style={styles.tail} hitSlop={6}>
                        <LineIcon name={revealed ? 'eye-off' : 'eye'} size={18} color={tokens.primary} />
                    </Pressable>
                ) : null}
            </View>
            {error ? (
                <Text style={[styles.hint, {color: tokens.danger}]}>{error}</Text>
            ) : null}
        </>
    );
}

const styles = StyleSheet.create({
    // 输入框与行尾按钮（清空 / 显示明文）横向排：行尾按钮贴输入框右侧，不落到输入框下方。
    field: {minHeight: 46, borderWidth: 1.5, flexDirection: 'row', alignItems: 'center'},
    // 多行时行尾按钮贴顶（与第一行文字齐），输入区靠上铺开。
    fieldMultiline: {alignItems: 'flex-start', paddingVertical: 8},
    input: {fontSize: 15, paddingVertical: 0, paddingHorizontal: 14, flex: 1},
    inputMultiline: {paddingVertical: 4, minHeight: 60},
    mono: {fontFamily: 'monospace', fontSize: 13},
    paste: {fontSize: 13, paddingHorizontal: 4},
    subtitle: {fontSize: 12, lineHeight: 18, marginTop: -8, marginBottom: 12},
    tail: {height: 28, minWidth: 28, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4},
    hint: {fontSize: 12, marginTop: 6, marginLeft: 4},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 14},
});
