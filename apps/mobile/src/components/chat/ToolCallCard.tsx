/**
 * Tool invocation card with status from paired tool_result.
 */
import React from 'react';
import {Pressable, Text, View} from 'react-native';
import {coreT} from '@/lib/utils/i18n/core';
import {MessageBlocks, type ToolCallView} from '../../lib/logic/chat/message-blocks';
import {Container} from '@/lib/container';
import {ToolSummary} from '@novel-master/core/model/chat/presentation/tool-summary';
import type {TranscriptSkillRef} from '@/lib/model/chat/ChatTranscriptBridge';
import {toolCallCardStyles} from '@/styles/components/chat/tool-call-card.styles';

type Props = {
    tool: ToolCallView;
    showFullParams?: boolean;
    /** Inline row inside ToolCallGroupCard (no outer list margins). */
    groupItem?: boolean;
    /** When set and tool has a VFS file path, the card is tappable. */
    onOpenFile?: (path: string) => void;
    /** 当 tool 带 subagentSessionId 时，点击跳转子会话只读浏览。 */
    onOpenSubagentSession?: (sessionId: string) => void;
    /** skill 卡片点击跳技能详情（project 域缺 projectId 时由调用方补会话项目）。 */
    onOpenSkillDetail?: (ref: TranscriptSkillRef) => void;
};

/** 状态 → 文案与主题色键（单表驱动，卡片头部与配色同源）。 */
const STATUS_META: Record<ToolCallView['status'], {label: string; tone: 'primary' | 'danger' | 'textSecondary'}> = {
    success: {label: coreT({key: "ui.transcript.tool_status.success"}), tone: 'primary'},
    error: {label: coreT({key: "ui.transcript.tool_status.error"}), tone: 'danger'},
    pending: {label: coreT({key: "ui.transcript.tool_status.pending"}), tone: 'textSecondary'},
    interrupted: {label: coreT({key: "ui.transcript.tool_status.interrupted"}), tone: 'textSecondary'},
};

export function ToolCallCard({tool, showFullParams, groupItem = false, onOpenFile, onOpenSubagentSession, onOpenSkillDetail}: Props) {
    // 工具卡片可打开的逻辑文件路径；不可打开时返回 undefined（解析规则单源在核心，经 chat 服务行）。
    const filePath = Container.get('chat').toolCardPath(tool.name, tool.input);
    const subagentSessionId = tool.subagentSessionId;
    // skill 跳转三元组优先取工具结果上的 tool.skillRef（core ToolResultViews.from 从 skill
    // 成功结果取 domain / name / projectId）；取不到（pending 或旧数据）再回落
    // tool_use 输入侧解析（write/edit 必含，read 缺省域解析不出返回 undefined）。
    // 解析规则单源在核心（SkillToolRefResolver / ToolResultViews.from），经 chat 服务行。
    // projectId 由最终导航方按会话上下文补齐，这里不传。
    const skillRef = onOpenSkillDetail != null ? tool.skillRef ?? Container.get('chat').fromInput(tool.name, tool.input) : undefined;
    // canOpen 对称 vfs 文件路径：任一可跳转目标存在即视为可点。
    const canOpenFile = filePath != null && onOpenFile != null;
    // prettier-ignore
    const canOpenSubagent = subagentSessionId != null && onOpenSubagentSession != null;
    const canOpenSkill = skillRef != null && onOpenSkillDetail != null;
    const canOpen = canOpenFile || canOpenSubagent || canOpenSkill;
    // prettier-ignore
    const detail = showFullParams ? JSON.stringify(tool.input, null, 2) : ToolSummary.callSummary(tool);
    const statusMeta = STATUS_META[tool.status];
    // prettier-ignore
    let openHint: string;
    if (canOpenSubagent) {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.subagent"})}});
    } else if (canOpenSkill) {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.skill"})}});
    } else {
        openHint = coreT({key: "ui.transcript.open_hint", params: {kind: coreT({key: "ui.transcript.open_kind.workspace"})}});
    }

    // aria 标签按优先级说清打开目标：子会话 > 技能 > 文件
    let openAriaLabel: string;
    if (canOpenSubagent) {
        openAriaLabel = coreT({key: "ui.chat.open_subagent_aria", params: {id: subagentSessionId}});
    } else if (canOpenSkill) {
        openAriaLabel = coreT({key: "ui.chat.open_skill_aria", params: {name: skillRef.name}});
    } else {
        openAriaLabel = coreT({key: "ui.chat.open_file_aria", params: {path: filePath}});
    }

    const card = (
        <>
            <View style={toolCallCardStyles.header}>
                <Text style={toolCallCardStyles.name} numberOfLines={1}>
                    {tool.name}
                </Text>
                <Text style={toolCallCardStyles.status(statusMeta.tone)}>{statusMeta.label}</Text>
            </View>
            {detail ? (
                <Text style={toolCallCardStyles.summary} numberOfLines={3}>
                    {detail}
                </Text>
            ) : null}
            {canOpen ? <Text style={toolCallCardStyles.openHint}>{openHint}</Text> : null}
        </>
    );

    if (canOpen) {
        return (
            <Pressable
                accessibilityRole="button"
                // prettier-ignore
                accessibilityLabel={openAriaLabel}
                onPress={() => {
                    if (canOpenSubagent) {
                        onOpenSubagentSession(subagentSessionId);
                    } else if (canOpenSkill) {
                        onOpenSkillDetail(skillRef);
                    } else if (canOpenFile) {
                        onOpenFile(filePath);
                    }
                }}
                style={({pressed}) => [
                    groupItem ? toolCallCardStyles.groupItem : toolCallCardStyles.card,
                    toolCallCardStyles.openCard(pressed),
                ]}
            >
                {card}
            </Pressable>
        );
    }

    return <View style={[groupItem ? toolCallCardStyles.groupItem : toolCallCardStyles.card, toolCallCardStyles.plainCard]}>{card}</View>;
}

