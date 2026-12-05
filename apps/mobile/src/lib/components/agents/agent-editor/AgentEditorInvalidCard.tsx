/**
 * Agent 加载失败 / 配置损坏的恢复卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 返回 / 覆盖默认 / 删除三个动作的语义保持原样。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {STORED_CONFIG_LABELS} from '@novel-master/core/stored-config-validity';
import {coreT} from '@/i18n/core';
import {Button} from '@/ui/button/Button';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {useTheme} from '@/ui/theme/ThemeContext';
import {styles} from './agent-editor-form.styles';

type Props = {
    title: string;
    reason: string;
    detail: string;
    recovering: boolean;
    onBack: () => void;
    /** 仅配置损坏时提供（加载失败不显示覆盖入口）。 */
    onOverwriteDefault?: () => void;
    onDelete: () => void;
};

export function AgentEditorInvalidCard({title, reason, detail, recovering, onBack, onOverwriteDefault, onDelete}: Props) {
    const {tokens} = useTheme();
    return (
        <SettingsCard testID="agent-editor-invalid">
            <View style={styles.invalidText}>
                <Text style={[styles.invalidTitle, {color: tokens.text}]}>{title}</Text>
                <Text style={[styles.invalidReason, {color: tokens.textSecondary}]}>{reason}</Text>
                {typeof __DEV__ !== 'undefined' && __DEV__ && detail.length > 0 ? <Text style={[styles.invalidDetail, {color: tokens.textTertiary}]}>{detail}</Text> : null}
            </View>
            <View style={styles.invalidActions}>
                <Button mode="text" onPress={onBack} disabled={recovering} accessibilityLabel={coreT(STORED_CONFIG_LABELS.agentBack)}>{coreT(STORED_CONFIG_LABELS.agentBack)}</Button>
                {onOverwriteDefault != null ? <Button mode="text" onPress={onOverwriteDefault} disabled={recovering} accessibilityLabel={coreT(STORED_CONFIG_LABELS.agentOverwriteDefault)}>{coreT(STORED_CONFIG_LABELS.agentOverwriteDefault)}</Button> : null}
                <Button mode="text" tone="danger" onPress={onDelete} disabled={recovering} accessibilityLabel={coreT(STORED_CONFIG_LABELS.agentDelete)}>{coreT(STORED_CONFIG_LABELS.agentDelete)}</Button>
            </View>
        </SettingsCard>
    );
}
