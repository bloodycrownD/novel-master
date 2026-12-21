/**
 * Agent 选择器：同时服务「我的」tab（workspace 全局）与会话详情页（session 绑定）。
 *
 * 传入 `sessionId` 时走会话级路径——读 `loadSessionPickerRows`，
 * 写 `selectSessionAgent`（不动 workspace 全局指针）；不传时维持原 workspace 行为。
 * 骨架（加载/错误重试/空态/列表）由 PickerListModal 承担。
 */
import React, {useCallback} from 'react';
import {Text} from 'react-native';
import type {Result} from '@novel-master/core/common';
import {AppError} from '@novel-master/core/common';
import type {AgentPickerRow} from '@novel-master/core/model/agent';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {useToast} from '@/ui/toast/toast-context';
import {agentPickerModalStyles} from '@/styles/components/agents/agent-picker-modal.styles';
import {
    PickerListModal,
    type PickerListLoadResult,
} from '@/ui/dialog/PickerListModal';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {Container} from '@/lib/container';

type Props = {
    visible: boolean;
    onClose: () => void;
    onSelected?: (agentId: string) => void;
    /**
   * 传入后会话级分流：读 session 绑定作为当前选中，写 selectSessionAgent。
   * 不传则维持 workspace 全局行为（「我的」tab）。
   */
    sessionId?: string;
};

export function AgentPickerModal({
    visible,
    onClose,
    onSelected,
    sessionId,
}: Props) {
    const {showToast} = useToast();

    const load = useCallback(async (): Promise<
        Result<PickerListLoadResult<AgentPickerRow>, AppError>
    > => {
        // 有 sessionId 走会话级（绑定优先、缺失回退 workspace）；否则读 workspace 全局。
        const service = Container.get('agentsService');
        if (sessionId != null) {
            return service.loadSessionPickerRows(sessionId);
        } else {
            return service.loadPickerRows();
        }
    }, [sessionId]);

    const select = useCallback(
        async (agentId: string) => {
            // 分流：session 绑定只影响单个会话；workspace 入口继续写全局指针。
            // 写入成功才回调并关闭；失败留在弹窗里 toast 提示，方便重试。
            const service = Container.get('agentsService');
            try {
                if (sessionId != null) {
                    await service.selectSessionAgent(sessionId, agentId);
                } else {
                    await service.selectWorkspaceAgent(agentId);
                }
            } catch (cause) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), cause), {kind: 'error'});
                return;
            }
            onSelected?.(agentId);
            onClose();
        },
        [sessionId, onSelected, onClose, showToast],
    );

    return (
        <PickerListModal<AgentPickerRow>
            visible={visible}
            title={coreT({key: "ui.session.agent_picker_title"})}
            load={load}
            keyExtractor={item => item.agentId}
            isSelected={(item, index, selectedId) =>
                Container.get('agentsService').isPickerRowSelected(item.agentId, index, selectedId)
            }
            renderRow={(item, selected) => (
                <>
                    <IconTile line="user" tintByName={item.label} />
                    <Text style={agentPickerModalStyles.rowLabel}>{item.label}</Text>
                    {selected ? <Text style={agentPickerModalStyles.rowSelected}>{coreT({key: "ui.common.current"})}</Text> : null}
                </>
            )}
            onPick={item => select(item.agentId)}
            // 空态文案是组件自己的展示文案，不随 runtime 变，不经服务成员取（会话树的宿主不保证已装配服务）。
            emptyText={coreT({key: "ui.session.agent_picker_empty"})}
            onClose={onClose}
        />
    );
}
