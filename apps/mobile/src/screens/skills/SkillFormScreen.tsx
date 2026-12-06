/**
 * 技能表单页（风格稿 skill-forms 1A/1B/1D/2A/2B）：新建 / 导入 ZIP / 编辑信息三模式同页。
 *
/**
 * 技能表单页（风格稿 skill-forms 1A/1B/1D/2A/2B）：新建 / 导入 ZIP / 编辑信息三模式同页。
 *
 * - create/import：「范围」分段按钮（进入按来源页签自动选好；会话面板入口带
 *   defaultProjectId 预选所属项目、仍可换）+「基本信息」（展示名必填、技能名称
 *   可编辑——展示名变化时自动生成建议值填入，用户手改过就不再覆盖、清空后恢复
 *   跟随；描述长文本盒）。导入模式多最上面一张「压缩包」卡（点行重新选 zip，
 *   重选后按新包预填，名称恢复跟随）；创建/导入成功后 replace 进技能详情页。
 * - edit：范围卡只读（无分段），技能名称与展示名、描述都可改；改名走
 *   updateSkillInfo 的 newName（核心层做目录迁移 + SKILL.md 重写 + 保留名门 +
 *   域内查重）；保存只提交真正变更的字段（新名称与原名称相同不算改名；无改动
 *   直接退出），失败就地报错（核心层返回的文案），成功 toast 后退出。
 * - 名称查重 / 非法 / 落盘失败就地报错（表单下方一行红字），不弹系统框；非法名
 *   在名称弹窗内就拦住不让提交。
 * - 顶栏只有返回与标题（无右上角文字按钮）；底部胶囊一颗主按钮（创建/导入/保存，
 *   必填没填好或无改动时置灰），复用 ui/batch 的 BatchActionCapsule。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation, useRoute, type RouteProp} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import type {ChatProject} from '@novel-master/core/chat';
import {Path} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/vfs';
import {NewSkillDoc, SkillName, type SkillDomain, type SkillListItem} from '@novel-master/core/skills';
import {BatchActionCapsule, type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';
import {useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceGroupHeader} from '@/ui/preference-row/PreferenceGroupHeader';
import {PreferenceLongTextBoxRow} from '@/ui/preference-row/PreferenceLongTextBoxRow';
import {PreferencePickerRow, type PreferencePickerItem} from '@/ui/preference-row/PreferencePickerRow';
import {PreferenceRow} from '@/ui/preference-row/PreferenceRow';
import {PreferenceSegmentRow} from '@/ui/preference-row/PreferenceSegmentRow';
import {PreferenceTextRow} from '@/ui/preference-row/PreferenceTextRow';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {SkillFrontMatterValues} from '@/lib/logic/skills/skill-ui';
import {suggestSkillName} from '@/lib/logic/skills/skill-name-suggest';
import {skillImportSlot, type SkillImportPayload} from '@/lib/hooks/skills/skill-import-callback';
import {useSkillZipPick} from '@/lib/hooks/skills/use-skill-zip-pick';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type FormRoute = RouteProp<RootStackParamList, 'SkillForm'>;

/** 范围分段选项：全局 / 项目（复用域徽标的两个词）。 */
const SCOPE_OPTIONS: ReadonlyArray<{value: 'global' | 'project'; label: string}> = [
    {value: 'global', label: coreT({key: 'ui.skills.domain_tag_global'})},
    {value: 'project', label: coreT({key: 'ui.skills.domain_tag_project'})},
];

export function SkillFormScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<FormRoute>();
    const {mode, fromTab, defaultProjectId, domain: editDomain, name: editName, projectId: editProjectId} = route.params;
    const insets = useSafeAreaInsets();
    // 底部胶囊悬浮在内容之上：滚动区末尾留出它占的高度，最后一组才不被盖住。
    const capsuleInset = useBatchModeBottomInset(true);

    const [projects, setProjects] = useState<ChatProject[]>([]);
    const [scope, setScope] = useState<'global' | 'project'>(fromTab ?? 'global');
    const [projectId, setProjectId] = useState(defaultProjectId ?? '');
    const [creating, setCreating] = useState(false);
    const [error, setError] = useState<string | undefined>();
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
        void (async () => {
            try {
                const list = await Services.get().skills.projects.list();
                if (cancelled) {
                    return;
                }
                setProjects(list);
                if (mode !== 'edit') {
                    setProjectId(prev => (prev !== '' && list.some(project => project.id === prev) ? prev : list[0]?.id ?? ''));
                }
            } catch {
                if (!cancelled) {
                    setProjects([]);
                }
            }
        })();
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
        void (async () => {
            setLoading(true);
            try {
                const list = await Services.get().skills.service().listSkills(editDomain === 'global' ? 'global' : {projectId: editProjectId!});
                // nm-throw: keep — UI 回调解包边界：失败位转 throw 交本地 catch toast（React 回调，调用方改不动）
                if (list.kind === 'failed') throw list.error;
                if (cancelled || list.kind !== 'completed') {
                    return;
                }
                const found = list.value.find(entry => entry.name === editName) ?? null;
                setItem(found);
                if (found != null) {
                    setDisplayName(found.displayName ?? '');
                    setDescription(found.description ?? '');
                } else {
                    showToast(coreT({key: 'ui.skills.missing_toast'}));
                    navigation.goBack();
                }
            } catch (cause) {
                showToast(ToastMessage.toast(coreT({key: 'ui.skills.load_failed'}), cause), {kind: 'error'});
                navigation.goBack();
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        })();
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
    // 非法名就地报错（空名不算非法：留空待填，按钮置灰引导）；名称必填，空名不能提交。
    const nameInvalid = skillName !== '' && SkillName.validate(skillName) != null;
    const nameMissing = skillName === '';
    const projectMissing = mode !== 'edit' && scope === 'project' && projectId === '';
    const descriptionMissing = mode !== 'edit' && description.length === 0;
    const importMissing = mode === 'import' && imported == null;
    // 展示名必填 + 名称已填且合法 + 项目域选了项目 + 描述必填 + 导入已带包；编辑模式无改动置灰
    // （新名称与原名称相同不算改名）。
    const dirty = mode !== 'edit' || displayName !== (item?.displayName ?? '') || description !== (item?.description ?? '') || skillName !== editName;
    const canSubmit = !creating && !picking && displayNameFilled && !nameMissing && !nameInvalid && !projectMissing && !descriptionMissing && !importMissing && dirty;

    /** 就地报错（不弹系统框）：名称生成失败展示校验文案，其余为提交期失败。 */
    let inlineError: string | undefined;
    if (nameInvalid) {
        inlineError = coreT(SkillName.validate(skillName)!);
    } else {
        inlineError = error;
    }

    /** 换 zip：重选后按新包预填展示名与描述（与入口预填同一口径）。 */
    const reimport = useCallback(async () => {
        const result = await pick();
        if (result.kind === 'cancelled') {
            return;
        }
        if (result.kind === 'failed') {
            setError(result.message);
            return;
        }
        setImported(result.payload);
        setDisplayName(result.payload.preview.name ?? '');
        setDescription(result.payload.preview.description ?? '');
        // 名称恢复随新包展示名建议（用户对旧包的手改不延续）。
        setNameTouched(false);
        setError(undefined);
    }, [pick]);

    /** 新建 / 导入：查重 → 导入先过保留名门（CR D-1）→ 落盘 → 成功 replace 进详情页。 */
    const submitCreate = useCallback(async () => {
        setCreating(true);
        setError(undefined);
        try {
            const domainArg: SkillDomain = scope;
            const projectArg = scope === 'project' ? projectId : undefined;
            // 域内查重：同名技能已存在时拒绝（整包覆盖语义只在复制链路，新建不覆盖）
            const existing = await Services.get().skills.service().listSkills(scope === 'global' ? 'global' : {projectId});
            if (existing.kind === 'failed') {
                setError(existing.error.message);
                return;
            }
            // listSkills 未注入 hooks：中断分支不可达；真出现时按「本次不创建」收尾。
            if (existing.kind !== 'completed') {
                return;
            }
            if (existing.value.some(entry => entry.name === skillName)) {
                setError(coreT({key: 'ui.skills.domain_name_conflict', params: {name: skillName}}));
                return;
            }
            if (imported != null) {
                // ZIP 是第二条新建通道（不经 writeSkillFile 的 D2② 门）：落盘前先过
                // 保留名校验，拒绝时不落盘。目录的树内绝对路径按业务编号经核心层
                // VfsRoots 取技能根再 join 名字（单源，不自拼）。
                const reserved = await Services.get().skills.service().assertSkillNameNotReservedForCreate(domainArg, skillName, projectArg);
                if (!reserved.ok) {
                    setError(reserved.error.message);
                    return;
                }
                const skillDir = Path.join(VfsRoots.skillRoot(domainArg, projectArg), skillName);
                if (!skillDir.ok) {
                    setError(skillDir.error.message);
                    return;
                }
                const zipImport = await Services.get().skills.vfsIo.import({format: 'zip', targetDir: skillDir.value, bytes: imported.bytes, fileName: '', overwriteConfirmed: true});
                if (!zipImport.ok) {
                    setError(zipImport.error.message);
                    return;
                }
                // 表单值与 zip 元数据不一致时重写 SKILL.md front matter（保留正文）；
                // 展示名相对预填基线有变才写 displayName 字段。
                const displayNameChanged = displayName !== (imported.preview.name ?? '');
                if (imported.preview.name !== skillName || imported.preview.description !== description || displayNameChanged) {
                    const doc = SkillFrontMatterValues.rewrite(imported.preview.skillMd!, {
                        ...(imported.preview.name !== skillName ? {name: skillName} : {}),
                        ...(imported.preview.description !== description ? {description} : {}),
                        ...(displayNameChanged ? {displayName} : {}),
                    });
                    await Services.get().skills.service().writeSkillFile({domain: domainArg, name: skillName, path: 'SKILL.md', content: doc, projectId: projectArg});
                }
            } else {
                // 手进创建：仅含 SKILL.md 的新目录；展示名与目录名不同才补 displayName 字段。
                let doc = NewSkillDoc.build(skillName, description, 'mobile');
                if (displayName !== skillName) {
                    doc = SkillFrontMatterValues.rewrite(doc, {displayName});
                }
                await Services.get().skills.service().writeSkillFile({domain: domainArg, name: skillName, path: 'SKILL.md', content: doc, projectId: projectArg});
            }
            showToast(coreT({key: 'ui.common.created'}), {kind: 'success'});
            navigation.replace('SkillDetail', {
                domain: scope,
                name: skillName,
                ...(scope === 'project' && projectId !== '' ? {projectId} : {}),
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setCreating(false);
        }
    }, [scope, projectId, skillName, imported, displayName, description, navigation, showToast]);

    /** 编辑保存：只提交真正变更的字段（改名走 newName，核心层返回文案就地报错）；无改动直接退出。 */
    const submitEdit = useCallback(async () => {
        const nameChanged = skillName !== editName;
        const displayNameChanged = displayName !== '' && displayName !== (item?.displayName ?? '');
        const descChanged = description !== (item?.description ?? '');
        if (!nameChanged && !displayNameChanged && !descChanged) {
            navigation.goBack();
            return;
        }
        setCreating(true);
        setError(undefined);
        try {
            const targetRef = {
                domain: editDomain as SkillDomain,
                name: editName!,
                ...(editDomain === 'project' && editProjectId != null ? {projectId: editProjectId} : {}),
            };
            const updated = await Services.get().skills.service().updateSkillInfo(targetRef, {
                ...(nameChanged ? {newName: skillName} : {}),
                ...(displayNameChanged ? {displayName} : {}),
                ...(descChanged ? {description} : {}),
            });
            if (!updated.ok) {
                // 核心层文案就地报错（重名 / 保留名 / 内置技能改名等）。
                setError(updated.error.message);
                return;
            }
            showToast(coreT({key: 'ui.skills.info_saved'}), {kind: 'success'});
            navigation.goBack();
        } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
        } finally {
            setCreating(false);
        }
    }, [skillName, displayName, description, item, editDomain, editName, editProjectId, navigation, showToast]);

    const submit = useCallback(() => {
        if (!canSubmit) {
            return;
        }
        if (mode === 'edit') {
            submitEdit().catch(() => undefined);
            return;
        }
        submitCreate().catch(() => undefined);
    }, [canSubmit, mode, submitCreate, submitEdit]);

    // 顶栏：返回箭头 + 标题（新建技能 / 导入技能 / 编辑=技能展示名），无动作位。
    let title: string;
    if (mode === 'create') {
        title = coreT({key: 'ui.skills.new_title'});
    } else if (mode === 'import') {
        title = coreT({key: 'ui.skills.import_title'});
    } else {
        title = displayName !== '' ? displayName : editName ?? '';
    }
    const setStackOverride = useStackOverrideSetter();
    const syncHeader = useCallback(() => {
        setStackOverride({title});
        return () => setStackOverride(undefined);
    }, [setStackOverride, title]);
    useFocusEffect(syncHeader);

    // 底部胶囊一颗主按钮（图标在上文字在下，复用批量胶囊）；置灰条件见 canSubmit / dirty。
    let submitAction: BatchCapsuleAction;
    if (mode === 'edit') {
        submitAction = {key: 'save', label: coreT({key: 'ui.common.save'}), line: 'check', onPress: submit, disabled: !canSubmit};
    } else if (mode === 'import') {
        submitAction = {key: 'import', label: coreT({key: 'ui.common.import'}), line: 'import', onPress: submit, disabled: !canSubmit};
    } else {
        submitAction = {key: 'create', label: coreT({key: 'ui.common.create'}), line: 'plus', onPress: submit, disabled: !canSubmit};
    }

    const projectItems = useMemo<PreferencePickerItem<string>[]>(() => projects.map(project => ({value: project.id, label: project.name})), [projects]);
    const scopeProjectId = mode === 'edit' ? editProjectId : projectId;
    const selectedProjectName = projects.find(project => project.id === scopeProjectId)?.name;

    if (mode === 'edit' && loading && item == null) {
        return (
            <View style={[styles.fill, {backgroundColor: tokens.background}]}>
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
                <PreferenceGroup testID="skill-form-scope">
                    <PreferenceGroupHeader title={coreT({key: 'ui.skills.scope_section'})} testID="skill-form-scope-header" />
                    {mode === 'edit' ? (
                        <>
                            <PreferenceRow
                                testID="skill-form-scope-value"
                                accessibilityLabel={coreT({key: 'ui.skills.scope_section'})}
                                title={coreT({key: 'ui.skills.scope_section'})}
                                value={coreT({key: editDomain === 'global' ? 'ui.skills.global_tab' : 'ui.skills.project_tab'})}
                            />
                            {editDomain === 'project' ? (
                                <PreferenceRow testID="skill-form-project-value" accessibilityLabel={coreT({key: 'ui.skills.project_label'})} title={coreT({key: 'ui.skills.project_label'})} value={selectedProjectName ?? ''} />
                            ) : null}
                        </>
                    ) : (
                        <>
                            <PreferenceSegmentRow
                                testID="skill-form-scope-segment"
                                accessibilityLabel={coreT({key: 'ui.skills.scope_section'})}
                                title={coreT({key: 'ui.skills.scope_section'})}
                                options={SCOPE_OPTIONS}
                                preference={{mode: 'draft', value: scope, onChange: next => { setScope(next); setError(undefined); }}}
                            />
                            {scope === 'project' ? (
                                <PreferencePickerRow
                                    testID="skill-form-project"
                                    accessibilityLabel={coreT({key: 'ui.skills.project_label'})}
                                    title={coreT({key: 'ui.skills.project_label'})}
                                    items={projectItems}
                                    sheetTitle={coreT({key: 'ui.skills.project_picker_title'})}
                                    preference={{mode: 'draft', value: projectId, onChange: next => { setProjectId(next); setError(undefined); }}}
                                />
                            ) : null}
                        </>
                    )}
                </PreferenceGroup>
                <PreferenceGroup testID="skill-form-basic">
                    <PreferenceGroupHeader title={coreT({key: 'ui.skills.basic_section'})} testID="skill-form-basic-header" />
                    <PreferenceTextRow
                        testID="skill-form-display-name"
                        accessibilityLabel={coreT({key: 'ui.skills.display_name_label'})}
                        title={coreT({key: 'ui.skills.display_name_label'})}
                        placeholder={coreT({key: 'ui.skills.display_name_hint'})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        preference={{mode: 'draft', value: displayName, onChange: setDisplayName}}
                    />
                    <PreferenceTextRow
                        testID="skill-form-skill-name"
                        accessibilityLabel={coreT({key: 'ui.skills.skill_name_label'})}
                        title={coreT({key: 'ui.skills.skill_name_label'})}
                        placeholder={coreT({key: 'ui.skills.name_placeholder'})}
                        autoCapitalize="none"
                        autoCorrect={false}
                        validate={value => {
                            // 空串放行（= 留空待填 / 恢复跟随），非法字符集弹窗内就拦。
                            if (value === '') {
                                return undefined;
                            }
                            const invalid = SkillName.validate(value);
                            return invalid != null ? coreT(invalid) : undefined;
                        }}
                        preference={{mode: 'draft', value: skillName, onChange: next => { setSkillName(next); setNameTouched(mode !== 'edit' && next !== ''); }}}
                    />
                    <PreferenceLongTextBoxRow
                        testID="skill-form-description"
                        accessibilityLabel={coreT({key: 'ui.common.description'})}
                        title={coreT({key: 'ui.common.description'})}
                        placeholder={coreT({key: 'ui.skills.desc_hint'})}
                        preference={{mode: 'draft', value: description, onChange: setDescription}}
                    />
                </PreferenceGroup>
                {inlineError != null ? <Text testID="skill-form-error" style={[styles.error, {color: tokens.danger}]}>{inlineError}</Text> : null}
            </SettingsPage>
            <BatchActionCapsule testIDPrefix="skill-form" actions={[submitAction]} insetsBottom={insets.bottom} />
        </>
    );
}

const styles = StyleSheet.create({
    fill: {flex: 1},
    error: {fontSize: 12, lineHeight: 16, paddingHorizontal: 6},
});
