/**
 * 会话技能面板：当前项目合并视图（全局 ∪ 项目、同名项目覆盖）。
 *
 * - 列表行：技能名 + 域徽标三态 + 无效原因（进小字）+ 描述 + 启用开关；
 *   开关写当前项目的负清单（关闭只影响当前项目）。
 * - 点行（开关区域外）进技能详情页；关闭态或失效行整体弱化。
 */
import React, {useCallback, useRef, useState, type ReactNode} from 'react';
import {RefreshControl} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {EffectiveSkill} from '@novel-master/core/skills';
import {AppErrorOps} from '@novel-master/core/errors';
import {NewSkillModal} from '@/components/skills/NewSkillModal';
import {SkillUi} from '@/components/skills/skill-ui';
import {IconButton} from '@/ui/button/IconButton';
import {ListRow} from '@/ui/list-card/ListRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceGroup} from '@/ui/preference-row/PreferenceGroup';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/navigation/types';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type PanelRoute = RouteProp<RootStackParamList, 'SkillPanel'>;

const EMPTY_SKILLS: EffectiveSkill[] = [];

export function SkillPanelScreen() {
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const route = useRoute<PanelRoute>();
    const {projectId} = route.params;

    // rows/loading/reload + 聚焦重载走共用 hook；聚焦返回静默刷新（不拉下拉指示器）。
    // NOT_FOUND（技能根目录尚不存在）= 空列表，不算错误；其他错误 toast（保持原语义）。
    const {
        rows: skills,
        loading,
        reload,
        setRows: setSkills,
    } = useFocusListReload<EffectiveSkill[]>({
        fetcher: useCallback(async () => {
            const list = await Services.get().skills.service().effectiveSkills(projectId);
            if (!list.ok) {
                // 与服务层向 NOT_FOUND 语义对齐：技能根目录不存在 = 空列表
                if (AppErrorOps.is(list.error, 'VFS_NOT_FOUND')) {
                    return [];
                }
                // nm-throw: keep — fetcher 槽位契约：抛错由 useFocusListReload 收进 error 态（onError toast）
                throw list.error;
            }
            return list.value;
        }, [projectId]),
        fallbackValue: EMPTY_SKILLS,
        focusSilent: true,
        onError: useCallback(
            (cause: unknown) => {
                showToast(ToastMessage.toast(coreT({key: "ui.skills.load_failed"}), cause), {kind: 'error'});
            },
            [showToast],
        ),
    });
    // 防连点用 ref：不驱动渲染，避免开关 disabled 灰态与 value 更量叠加造成抖动
    const togglingRef = useRef(false);
    const [createOpen, setCreateOpen] = useState(false);

    const toggleDisabled = useCallback(
        async (skill: EffectiveSkill, nextEnabled: boolean) => {
            if (togglingRef.current) {
                return;
            }
            togglingRef.current = true;
            // 乐观更新：拨动瞬间即翻转 value，失败再回滚（无中间灰态/回跳）
            const flip = (enabled: boolean) =>
                setSkills(prev =>
                    prev.map(s =>
                        s.name === skill.name ? {...s, disabled: !enabled} : s,
                    ),
                );
            flip(nextEnabled);
            try {
                await Services.get().skills.service().setDisabled(projectId, skill.name, !nextEnabled);
            } catch (error) {
                flip(!nextEnabled);
                showToast(ToastMessage.toast(nextEnabled ? coreT({key: "ui.skills.enable_failed"}) : coreT({key: "ui.skills.disable_failed"}), error), {kind: 'error'});
            } finally {
                togglingRef.current = false;
            }
        },
        [projectId, showToast, setSkills],
    );

    const openDetail = (skill: EffectiveSkill) => {
        // 面板是合并视图：同名项目副本覆盖时跳项目域原件，否则按条目自身域
        navigation.navigate('SkillDetail', {
            domain: skill.domain,
            name: skill.name,
            ...(skill.domain === 'project' ? {projectId} : {}),
        });
    };

    let content: ReactNode;
    if (loading && skills.length === 0) {
        content = <ListStateView kind="loading" testID="skill-panel-state" />;
    } else if (skills.length === 0) {
        content = <ListStateView kind="empty" testID="skill-panel-state" message={coreT({key: "ui.skills.panel_empty_mobile"})} actionLabel={coreT({key: "ui.skills.new_title"})} onAction={() => setCreateOpen(true)} />;
    } else {
        content = (
            <PreferenceGroup>
                {skills.map(item => {
                    // 失效原因并进小字，徽标位留给域标签。
                    const helpParts = [item.description || undefined, item.valid ? undefined : coreT({key: "ui.skills.invalid_tag", params: {reason: item.invalidReason != null ? coreT(item.invalidReason) : coreT({key: "ui.skills.invalid_default_reason"})}})];
                    const label = coreT({key: "ui.skills.skill_aria", params: {name: item.name}});
                    return (
                        <ListRow
                            key={`${item.domain}:${item.name}`}
                            testID={`skill-panel-row-${item.name}`}
                            accessibilityLabel={label}
                            line="doc"
                            tintByName={item.name}
                            title={item.name}
                            help={helpParts.filter(part => part != null).join(' · ') || undefined}
                            badge={SkillUi.domainBadgeLabel(item.domain, item.overridden)}
                            badgeTone="primary"
                            disabled={item.disabled || !item.valid}
                            onPress={() => openDetail(item)}
                            trailing={<PreferenceSwitch value={!item.disabled} onChange={next => toggleDisabled(item, next).catch(() => undefined)} disabled={!item.valid} accessibilityLabel={label} testID={`skill-panel-switch-${item.name}`} />}
                        />
                    );
                })}
            </PreferenceGroup>
        );
    }

    return (
        <>
            <SettingsPage testID="skill-panel" headerAction={<IconButton line="plus-square" tone="primary" onPress={() => setCreateOpen(true)} accessibilityLabel={coreT({key: "ui.skills.new_title"})} testID="skill-panel-new" />} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
                {content}
            </SettingsPage>
            <NewSkillModal
                visible={createOpen}
                domain="project"
                defaultProjectId={projectId}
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
        </>
    );
}
