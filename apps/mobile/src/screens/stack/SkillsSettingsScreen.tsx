/**
 * 设置·技能管理页：双 tab（全局默认在前 / 项目在后按所有项目分组）。
 *
 * - 管理页是全局语境：项目 tab 展示**所有项目**的项目技能（分组卡标题是项目名）。
 * - 批量：两个 tab 各自独立，切 tab 自动退出批量模式；删除文案区分「影响所有项目」/「仅该项目生效」。
 * - 行 ⋮ 菜单：编辑信息 / 导出 ZIP / 删除（编辑信息对 invalid 技能置灰，
 *   先修复 SKILL.md 再改信息）；点行即进技能详情编辑。ZIP 导入
 *   并入新建弹窗（导入即预填，创建时整包落盘）。
 *   跨域复制（复制到其他项目 / 提升为全局）已按需求移除：使用频率低，
 *   且技能域无 checkpoint 版本管理，破坏性跨域操作收归 UI 确认链路之外。
 * - D5：全局 tab「被项目副本覆盖」按「任意项目存在同名副本」判定；
 *   tab hint 注明该全局版仅对无副本的项目生效。
 */
import React, {useCallback, useEffect, useMemo, useState, type ReactNode} from 'react';
import {RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {ChatProject} from '@novel-master/core/chat';
import type {SkillDomain, SkillListItem} from '@novel-master/core/skills';
import type {VfsScope} from '@novel-master/core/vfs';
import {BatchHeaderActions} from '@/ui/batch/BatchHeaderActions';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {BottomSheetMenu, type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {Tabs} from '@/ui/tabs/Tabs';
import {NewSkillModal} from '@/components/skills/NewSkillModal';
import {SkillInfoEditModal, type SkillInfoTarget} from '@/components/skills/SkillInfoEditModal';
import {Services} from '@/lib/service/services';
import {useBatchDeleteConfirm} from '@/hooks/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/theme/ThemeProvider';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type SkillTab = 'global' | 'project';

/** 行定位（⋮ 菜单 / 删除 / 跳详情共用）。 */
type SkillRow = {
    domain: SkillDomain;
    name: string;
    projectId?: string;
    projectName?: string;
    item: SkillListItem;
};

type MenuTarget = SkillRow | undefined;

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

const TAB_HINTS: Record<SkillTab, string> = {
    global: coreT({key: "ui.skills.global_tab_hint_mobile"}),
    project: coreT({key: "ui.skills.project_tab_hint_mobile"}),
};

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
    const [menuTarget, setMenuTarget] = useState<MenuTarget>(undefined);
    const [createOpen, setCreateOpen] = useState(false);
    const [zipBusy, setZipBusy] = useState(false);
    const [infoEdit, setInfoEdit] = useState<SkillInfoTarget | undefined>(undefined);
    const [infoEditDescription, setInfoEditDescription] = useState<string | null>(null);

    useBatchBackExit(batch.active, batch.exit);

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

    // 顶栏与页面同底色：「新建」在动作位（打开新建弹窗）；多选态标题换成「已选 N 项」、
    // 返回键退出多选、动作位是删除（与会话列表等三处列表的多选表头同一套，不在顶栏下另起一行）。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        setStackOverride({
            blendWithPage: true,
            title: batch.active ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}}) : undefined,
            onBack: batch.active ? batch.exit : undefined,
            action: batch.active ? (
                <BatchHeaderActions
                    selectedCount={batch.selectedCount}
                    onDelete={() => confirmDeleteRows(rows.filter(r => batch.isSelected(rowKey(r))))}
                    testID="skills-settings-batch-actions"
                />
            ) : (
                <IconButton line="plus-square" tone="primary" onPress={() => setCreateOpen(true)} accessibilityLabel={coreT({key: "ui.skills.new_title"})} testID="skills-settings-new" />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, batch.active, batch.selectedCount, batch.exit, rows, confirmDeleteRows]);

    const zipScopeFor = (skill: SkillRow): VfsScope => (skill.domain === 'global' ? {kind: 'global-meta'} : {kind: 'project-meta', projectId: skill.projectId!});

    const runSkillZipExport = async (skill: SkillRow) => {
        if (zipBusy) {
            return;
        }
        setZipBusy(true);
        try {
            const exportOptions = {directoryPath: `/meta/skills/${skill.name}`, fileName: `${skill.name}.zip`};
            const exported = await Services.get().skills.exportZip(zipScopeFor(skill), exportOptions);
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

    const menuItems: SheetMenuItem[] = useMemo(() => {
        if (menuTarget == null) {
            return [];
        }
        return [
            {
                label: coreT({key: "ui.skills.edit_info"}),
                action: 'edit-info',
                line: 'edit',
                // invalid（front matter 不可解析）时置灰：改名链路会跳过
                // front matter 重写，先修复 SKILL.md 再改信息
                disabled: !menuTarget.item.valid,
            },
            {label: coreT({key: "ui.skills.export_zip"}), action: 'export-zip', line: 'export'},
            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'},
        ];
    }, [menuTarget]);

    const handleMenuSelect = (action: string) => {
        const target = menuTarget;
        setMenuTarget(undefined);
        if (target == null) {
            return;
        }
        switch (action) {
            case 'edit-info':
                setInfoEditDescription(target.item.description);
                setInfoEdit({
                    domain: target.domain,
                    name: target.name,
                    ...(target.domain === 'project' && target.projectId != null ? {projectId: target.projectId} : {}),
                });
                break;
            case 'export-zip':
                runSkillZipExport(target).catch(() => undefined);
                break;
            case 'delete':
                confirmDeleteRows([target]);
                break;
            default:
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
                title={row.name}
                subtitle={helpParts.filter(part => part != null).join(' · ') || undefined}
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
                trailing={batch.active ? <BatchCheckbox checked={batch.isSelected(key)} onToggle={() => batch.toggle(key)} accessibilityLabel={aria} testID={`${rowTestID}-check`} /> : <IconButton testID={`skills-settings-menu-${row.name}`} line="dots" onPress={() => setMenuTarget(row)} accessibilityLabel={coreT({key: "ui.skills.menu_aria", params: {name: row.name}})} />}
            />
        );
    };

    const emptyRows = rows.length === 0;
    const firstLoad = loading && emptyRows;

    let content: ReactNode;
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
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
            >
                <View>
                    <Tabs options={TAB_OPTIONS} value={tab} onChange={next => { setTab(next); batch.exit(); }} testIDPrefix="skills-settings-tab" variant="card" />
                    <Text style={[styles.tabHint, {color: tokens.textSecondary}]}>{TAB_HINTS[tab]}</Text>
                </View>
                {content}
            </SettingsPage>
            <BottomSheetMenu visible={menuTarget != null} title={menuTarget ? coreT({key: "ui.skills.skill_aria", params: {name: menuTarget.name}}) : undefined} items={menuItems} onSelect={handleMenuSelect} onClose={() => setMenuTarget(undefined)} />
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
            <SkillInfoEditModal
                visible={infoEdit != null}
                target={infoEdit ?? {domain: 'global', name: ''}}
                currentDescription={infoEditDescription}
                onClose={() => setInfoEdit(undefined)}
                onSaved={() => {
                    showToast(coreT({key: "ui.skills.info_saved"}), {kind: 'success'});
                    reload().catch(() => undefined);
                }}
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
    tabHint: {
        paddingHorizontal: 4,
        paddingTop: 6,
        fontSize: 12,
        lineHeight: 16,
    },
});
