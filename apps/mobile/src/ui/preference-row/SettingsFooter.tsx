/**
 * 设置页底部动作栏内容：左侧可选的次要文字按钮 + 占满余宽的主按钮（「完成」「新建」）。
 * 底色、安全区与顶线由 SettingsPage 的 footerWrap 承担，本组件只排按钮。
 */
import React from 'react';
import {StyleSheet, View} from 'react-native';
import {Button} from '@/ui/button/Button';

type Props = {
    /** 主按钮文字（调用方给 i18n 后的文案）。 */
    label: string;
    onPress: () => void;
    /** 左侧次要文字按钮；与 onSecondary 必须同时给，缺一个就不渲染次要按钮。 */
    secondaryLabel?: string;
    onSecondary?: () => void;
    /** 两按钮禁用，主按钮转圈。 */
    loading?: boolean;
    /** 主按钮禁用。 */
    disabled?: boolean;
    /** 主按钮 `${testID}-primary`、次要 `${testID}-secondary`。 */
    testID?: string;
};

export function SettingsFooter({label, onPress, secondaryLabel, onSecondary, loading = false, disabled = false, testID}: Props) {
    return (
        <View style={styles.bar}>
            {secondaryLabel && onSecondary ? (
                <View style={styles.secondary}>
                    <Button mode="text" tone="neutral" onPress={onSecondary} disabled={loading} testID={testID ? `${testID}-secondary` : undefined}>
                        {secondaryLabel}
                    </Button>
                </View>
            ) : null}
            <View style={styles.primary}>
                <Button mode="contained" onPress={onPress} loading={loading} disabled={disabled || loading} testID={testID ? `${testID}-primary` : undefined}>
                    {label}
                </Button>
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    bar: {flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 20},
    secondary: {flexGrow: 0, flexShrink: 0, flexBasis: 96},
    primary: {flex: 1},
});
