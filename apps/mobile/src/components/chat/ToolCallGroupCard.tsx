/**
 * Collapsible read-only tool group embedded in assistant bubbles (no menu).
 */
import React from 'react';
import {Text} from 'react-native';
import {CollapsibleCard} from '@/ui/card/CollapsibleCard';
import {coreT} from '@/lib/utils/i18n/core';
import {toolCallGroupCardStyles} from '@/styles/components/chat/tool-call-group-card.styles';
import type {TranscriptSkillRef} from '@/lib/model/chat/ChatTranscriptBridge';
import type {ToolCallView} from '../../lib/logic/chat/message-blocks';
import {ToolCallCard} from './ToolCallCard';

type Props = {
    tools: readonly ToolCallView[];
    embedded?: boolean;
    dimmed?: boolean;
    defaultExpanded?: boolean;
    onOpenFile?: (path: string) => void;
    /** 点击 task 工具卡片时，跳转到对应子会话只读浏览页。 */
    onOpenSubagentSession?: (sessionId: string) => void;
    /** skill 卡片点击跳技能详情。 */
    onOpenSkillDetail?: (ref: TranscriptSkillRef) => void;
    showDividerBelow?: boolean;
};

export function ToolCallGroupCard({
    tools,
    embedded = true,
    dimmed = false,
    defaultExpanded = false,
    onOpenFile,
    onOpenSubagentSession,
    onOpenSkillDetail,
    showDividerBelow = false,
}: Props) {
    if (tools.length === 0) {
        return null;
    }

    return (
        <CollapsibleCard
            defaultExpanded={defaultExpanded}
            title={
                <Text style={toolCallGroupCardStyles.title}>
                    {coreT({key: "ui.transcript.tool_group_title", params: {count: String(tools.length)}})}
                </Text>
            }
            style={[
                embedded ? toolCallGroupCardStyles.embedded : toolCallGroupCardStyles.card,
                {opacity: dimmed ? 0.55 : 1},
            ]}
            contentStyle={toolCallGroupCardStyles.items}
            showDividerBelow={showDividerBelow}
        >
            {tools.map(tool => (
                <ToolCallCard
                    key={tool.toolUseId}
                    tool={tool}
                    groupItem
                    onOpenFile={onOpenFile}
                    onOpenSubagentSession={onOpenSubagentSession}
                    onOpenSkillDetail={onOpenSkillDetail}
                />
            ))}
        </CollapsibleCard>
    );
}

