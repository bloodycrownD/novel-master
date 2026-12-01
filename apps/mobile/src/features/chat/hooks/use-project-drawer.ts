import {useCallback, useEffect, useMemo, useState} from 'react';
import type {ChatProject} from '@novel-master/core/chat';
import {useBatchSelection} from '@/lib/hooks/use-batch-selection';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {useToast} from '@/lib/toast/toast-context';
import type {ProjectsService} from '@/features/projects/service/projects.service';
import type {ProjectIconChoice} from '@/lib/repository/project-icon.repository';

export type NamePromptState =
    | {mode: 'create'}
    | {mode: 'rename'; projectId: string; initialName: string};

/** 行尾菜单的动作。 */
export type ProjectMenuAction =
    | 'rename'
    | 'copy'
    | 'set-icon'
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
// spec 把侧边栏的状态逻辑定在 features/chat/hooks/use-project-drawer.ts，唯一调用方是 ProjectDrawer。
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
    const [iconChoices, setIconChoices] = useState<Record<string, ProjectIconChoice>>({});
    const [iconPickerProjectId, setIconPickerProjectId] = useState<string | undefined>(
        undefined,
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
        setIconPickerProjectId(undefined);
    }, [visible, exitBatch]);

    const loadIconChoices = useCallback(async () => {
        const choices = await service.iconChoices(projects.map(project => project.id));
        setIconChoices(choices);
    }, [service, projects]);

    useEffect(() => {
        if (visible) {
            loadIconChoices().catch(() => undefined);
        }
    }, [visible, loadIconChoices]);

    const allSelected = projects.length > 0 && projects.every(project => isSelected(project.id));
    const selectAll = useCallback(
        () => selectRange(allSelected ? [] : projects.map(project => project.id)),
        [allSelected, projects, selectRange],
    );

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
        } else if (action === 'set-icon') {
            // 两级弹窗的第一级：先开图标选择面板，落定哪条路径由面板回调决定。
            setIconPickerProjectId(projectId);
        } else if (action === 'delete') {
            setDeleteIds([projectId]);
        }
    }, [projects, service, onCopyProject]);

    // 选 emoji 图标：立即保存并关闭面板，成功后重读图标描述；失败弹提示。
    const chooseEmojiIcon = useCallback((char: string) => {
        const projectId = iconPickerProjectId;
        if (projectId == null) {
            return;
        }
        setIconPickerProjectId(undefined);
        service.setIconEmoji(projectId, char)
            .then(saved => {
                if (!saved.ok) {
                    showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), saved.error));
                    return;
                }
                loadIconChoices();
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), err)));
    }, [iconPickerProjectId, service, loadIconChoices, showToast]);

    // 选自定义图片：关闭面板再走选图 → 裁剪 → 落盘；用户取消不算失败，不重读也不提示。
    const chooseCustomIcon = useCallback(() => {
        const projectId = iconPickerProjectId;
        if (projectId == null) {
            return;
        }
        setIconPickerProjectId(undefined);
        service.setIconImage(projectId)
            .then(saved => {
                if (!saved.ok) {
                    showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), saved.error));
                    return;
                }
                if (saved.value.status === 'saved') {
                    loadIconChoices();
                }
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), err)));
    }, [iconPickerProjectId, service, loadIconChoices, showToast]);

    // 在面板里移除自选图标：图片文件与 emoji 键一起清，回到自动 emoji；失败弹提示。
    const removeIconFromPicker = useCallback(() => {
        const projectId = iconPickerProjectId;
        if (projectId == null) {
            return;
        }
        setIconPickerProjectId(undefined);
        service.removeIcon(projectId)
            .then(removed => {
                if (!removed.ok) {
                    showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), removed.error));
                    return;
                }
                loadIconChoices();
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: 'ui.common.set_failed'}), err)));
    }, [iconPickerProjectId, service, loadIconChoices, showToast]);

    // 图标选择面板的选中态：该项目当前的图标是自选 emoji 时高亮它。
    const pickerChoice = iconPickerProjectId != null ? iconChoices[iconPickerProjectId] : undefined;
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
        menuProjectId,
        setMenuProjectId,
        namePrompt,
        openCreate: () => setNamePrompt({mode: 'create'}),
        cancelNamePrompt: () => setNamePrompt(null),
        deleteIds,
        askDelete: setDeleteIds,
        copyingIds: mergedCopyingIds,
        iconChoices,
        // 图标选择面板的状态：打开中的项目 id 与该项目当前选中的 emoji 字符（不是自选 emoji 则不高亮）。
        iconPickerProjectId,
        iconPickerSelected: pickerChoice?.kind === 'emoji' ? pickerChoice.char : undefined,
        iconPickerHasChoice: pickerChoice != null,
        removeIconFromPicker,
        closeIconPicker: () => setIconPickerProjectId(undefined),
        chooseEmojiIcon,
        chooseCustomIcon,
        submitting,
        submitName,
        confirmDelete,
        selectMenuAction,
    }), [batch, enterBatch, toggle, isSelected, selectedIds, allSelected, selectAll, menuProjectId, namePrompt, deleteIds, mergedCopyingIds, iconChoices, iconPickerProjectId, pickerChoice, removeIconFromPicker, chooseEmojiIcon, chooseCustomIcon, submitting, submitName, confirmDelete, selectMenuAction]);
}
