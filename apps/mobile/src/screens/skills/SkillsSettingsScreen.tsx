/**
 * 设置·技能管理页：双 tab（全局默认在前 / 项目在后按所有项目分组）。
 *
 * - 管理页是全局语境：项目 tab 展示**所有项目**的项目技能（一个项目一张分组卡：
 *   卡头是表单分组头 PreferenceGroupHeader——项目名做分组标题（无图标、44 高）+
 *   右侧「N 个技能」小字，卡身每个技能一行，头行之间细线）。
 * - 批量：两个 tab 各自独立，切 tab 自动退出批量模式；删除文案区分「影响所有项目」/
 *   「仅该项目生效」。多选态卡头不动，行尾开关换成勾选圈。
 * - 行交互：有效技能行点击进 SkillForm 编辑页，无效行整行不可点；行上常显
 *   「有效 / 无效」徽标（无效行沿用「无效 · 原因」，被项目副本覆盖的行仍显示
 *   覆盖档）；行尾启用开关正极性直读 !item.disabled（无效技能不显示开关），写库成功只翻本行、不重拉
 *   列表（失败 toast、开关保持原值）。
 * - 多选胶囊「删除 / 导出」两颗（删除在前）：导出仅在恰好选中 1 个有效技能时可用。
 * - 顶栏「新建」加号点开浮窗菜单两项：新建技能 / 导入 ZIP（导入先选 zip 再进表单页）。
 * - D5：全局 tab「被项目副本覆盖」按「任意项目存在同名副本」判定；页签行尾的
 *   「?」说明按钮（AppConfirm 单按钮告知弹窗）承接原页签下的两行常驻解释文案。
 */
import React, {useCallback, useMemo, useRef, useState} from 'react';
import {RefreshControl, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {Project} from '@novel-master/core/model/project';
import {type SkillDomain} from '@novel-master/core/model/skills';
import {type Skill} from '@novel-master/core/model/skills';
import {Path} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {AppConfirm} from '@/lib/app-confirm';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListRow} from '@/ui/list-card/ListRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {PopoverMenu} from '@/ui/popover-menu/PopoverMenu';
import {FloatingTabRow} from '@/ui/tabs/FloatingTabRow';
import {useSkillZipPick} from '@/lib/hooks/skills/use-skill-zip-pick';
import {skillImportSlot} from '@/lib/hooks/skills/skill-import-callback';
import {Container} from '@/lib/container';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type SkillTab = 'global' | 'project';

/** 行定位（行开关 / 删除 / 进编辑页共用）。 */
type SkillRow = {
    domain: SkillDomain;
    name: string;
    projectId?: string;
    projectName?: string;
    item: Skill;
};

/** useFocusListReload 的行集：一个屏要同时维护三份列表，打包成一个 payload。 */
interface SkillsPayload {
    projects: Project[];
    globalSkills: Skill[];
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
    // 顶栏「新建」浮窗菜单的显隐（两项：新建技能 / 导入 ZIP）。
    const [createMenuOpen, setCreateMenuOpen] = useState(false);
    const [zipBusy, setZipBusy] = useState(false);
    const {pick: pickZip} = useSkillZipPick();
    // 行开关写库防连点：不驱动渲染，避免开关灰态与 value 更新叠加造成抖动。
    const togglingRef = useRef(false);

    // loading/reload + 聚焦重载走共用 hook；本屏要同时维护三份列表，
    // fetcher 返回打包后的 payload；加载失败 toast（保持原语义，rows 不动）。
    const {
        rows: payload,
        loading,
        reload,
        setRows,
    } = useFocusListReload<SkillsPayload>({
        fetcher: useCallback(async () => {
            const [projectListResult, globalList] = await Promise.all([
                Container.get('projectService').list(),
                Container.get('skills').queryByParams({domain: 'global'}).result,
            ]);
            if (!projectListResult.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.skills.load_failed"}), projectListResult.error), {kind: 'error'});
                return EMPTY_PAYLOAD;
            }
            const projectList = projectListResult.value;
            // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（收进 error 态，配重试）
            if (globalList.kind === 'failed') throw globalList.error;
            // 未注入 hooks：中断分支不可达；真出现时按空清单收尾，业务失败仍走 throw 通道。
            if (globalList.kind !== 'completed') return EMPTY_PAYLOAD;
            const projectSkillRows = projectList.map(async p => {
                const list = await Container.get('skills').queryByParams({domain: 'project', projectId: p.id}).result;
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
        }, [showToast]),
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

    /** 有效技能行点击进编辑页（无效行整行不可点，onPress 不进这里）。 */
    const openEditor = (row: SkillRow) => {
        navigation.navigate('SkillForm', {
            mode: 'edit',
            domain: row.domain,
            name: row.name,
            ...(row.domain === 'project' && row.projectId != null ? {projectId: row.projectId} : {}),
        });
    };

    // 行尾启用开关（正极性：nextEnabled = 用户想让它变成的启用状态）：写库成功才翻
    // 本行的 item.disabled，不调 reload（重载会拉起加载指示，被开关本身挡住）；失败
    // toast「启用失败 / 关闭失败」，开关保持原值（受控组件，不做乐观翻转）。
    const toggleLoad = async (row: SkillRow, nextEnabled: boolean) => {
        if (togglingRef.current || !row.item.valid) {
            return;
        }
        togglingRef.current = true;
        try {
            const r = await Container.get('skills').updateByParams({
                location: row.domain === 'global'
                    ? {domain: 'global', name: row.name}
                    : {domain: 'project', projectId: row.projectId!, name: row.name},
                disabled: !nextEnabled,
            });
            if (!r.ok) throw r.error; // nm-throw: keep — 本项目约定：UI 回调解包边界，失败位转 throw 交调用点 catch toast（React 回调，调用方改不动）
            setRows(prev => (row.domain === 'global'
                ? {...prev, globalSkills: prev.globalSkills.map(s => (s.name === row.name ? {...s, disabled: !nextEnabled} : s))}
                : {...prev, projectSkills: prev.projectSkills.map(t => (t.projectId === row.projectId && t.name === row.name ? {...t, item: {...t.item, disabled: !nextEnabled}} : t))}));
        } catch (cause) {
            showToast(ToastMessage.toast(coreT({key: nextEnabled ? 'ui.skills.enable_failed' : 'ui.skills.disable_failed'}), cause), {kind: 'error'});
        } finally {
            togglingRef.current = false;
        }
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
                return Container.get('skills').deleteByParams({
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

    // 「?」说明入口：AppConfirm 省略 cancel（单按钮纯告知弹窗，ConfirmHost 渲染成 hideCancel 的
    // ConfirmDialog）；页签说明从常驻文案收进这里。
    const showHelp = () => {
        void AppConfirm.confirm({
            title: coreT({key: "ui.skills.help_title"}),
            message: `${coreT({key: "ui.skills.global_tab_hint_mobile"})}\n${coreT({key: "ui.skills.project_tab_hint_mobile"})}`,
            confirm: {label: coreT({key: "ui.common.understood"})},
        });
    };

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 + 动作位「新建」加号（点开浮窗菜单：
    // 新建技能 / 导入 ZIP），菜单位「?」（排法同 MCP 配置页）；多选态顶栏换「已选 N 项」+
    // 全选、返回键退出，底部胶囊「删除 / 导出」两颗（删除在前，danger 在前惯例；导出仅
    // 恰好选中 1 个有效技能时可用，onPress 内再以 valid 过滤兜底）。
    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                showMenu: true,
                menuIcon: <HelpIcon color={tokens.primary} />,
                onMenu: showHelp,
                action: (
                    <PopoverMenu visible={createMenuOpen} onClose={() => setCreateMenuOpen(false)} testID="skills-settings-create-menu" items={[
                        {label: coreT({key: 'ui.skills.new_title'}), line: 'plus-square', testID: 'skills-settings-create-new', onPress: () => { setCreateMenuOpen(false); navigation.navigate('SkillForm', {mode: 'create', fromTab: tab}); }},
                        {
                            label: coreT({key: 'ui.skills.menu_import_zip'}),
                            line: 'import',
                            testID: 'skills-settings-create-import',
                            onPress: () => {
                                setCreateMenuOpen(false);
                                // 「导入 ZIP」：先选 zip（预检 + 读出预填值），成功写载荷槽再进导入表单页。
                                void pickZip().then(result => {
                                    if (result.kind === 'cancelled') {
                                        return;
                                    }
                                    if (result.kind === 'failed') {
                                        showToast(result.message, {kind: 'error'});
                                        return;
                                    }
                                    skillImportSlot.set(result.payload);
                                    navigation.navigate('SkillForm', {mode: 'import', fromTab: tab});
                                });
                            },
                        },
                    ]}>
                        <IconButton line="plus-square" tone="primary" onPress={() => setCreateMenuOpen(true)} accessibilityLabel={coreT({key: 'ui.skills.new_title'})} testID="skills-settings-new" />
                    </PopoverMenu>
                ),
            }}
            allIds={rows.map(row => rowKey(row))}
            actions={[
                {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: () => confirmDeleteRows(rows.filter(r => batch.isSelected(rowKey(r))))},
                {
                    key: 'export',
                    label: coreT({key: 'ui.skills.export_zip'}),
                    line: 'export',
                    disabled: batch.selectedCount !== 1 || !rows.some(r => batch.isSelected(rowKey(r)) && r.item.valid),
                    onPress: () => {
                        const targets = rows.filter(r => batch.isSelected(rowKey(r)) && r.item.valid);
                        if (targets.length === 1) {
                            void runSkillZipExport(targets[0]!);
                        }
                    },
                },
            ]}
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
            const exported = await Container.get('skills').exportZip(skillDir.value, {fileName: `${skill.name}.zip`});
            if (!exported.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), exported.error), {kind: 'error'});
                return;
            }
            if (exported.value.kind === 'completed') {
                showToast(coreT({key: "ui.common.zip_saved"}), {kind: 'success'});
            }
        } catch (error) {
            showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), error), {kind: 'error'});
        } finally {
            setZipBusy(false);
        }
    };

    /** 行的状态徽标（单徽标位收敛：失效档 > 被覆盖档 > 有效档；被覆盖文案并进小字）。 */
    const rowDecorations = (row: SkillRow): {badge?: string; badgeTone: BadgeTone; helpParts: (string | undefined)[]} => {
        const overridden = row.domain === 'global' && overriddenGlobalNames.has(row.name);
        const overriddenLabel = coreT({key: "ui.skills.overridden_tag"});
        const invalid = !row.item.valid;
        let badge: string | undefined;
        let badgeTone: BadgeTone = 'neutral';
        if (invalid) {
            badge = coreT({key: "ui.skills.invalid_tag", params: {reason: row.item.invalidReason != null ? coreT(row.item.invalidReason) : coreT({key: "ui.skills.invalid_default_reason"})}});
            badgeTone = 'error';
        } else if (overridden) {
            badge = overriddenLabel;
        } else {
            badge = coreT({key: 'ui.skills.valid_tag'});
            badgeTone = 'primary';
        }
        return {badge, badgeTone, helpParts: [overridden ? overriddenLabel : undefined, row.item.description || undefined]};
    };

    const emptyRows = rows.length === 0;
    const firstLoad = loading && emptyRows;

    // 页签行悬浮钉住（SettingsPage 的 topOverlay，与模型管理页同款）：页签卡片钉在滚动区
    // 上方、列表内容从它底下滚过；多选态整行页签禁用（切 tab 自动退出批量的语义不变）。
    // 「?」说明按钮在顶栏动作位（挨着「新建」），行里只有页签。
    const tabRow = (
        <FloatingTabRow
            options={TAB_OPTIONS}
            value={tab}
            disabled={batch.active}
            onChange={next => { setTab(next); batch.exit(); }}
            testIDPrefix="skills-settings-tab"
            testID="skills-settings-tabs"
        />
    );

    let content: React.ReactNode;
    if (firstLoad) {
        content = <ListStateView kind="loading" testID="skills-settings-state" />;
    } else if (emptyRows) {
        content = <ListStateView kind="empty" testID="skills-settings-state" message={EMPTY_MESSAGES[tab]} actionLabel={coreT({key: "ui.skills.new_title"})} onAction={() => navigation.navigate('SkillForm', {mode: 'create', fromTab: tab})} />;
    } else if (tab === 'project') {
        // 项目 tab 按项目分卡：一个项目一张分组卡——卡头用表单分组头（PreferenceGroupHeader：
        // 项目名做分组标题，不带左侧图标，44 高；右侧「N 个技能」小字；右侧不带小图标——
        // 它在该组件里的语义是「当前值」（如认证方式），这里没有说得通的含义），卡身每个技能
        // 一行（图标、名称、描述小字、行尾启用开关），头与首行之间细线由组画；
        // 多选态卡头不动，行尾开关换勾选圈。
        content = projects.filter(project => projectSkills.some(row => row.projectId === project.id)).map(project => {
            const projectRows = projectSkills.filter(row => row.projectId === project.id);
            return (
                <PreferenceGroup key={project.id} testID={`skills-settings-group-${project.name}`}>
                    <PreferenceGroupHeader
                        testID={`skills-settings-group-header-${project.name}`}
                        title={project.name}
                        status={coreT({key: 'ui.skills.skill_count', params: {count: String(projectRows.length)}})}
                    />
                    {projectRows.map(row => {
                        const key = rowKey(row);
                        const rowTestID = `skills-settings-row-${row.name}`;
                        const aria = coreT({key: "ui.skills.skill_aria", params: {name: row.name}});
                        const {badge, badgeTone, helpParts} = rowDecorations(row);
                        return (
                            <ListRow
                                key={key}
                                testID={rowTestID}
                                accessibilityLabel={aria}
                                line="doc"
                                tintByName={row.name}
                                title={row.item.displayName ?? row.name}
                                help={helpParts.filter(part => part != null).join(' · ') || undefined}
                                badge={badge}
                                badgeTone={badgeTone}
                                trailing={batch.active ? <BatchCheckbox checked={batch.isSelected(key)} onToggle={() => batch.toggle(key)} accessibilityLabel={aria} testID={`${rowTestID}-check`} /> : row.item.valid ? (
                                    // 行尾启用开关：正极性直读 !item.disabled；无效技能不显示开关。
                                    <PreferenceSwitch
                                        value={!row.item.disabled}
                                        onChange={next => { void toggleLoad(row, next); }}
                                        accessibilityLabel={coreT({key: row.domain === 'global' ? 'ui.skills.load_switch_aria_global' : 'ui.skills.load_switch_aria', params: {name: row.name}})}
                                        testID={`${rowTestID}-switch`}
                                    />
                                ) : undefined}
                                onPress={() => {
                                    if (batch.active) {
                                        batch.toggle(key);
                                    } else if (row.item.valid) {
                                        // 有效行进编辑页；无效行整行不可点（onPress 落空，不进编辑页）。
                                        openEditor(row);
                                    }
                                }}
                                onLongPress={() => batch.longPress(key)}
                            />
                        );
                    })}
                </PreferenceGroup>
            );
        });
    } else {
        content = <View>{globalRows.map(row => {
            const key = rowKey(row);
            const rowTestID = `skills-settings-row-${row.name}`;
            const aria = coreT({key: "ui.skills.skill_aria", params: {name: row.name}});
            const {badge, badgeTone, helpParts} = rowDecorations(row);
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
                        } else if (row.item.valid) {
                            // 有效行进编辑页；无效行整行不可点（onPress 落空，不进编辑页）。
                            openEditor(row);
                        }
                    }}
                    // 始终传回调：多选态下长按松手若回调消失，RN 手势会退回触发 onPress 把刚勾上的行点掉；batch.longPress 在多选态不响应。
                    onLongPress={() => batch.longPress(key)}
                    badges={badge ? <Badge tone={badgeTone} variant="soft">{badge}</Badge> : undefined}
                    trailing={batch.active ? <BatchCheckbox checked={batch.isSelected(key)} onToggle={() => batch.toggle(key)} accessibilityLabel={aria} testID={`${rowTestID}-check`} /> : row.item.valid ? (
                        // 行尾启用开关：正极性直读 !item.disabled；无效技能不显示开关。
                        <PreferenceSwitch
                            value={!row.item.disabled}
                            onChange={next => { void toggleLoad(row, next); }}
                            accessibilityLabel={coreT({key: row.domain === 'global' ? 'ui.skills.load_switch_aria_global' : 'ui.skills.load_switch_aria', params: {name: row.name}})}
                            testID={`${rowTestID}-switch`}
                        />
                    ) : undefined}
                />
            );
        })}</View>;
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
        </>
    );
}
