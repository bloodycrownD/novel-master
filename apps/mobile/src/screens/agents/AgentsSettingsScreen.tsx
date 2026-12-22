/**
 * Stack screen: agent registry list and create (replaces Agents tab).
 */
import React from 'react';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {AgentList} from '@/components/agents/AgentList';
import type {RootStackParamList} from '@/lib/hooks/common/types';

type Nav = NativeStackNavigationProp<RootStackParamList>;

export function AgentsSettingsScreen() {
    const navigation = useNavigation<Nav>();

    return (
        // 新建只打开前端表单（点保存才 insert）；默认作用域随 tab：主 tab → primary、子 tab → subagent。
        <AgentList
            onCreate={tab => {
                const mode = tab === 'primary' ? 'primary' : 'subagent';
                navigation.navigate('AgentEditor', {mode});
            }}
        />
    );
}
