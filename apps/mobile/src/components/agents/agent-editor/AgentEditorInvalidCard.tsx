/**
 * Agent 加载失败 / 配置损坏的恢复卡（comp-rest/C-3 自 AgentEditorForm 拆出）：
 * 返回 / 覆盖默认 / 删除三个动作的语义保持原样。
 */
import React from 'react';
import {Text, View} from 'react-native';
import {agentStoredConfigService} from '@novel-master/core/service/agent';
import {coreT} from '@/lib/infra/i18n/core';
import {Button} from '@/ui/button/Button';
import {SettingsCard} from '@/ui/preference-row/SettingsCard';
import {styles} from '@/styles/components/agents/agent-editor/agent-editor-form.styles';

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
    return (
        <SettingsCard testID="agent-editor-invalid">
            <View style={styles.invalidText}>
                <Text style={styles.invalidTitle}>{title}</Text>
                <Text style={styles.invalidReason}>{reason}</Text>
                {typeof __DEV__ !== 'undefined' && __DEV__ && detail.length > 0 ? <Text style={styles.invalidDetail}>{detail}</Text> : null}
            </View>
            <View style={styles.invalidActions}>
                <Button mode="text" onPress={onBack} disabled={recovering} accessibilityLabel={coreT(agentStoredConfigService.storedConfigLabels.agentBack)}>{coreT(agentStoredConfigService.storedConfigLabels.agentBack)}</Button>
                {onOverwriteDefault != null ? <Button mode="text" onPress={onOverwriteDefault} disabled={recovering} accessibilityLabel={coreT(agentStoredConfigService.storedConfigLabels.agentOverwriteDefault)}>{coreT(agentStoredConfigService.storedConfigLabels.agentOverwriteDefault)}</Button> : null}
                <Button mode="text" tone="danger" onPress={onDelete} disabled={recovering} accessibilityLabel={coreT(agentStoredConfigService.storedConfigLabels.agentDelete)}>{coreT(agentStoredConfigService.storedConfigLabels.agentDelete)}</Button>
            </View>
        </SettingsCard>
    );
}
