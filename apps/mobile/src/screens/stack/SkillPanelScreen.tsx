/**
 * 会话技能面板：当前项目合并视图（全局 ∪ 项目、同名项目覆盖）。
 *
 * - 列表行：技能名 + 域徽标三态 + 无效标签（含原因）+ 描述 + 启用开关；
 *   开关写当前项目的负清单（关闭只影响当前项目）。
 * - 点行（开关区域外）进技能详情页；关闭态行整体弱化。
 */
import React, {useCallback, useRef, useState} from 'react';
import {
    ActivityIndicator,
    FlatList,
    Pressable,
    RefreshControl,
    StyleSheet,
    Switch,
    Text,
    View,
} from 'react-native';
import {
    useFocusEffect,
    useNavigation,
    useRoute,
} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {EffectiveSkill} from '@novel-master/core/skills';
import {AppErrorOps} from '@novel-master/core/errors';
import {NewSkillModal} from '@/components/skills/NewSkillModal';
import {SkillUi} from '@/components/skills/skill-ui';
import {SecondaryButton} from '@/components/ui/Buttons';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {useRuntime} from '@/hooks/useRuntime';
import type {RootStackParamList} from '@/navigation/types';
import {listScreenStyles} from '@/screens/shared/list-screen-styles';
import {useTheme} from '@/theme/ThemeProvider';
import {useToast} from '@/components/chrome/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type PanelRoute = RouteProp<RootStackParamList, 'SkillPanel'>;

const EMPTY_SKILLS: EffectiveSkill[] = [];

export function SkillPanelScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const runtime = useRuntime();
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
            const list = await runtime.skills().effectiveSkills(projectId);
            if (!list.ok) {
                // 与服务层向 NOT_FOUND 语义对齐：技能根目录不存在 = 空列表
                if (AppErrorOps.is(list.error, 'VFS_NOT_FOUND')) {
                    return [];
                }
                // nm-throw: keep — fetcher 槽位契约：抛错由 useFocusListReload 收进 error 态（onError toast）
                throw list.error;
            }
            return list.value;
        }, [runtime, projectId]),
        fallbackValue: EMPTY_SKILLS,
        focusSilent: true,
        onError: useCallback(
            (cause: unknown) => {
                showToast(ToastMessage.toast(coreT({key: "ui.skills.load_failed"}), cause));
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
                await runtime.skills().setDisabled(projectId, skill.name, !nextEnabled);
            } catch (error) {
                flip(!nextEnabled);
                showToast(ToastMessage.toast(nextEnabled ? coreT({key: "ui.skills.enable_failed"}) : coreT({key: "ui.skills.disable_failed"}), error));
            } finally {
                togglingRef.current = false;
            }
        },
        [runtime, projectId, showToast],
    );

    const openDetail = (skill: EffectiveSkill) => {
        // 面板是合并视图：同名项目副本覆盖时跳项目域原件，否则按条目自身域
        navigation.navigate('SkillDetail', {
            domain: skill.domain,
            name: skill.name,
            ...(skill.domain === 'project' ? {projectId} : {}),
        });
    };

    return (
        <View style={[listScreenStyles.root, {backgroundColor: tokens.background}]}>
            {loading && skills.length === 0 ? (
                <ActivityIndicator
                    style={listScreenStyles.loader}
                    color={tokens.primary}
                />
            ) : (
                <FlatList
                    data={skills}
                    keyExtractor={item => `${item.domain}:${item.name}`}
                    contentContainerStyle={styles.listContent}
                    refreshControl={
                        <RefreshControl refreshing={loading} onRefresh={() => reload()} />
                    }
                    ListEmptyComponent={
                        <View style={styles.empty}>
                            <Text style={[styles.emptyText, {color: tokens.textSecondary}]}>
                                {coreT({key: "ui.skills.panel_empty_mobile"})}
                            </Text>
                            <SecondaryButton
                                label={coreT({key: "ui.skills.new_title"})}
                                tokens={tokens}
                                onPress={() => setCreateOpen(true)}
                            />
                        </View>
                    }
                    renderItem={({item}) => (
                        <Pressable
                            testID={`skill-panel-row-${item.name}`}
                            style={[
                                styles.row,
                                {
                                    backgroundColor: tokens.surface,
                                    borderColor: tokens.borderLight,
                                },
                                (item.disabled || !item.valid) && styles.rowDimmed,
                            ]}
                            onPress={() => openDetail(item)}
                            accessibilityLabel={coreT({key: "ui.skills.skill_aria", params: {name: item.name}})}
                        >
                            <View style={styles.rowBody}>
                                <View style={styles.titleRow}>
                                    <Text
                                        style={[styles.name, {color: tokens.text}]}
                                        numberOfLines={1}
                                    >
                                        {item.name}
                                    </Text>
                                    <Text
                                        style={[
                                            styles.badge,
                                            {
                                                color: SkillUi.domainBadgeColor(item.domain, tokens),
                                                borderColor: tokens.border,
                                            },
                                        ]}
                                    >
                                        {SkillUi.domainBadgeLabel(item.domain, item.overridden)}
                                    </Text>
                                    {!item.valid ? (
                                        <Text
                                            style={[styles.invalidTag, {color: tokens.danger}]}
                                            numberOfLines={1}
                                        >
                                            {coreT({key: "ui.skills.invalid_tag", params: {reason: item.invalidReason != null ? coreT(item.invalidReason) : coreT({key: "ui.skills.invalid_default_reason"})}})}
                                        </Text>
                                    ) : null}
                                </View>
                                {item.description ? (
                                    <Text
                                        style={[styles.description, {color: tokens.textSecondary}]}
                                        numberOfLines={2}
                                    >
                                        {item.description}
                                    </Text>
                                ) : null}
                            </View>
                            <Switch
                                value={!item.disabled}
                                disabled={!item.valid}
                                onValueChange={next =>
                                    toggleDisabled(item, next).catch(() => undefined)
                                }
                                trackColor={{false: tokens.border, true: tokens.primary}}
                            />
                        </Pressable>
                    )}
                />
            )}
            <NewSkillModal
                visible={createOpen}
                domain="project"
                defaultProjectId={projectId}
                onClose={() => setCreateOpen(false)}
                onCreated={target => {
                    showToast(coreT({key: "ui.common.created"}));
                    navigation.navigate('SkillDetail', {
                        domain: target.domain,
                        name: target.name,
                        ...(target.projectId != null ? {projectId: target.projectId} : {}),
                    });
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    listContent: {padding: 12, gap: 8, paddingBottom: 24},
    row: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: 10,
        borderWidth: StyleSheet.hairlineWidth,
    },
    rowDimmed: {opacity: 0.55},
    rowBody: {flex: 1, gap: 4},
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        flexWrap: 'wrap',
    },
    name: {fontSize: 15, fontWeight: '600'},
    badge: {
        fontSize: 11,
        borderWidth: StyleSheet.hairlineWidth,
        borderRadius: 4,
        paddingHorizontal: 5,
        paddingVertical: 1,
        overflow: 'hidden',
    },
    invalidTag: {fontSize: 11, flexShrink: 1},
    description: {fontSize: 13, lineHeight: 18},
    empty: {padding: 32, gap: 16, alignItems: 'center'},
    emptyText: {fontSize: 13, lineHeight: 20, textAlign: 'center'},
});
