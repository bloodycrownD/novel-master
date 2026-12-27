/**
 * 模型选择器：同时服务「我的」tab（workspace 全局）与会话详情页（会话当前模型）。
 *
 * 传入 `sessionId` 时走会话级路径——`selectedId` 取会话现在该用的模型（queryBySession：
 * 智能体 pin 优先、会话记录 modelId 兜底）。session 模式不回退 workspace：没有模型时
 * picker 不高亮任何项，避免误导用户以为这个会话已经绑了模型。选中后只写 `modelId`，
 * agentId 保持现状。不传时维持原 workspace 行为。骨架（加载/错误重试/空态/列表）由
 * PickerListModal 承担。
 */
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import React, {useCallback} from 'react';
import {Text, View} from 'react-native';
import type {ModelPickerRow} from '@novel-master/core/service/model';
import {Result, AppError} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {ToastMessage} from '@/lib/errors/toast-message';
import {useToast} from '@/ui/toast/toast-context';
import {modelPickerModalStyles} from '@/styles/components/provider/model-picker-modal.styles';
import {PickerListModal, type PickerListLoadResult} from '@/ui/dialog/PickerListModal';
import {IconTile} from '@/ui/icon-tile/IconTile';
import {coreT} from '@/lib/utils/i18n/core';

type Props = {
    visible: boolean;
    onClose: () => void;
    onSelected?: (savedModelId: string) => void;
    /**
   * 传入后会话级分流：按 queryBySession 解析会话现在该用的模型作为当前选中，写会话 modelId。
   * 不传则维持 workspace 全局行为（「我的」tab）。
   */
    sessionId?: string;
};

export function ModelPickerModal({visible, onClose, onSelected, sessionId}: Props) {
    const {showToast} = useToast();

    const load = useCallback(async (): Promise<Result<PickerListLoadResult<ModelPickerRow>, AppError>> => {
        let selectedId: string | undefined;
        if (sessionId != null) {
            // 会话级：高亮会话现在该用的模型（queryBySession：智能体 pin 优先、会话 modelId 兜底）。
            // 没有模型（没绑智能体 / 两边都没配 / 模型查不到）时不高亮任何项，也不回退 workspace。
            const resolved = await Container.get('modelService').queryBySession(sessionId);
            if (!resolved.ok) {
                const key = resolved.error.key;
                if (key !== 'CHAT_NOT_FOUND' && key !== 'AGENT_NOT_CONFIGURED' && key !== 'AGENT_MODEL_NOT_SET') {
                    return Result.err(resolved.error);
                }
            }
            selectedId = resolved.ok ? resolved.value.id : undefined;
        } else {
            // workspace 全局：用 workspace 当前模型高亮。
            const workspaceModel = await Container.get('state').getCurrentModelId();
            if (!workspaceModel.ok) return Result.err(workspaceModel.error);
            selectedId = workspaceModel.value ?? undefined;
        }
        const listed = await Container.get('modelService').queryValidModels();
        if (!listed.ok) return Result.err(listed.error);
        const rows = [...listed.value];
        // 当前选中的模型已关闭时不在可选列表里，补一行标上「已关闭」，让用户看清自己选着什么。
        if (selectedId != null && !rows.some((row) => row.savedModelId === selectedId)) {
            rows.push({
                savedModelId: selectedId,
                label: await ModelDisplayLabel.label(selectedId),
                subtitle: coreT({key: "ui.provider.disabled_tag"}),
            });
        }
        return Result.ok({rows, selectedId});
    }, [sessionId]);

    const select = useCallback(
        async (savedModelId: string) => {
            // 分流：session 只写自己的 modelId（agentId 保持现状），workspace 写全局。
            // 写入成功才回调并关闭；失败留在弹窗里 toast 提示，方便重试。
            try {
                if (sessionId != null) {
                    const updated = await Container.get('sessionService').updateByParams({id: sessionId, modelId: savedModelId});
                    if (!updated.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), updated.error), {kind: 'error'});
                        return;
                    }
                } else {
                    // workspace 全局 = 设默认：经核心 setDefaultModel（裁决⑦统一），
                    // 「已关闭的模型不允许设为默认」校验两端同款生效（PROVIDER_MODEL_UNAVAILABLE）。
                    const updated = await Container.get('modelService').updateDefaultById(savedModelId);
                    if (!updated.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), updated.error), {kind: 'error'});
                        return;
                    }
                }
            } catch (cause) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.set_failed"}), cause), {kind: 'error'});
                return;
            }
            onSelected?.(savedModelId);
            onClose();
        },
        [sessionId, onSelected, onClose, showToast],
    );

    return (
        <PickerListModal
            visible={visible}
            title={coreT({key: "ui.chat.select_model_title"})}
            load={load}
            keyExtractor={item => item.savedModelId}
            renderRow={(item, selected) => (
                <>
                    <IconTile line="cpu" tintByName={item.label} />
                    <View style={modelPickerModalStyles.rowText}>
                        <Text style={modelPickerModalStyles.rowLabel}>{item.label}</Text>
                        {item.subtitle ? <Text style={modelPickerModalStyles.rowSubtitle}>{item.subtitle}</Text> : null}
                    </View>
                    {selected ? <Text style={modelPickerModalStyles.rowSelected}>{coreT({key: "ui.common.current"})}</Text> : null}
                </>
            )}
            onPick={item => select(item.savedModelId)}
            emptyText={coreT({key: "ui.chat.no_saved_models"})}
            onClose={onClose}
        />
    );
}
