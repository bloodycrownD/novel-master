/**
 * Full-screen agent editor (stack route).
 *
 * 无 agentId 时为新建表单：表单只存在前端状态，点保存才走 insert 落盘；
 * 有 agentId 时为已落盘定义的编辑页。general 是真实文件（/meta/agents/general.yaml）：
 * 与普通智能体同一条 registry 拉取/保存链路（内容可编辑，「内容不设防」拍板见 §3.4）；
 * 删除由 core registry 的不可删门拒绝（仅拒 valid general），列表入口不设 UI 门。
 */
import React, {useState} from 'react';
import {View} from 'react-native';
import {useRoute} from '@react-navigation/native';
import type {RouteProp} from '@react-navigation/native';
import {AgentEditorForm} from '@/components/agents/AgentEditorForm';
import {useUnsavedGuard} from '@/lib/hooks/common/useUnsavedGuard';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {agentEditorStyles as styles} from '@/styles/screens/agents/AgentEditorScreen.styles';

type EditorRoute = RouteProp<RootStackParamList, 'AgentEditor'>;

export function AgentEditorScreen() {
    const route = useRoute<EditorRoute>();
    const agentId = route.params?.agentId;
    const mode = route.params?.mode;
    // 「有未保存的更改」标记由 AgentEditorForm 随 snapshot 同帧渲染（下放展示层）；
    // 这里的 dirty 仅驱动返回确认（useUnsavedGuard）。
    const [dirty, setDirty] = useState(false);

    useUnsavedGuard(dirty);

    return (
        <View style={styles.root}>
            <AgentEditorForm
                agentId={agentId}
                mode={mode}
                onDirtyChange={setDirty}
                onSaved={() => setDirty(false)}
            />
        </View>
    );
}
