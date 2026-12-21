/**
 * Stack screen: agent registry list and create (replaces Agents tab).
 */
import React from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {AgentList} from '@/components/agents/AgentList';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {Container} from '@/lib/container';
import {coreT} from '@/lib/utils/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function AgentsSettingsScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();

    return (
        // 新建默认作用域随 tab 落库：主 tab → primary、子 tab → subagent。
        <AgentList
            onCreate={tab => {
                const mode = tab === 'primary' ? 'primary' : 'subagent';
                void Container.get('agentsService').createBlank({mode}).then(created => {
                    if (!created.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.create_failed"}), created.error), {kind: 'error'});
                        return;
                    }
                    navigation.navigate('AgentEditor', {agentId: created.value.agentId});
                });
            }}
        />
    );
}
