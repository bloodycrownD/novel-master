/**
 * 技能表单页（风格稿 skill-forms 1A/1B/1D/2A/2B）：新建 / 导入 ZIP / 编辑信息三模式同页。
 *
 * - 「基本信息」卡第一行是「范围」：create/import 用分段按钮（进入按来源页签自动
 *   选好；会话面板入口带 defaultProjectId 预选所属项目、仍可换），选了项目下面跟
 *   一行选项目；edit 是可点值行（显示「全局 / 项目 · 项目名」，点行弹目标范围
 *   选择——选项全局 + 全部项目，选当前范围不动，选新范围走核心层 moveSkill 单
 *   事务搬移，成功 toast「已移动」并就地跟进新范围、失败 toast 核心层错误保持
 *   原值；移动期间范围行与三字段行禁用）。卡内其余行：展示名必填、技能名称可
 *   编辑——展示名变化时自动生成建议值填入，用户手改过就不再覆盖、清空后恢复
 *   跟随；描述长文本盒。导入模式多最上面一张「压缩包」卡（点行重新选 zip，重选
 *   后按新包预填，名称恢复跟随）；创建/导入成功后返回上一页（管理页入口回技能
 *   列表页、会话面板入口回面板，来源页聚焦时自行重载带出新技能）。
 * - edit 三行就地提交：展示名 / 技能名称 / 描述（输入弹窗点确定即落库：
 *   updateSkillInfo 单字段提交，改名走 newName，核心层做目录迁移 + SKILL.md 重写
 *   + 保留名门 + 域内查重）；落库失败只弹「设置失败」toast（usePreferenceCommit
 *   内建，含核心层原因），无行下红字；成功由行组件 toast「已保存」。edit 的定位
 *   一律取当前 state（skillName / editScope），改名与搬移成功后不会写回旧位置。
 *   右上角两动作：跳技能文件页（external 图标，带当前定位）、红色删除（确认后删
 *   除并返回上一页）。底部无胶囊按钮。
 * - create/import 保留底部「创建 / 导入」胶囊；校验失败在输入弹窗内拦（非法名
 *   不进草稿），提交期失败（查重 / 保留名 / 落盘）只 toast 核心层错误、停在表单。
 * - 顶栏：返回 + 标题（新建技能 / 导入技能 / 编辑=技能展示名）；edit 模式另有
 *   动作位两按钮（跳文件页 external / 删除 trash danger），复用 BatchActionCapsule
 *   作 create/import 的底部胶囊。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ChatProject} from '@novel-master/core/model/chat';
import {Path} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {Result} from '@novel-master/core/common';
import {DefaultSkillDocService, type SkillListItem} from '@novel-master/core/service/skills';
import {SkillName, type SkillDomain} from '@novel-master/core/model/skills';
import {BatchActionCapsule, type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';
import {useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {AppConfirm} from '@/lib/app-confirm';
import {IconButton} from '@/ui/button/IconButton';
import {OptionPickerDialog, type OptionPickerItem} from '@/ui/dialog/OptionPickerDialog';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import type {Preference} from '@/lib/logic/preference/preference-value';
import {DefaultSkillDocService} from '@/lib/logic/skills/skill-ui';
import {suggestSkillName} from '@/lib/logic/skills/skill-name-suggest';
import {skillImportSlot} from '@/lib/hooks/skills/skill-import-callback';
import type {SkillImportPayload} from '@/lib/model/skills/skill-import';
import {useSkillZipPick} from '@/lib/hooks/skills/use-skill-zip-pick';
import {FormatError} from '@/lib/errors/format-error';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/infra/i18n/core';
import {skillFormStyles as styles} from '@/styles/screens/skills/SkillFormScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type FormRoute = RouteProp<RootStackParamList, 'SkillForm'>;

/** 范围分段选项：全局 / 项目（复用域徽标的两个词）。 */
const SCOPE_OPTIONS: ReadonlyArray<{value: 'global' | 'project'; label: string}> = [
    {value: 'global', label: coreT({key: 'ui.skills.domain_tag_global'})},
    {value: 'project', label: coreT({key: 'ui.skills.domain_tag_project'})},
];

/** 装载项目清单（create/import 选所属项目；预选失效时默认第一个项目），已取消则不落 state。 */
async function loadProjectOptions(isCancelled: () => boolean, mode: 'create' | 'import' | 'edit', setProjects: React.Dispatch<React.SetStateAction<ChatProject[]>>, setProjectId: (update: (prev: string) => string) => void): Promise<void> {
    try {
        const list = await Services.get().skills.projects.list();
        if (isCancelled()) {
            return;
        }
        setProjects(list);
        if (mode !== 'edit') {
            setProjectId(prev => (prev !== '' && list.some(project => project.id === prev) ? prev : list[0]?.id ?? ''));
        }
    } catch {
        if (!isCancelled()) {
            setProjects([]);
        }
    }
}

/** edit 模式读目标技能当前条目并回填表单；找不到（被并行删除等）toast 后退回，失败 toast 后退回。 */
async function loadEditingSkillItem(editName: string, editDomain: 'global' | 'project' | undefined, editProjectId: string | undefined, isCancelled: () => boolean, ui: {setLoading: (loading: boolean) => void; setItem: (item: SkillListItem | null) => void; setDisplayName: (name: string) => void; setDescription: (description: string) => void}, showToast: ToastContextValue['showToast'], navigation: Nav): Promise<void> {
    ui.setLoading(true);
    try {
        const list = await Services.get().skills.service().listSkills(editDomain === 'global' ? 'global' : {projectId: editProjectId!});
        // nm-throw: keep — 本项目约定：UI 回调解包边界，失败位转 throw 交紧邻 catch toast（React 回调，调用方改不动）
        if (list.kind === 'failed') throw list.error;
        if (isCancelled() || list.kind !== 'completed') {
            return;
        }
        const found = list.value.find(entry => entry.name === editName) ?? null;
        ui.setItem(found);
        if (found != null) {
            ui.setDisplayName(found.displayName ?? '');
            ui.setDescription(found.description ?? '');
        } else {
            showToast(coreT({key: 'ui.skills.missing_toast'}));
            navigation.goBack();
        }
    } catch (cause) {
        showToast(ToastMessage.toast(coreT({key: 'ui.skills.load_failed'}), cause), {kind: 'error'});
        navigation.goBack();
    } finally {
        if (!isCancelled()) {
            ui.setLoading(false);
        }
    }
}

export function SkillFormScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<FormRoute>();
    const {mode, fromTab, defaultProjectId, domain: editDomain, name: editName, projectId: editProjectId} = route.params;
    const insets = useSafeAreaInsets();
    // 底部胶囊悬浮在内容之上：滚动区末尾留出它占的高度，最后一组才不被盖住。
    // edit 模式无胶囊（改动就地即时提交），占位归零、内容不被胶囊占位。
    const capsuleInset = useBatchModeBottomInset(mode !== 'edit');

    const [projects, setProjects] = useState<ChatProject[]>([]);
    const [scope, setScope] = useState<'global' | 'project'>(fromTab ?? 'global');
    const [projectId, setProjectId] = useState(defaultProjectId ?? '');
    const [creating, setCreating] = useState(false);
    // edit 的「当前范围」state：初值从路由参数拷入；moveSkill 成功后 setState 跟进——
    // editTarget（改名 / 改描述 / 删除的写入目标）、范围值行、右上角跳文件页全部以它
    // 为准，搬移成功后不会写回旧位置。
    const [editScope, setEditScope] = useState<{domain: SkillDomain; projectId?: string}>(() => (mode === 'edit' ? {domain: editDomain as SkillDomain, ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {})} : {domain: 'global'}));
    // 范围搬移进行中：范围行与三字段行禁用（防重复点击，照 creating 的口径）。
    const [moving, setMoving] = useState(false);
    const [scopePickerOpen, setScopePickerOpen] = useState(false);
    // 导入载荷：入口选完 zip 写进模块槽，挂载读走（读后即清）；槽空（深链等）退回来源页。
    // 展示名与描述按包预填（可改）。
    const [imported, setImported] = useState<SkillImportPayload | null>(() => (mode === 'import' ? skillImportSlot.take() : null));
    const [displayName, setDisplayName] = useState(() => (mode === 'import' ? imported?.preview.name ?? '' : ''));
    const [description, setDescription] = useState(() => (mode === 'import' ? imported?.preview.description ?? '' : ''));
    // edit 模式：目标技能当前条目（displayName / description 的基线）。
    const [item, setItem] = useState<SkillListItem | null>(null);
    const [loading, setLoading] = useState(mode === 'edit');
    const {picking, pick} = useSkillZipPick();

    // 项目清单：create/import 选所属项目用；edit 的「所属项目」只读行显示项目名。
    // 无预选（或预选已不存在）时默认第一个项目（预选 = 会话面板带来的 defaultProjectId，
    // 在清单回来前不预判，避免把没加载完的预选洗掉）；edit 模式不做默认选择。
    useEffect(() => {
        let cancelled = false;
        void loadProjectOptions(() => cancelled, mode, setProjects, setProjectId);
        return () => {
            cancelled = true;
        };
    }, [mode]);

    // edit：读目标技能当前条目；找不到（被并行删除等）toast 后退回。
    useEffect(() => {
        if (mode !== 'edit' || editName == null) {
            return;
        }
        let cancelled = false;
        void loadEditingSkillItem(editName, editDomain, editProjectId, () => cancelled, {setLoading, setItem, setDisplayName, setDescription}, showToast, navigation);
        return () => {
            cancelled = true;
        };
    }, [mode, editDomain, editName, editProjectId, navigation, showToast]);

    // 导入模式槽空退回（正常入口必先选 zip）。
    useEffect(() => {
        if (mode === 'import' && imported == null) {
            navigation.goBack();
        }
    }, [mode, imported, navigation]);

    // 技能名称（目录名）：可编辑。新建/导入随展示名自动生成**建议值**填入（用户
    // 手改过就不再被展示名变化覆盖，清空后恢复跟随）；编辑模式初值 = 原目录名，
    // 改名走 updateSkillInfo 的 newName（核心层迁移目录并重写 SKILL.md）。
    const [skillName, setSkillName] = useState(() => (mode === 'edit' ? editName ?? '' : ''));
    const [nameTouched, setNameTouched] = useState(false);
    useEffect(() => {
        if (mode !== 'edit' && !nameTouched) {
            setSkillName(suggestSkillName(displayName));
        }
    }, [mode, nameTouched, displayName]);

    const displayNameFilled = displayName.trim().length > 0;
    // 非法名 / 空名只管胶囊按钮置灰（create/import），不产生任何红字；名称的唯一
    // 前端校验面是输入弹窗内的 validate（edit 空串也拦：名称必填，无「留空待填」语义）。
    const nameInvalid = skillName !== '' && SkillName.validate(skillName) != null;
    const nameMissing = skillName === '';
    const projectMissing = mode !== 'edit' && scope === 'project' && projectId === '';
    const descriptionMissing = mode !== 'edit' && description.length === 0;
    const importMissing = mode === 'import' && imported == null;
    // 展示名必填 + 名称已填且合法 + 项目域选了项目 + 描述必填 + 导入已带包（create/import 的胶囊门）。
    const canSubmit = !creating && !picking && displayNameFilled && !nameMissing && !nameInvalid && !projectMissing && !descriptionMissing && !importMissing;
    // edit 三行的 preference 在「loading 已置 false 但 item 仍 null」的防御帧（effect 中断 /
    // goBack 在途等）传 undefined 让行禁用，不拿空串初值当有效值渲染；正常加载中整页走早退分支。
    // 移动期间（moving）同样传 undefined：三字段禁用，搬移完成后恢复。
    const editLoaded = mode !== 'edit' || item != null;
    const editRowsEnabled = editLoaded && !moving;

    /** 换 zip：重选后按新包预填展示名与描述（与入口预填同一口径）。 */
    const reimport = useCallback(async () => {
        const result = await pick();
        if (result.kind === 'cancelled') {
            return;
        }
        if (result.kind === 'failed') {
            showToast(result.message, {kind: 'error'});
            return;
        }
        setImported(result.payload);
        setDisplayName(result.payload.preview.name ?? '');
        setDescription(result.payload.preview.description ?? '');
        // 名称恢复随新包展示名建议（用户对旧包的手改不延续）。
        setNameTouched(false);
    }, [pick, showToast]);

    // writeSkillFile 的失败沿 Result.err resolve（核心层不 throw），必须解包：失败 toast
    // 核心层错误并中止（不 toast created、不返回上一页），否则失败会静默假成功。
    const writeSkillDoc = useCallback(async (p: {domain: SkillDomain; name: string; projectId?: string; content: string}): Promise<boolean> => {
        const w = await Services.get().skills.service().writeSkillFile(p);
        if (!w.ok) {
            showToast(ToastMessage.toast(FormatError.format(w.error)), {kind: 'error'}); // 核心层错误原文进提示
            return false;
        }
        return true;
    }, [showToast]);

    /** 新建 / 导入：查重 → 导入先过保留名门（CR D-1）→ 落盘 → 成功返回上一页。 */
    const submitCreate = useCallback(async () => {
        setCreating(true);
        try {
            const domainArg: SkillDomain = scope;
            const projectArg = scope === 'project' ? projectId : undefined;
            // 域内查重：同名技能已存在时拒绝（整包覆盖语义只在复制链路，新建不覆盖）
            const existing = await Services.get().skills.service().listSkills(scope === 'global' ? 'global' : {projectId});
            if (existing.kind === 'failed') {
                showToast(ToastMessage.toast(FormatError.format(existing.error)), {kind: 'error'});
                return;
            }
            // listSkills 未注入 hooks：中断分支不可达；真出现时按「本次不创建」收尾。
            if (existing.kind !== 'completed') {
                return;
            }
            if (existing.value.some(entry => entry.name === skillName)) {
                showToast(coreT({key: 'ui.skills.domain_name_conflict', params: {name: skillName}}), {kind: 'error'});
                return;
            }
            if (imported != null) {
                // ZIP 是第二条新建通道（不经 writeSkillFile 的 D2② 门）：落盘前先过
                // 保留名校验，拒绝时不落盘。目录的树内绝对路径按业务编号经核心层
                // VfsRoots 取技能根再 join 名字（单源，不自拼）。
                const reserved = await Services.get().skills.service().assertSkillNameNotReservedForCreate(domainArg, skillName, projectArg);
                if (!reserved.ok) {
                    showToast(ToastMessage.toast(FormatError.format(reserved.error)), {kind: 'error'});
                    return;
                }
                const skillDir = Path.join(VfsRoots.skillRoot(domainArg, projectArg), skillName);
                if (!skillDir.ok) {
                    showToast(ToastMessage.toast(FormatError.format(skillDir.error)), {kind: 'error'});
                    return;
                }
                const zipImport = await Services.get().skills.vfsIo.import({format: 'zip', targetDir: skillDir.value, bytes: imported.bytes, fileName: '', overwriteConfirmed: true});
                if (!zipImport.ok) {
                    showToast(ToastMessage.toast(FormatError.format(zipImport.error)), {kind: 'error'});
                    return;
                }
                // 表单值与 zip 元数据不一致时重写 SKILL.md front matter（保留正文）；
                // 展示名相对预填基线有变才写 displayName 字段。
                const displayNameChanged = displayName !== (imported.preview.name ?? '');
                if (imported.preview.name !== skillName || imported.preview.description !== description || displayNameChanged) {
                    const doc = DefaultSkillDocService.readFrontMatterValues(imported.preview.skillMd!, {
                        ...(imported.preview.name !== skillName ? {name: skillName} : {}),
                        ...(imported.preview.description !== description ? {description} : {}),
                        ...(displayNameChanged ? {displayName} : {}),
                    });
                    if (!(await writeSkillDoc({domain: domainArg, name: skillName, projectId: projectArg, content: doc}))) {
                        return;
                    }
                }
            } else {
                // 手进创建：仅含 SKILL.md 的新目录；展示名与目录名不同才补 displayName 字段。
                let doc = DefaultSkillDocService.buildNewDoc(skillName, description, 'mobile');
                if (displayName !== skillName) {
                    doc = DefaultSkillDocService.readFrontMatterValues(doc, {displayName});
                }
                if (!(await writeSkillDoc({domain: domainArg, name: skillName, projectId: projectArg, content: doc}))) {
                    return;
                }
            }
            showToast(coreT({key: 'ui.common.created'}), {kind: 'success'});
            // 新建/导入成功返回上一页：管理页入口回技能列表页（聚焦 reload 带出新行），
            // 会话面板入口回面板（focusSilent 静默刷新带出新技能）；都只退一步，不跳栈。
            navigation.goBack();
        } catch (err) {
            showToast(ToastMessage.toast(FormatError.format(err)), {kind: 'error'});
        } finally {
            setCreating(false);
        }
    }, [scope, projectId, skillName, imported, displayName, description, navigation, showToast, writeSkillDoc]);

    // edit 三行的定位：location.name 取当前名 skillName（改名成功即跟进，不会拿过期旧名
    // 定位）；domain / projectId 取 editScope（搬移成功即跟进，不会写回旧位置）。
    const editTarget = useMemo(() => ({domain: editScope.domain, name: skillName, ...(editScope.domain === 'project' && editScope.projectId != null ? {projectId: editScope.projectId} : {})}), [editScope, skillName]);

    // edit 三行就地提交回调：无等值短路——行组件已拦「与当前显示值相同」的提交，这里再
    // 短路会把「改回原值」静默吞掉（不写库却弹已保存、界面停在乐观值）；成功必须 setState
    // （usePreferenceCommit 靠父级 value 追上清乐观值）；失败返回 err 由行内建「设置失败」
    // toast 承担（含核心层原因），无行下红字。
    const commitSkillName = useCallback(async (next: string): Promise<Result<void, Error>> => {
        const r = await Services.get().skills.service().updateSkillInfo(editTarget, {newName: next});
        if (!r.ok) return Result.err(r.error);
        setSkillName(next); // 当前名跟进：跳文件页 / 顶栏标题都以它为准
        return Result.ok(undefined);
    }, [editTarget]);

    const commitDisplayName = useCallback(async (next: string): Promise<Result<void, Error>> => {
        const r = await Services.get().skills.service().updateSkillInfo(editTarget, {displayName: next});
        if (!r.ok) return Result.err(r.error);
        setDisplayName(next);
        return Result.ok(undefined);
    }, [editTarget]);

    const commitDescription = useCallback(async (next: string): Promise<Result<void, Error>> => {
        const r = await Services.get().skills.service().updateSkillInfo(editTarget, {description: next});
        if (!r.ok) return Result.err(r.error);
        setDescription(next);
        return Result.ok(undefined);
    }, [editTarget]);

    // 换范围（edit）：选中的就是当前范围 → 关弹窗后什么都不做；选了新范围 → 核心层
    // moveSkill 单事务搬移（源目录迁移 + 注册表行迁移）。成功 setState 跟进（定位 /
    // 值行 / 跳文件页 / 删除确认全跟着 editScope 走）并 toast「已移动」；失败 toast
    // 核心层错误文案（目标范围已有同名技能等）、范围保持原值。
    const moveScope = useCallback(async (picked: string): Promise<void> => {
        const to = picked === 'global' ? {domain: 'global' as SkillDomain} : {domain: 'project' as SkillDomain, projectId: picked};
        if (to.domain === editScope.domain && (to.domain === 'global' || to.projectId === editScope.projectId)) {
            return;
        }
        setMoving(true);
        try {
            const from = {domain: editScope.domain, name: skillName, ...(editScope.domain === 'project' && editScope.projectId != null ? {projectId: editScope.projectId} : {})};
            const r = await Services.get().skills.service().moveSkill(from, to);
            if (!r.ok) {
                showToast(ToastMessage.toast(FormatError.format(r.error)), {kind: 'error'}); // 核心层错误原文进提示
                return;
            }
            setEditScope({domain: to.domain, ...(to.projectId != null ? {projectId: to.projectId} : {})});
            showToast(coreT({key: 'ui.skills.moved_done'}), {kind: 'success'});
        } finally {
            setMoving(false);
        }
    }, [editScope, skillName, showToast]);

    /** 删除当前技能：确认后删库并退回上一页（来源页聚焦时自行重载列表）；失败留在本页并提示。 */
    const handleDelete = useCallback(async () => {
        const picked = await AppConfirm.confirm({
            title: coreT({key: 'ui.skills.delete_title'}),
            message: `${coreT({key: editTarget.domain === 'global' ? 'ui.skills.scope_hint_global' : 'ui.skills.scope_hint_project'})}${coreT({key: 'ui.skills.delete_confirm_frame', params: {names: `「${skillName}」`}})}`,
            cancel: {label: coreT({key: 'ui.common.cancel'})},
            confirm: {label: coreT({key: 'ui.common.delete'}), danger: true},
        });
        if (picked !== 'confirm') {
            return;
        }
        const r = await Services.get().skills.service().deleteSkill(editTarget);
        if (!r.ok) {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.delete_failed'}), r.error), {kind: 'error'});
            return;
        }
        showToast(coreT({key: 'ui.common.deleted'}), {kind: 'success'});
        navigation.goBack();
    }, [editTarget, skillName, navigation, showToast]);

    // 顶栏：返回箭头 + 标题（新建技能 / 导入技能 / 编辑=技能展示名，回落当前名 skillName，
    // 改名后标题跟随）；edit 模式动作位两按钮——跳技能文件页（external）+ 删除（trash
    // danger），读到目标后才有（照模型采样页口径）。
    let title: string;
    if (mode === 'create') {
        title = coreT({key: 'ui.skills.new_title'});
    } else if (mode === 'import') {
        title = coreT({key: 'ui.skills.import_title'});
    } else {
        title = displayName !== '' ? displayName : skillName;
    }
    const setStackOverride = useStackOverrideSetter();
    const syncHeader = useCallback(() => {
        const actions = mode === 'edit' && editLoaded ? (
            // 两按钮必须自己包 row View（AppHeader 的 actionSlot 无 flexDirection）。
            <View style={styles.headerActions}>
                <IconButton
                    line="external"
                    tone="primary"
                    accessibilityLabel={coreT({key: 'ui.skills.open_files'})}
                    testID="skill-form-open-files"
                    onPress={() => navigation.navigate('SkillDetail', {domain: editTarget.domain, name: skillName, ...(editTarget.domain === 'project' && editTarget.projectId != null ? {projectId: editTarget.projectId} : {})})}
                />
                <IconButton line="trash" tone="danger" accessibilityLabel={coreT({key: 'ui.common.delete'})} testID="skill-form-delete" onPress={() => void handleDelete()} />
            </View>
        ) : undefined;
        setStackOverride({title, action: actions});
        return () => setStackOverride(undefined);
    }, [setStackOverride, title, mode, editLoaded, editTarget, skillName, navigation, handleDelete]);
    useFocusEffect(syncHeader);

    // 底部胶囊一颗主按钮（新建 / 导入；编辑模式无胶囊——改动就地即时提交），图标在上文字在下。
    const submitPress = () => {
        if (!canSubmit) {
            return;
        }
        void submitCreate();
    };
    const submitAction: BatchCapsuleAction = mode === 'import'
        ? {key: 'import', label: coreT({key: 'ui.common.import'}), line: 'import', onPress: submitPress, disabled: !canSubmit}
        : {key: 'create', label: coreT({key: 'ui.common.create'}), line: 'plus', onPress: submitPress, disabled: !canSubmit};

    // 三行的 preference 按 mode 分流（不用嵌套三元，nm-style chained-ternary 门）：
    // edit——点行弹输入框确定即落库（editLoaded 防御帧传 undefined 让行禁用）；
    // create/import——草稿回写（名称行带跟随状态机）。
    let displayNamePreference: Preference<string> | undefined;
    if (mode === 'edit') {
        displayNamePreference = editRowsEnabled ? {mode: 'commit', value: displayName, onCommit: commitDisplayName} : undefined;
    } else {
        displayNamePreference = {mode: 'draft', value: displayName, onChange: setDisplayName};
    }
    let skillNamePreference: Preference<string> | undefined;
    if (mode === 'edit') {
        skillNamePreference = editRowsEnabled ? {mode: 'commit', value: skillName, onCommit: commitSkillName} : undefined;
    } else {
        skillNamePreference = {mode: 'draft', value: skillName, onChange: next => { setSkillName(next); setNameTouched(next !== ''); }};
    }
    let descriptionPreference: Preference<string> | undefined;
    if (mode === 'edit') {
        descriptionPreference = editRowsEnabled ? {mode: 'commit', value: description, onCommit: commitDescription} : undefined;
    } else {
        descriptionPreference = {mode: 'draft', value: description, onChange: setDescription};
    }

    const projectItems = useMemo<PreferencePickerItem<string>[]>(() => projects.map(project => ({value: project.id, label: project.name})), [projects]);
    // edit 换范围的选项：全局 + 全部项目（value 用 'global' / 项目 id）。弹层走共用
    // OptionPickerDialog，按选项数量自动分流（少居中弹窗、多底部搜索列表），与
    // 「选择所属项目」同一套，不另写弹窗。
    const scopeMoveItems = useMemo<OptionPickerItem<string>[]>(() => [{value: 'global', label: coreT({key: 'ui.skills.domain_tag_global'})}, ...projects.map(project => ({value: project.id, label: project.name}))], [projects]);
    const scopeProjectId = mode === 'edit' ? editScope.projectId : projectId;
    const selectedProjectName = projects.find(project => project.id === scopeProjectId)?.name;
    // edit 范围值行文案：全局 / 项目 · 项目名（项目清单里找不到时只显「项目」）。
    let editScopeValue = coreT({key: 'ui.skills.domain_tag_global'});
    if (mode === 'edit' && editScope.domain === 'project') {
        editScopeValue = selectedProjectName != null ? `${coreT({key: 'ui.skills.domain_tag_project'})} · ${selectedProjectName}` : coreT({key: 'ui.skills.domain_tag_project'});
    }

    if (mode === 'edit' && loading && item == null) {
        return (
            <View style={styles.fill}>
                <ListStateView kind="loading" testID="skill-form-state" />
            </View>
        );
    }

    return (
        <>
            <SettingsPage testID="skill-form" bottomInset={capsuleInset}>
                {mode === 'import' && imported != null ? (
                    <PreferenceGroup testID="skill-form-zip-card">
                        <PreferenceGroupHeader title={coreT({key: 'ui.skills.zip_section'})} testID="skill-form-zip-header" />
                        <PreferenceRow
                            testID="skill-form-zip"
                            accessibilityLabel={coreT({key: 'ui.common.file'})}
                            title={coreT({key: 'ui.common.file'})}
                            value={imported.fileName}
                            trailingIcon="chevron"
                            onPress={picking ? undefined : () => void reimport()}
                        />
                    </PreferenceGroup>
                ) : null}
                <PreferenceGroup testID="skill-form-basic">
                    <PreferenceGroupHeader title={coreT({key: 'ui.skills.basic_section'})} testID="skill-form-basic-header" />
                    {mode === 'edit' ? (
                        // 范围行（卡的第一行）：值行显示当前范围，点行弹目标范围选择
                        // （共用 OptionPickerDialog，testID skill-form-scope-move）；移动期间禁用。
                        <>
                            <PreferenceRow
                                testID="skill-form-scope-value"
                                accessibilityLabel={coreT({key: 'ui.skills.scope_section'})}
                                title={coreT({key: 'ui.skills.scope_section'})}
                                value={editScopeValue}
                                trailingIcon="chevron"
                                disabled={moving}
                                onPress={() => setScopePickerOpen(true)}
                            />
                            <OptionPickerDialog
                                visible={scopePickerOpen}
                                title={coreT({key: 'ui.skills.scope_picker_title'})}
                                testID="skill-form-scope-move"
                                items={scopeMoveItems}
                                selected={editScope.domain === 'global' ? 'global' : editScope.projectId}
                                onPick={item => {
                                    setScopePickerOpen(false);
                                    void moveScope(item.value);
                                }}
                                onDismiss={() => setScopePickerOpen(false)}
                                emptyText={coreT({key: 'ui.common.no_options'})}
                            />
                        </>
                    ) : (
                        <>
                            <PreferenceSegmentRow
                                testID="skill-form-scope-segment"
                                accessibilityLabel={coreT({key: 'ui.skills.scope_section'})}
                                title={coreT({key: 'ui.skills.scope_section'})}
                                options={SCOPE_OPTIONS}
                                preference={{mode: 'draft', value: scope, onChange: setScope}}
                            />
                            {scope === 'project' ? (
                                <PreferencePickerRow
                                    testID="skill-form-project"
                                    accessibilityLabel={coreT({key: 'ui.skills.project_label'})}
                                    title={coreT({key: 'ui.skills.project_label'})}
                                    items={projectItems}
                                    sheetTitle={coreT({key: 'ui.skills.project_picker_title'})}
                                    preference={{mode: 'draft', value: projectId, onChange: setProjectId}}
                                />
                            ) : null}
                        </>
                    )}
                    <PreferenceTextRow
                        testID="skill-form-display-name"
                        accessibilityLabel={coreT({key: 'ui.skills.display_name_label'})}
                        title={coreT({key: 'ui.skills.display_name_label'})}
                        placeholder={coreT({key: 'ui.skills.display_name_hint'})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        // edit：点行弹输入框，确定即落库（成功行组件自动 toast 已保存，失败只弹「设置失败」）；
                        // 弹窗校验拦空 / 空白 / `/` / `.` 开头（core 单源）；create 不校验（草稿自由）。
                        preference={displayNamePreference}
                        validate={mode === 'edit'
                            ? (next => {
                                const invalid = SkillName.validateDisplayName(next);
                                return invalid != null ? coreT(invalid) : undefined;
                            })
                            : undefined}
                    />
                    <PreferenceTextRow
                        testID="skill-form-skill-name"
                        accessibilityLabel={coreT({key: 'ui.skills.skill_name_label'})}
                        title={coreT({key: 'ui.skills.skill_name_label'})}
                        placeholder={coreT({key: 'ui.skills.name_placeholder'})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        validate={value => {
                            // edit 空串拦（名称必填，无「留空待填」语义）；create/import 空串放行
                            // （= 留空待填 / 恢复跟随），非法字符集弹窗内就拦。
                            if (value === '') {
                                return mode === 'edit' ? coreT({key: 'error.skill.invalid_name.empty'}) : undefined;
                            }
                            const invalid = SkillName.validate(value);
                            return invalid != null ? coreT(invalid) : undefined;
                        }}
                        // edit：改名就地提交 updateSkillInfo({newName})（目录迁移 / 启用行迁移 / history
                        // 跟随由核心层单事务完成）；create/import：草稿 + 名称跟随状态机。
                        preference={skillNamePreference}
                    />
                    <PreferenceLongTextBoxRow
                        testID="skill-form-description"
                        accessibilityLabel={coreT({key: 'ui.common.description'})}
                        title={coreT({key: 'ui.common.description'})}
                        placeholder={coreT({key: 'ui.skills.desc_hint'})}
                        // edit：描述就地提交；create/import：草稿回写。
                        preference={descriptionPreference}
                    />
                </PreferenceGroup>
            </SettingsPage>
            {mode !== 'edit' ? <BatchActionCapsule testIDPrefix="skill-form" actions={[submitAction]} insetsBottom={insets.bottom} /> : null}
        </>
    );
}
