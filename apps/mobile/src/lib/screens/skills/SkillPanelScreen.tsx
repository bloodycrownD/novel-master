/**
 * 会话技能面板：当前项目合并视图（全局 ∪ 项目、同名项目覆盖）。
 *
 * - 列表行：技能名 + 域徽标三态 + 无效原因（进小字）+ 描述 + 启用开关；
 *   开关写当前项目的负清单（关闭只影响当前项目）。
 * - 点行（开关区域外）进技能详情页；关闭态或失效行点击不进详情（失效行的
 *   开关本身禁用）；「新建」在顶栏动作位。
 */
import React, {useCallback, useEffect, useRef, useState, type ReactNode} from 'react';
import {RefreshControl, StyleSheet, View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {EffectiveSkill} from '@novel-master/core/skills';
import {AppErrorOps} from '@novel-master/core/errors';
import {NewSkillModal} from '@/lib/components/skills/NewSkillModal';
import {SkillUi} from '@/lib/components/skills/skill-ui';
import {IconButton} from '@/ui/button/IconButton';
import {Badge} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useStackOverrideSetter} from '@/lib/hooks/common/HeaderContext';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast} from '@/ui/toast/toast-context';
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

    // 顶栏与页面同底色：「新建」在动作位（打开新建弹窗）。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        setStackOverride({
            blendWithPage: true,
            action: <IconButton line="plus-square" tone="primary" onPress={() => setCreateOpen(true)} accessibilityLabel={coreT({key: "ui.skills.new_title"})} testID="skill-panel-new" />,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride]);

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
            // 每条技能一张独立卡片（与服务商列表同款）；域标签放徽标位，行尾是启停开关。
            <View style={styles.list}>
                {skills.map(item => {
                    // 失效原因并进小字，徽标位留给域标签。
                    const helpParts = [item.description || undefined, item.valid ? undefined : coreT({key: "ui.skills.invalid_tag", params: {reason: item.invalidReason != null ? coreT(item.invalidReason) : coreT({key: "ui.skills.invalid_default_reason"})}})];
                    const label = coreT({key: "ui.skills.skill_aria", params: {name: item.name}});
                    return (
                        <ListCard
                            key={`${item.domain}:${item.name}`}
                            testID={`skill-panel-row-${item.name}`}
                            accessibilityLabel={label}
                            line="doc"
                            tintByName={item.name}
                            title={item.name}
                            subtitle={helpParts.filter(part => part != null).join(' · ') || undefined}
                            badges={<Badge tone="primary" variant="soft">{SkillUi.domainBadgeLabel(item.domain, item.overridden)}</Badge>}
                            // 关闭 / 失效行不进详情（与原 ListRow 整行禁用同一语义；开关自身的禁用态不受影响）。
                            onPress={() => {
                                if (item.disabled || !item.valid) {
                                    return;
                                }
                                openDetail(item);
                            }}
                            trailing={<PreferenceSwitch value={!item.disabled} onChange={next => toggleDisabled(item, next).catch(() => undefined)} disabled={!item.valid} accessibilityLabel={label} testID={`skill-panel-switch-${item.name}`} />}
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <>
            <SettingsPage testID="skill-panel" refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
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

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
});
