/**
 * 会话技能面板：当前项目合并视图（全局 ∪ 项目、同名项目覆盖）。
 *
 * - 列表行：技能名 + 域徽标三态 + 无效原因（进小字）+ 描述 + 启用开关；
 *   开关写当前项目的注册表行（关闭只影响当前项目）。
 * - 开关禁用两档：失效行（valid:false）；「因全局关闭而关闭」的条目
 *   （disabledByGlobal——全局技能被全局页签关闭后拨「开」只会写本项目行、
 *   条目仍关闭，开关会弹回，故置不可拨；全局启停入口在管理页全局页签）。
 * - 点行（开关区域外）进技能详情页；关闭态或失效行点击不进详情；
 *   「新建」在顶栏动作位。
 */
import React, {useCallback, useEffect, useRef, type ReactNode} from 'react';
import {RefreshControl, View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {EffectiveSkill} from '@novel-master/core/model/skills';
import {AppErrorOps} from '@novel-master/core/common';
import {SkillUi} from '@/lib/logic/skills/skill-ui';
import {IconButton} from '@/ui/button/IconButton';
import {Badge} from '@/ui/badge/Badge';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useStackOverrideSetter} from '@/components/context/HeaderContext';
import {Services} from '@/lib/service/registry';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {skillPanelStyles as styles} from '@/styles/screens/skills/SkillPanelScreen.styles';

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
            const list = await Services.get('skills').service().effectiveSkills(projectId);
            if (!list.ok) {
                // 与服务层向 NOT_FOUND 语义对齐：技能根目录不存在 = 空列表
                if (AppErrorOps.is(list.error, 'VFS_NOT_FOUND')) {
                    return [];
                }
                // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（error 态 + onError toast）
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

    /** 「新建」入口：进 SkillForm 表单页（项目域、预选当前项目但仍可换）。 */
    const openCreateForm = useCallback(() => {
        navigation.navigate('SkillForm', {mode: 'create', fromTab: 'project', defaultProjectId: projectId});
    }, [navigation, projectId]);

    // 顶栏与页面同底色：「新建」在动作位（进新建表单页）。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        setStackOverride({
            blendWithPage: true,
            action: <IconButton line="plus-square" tone="primary" onPress={openCreateForm} accessibilityLabel={coreT({key: "ui.skills.new_title"})} testID="skill-panel-new" />,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, openCreateForm]);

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
                // 乐观翻转先行；写库失败回滚——业务失败（Result.err resolve）与 reject 都
                // 进 catch（核心层失败分支不 throw，不解包就会乐观态滞留）。
                const r = await Services.get('skills').service().setDisabled({projectId}, skill.name, !nextEnabled);
                if (!r.ok) throw r.error; // nm-throw: keep — 本项目约定：UI 回调解包边界，失败位转 throw 交 catch 回滚 + toast（乐观翻转靠 catch 复位；React 回调，调用方改不动）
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
        content = <ListStateView kind="empty" testID="skill-panel-state" message={coreT({key: "ui.skills.panel_empty_mobile"})} actionLabel={coreT({key: "ui.skills.new_title"})} onAction={openCreateForm} />;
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
                            // 开关禁用两档：失效行；「因全局关闭而关闭」的条目（拨开也弹回，
                            // 见文件头）。其余条目（含仅被本项目行关闭的）可拨，写当前项目行。
                            trailing={<PreferenceSwitch value={!item.disabled} onChange={next => toggleDisabled(item, next).catch(() => undefined)} disabled={!item.valid || item.disabledByGlobal} accessibilityLabel={label} testID={`skill-panel-switch-${item.name}`} />}
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <SettingsPage testID="skill-panel" refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
            {content}
        </SettingsPage>
    );
}
