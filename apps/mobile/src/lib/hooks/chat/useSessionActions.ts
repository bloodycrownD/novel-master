/**
 * 会话操作的全部界面状态机：行尾菜单、重命名弹窗、删除确认（单个与批量共用）、
 * 批量选择，以及新建 / 复制 / 停止 / 点进拦截。service 的失败按错误码分支：
 * `SESSION_BUSY` 用带会话名的守卫提示，其余走通用失败文案。
 */
import {useCallback, useState} from 'react';
import type {ChatSession} from '@novel-master/core/model/chat';
import {Result, type AppError} from '@novel-master/core/common';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {coreT} from '@/lib/infra/i18n/core';
import type {SessionsService} from '@/lib/service/chat/port/sessions.port';

export type UseSessionActionsParams = {
    service: SessionsService;
    projectId: string | undefined;
    sessions: ChatSession[];
    currentSessionId: string | undefined;
    reload: () => Promise<Result<void, AppError>>;
    refreshScope: () => Promise<void>;
    /** 删除的 id 含当前会话时，成功后把子视图复位为 'sessions'。 */
    setChatSubview: (view: 'sessions' | 'conversation') => void;
    showToast: (message: string, options?: ToastOptions) => void;
};

/** 确认框的会话名兜底：未命名 / 查不到的会话给「当前会话」级的中性称呼。 */
function sessionLabel(sessions: ChatSession[], sessionId: string | undefined): string {
    const title = sessions.find(session => session.id === sessionId)?.title?.trim();
    if (title != null && title !== '') {
        return title;
    }
    return coreT({key: 'ui.nav.this_session'});
}

// nm-style: keep-public — 会话操作状态机的 hook 边界（行尾菜单/重命名/删除确认/批量选择一体），单屏消费是形态不是冗余
export function useSessionActions({service, projectId, sessions, currentSessionId, reload, refreshScope, setChatSubview, showToast}: UseSessionActionsParams) {
    const batch = useBatchSelection();
    const [menuSessionId, setMenuSessionId] = useState<string | undefined>();
    const [renamePrompt, setRenamePrompt] = useState<{sessionId: string; initialTitle: string} | undefined>();
    const [deleteIds, setDeleteIds] = useState<readonly string[] | null>(null);

    const createSession = useCallback(async () => {
        if (projectId == null) {
            showToast(coreT({key: 'ui.chat.select_or_create_project'}));
            return;
        }
        const created = await service.create(projectId);
        if (!created.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.create_failed'}), created.error), {kind: 'error'});
            return;
        }
        const reloaded = await reload();
        if (!reloaded.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.op_failed'}), reloaded.error), {kind: 'error'});
        }
    }, [service, projectId, reload, showToast]);

    const openRenamePrompt = useCallback(
        (sessionId: string) => {
            const session = sessions.find(candidate => candidate.id === sessionId);
            setRenamePrompt({sessionId, initialTitle: session?.title ?? ''});
        },
        [sessions],
    );

    const submitRename = useCallback(
        async (title: string) => {
            if (renamePrompt == null) {
                return;
            }
            const renamed = await service.rename(renamePrompt.sessionId, title);
            if (!renamed.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.rename_failed'}), renamed.error), {kind: 'error'});
                return;
            }
            setRenamePrompt(undefined);
            const reloaded = await reload();
            if (!reloaded.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.op_failed'}), reloaded.error), {kind: 'error'});
            }
        },
        [service, renamePrompt, reload, showToast],
    );

    const cancelRename = useCallback(() => setRenamePrompt(undefined), []);

    // 复制只落占位：成功即重拉（占位带「复制中」徽标进列表）；来源忙 / 复制中 /
    // 重复点击的 SESSION_COPYING 与其余失败一并走通用失败文案。
    const copySession = useCallback(
        async (sessionId: string) => {
            if (projectId == null) {
                return;
            }
            const copied = await service.copy(sessionId);
            if (!copied.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.copy_failed'}), copied.error), {kind: 'error'});
                return;
            }
            const reloaded = await reload();
            if (!reloaded.ok) {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.op_failed'}), reloaded.error), {kind: 'error'});
                return;
            }
            showToast(coreT({key: 'ui.chat.copy_session_done', params: {name: copied.value.title ?? copied.value.id}}), {kind: 'success'});
        },
        [service, projectId, reload, showToast],
    );

    const stopSession = useCallback((sessionId: string) => service.stop(sessionId), [service]);

    const requestDelete = useCallback((ids: readonly string[]) => {
        if (ids.length === 0) {
            return;
        }
        setDeleteIds(ids);
    }, []);

    const cancelDelete = useCallback(() => setDeleteIds(null), []);

    const confirmDelete = useCallback(async () => {
        const ids = deleteIds;
        if (ids == null || projectId == null) {
            return;
        }
        setDeleteIds(null);
        const removed = await service.remove(ids, projectId);
        if (!removed.ok) {
            if (removed.error.key === 'SESSION_BUSY') {
                const busyId = typeof removed.error.details?.id === 'string' ? removed.error.details.id : undefined;
                showToast(coreT({key: 'ui.chat.session_busy', params: {name: sessionLabel(sessions, busyId)}}));
            } else {
                showToast(ToastMessage.toast(coreT({key: 'ui.common.delete_failed'}), removed.error), {kind: 'error'});
            }
            return;
        }
        if (currentSessionId != null && ids.includes(currentSessionId)) {
            setChatSubview('sessions');
        }
        await refreshScope();
        const reloaded = await reload();
        // 删除本体已成功，重拉失败只代表列表停留旧数据：不能用「删除失败」文案，
        // 也不可与成功文案连发（ToastHost 单条覆盖，后者顶掉前者）。
        batch.exit();
        if (!reloaded.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.op_failed'}), reloaded.error), {kind: 'error'});
            return;
        }
        showToast(coreT({key: 'ui.chat.delete_session_done'}), {kind: 'success'});
    }, [deleteIds, projectId, service, sessions, currentSessionId, setChatSubview, refreshScope, reload, showToast, batch]);

    let deleteConfirmMessage = '';
    if (deleteIds != null) {
        if (deleteIds.length === 1) {
            deleteConfirmMessage = coreT({key: 'ui.chat.delete_session_confirm', params: {name: sessionLabel(sessions, deleteIds[0])}});
        } else {
            deleteConfirmMessage = coreT({key: 'ui.chat.delete_sessions_confirm', params: {count: String(deleteIds.length)}});
        }
    }

    /** 点进拦截：占位（复制中 / 失败）不可进入，提示后由调用方保持原视图。 */
    const openConversation = useCallback(
        (session: ChatSession): boolean => {
            if (session.copyStatus != null) {
                showToast(coreT({key: 'ui.chat.session_not_ready'}));
                return false;
            }
            return true;
        },
        [showToast],
    );

    return {
        batch,
        menuSessionId,
        setMenuSessionId,
        renamePrompt,
        openRenamePrompt,
        submitRename,
        cancelRename,
        deleteIds,
        deleteConfirmMessage,
        requestDelete,
        cancelDelete,
        confirmDelete,
        createSession,
        copySession,
        stopSession,
        openConversation,
    };
}
