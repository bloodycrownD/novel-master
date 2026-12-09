/**
 * prompt 块卡头部的上移/下移/删除操作行（comp-rest/C-3 自 AgentEditorForm 拆出），
 * persist 与 dynamic 两个区块共用。
 */
import React from 'react';
import {View} from 'react-native';
import {coreT} from '@/lib/utils/i18n/core';
import {IconButton} from '@/ui/button/IconButton';
import {promptBlockActionsStyles} from '@/styles/components/agents/agent-editor/prompt-block-actions.styles';

type Props = {
    index: number;
    total: number;
    onMove: (i: number, d: -1 | 1) => void;
    onDelete: (i: number) => void;
    /** 禁用态（只读详情）：上移/下移/删除均禁点并灰显。 */
    disabled?: boolean;
};

export function PromptBlockActions({index, total, onMove, onDelete, disabled = false}: Props) {
    return (
        <View style={promptBlockActionsStyles.actions}>
            {index > 0 ? <IconButton line="arrow-up" accessibilityLabel={coreT({key: "ui.common.move_up"})} onPress={() => onMove(index, -1)} disabled={disabled} /> : null}
            {index < total - 1 ? <IconButton line="arrow-down" accessibilityLabel={coreT({key: "ui.common.move_down"})} onPress={() => onMove(index, 1)} disabled={disabled} /> : null}
            <IconButton line="trash" tone="danger" accessibilityLabel={coreT({key: "ui.common.delete"})} onPress={() => onDelete(index)} disabled={disabled} />
        </View>
    );
}

