/**
 * 文件浏览器的模板同步子 hook：会话工作区的「拉取项目模板 / 推回项目模板」两条
 * 链路（确认弹窗 ConfirmDialog → sessions 服务 → toast → busy 态）。只在编排壳
 * useVfsFileManager 内调用。
 */
import {useCallback, useState} from 'react';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {coreT} from '@/i18n/core';
import {type VfsConfirmRequest, type VfsTransferTask} from '@/lib/hooks/vfs/types';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';

/** {@link useVfsTemplateSync} 的参数：宿主注入的回调随配置对象透传。 */
export type UseVfsTemplateSyncParams = {
    readonly runtime: MobileNovelMasterRuntime;
    /** 会话工作区的拉取入口：sessionId 即复制链的寻址键（spec §3.6 同树前缀复制）。 */
    readonly pullFromParent?: {
        sessionId: string;
        onPulled?: () => void;
    };
    /** 推送到项目工作区：与 pullFromParent 对称，工具栏并排渲染。 */
    readonly pushToParent?: {
        sessionId: string;
        onPushed?: () => void;
    };
    readonly readOnly: boolean;
    readonly showToast: (message: string, options?: ToastOptions) => void;
    /** 传输互斥（useVfsTransfer 持有）：拉取/推送与导入导出共用一把 in-flight 守卫。 */
    readonly begin: (kind: VfsTransferTask) => boolean;
    readonly end: () => void;
    /** 确认请求入队（编排壳持有 confirm 状态）：拉取 / 推送确认走这里弹 ConfirmDialog。 */
    readonly askConfirm: (request: VfsConfirmRequest) => void;
};

/** 模板同步：Controller 的 pull / push 槽位直接消费（null = 不渲染按钮）。 */
export type VfsTemplateSync = {
    readonly pull: {readonly busy: boolean; readonly onPress: () => void} | null;
    readonly push: {readonly busy: boolean; readonly onPress: () => void} | null;
};

// nm-style: keep-public — spec D 节的子 hook 拆分：pullBusy/pushBusy 两个传输忙态各自成状态边界，壳内单点调用是编排壳既定形态；内联回壳会合并 useCallback 依赖图、扩大重挂语义（T-M11）敏感面
export function useVfsTemplateSync(p: UseVfsTemplateSyncParams): VfsTemplateSync {
    const {runtime, pullFromParent, pushToParent, readOnly, showToast, begin, end, askConfirm} = p;
    const [pullBusy, setPullBusy] = useState(false);
    const [pushBusy, setPushBusy] = useState(false);

    /** 模板拉取：确认 → sessions.pullSessionTemplate → toast（回调由宿主注入）。拉取语义是导入，与导入共用横幅。 */
    const runPull = useCallback(async () => {
        if (pullFromParent == null) {
            return;
        }
        if (!begin({kind: 'import'})) {
            return;
        }
        setPullBusy(true);
        try {
            const pulled = await runtime.sessions.pullSessionTemplate(pullFromParent.sessionId);
            if (!pulled.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.sync_failed"}), pulled.error), {kind: 'error'});
                return;
            }
            pullFromParent.onPulled?.();
            showToast(coreT({key: "ui.vfs.sync_done"}), {kind: 'success'});
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.sync_failed"}), error), {kind: 'error'});
        } finally {
            setPullBusy(false);
            end();
        }
    }, [pullFromParent, runtime, showToast, begin, end]);

    const confirmPull = useCallback(() => {
        askConfirm({
            title: coreT({key: "ui.vfs.sync_menu_title"}),
            message: coreT({key: "ui.vfs.pull_confirm"}),
            confirmLabel: coreT({key: "ui.vfs.sync_action"}),
            danger: true,
            onConfirm: () => {
                runPull().catch(() => undefined);
            },
        });
    }, [askConfirm, runPull]);

    /** 模板回推：确认 → sessions.pushSessionTemplate → toast（与 pull 镜像）。推送语义是导出。 */
    const runPush = useCallback(async () => {
        if (pushToParent == null) {
            return;
        }
        if (!begin({kind: 'export'})) {
            return;
        }
        setPushBusy(true);
        try {
            const pushed = await runtime.sessions.pushSessionTemplate(pushToParent.sessionId);
            if (!pushed.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.push_failed"}), pushed.error), {kind: 'error'});
                return;
            }
            pushToParent.onPushed?.();
            showToast(coreT({key: "ui.cloud_sync.push_done"}), {kind: 'success'});
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.push_failed"}), error), {kind: 'error'});
        } finally {
            setPushBusy(false);
            end();
        }
    }, [pushToParent, runtime, showToast, begin, end]);

    const confirmPush = useCallback(() => {
        askConfirm({
            title: coreT({key: "ui.vfs.push_project_title"}),
            message: coreT({key: "ui.vfs.push_confirm_mobile"}),
            confirmLabel: coreT({key: "ui.cloud_sync.push_action"}),
            danger: true,
            onConfirm: () => {
                runPush().catch(() => undefined);
            },
        });
    }, [askConfirm, runPush]);

    return {
        pull: !readOnly && pullFromParent != null ? {busy: pullBusy, onPress: confirmPull} : null,
        push: !readOnly && pushToParent != null ? {busy: pushBusy, onPress: confirmPush} : null,
    };
}
