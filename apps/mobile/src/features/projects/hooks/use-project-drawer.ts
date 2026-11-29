import {useCallback, useEffect, useState} from 'react';
import type {ChatProject} from '@novel-master/core/chat';
import {useBatchSelection} from '@/lib/hooks/use-batch-selection';
import type {ProjectsService} from '../service/projects.service';

export type NamePromptState =
    | {mode: 'create'}
    | {mode: 'rename'; projectId: string; initialName: string};

/** 行尾菜单的动作。 */
export type ProjectMenuAction =
    | 'rename'
    | 'copy'
    | 'set-icon'
    | 'remove-icon'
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
// spec 把侧边栏的状态逻辑定在 features/projects/hooks/use-project-drawer.ts，唯一调用方是 ProjectDrawer。
/** 侧边栏的全部界面状态：批量选择、行尾菜单、命名弹窗、删除确认、复制中、图标路径。 */
export function useProjectDrawer({
    visible,
    projects,
    service,
    onCreateProject,
    onRenameProject,
    onCopyProject,
    onDeleteProjects,
}: ProjectDrawerParams) {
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
    const [iconUris, setIconUris] = useState<Record<string, string>>({});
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

    const loadIconUris = useCallback(async () => {
        const paths = await service.iconUris(projects.map(project => project.id));
        setIconUris(paths);
    }, [service, projects]);

    useEffect(() => {
        if (visible) {
            loadIconUris().catch(() => undefined);
        }
    }, [visible, loadIconUris]);

    const allSelected = projects.length > 0 && projects.every(project => isSelected(project.id));
    const selectAll = () =>
        selectRange(allSelected ? [] : projects.map(project => project.id));

    const submitName = async (rawName: string) => {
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
    };

    const confirmDelete = async () => {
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
    };

    const selectMenuAction = (projectId: string, action: ProjectMenuAction) => {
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
            // service 的登记是锁的真源：正在复制的项目不再发第二次请求。
            if (!service.copyingProjectIds().has(projectId)) {
                setCopyingIds(prev => new Set(prev).add(projectId));
                onCopyProject(projectId)
                    .catch(() => undefined)
                    .finally(() =>
                        setCopyingIds(prev => {
                            const next = new Set(prev);
                            next.delete(projectId);
                            return next;
                        }),
                    );
            }
        } else if (action === 'set-icon' || action === 'remove-icon') {
            // 设置要用户在裁剪界面确认才算改了图标；移除成功即改了。
            const changed = action === 'set-icon' ? service.setIcon(projectId).then(set => set.ok && set.value.status === 'saved') : service.removeIcon(projectId).then(removed => removed.ok);
            changed
                .then(ok => (ok ? loadIconUris() : undefined))
                .catch(() => undefined);
        } else if (action === 'delete') {
            setDeleteIds([projectId]);
        }
    };

    return {
        batch,
        enterBatch,
        toggle,
        isSelected,
        selectedIds,
        allSelected,
        selectAll,
        menuProjectId,
        setMenuProjectId,
        namePrompt,
        openCreate: () => setNamePrompt({mode: 'create'}),
        cancelNamePrompt: () => setNamePrompt(null),
        deleteIds,
        askDelete: setDeleteIds,
        // service 的登记是锁的真源（别的入口发起的复制也要在界面上看得到），本地 state 负责让它触发重渲染。
        copyingIds: new Set([...copyingIds, ...service.copyingProjectIds()]),
        iconUris,
        submitting,
        submitName,
        confirmDelete,
        selectMenuAction,
    };
}
