import {useCallback, useEffect, useMemo, useState} from 'react';
import type {ChatProject} from '@novel-master/core/chat';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useToast} from '@/ui/toast/toast-context';
import type {ProjectsService} from '@/lib/service/projects/projects.service';

export type NamePromptState =
    | {mode: 'create'}
    | {mode: 'rename'; projectId: string; initialName: string};

/** 行尾菜单的动作。 */
export type ProjectMenuAction =
    | 'rename'
    | 'copy'
    | 'delete';

export type ProjectDrawerParams = {
    visible: boolean;
    projects: ChatProject[];
    currentProjectId: string | undefined;
    service: ProjectsService;
    onClose: () => void;
    onSelect: (projectId: string) => void | Promise<void>;
    /** 返回 true 表示界面状态已随这次操作改变（弹窗据此关闭）。 */
    onCreateProject: (name: string) => Promise<boolean>;
    onRenameProject: (projectId: string, name: string) => Promise<boolean>;
    onCopyProject: (projectId: string) => Promise<boolean>;
    onDeleteProjects: (ids: string[]) => Promise<boolean>;
};

// nm-style: keep-public — React hook 不能收进对象、也不能内联进组件（rules of hooks）；
// spec 把侧边栏的状态逻辑定在 lib/hooks/projects/use-project-drawer.ts，唯一调用方是 ProjectDrawer。
/** 侧边栏的全部界面状态：批量选择、行尾菜单、命名弹窗、删除确认、复制中、图标选择面板、图标描述。 */
export function useProjectDrawer({
    visible,
    projects,
    service,
    onCreateProject,
    onRenameProject,
    onCopyProject,
    onDeleteProjects,
}: ProjectDrawerParams) {
    const {showToast} = useToast();
    const batch = useBatchSelection();
    const {
        exit: exitBatch,
        enter: enterBatch,
        toggle,
        selectRange,
        isSelected,
        selectedIds,
    } = batch;
    const [menuProjectId, setMenuProjectId] = useState<string | undefined>(
        undefined,
    );
    const [namePrompt, setNamePrompt] = useState<NamePromptState | null>(null);
    const [deleteIds, setDeleteIds] = useState<string[] | null>(null);
    const [copyingIds, setCopyingIds] = useState<ReadonlySet<string>>(
        () => new Set(),
    );
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (visible) {
            return;
        }
        exitBatch();
        setNamePrompt(null);
        setMenuProjectId(undefined);
        setDeleteIds(null);
    }, [visible, exitBatch]);

    const allSelected = projects.length > 0 && projects.every(project => isSelected(project.id));
    const selectAll = useCallback(
        () => selectRange(allSelected ? [] : projects.map(project => project.id)),
        [allSelected, projects, selectRange],
    );

    /** 单项目复制：正在复制的不再发第二次请求（service 的登记是锁的真源）；复制期间登记提示。 */
    const copyOne = useCallback((projectId: string) => {
        if (service.copyingProjectIds().has(projectId)) {
            return Promise.resolve(false);
        }
        setCopyingIds(prev => new Set(prev).add(projectId));
        return onCopyProject(projectId)
            .catch(() => false)
            .finally(() =>
                setCopyingIds(prev => {
                    const next = new Set(prev);
                    next.delete(projectId);
                    return next;
                }),
            );
    }, [service, onCopyProject]);

    const submitName = useCallback(async (rawName: string) => {
        if (namePrompt == null || submitting) {
            return;
        }
        const name = rawName.trim();
        setSubmitting(true);
        const ok = namePrompt.mode === 'create' ? await onCreateProject(name) : await onRenameProject(namePrompt.projectId, name);
        setSubmitting(false);
        if (ok) {
            setNamePrompt(null);
        }
    }, [namePrompt, submitting, onCreateProject, onRenameProject]);

    const confirmDelete = useCallback(async () => {
        if (deleteIds == null || submitting) {
            return;
        }
        setSubmitting(true);
        const ok = await onDeleteProjects(deleteIds);
        setSubmitting(false);
        // 忙碌或失败时留在批量态并保留选中项，用户看得到项目一个都没少。
        if (ok) {
            setDeleteIds(null);
            exitBatch();
        }
    }, [deleteIds, submitting, onDeleteProjects, exitBatch]);

    const selectMenuAction = useCallback((projectId: string, action: ProjectMenuAction) => {
        setMenuProjectId(undefined);
        if (action === 'rename') {
            setNamePrompt({
                mode: 'rename',
                projectId,
                initialName:
                    projects.find(project => project.id === projectId)?.name ??
                    '',
            });
        } else if (action === 'copy') {
            copyOne(projectId);
        } else if (action === 'delete') {
            setDeleteIds([projectId]);
        }
    }, [projects, copyOne]);

    // 批量复制：对勾选项逐条走单项目复制链（登记为锁、复制中提示、行尾菜单同源）；
    // 正在复制的项目跳过（service 的登记是锁的真源），串行执行避免并发互相踩。
    const copySelected = useCallback(() => {
        void (async () => {
            for (const projectId of selectedIds) {
                await copyOne(projectId);
            }
        })().catch(() => undefined);
    }, [selectedIds, copyOne]);

    // service 的登记是锁的真源（别的入口发起的复制也要在界面上看得到），本地 state 负责让它触发重渲染。
    const mergedCopyingIds = useMemo(
        () => new Set([...copyingIds, ...service.copyingProjectIds()]),
        [copyingIds, service],
    );

    // 返回对象整体 memo：内部引用稳定后，ProjectDrawer 的 renderItem useCallback 才能命中。
    return useMemo(() => ({
        batch,
        enterBatch,
        toggle,
        isSelected,
        selectedIds,
        allSelected,
        selectAll,
        copySelected,
        menuProjectId,
        setMenuProjectId,
        namePrompt,
        openCreate: () => setNamePrompt({mode: 'create'}),
        cancelNamePrompt: () => setNamePrompt(null),
        deleteIds,
        askDelete: setDeleteIds,
        copyingIds: mergedCopyingIds,
        submitting,
        submitName,
        confirmDelete,
        selectMenuAction,
    }), [batch, enterBatch, toggle, isSelected, selectedIds, allSelected, selectAll, copySelected, menuProjectId, namePrompt, deleteIds, mergedCopyingIds, submitting, submitName, confirmDelete, selectMenuAction]);
}
