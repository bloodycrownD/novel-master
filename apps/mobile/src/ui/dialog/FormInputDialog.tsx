/**
 * 多字段输入弹窗（AppDialog 居中小卡片，风格稿 fetch-models 屏 4/5）：标题 + 若干
 * 「上方 12 号小字标签（可带「可选」灰字）+ 下方填充式输入框」上下排，右下「取消 / 确认」。
 * 输入框与 TextInputDialog 同一款（共用 DialogField）。visible 为 false 时整个卸载，
 * 草稿与校验状态随之清空。
 */
import React, {useState} from 'react';
import {StyleSheet, Text, View, type KeyboardTypeOptions} from 'react-native';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';
import {Button as AppButton} from '@/ui/button/Button';
import {AppDialog} from './AppDialog';
import {DialogField} from './TextInputDialog';

/** 单个字段：标签与输入能力（输入框本体是 TextInputDialog 同款）。 */
export type FormInputField = {
    label: string;
    placeholder?: string;
    /** 选填：留空不拦提交，标签后带「可选」灰字。 */
    optional?: boolean;
    /** 自动大写策略；ID、地址这类字段传 'none'。 */
    autoCapitalize?: 'none' | 'sentences' | 'words' | 'characters';
    /** 是否自动更正；ID、地址这类字段传 false。 */
    autoCorrect?: boolean;
    /** 密码类字段：输入遮挡。 */
    secure?: boolean;
    /** 等宽字体（ID / 地址逐位核对）。 */
    monospace?: boolean;
    /** 输入框键盘类型，默认 default。 */
    keyboardType?: KeyboardTypeOptions;
    /** 允许输入换行（描述这类长文本）：回车换行、键盘不提交。 */
    multiline?: boolean;
};

/** 额外校验的失败位：第几个字段（按下标）+ 原因文案。 */
export type FormInputProblem = {field: number; message: string};

type Props = {
    visible: boolean;
    title: string;
    /** 字段按传入顺序上下排。 */
    fields: ReadonlyArray<FormInputField>;
    /** 各字段的初始值（按下标对齐；缺省空串）——编辑既有值时把当前值带进输入框。 */
    initialValues?: ReadonlyArray<string>;
    /** 额外校验：返回失败位时对应字段描红并在其下方显示原因、确认不执行 onSubmit。 */
    validate?: (values: string[]) => FormInputProblem | undefined;
    /** 确认回调，收到的值已逐字段 trim；关弹窗由调用方在回调里做（与 TextInputDialog 同协议）。 */
    onSubmit: (values: string[]) => void;
    onCancel: () => void;
    /** 确认按钮文案，缺省「确定」。 */
    confirmLabel?: string;
    testID?: string;
};

export function FormInputDialog({visible, ...rest}: Props) {
    // 可见才挂载表单：草稿 state 随它卸载清空，上一次的输入不会漏到下一次。
    if (!visible) {
        return null;
    }
    return <FormInputDialogBody {...rest} />;
}

type BodyProps = Omit<Props, 'visible'>;

// nm-style: keep-local — React rules of hooks：useState 不能挂在早退 return 之后；visible=false
// 时整个卸载 Body 以重置草稿 state，内联会把 useState 变成条件调用。
function FormInputDialogBody({title, fields, initialValues, validate, onSubmit, onCancel, confirmLabel = coreT({key: 'ui.common.confirm'}), testID}: BodyProps) {
    const {tokens} = useTheme();
    const [values, setValues] = useState<string[]>(() => fields.map((_, index) => initialValues?.[index] ?? ''));
    // 用户动过某字段才算它「填错了」：刚打开时空着的必填项只是不能提交，不描红、不出红字。
    const [touched, setTouched] = useState<boolean[]>(() => fields.map(() => false));
    // 每个字段的问题位：必填空值给通用提示，调用方 validate 的失败位覆盖同字段（更具体）。
    const problems = fields.map((field, index) => (!field.optional && values[index].trim() === '' ? coreT({key: 'ui.common.input_required'}) : undefined));
    const custom = validate?.(values);
    if (custom != null) {
        problems[custom.field] = custom.message;
    }
    const canSubmit = problems.every(problem => problem == null);

    const submit = () => {
        if (canSubmit) {
            onSubmit(values.map(value => value.trim()));
        }
    };

    return (
        <AppDialog visible title={title} testID={testID} onDismiss={onCancel}>
            {fields.map((field, index) => (
                <View key={index} style={styles.fieldRow}>
                    <View style={styles.labelRow}>
                        <Text style={[styles.label, {color: tokens.textSecondary}]}>{field.label}</Text>
                        {field.optional ? <Text style={[styles.optional, {color: tokens.textTertiary}]}>{coreT({key: 'ui.common.optional'})}</Text> : null}
                    </View>
                    <DialogField
                        testID={testID == null ? undefined : `${testID}-field-${index}`}
                        value={values[index] ?? ''}
                        onChangeText={text => {
                            setValues(prev => prev.map((value, i) => (i === index ? text : value)));
                            setTouched(prev => prev.map((value, i) => (i === index ? true : value)));
                        }}
                        error={touched[index] ? problems[index] : undefined}
                        placeholder={field.placeholder}
                        label={field.label}
                        keyboardType={field.keyboardType}
                        autoCapitalize={field.autoCapitalize}
                        autoCorrect={field.autoCorrect}
                        secureTextEntry={field.secure ?? false}
                        monospace={field.monospace}
                        onSubmitEditing={submit}
                    />
                </View>
            ))}
            <View style={styles.actions}>
                <AppButton mode="text" tone="neutral" testID={testID == null ? undefined : `${testID}-cancel`} onPress={onCancel}>
                    {coreT({key: 'ui.common.cancel'})}
                </AppButton>
                <AppButton mode="contained" tone="primary" foreground={tokens.alwaysWhite} testID={testID == null ? undefined : `${testID}-submit`} disabled={!canSubmit} onPress={submit}>
                    {confirmLabel}
                </AppButton>
            </View>
        </AppDialog>
    );
}

const styles = StyleSheet.create({
    fieldRow: {marginTop: 14},
    labelRow: {flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 6, paddingHorizontal: 2},
    label: {fontSize: 12},
    optional: {fontSize: 12},
    actions: {flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', gap: 4, marginTop: 14},
});
