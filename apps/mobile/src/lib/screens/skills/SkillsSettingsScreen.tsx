/**
 * 设置·技能管理页：双 tab（全局默认在前 / 项目在后按所有项目分组）。
 *
 * - 管理页是全局语境：项目 tab 展示**所有项目**的项目技能（分组卡标题是项目名）。
 * - 批量：两个 tab 各自独立，切 tab 自动退出批量模式；删除文案区分「影响所有项目」/「仅该项目生效」。
 * - 行 ⋮ 菜单：查看 / 编辑信息 / 导出 ZIP / 删除（编辑信息对 invalid 技能置灰，
 *   先修复 SKILL.md 再改信息）；点行即进技能详情编辑。查看直接打开该技能的
 *   SKILL.md（失效技能也要能进去修）。ZIP 导入并入新建弹窗（导入即预填，
 *   创建时整包落盘）。跨域复制（复制到其他项目 / 提升为全局）已按需求移除：
 *   使用频率低，且技能域无 checkpoint 版本管理，破坏性跨域操作收归 UI 确认链路之外。
 * - D5：全局 tab「被项目副本覆盖」按「任意项目存在同名副本」判定；页签行尾的
 *   「?」说明按钮（AppConfirm 单按钮告知弹窗）承接原页签下的两行常驻解释文案。
 */
import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {ChatProject} from '@novel-master/core/chat';
import {BUILTIN_SKILL_NAMES, SKILL_ENTRY_FILE, SkillName, type SkillDomain, type SkillListItem} from '@novel-master/core/skills';
import {Path} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/vfs';
import {AppConfirm} from '@/lib/app-confirm';
import {BatchMode, useBatchModeBottomInset} from '@/lib/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import {FloatingTabRow} from '@/ui/tabs/FloatingTabRow';
import {FormInputDialog, type FormInputField, type FormInputProblem} from '@/ui/dialog/FormInputDialog';
import {NewSkillModal} from '@/lib/components/skills/NewSkillModal';
import {Services} from '@/lib/service/services';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type SkillTab = 'global' | 'project';

/** 待编辑技能定位（原 SkillInfoEditModal 的 SkillInfoTarget，随弹窗退役并入本页）。 */
type SkillInfoTarget = {
    domain: SkillDomain;
    name: string;
    projectId?: string;
};

/** 编辑信息弹窗的打开态：目标 + 当前展示名/描述（FormInputDialog 的初始值）。 */
type InfoEditState = {
    target: SkillInfoTarget;
    displayName: string | null;
    description: string | null;
};

/** 行定位（⋮ 菜单 / 删除 / 跳详情共用）。 */
type SkillRow = {
    domain: SkillDomain;
    name: string;
    projectId?: string;
    projectName?: string;
    item: SkillListItem;
};

/** useFocusListReload 的行集：一个屏要同时维护三份列表，打包成一个 payload。 */
interface SkillsPayload {
    projects: ChatProject[];
    globalSkills: SkillListItem[];
    projectSkills: SkillRow[];
}

const EMPTY_PAYLOAD: SkillsPayload = {
    projects: [],
    globalSkills: [],
    projectSkills: [],
};

const TAB_OPTIONS: ReadonlyArray<{value: SkillTab; label: string}> = [
    {value: 'global', label: coreT({key: "ui.skills.global_tab"})},
    {value: 'project', label: coreT({key: "ui.skills.project_tab"})},
];

const EMPTY_MESSAGES: Record<SkillTab, string> = {
    global: coreT({key: "ui.skills.empty_global_mobile"}),
    project: coreT({key: "ui.skills.empty_project_mobile"}),
};

export function SkillsSettingsScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();

    const [tab, setTab] = useState<SkillTab>('global');
    const batch = useBatchSelection();
    /** 行 ⋮ 菜单当前指向的行（按 rowKey 记，避免重载后行对象换实例）。 */
    const [menuKey, setMenuKey] = useState<string | undefined>();
    const [createOpen, setCreateOpen] = useState(false);
    const [zipBusy, setZipBusy] = useState(false);
    const [infoEdit, setInfoEdit] = useState<InfoEditState | undefined>(undefined);

    // loading/reload + 聚焦重载走共用 hook；本屏要同时维护三份列表，
    // fetcher 返回打包后的 payload；加载失败 toast（保持原语义，rows 不动）。
    const {
        rows: payload,
        loading,
        reload,
    } = useFocusListReload<SkillsPayload>({
        fetcher: useCallback(async () => {
            const [projectList, globalList] = await Promise.all([Services.get().skills.projects.list(), Services.get().skills.service().listSkills('global')]);
            // nm-throw: keep — fetcher 槽位契约：业务失败抛错由 useFocusListReload 收进 error 态
            if (globalList.kind === 'failed') throw globalList.error;
            // 未注入 hooks：中断分支不可达；真出现时按空清单收尾，业务失败仍走 throw 通道。
            if (globalList.kind !== 'completed') return EMPTY_PAYLOAD;
            const projectSkillRows = projectList.map(async p => {
                const list = await Services.get().skills.service().listSkills({projectId: p.id});
                // nm-throw: keep — fetcher 槽位契约：同上，业务失败抛错收进 hook error 态
                if (list.kind === 'failed') throw list.error;
                // 同一口径：单项目清单被中断时跳过该项目，不返回半份行。
                if (list.kind !== 'completed') return [];
                return list.value.map(
                    (item): SkillRow => ({
                        domain: 'project',
                        name: item.name,
                        projectId: p.id,
                        projectName: p.name,
                        item,
                    }),
                );
            });
            const perProject = await Promise.all(projectSkillRows);
            return {
                projects: projectList,
                globalSkills: globalList.value,
                projectSkills: perProject.flat(),
            };
        }, []),
        fallbackValue: EMPTY_PAYLOAD,
        onError: useCallback(
            (cause: unknown) => {
                showToast(ToastMessage.toast(coreT({key: "ui.skills.load_failed"}), cause), {kind: 'error'});
            },
            [showToast],
        ),
    });
    const {projects, globalSkills, projectSkills} = payload;

    /** 任意项目存在同名副本（D5：不按「当前项目」判定）。 */
    const overriddenGlobalNames = useMemo(() => new Set(projectSkills.map(s => s.name)), [projectSkills]);

    const globalRows = useMemo<SkillRow[]>(
        () =>
            globalSkills.map(item => ({
                domain: 'global' as const,
                name: item.name,
                item,
            })),
        [globalSkills],
    );

    const rows = tab === 'global' ? globalRows : projectSkills;

    const rowKey = (row: SkillRow) => (row.domain === 'global' ? `global:${row.name}` : `${row.projectId}:${row.name}`);

    const openDetail = (row: SkillRow) => {
        navigation.navigate('SkillDetail', {
            domain: row.domain,
            name: row.name,
            ...(row.domain === 'project' && row.projectId != null ? {projectId: row.projectId} : {}),
        });
    };

    const confirmDeleteRows = useBatchDeleteConfirm<SkillRow>({
        title: coreT({key: "ui.skills.delete_title"}),
        message: targets => {
            const anyGlobal = targets.some(t => t.domain === 'global');
            // 范围提示：含全局技能 / 单个具名项目技能 / 其余按泛化措辞
            let scopeHint: string;
            if (anyGlobal) {
                scopeHint = coreT({key: "ui.skills.scope_hint_global"});
            } else if (targets.length === 1 && targets[0]!.projectName) {
                scopeHint = coreT({key: "ui.skills.scope_hint_project_single", params: {project: targets[0]!.projectName}});
            } else {
                scopeHint = coreT({key: "ui.skills.scope_hint_project"});
            }
            const names = targets.map(t => t.name).join('、');
            return `${scopeHint}${coreT({key: "ui.skills.delete_confirm_frame", params: {names: targets.length > 1 ? coreT({key: "ui.skills.selected_skills_label", params: {count: targets.length}}) : `「${names}」`}})}`;
        },
        deleteOne: useCallback(
            async (t: SkillRow) => {
                return Services.get().skills.service().deleteSkill({
                    domain: t.domain,
                    name: t.name,
                    ...(t.domain === 'project' && t.projectId != null ? {projectId: t.projectId} : {}),
                });
            },
            [],
        ),
        onDone: async () => {
            batch.exit();
            showToast(coreT({key: "ui.common.deleted"}), {kind: 'success'});
            await reload();
        },
    });

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 + 「新建」（打开新建弹窗）；多选态顶栏换
    // 「已选 N 项」+ 全选、返回键退出，底部胶囊只有删除（勾选集按 rowKey 映回行，删除文案按全局 / 项目分化）。
    const batchMode = (
        <BatchMode
            selection={batch}
            header={{action: <IconButton line="plus-square" tone="primary" onPress={() => setCreateOpen(true)} accessibilityLabel={coreT({key: "ui.skills.new_title"})} testID="skills-settings-new" />}}
            allIds={rows.map(row => rowKey(row))}
            actions={[{key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmDeleteRows(rows.filter(r => batch.isSelected(rowKey(r))))}]}
            testIDPrefix="skills-settings-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    const runSkillZipExport = async (skill: SkillRow) => {
        if (zipBusy) {
            return;
        }
        setZipBusy(true);
        try {
            // 技能目录的树内绝对路径：按业务编号经核心层 VfsRoots 取技能根再 join 名字（单源，不自拼）。
            const skillDir = Path.join(VfsRoots.skillRoot(skill.domain, skill.projectId ?? undefined), skill.name);
            if (!skillDir.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), skillDir.error), {kind: 'error'});
                return;
            }
            const exported = await Services.get().skills.exportZip(skillDir.value, {fileName: `${skill.name}.zip`});
            if (!exported.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), exported.error), {kind: 'error'});
                return;
            }
            if (exported.value === 'saved') {
                showToast(coreT({key: "ui.common.zip_saved"}), {kind: 'success'});
            }
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), error), {kind: 'error'});
        } finally {
            setZipBusy(false);
        }
    };

    // 行菜单动作（显隐已由 PopoverMenu 收起；目标行由行直接带上，不再读菜单状态）。
    const handleMenuAction = (target: SkillRow, action: 'view' | 'edit-info' | 'export-zip' | 'delete') => {
        switch (action) {
            case 'view': {
                // 「查看」：直接打开该技能的 SKILL.md（FileEditor，与详情页浏览器点开文件同一方式）；
                // 技能根按业务编号经核心层取再 join，入口文件名取核心层 SKILL_ENTRY_FILE（单源）。
                const skillDir = Path.join(VfsRoots.skillRoot(target.domain, target.projectId ?? undefined), target.name);
                const entry = skillDir.ok ? Path.join(skillDir.value, SKILL_ENTRY_FILE) : skillDir;
                if (!entry.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), entry.error), {kind: 'error'});
                    return;
                }
                navigation.navigate('FileEditor', {path: entry.value});
                break;
            }
            case 'edit-info':
                setInfoEdit({target: {domain: target.domain, name: target.name, ...(target.domain === 'project' && target.projectId != null ? {projectId: target.projectId} : {})}, displayName: target.item.displayName ?? null, description: target.item.description});
                break;
            case 'export-zip':
                runSkillZipExport(target).catch(() => undefined);
                break;
            case 'delete':
                confirmDeleteRows([target]);
                break;
        }
    };

    const renderRow = (row: SkillRow) => {
        const key = rowKey(row);
        const rowTestID = `skills-settings-row-${row.name}`;
        const aria = coreT({key: "ui.skills.skill_aria", params: {name: row.name}});
        const overridden = row.domain === 'global' && overriddenGlobalNames.has(row.name);
        const overriddenLabel = coreT({key: "ui.skills.overridden_tag"});
        const helpParts = [overridden ? overriddenLabel : undefined, row.item.description || undefined];
        const invalid = !row.item.valid;
        // 行 ⋮ 菜单（浮窗卡片）：编辑信息对 invalid 置灰（先修复 SKILL.md 再改信息）；
        // 查看对 invalid 也要可用（正好要进去修 SKILL.md）。
        const rowMenuItems: PopoverMenuItem[] = [
            {label: coreT({key: "ui.skills.view"}), line: 'doc', onPress: () => handleMenuAction(row, 'view')},
            {
                label: coreT({key: "ui.skills.edit_info"}),
                line: 'edit',
                disabled: invalid,
                onPress: () => handleMenuAction(row, 'edit-info'),
            },
            {label: coreT({key: "ui.skills.export_zip"}), line: 'export', onPress: () => handleMenuAction(row, 'export-zip')},
            {label: coreT({key: "ui.common.delete"}), line: 'trash', danger: true, onPress: () => handleMenuAction(row, 'delete')},
        ];
        // 徽标位只有一个：失效与被覆盖同时出现时徽标放失效，被覆盖文案并进副标题。
        let badge: string | undefined;
        let badgeTone: BadgeTone = 'neutral';
        if (invalid) {
            badge = coreT({key: "ui.skills.invalid_tag", params: {reason: row.item.invalidReason != null ? coreT(row.item.invalidReason) : coreT({key: "ui.skills.invalid_default_reason"})}});
            badgeTone = 'error';
        } else if (overridden) {
            badge = overriddenLabel;
        }
        return (
            <ListCard
                key={key}
                testID={rowTestID}
                accessibilityLabel={aria}
                line="doc"
                tintByName={row.name}
                // 展示名贯通（M1-38）：frontmatter displayName 缺省回落 name；副标题带身份 name（迁移后为随机编号，用户要能对回目录）。
                title={row.item.displayName ?? row.name}
                subtitle={[...(row.item.displayName != null ? [row.name] : []), ...helpParts].filter(part => part != null).join(' · ') || undefined}
                selected={batch.isSelected(key)}
                onPress={() => {
                    if (batch.active) {
                        batch.toggle(key);
                    } else {
                        openDetail(row);
                    }
                }}
                // 始终传回调：多选态下长按松手若回调消失，RN 手势会退回触发 onPress 把刚勾上的行点掉；batch.longPress 在多选态不响应。
                onLongPress={() => batch.longPress(key)}
                badges={badge ? <Badge tone={badgeTone} variant="soft">{badge}</Badge> : undefined}
                trailing={batch.active ? <BatchCheckbox checked={batch.isSelected(key)} onToggle={() => batch.toggle(key)} accessibilityLabel={aria} testID={`${rowTestID}-check`} /> : (
                    <PopoverMenu visible={menuKey === key} onClose={() => setMenuKey(undefined)} testID={`skills-settings-menu-content-${row.name}`} items={rowMenuItems}>
                        <IconButton testID={`skills-settings-menu-${row.name}`} line="dots" onPress={() => setMenuKey(key)} accessibilityLabel={coreT({key: "ui.skills.menu_aria", params: {name: row.name}})} />
                    </PopoverMenu>
                )}
            />
        );
    };

    // 编辑信息弹窗的字段组：内置技能不可改名（无名称框），描述可多行；
    // 初始值把当前的名字 / 展示名 / 描述带进输入框。
    const infoTarget = infoEdit?.target;
    const builtin = infoTarget != null && infoTarget.domain === 'global' && BUILTIN_SKILL_NAMES.has(infoTarget.name);
    const infoFields: ReadonlyArray<FormInputField> = [
        ...(builtin ? [] : [{label: coreT({key: "ui.skills.name_label_plain"}), autoCapitalize: 'none', autoCorrect: false} as FormInputField]),
        {label: coreT({key: "ui.skills.display_name_label"}), placeholder: coreT({key: "ui.skills.display_name_hint"}), optional: true, autoCapitalize: 'none', autoCorrect: false},
        {label: coreT({key: "ui.common.description"}), placeholder: coreT({key: "ui.skills.desc_hint"}), optional: true, multiline: true},
    ];
    let infoInitialValues: string[] = [];
    if (infoTarget != null) {
        infoInitialValues = builtin ? [infoEdit!.displayName ?? '', infoEdit!.description ?? ''] : [infoTarget.name, infoEdit!.displayName ?? '', infoEdit!.description ?? ''];
    }

    /** 名称合法性沿用 core 的 SkillName.validate，经弹窗的 validate 回调报错（失败位 = 名称框下标）。 */
    const validateInfoEdit = useCallback(
        (values: string[]): FormInputProblem | undefined => {
            if (infoEdit == null || builtin) {
                return undefined;
            }
            const name = values[0]!.trim();
            if (name === infoEdit.target.name) {
                return undefined;
            }
            const reason = SkillName.validate(name);
            return reason == null ? undefined : {field: 0, message: coreT(reason)};
        },
        [infoEdit, builtin],
    );

    /** 提交：只把真正改动的字段放进 patch；没有变化直接关弹窗（对齐旧弹窗「无变化不可提交」的收尾）。 */
    const submitInfoEdit = useCallback(
        (values: string[]) => {
            if (infoEdit == null) {
                return;
            }
            const name = builtin ? null : values[0]!;
            const displayName = builtin ? values[0]! : values[1]!;
            const description = builtin ? values[1]! : values[2]!;
            const nameChanged = name != null && name !== infoEdit.target.name;
            // 展示名留空 = 不改（core SkillInfoChanges.displayName 无「清除」语义，缺省回落 name 展示）。
            const displayNameChanged = displayName !== '' && displayName !== (infoEdit.displayName ?? '');
            const descChanged = description !== (infoEdit.description ?? '');
            if (!nameChanged && !displayNameChanged && !descChanged) {
                setInfoEdit(undefined);
                return;
            }
            const targetRef = {
                domain: infoEdit.target.domain,
                name: infoEdit.target.name,
                ...(infoEdit.target.domain === 'project' && infoEdit.target.projectId != null ? {projectId: infoEdit.target.projectId} : {}),
            };
            const infoPatch = {
                ...(nameChanged && name != null ? {newName: name} : {}),
                ...(displayNameChanged ? {displayName} : {}),
                ...(descChanged ? {description} : {}),
            };
            void Services.get().skills.service()
                .updateSkillInfo(targetRef, infoPatch)
                .then(() => {
                    showToast(coreT({key: "ui.skills.info_saved"}), {kind: 'success'});
                    reload().catch(() => undefined);
                    setInfoEdit(undefined);
                })
                .catch((err: unknown) => showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), err), {kind: 'error'}));
        },
        [infoEdit, builtin, showToast, reload],
    );

    const emptyRows = rows.length === 0;
    const firstLoad = loading && emptyRows;

    // 页签行悬浮钉住（SettingsPage 的 topOverlay，与模型管理页同款）：页签卡片钉在滚动区
    // 上方、列表内容从它底下滚过；多选态整行页签禁用（切 tab 自动退出批量的语义不变）。
    // 右侧动作位是「?」说明按钮——页签说明从常驻文案改成行尾「?」入口；先例是 AppConfirm
    // 省略 cancel（单按钮纯告知弹窗，ConfirmHost 渲染成 hideCancel 的 ConfirmDialog）。
    const tabRow = (
        <FloatingTabRow
            options={TAB_OPTIONS}
            value={tab}
            disabled={batch.active}
            onChange={next => { setTab(next); batch.exit(); }}
            testIDPrefix="skills-settings-tab"
            testID="skills-settings-tabs"
            action={
                <IconButton
                    line="help"
                    onPress={() => {
                        void AppConfirm.confirm({
                            title: coreT({key: "ui.skills.help_title"}),
                            message: `${coreT({key: "ui.skills.global_tab_hint_mobile"})}\n${coreT({key: "ui.skills.project_tab_hint_mobile"})}`,
                            confirm: {label: coreT({key: "ui.common.understood"})},
                        });
                    }}
                    accessibilityLabel={coreT({key: "ui.skills.help_title"})}
                    testID="skills-settings-help"
                />
            }
        />
    );

    let content: React.ReactNode;
    if (firstLoad) {
        content = <ListStateView kind="loading" testID="skills-settings-state" />;
    } else if (emptyRows) {
        content = <ListStateView kind="empty" testID="skills-settings-state" message={EMPTY_MESSAGES[tab]} actionLabel={coreT({key: "ui.skills.new_title"})} onAction={() => setCreateOpen(true)} />;
    } else if (tab === 'project') {
        // 项目 tab 按项目分组：组名是项目名的小字标签，下面每条技能一张独立卡片。
        content = projects.filter(project => projectSkills.some(row => row.projectId === project.id)).map(project => (
            <View key={project.id} style={styles.groupBlock} testID={`skills-settings-group-${project.name}`}>
                <Text style={[styles.groupLabel, {color: tokens.textSecondary}]}>{project.name}</Text>
                {projectSkills.filter(row => row.projectId === project.id).map(renderRow)}
            </View>
        ));
    } else {
        content = <View style={styles.list}>{globalRows.map(renderRow)}</View>;
    }

    return (
        <>
            <SettingsPage
                testID="skills-settings"
                bottomInset={batchInset}
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
                topOverlay={tabRow}
            >
                {content}
            </SettingsPage>
            {batchMode}
            <NewSkillModal
                visible={createOpen}
                domain={tab === 'global' ? 'global' : 'project'}
                onClose={() => setCreateOpen(false)}
                onCreated={target => {
                    showToast(coreT({key: "ui.common.created"}), {kind: 'success'});
                    navigation.navigate('SkillDetail', {
                        domain: target.domain,
                        name: target.name,
                        ...(target.projectId != null ? {projectId: target.projectId} : {}),
                    });
                }}
            />
            <FormInputDialog
                visible={infoEdit != null}
                title={coreT({key: "ui.skills.edit_info"})}
                fields={infoFields}
                initialValues={infoInitialValues}
                validate={validateInfoEdit}
                onSubmit={submitInfoEdit}
                onCancel={() => setInfoEdit(undefined)}
                testID="skill-info-edit"
            />
        </>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
    // 项目 tab 的分组块：组名小字 + 该组技能的独立卡片。
    groupBlock: {paddingTop: 8},
    groupLabel: {fontSize: 12, fontWeight: '600', letterSpacing: 0.2, paddingHorizontal: 6, paddingBottom: 2},
});
