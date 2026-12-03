/**
 * prompt 布局卡内区块的小标题行（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 左侧区名 + 右侧「添加」，persist 与 dynamic 两个区块共用。区域开关在布局分组的开关行上。
 */
import React from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {coreT} from '@/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {useTheme} from '@/ui/theme/ThemeContext';

type Props = {
    label: string;
    onAdd: () => void;
    /** 禁用态（只读详情）：添加按钮禁点并灰显。 */
    disabled?: boolean;
};

export function PromptSectionHead({label, onAdd, disabled = false}: Props) {
    const {tokens} = useTheme();
    return (
        <View style={styles.head}>
            <Text style={[styles.label, {color: tokens.text}]}>{label}</Text>
            <IconButton line="plus" accessibilityLabel={coreT({key: "ui.common.add"})} onPress={onAdd} disabled={disabled} />
        </View>
    );
}

const styles = StyleSheet.create({head: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 40}, label: {fontSize: 12, fontWeight: '700'}});
