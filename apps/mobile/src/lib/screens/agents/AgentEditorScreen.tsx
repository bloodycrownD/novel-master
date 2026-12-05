/**
 * Full-screen agent editor (stack route).
 *
 * general 是真实文件（/meta/agents/general.yaml）：与普通智能体同一条
 * registry 拉取/保存链路（内容可编辑，「内容不设防」拍板见 §3.4）；删除由
 * core registry 的不可删门拒绝（仅拒 valid general），列表入口不设 UI 门。
 */
import React, {useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useRoute} from '@react-navigation/native';
import {coreT} from '@/i18n/core';
import type {RouteProp} from '@react-navigation/native';
import {AgentEditorForm} from '@/lib/components/agents/AgentEditorForm';
import {useUnsavedGuard} from '@/lib/hooks/common/useUnsavedGuard';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';

type EditorRoute = RouteProp<RootStackParamList, 'AgentEditor'>;

export function AgentEditorScreen() {
    const {tokens} = useTheme();
    const route = useRoute<EditorRoute>();
    const agentId = route.params?.agentId;
    // 「有未保存的更改」标记由 AgentEditorForm 随 snapshot 同帧渲染（下放展示层）；
    // 这里的 dirty 仅驱动返回确认（useUnsavedGuard）。
    const [dirty, setDirty] = useState(false);

    useUnsavedGuard(dirty);

    if (!agentId) {
        return (
            <View style={[styles.root, {backgroundColor: tokens.background}]}>
                <Text style={{color: tokens.textSecondary, padding: 16}}>
                    {coreT({key: 'ui.agent.agent_id_missing'})}
                </Text>
            </View>
        );
    }

    return (
        <View style={[styles.root, {backgroundColor: tokens.background}]}>
            <AgentEditorForm
                agentId={agentId}
                onDirtyChange={setDirty}
                onSaved={() => setDirty(false)}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
});
