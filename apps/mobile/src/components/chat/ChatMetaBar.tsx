import type { ChatAgentMeta as ChatAgentMetaContract } from '@/lib/model/chat/chat-agent-meta';
/**
 * Agent name + model label under conversation header (prototype chat-meta).
 *
 * agent / model 两段都可点：传入 onPressAgent / onPressModel 即启用 Pressable
 * 反馈（press 时降透明度）。锁定判据与 SessionDetailScreen 对齐——agent 卡
 * 仅在 meta 未加载时锁定，agentId == null（智能体已删）放开为待重选可点击；
 * model 卡在 meta 未加载或 agentId == null 时锁定（智能体没了，pin 的模型无从解析）。
 */
import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';
import {coreT} from '@/lib/utils/i18n/core';
import {chatMetaBarStyles} from '@/styles/components/chat/chat-meta-bar.styles';

type Props = {
    /** 未加载（undefined）按锁定/占位渲染，不出「已删待重选」语义。 */
    meta: ChatAgentMetaContract | undefined;
    onPressAgent?: () => void;
    onPressModel?: () => void;
};

export function ChatMetaBar({meta, onPressAgent, onPressModel}: Props) {
    // 未加载窗口的字段占位：'—' / 空标签；锁定判据仍走 helper（undefined → 锁）。
    const agentName = meta?.agentName ?? '—';
    const modelLabel = meta?.modelLabel ?? '—';
    const tokenLabel = meta?.tokenLabel ?? '';
    const showTokens = tokenLabel.length > 0;
    // 锁定判据统一收口到 chat-agent-meta 的 helper：agent 卡仅 meta 未加载时锁
    // （agentId == null 时放开待重选）；model 卡在 meta 未加载或 agentId == null 时锁定。
    const agentLocked = ChatAgentMeta.isLocked(meta);
    const modelLocked = ChatAgentMeta.isModelLocked(meta);
    return (
        <View style={chatMetaBarStyles.bar}>
            <Pressable
                disabled={!onPressAgent}
                onPress={onPressAgent}
                accessibilityRole="button"
                accessibilityLabel={coreT({key: "ui.session.switch_agent_aria", params: {name: agentName}})}
                accessibilityState={{disabled: agentLocked}}
                style={({pressed}) => [chatMetaBarStyles.agentCol, pressed && chatMetaBarStyles.pressed]}
            >
                <Text style={chatMetaBarStyles.fieldLabel}>
                    Agent
                </Text>
                <Text
                    style={[chatMetaBarStyles.agent, agentLocked && chatMetaBarStyles.agentLocked]}
                    numberOfLines={1}
                >
                    {agentName}
                </Text>
            </Pressable>
            <Pressable
                disabled={!onPressModel}
                onPress={onPressModel}
                accessibilityRole="button"
                accessibilityLabel={coreT({key: "ui.session.switch_model_aria", params: {name: modelLabel}})}
                accessibilityState={{disabled: modelLocked}}
                style={({pressed}) => [chatMetaBarStyles.metaRight, pressed && chatMetaBarStyles.pressed]}
            >
                <Text
                    style={[chatMetaBarStyles.model, modelLocked && chatMetaBarStyles.agentLocked]}
                    numberOfLines={1}
                >
                    {modelLabel}
                </Text>
                {showTokens ? (
                    <Text
                        style={chatMetaBarStyles.tokens}
                        numberOfLines={1}
                    >
                        {tokenLabel}
                    </Text>
                ) : null}
            </Pressable>
        </View>
    );
}

