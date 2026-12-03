/**
 * Agent registry list with context menu (rename, duplicate, delete).
 * 双 tab（主智能体 / 子智能体）：过滤口径统一走 core 的 agentModeMatchesTab；
 * 内置 general 子智能体在子 tab 以只读合成行展示（不可勾选、不可增删）。
 */
import React, {useCallback, useMemo, useState} from 'react';
import {ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/agent';
import type {AgentDefinition} from '@novel-master/core/agent';
import {Result, AppError} from '@novel-master/core/errors';
import {AgentModeTab, type AgentSettingsTab} from '@/config-forms/agent';
import * as storedConfig from '@novel-master/core/stored-config-validity';
import {BatchCheckbox} from '../batch/BatchCheckbox';
import {ManageHeader} from '../batch/ManageHeader';
import {BottomSheetMenu, type SheetMenuItem} from '../../ui/sheet/BottomSheetMenu';
import {SegmentedControl} from '../ui/SegmentedControl';
import {ElevatedCard} from '../ui/ElevatedCard';
import {PrimaryButton} from '../ui/Buttons';
import {TextPromptModal} from '../ui/TextPromptModal';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '../../navigation/types';
import {useTheme} from '../../theme/ThemeProvider';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {EntityIcon} from '../../utils/entity-icon';
import {AgentEditorFormState} from './agent-editor/useAgentEditorFormState';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;

interface AgentRow {
    id: string;
    name: string;
    def?: AgentDefinition;
    configInvalid?: boolean;
    /** 内置 general 合成行：只读展示，不参与批量勾选与增删改。 */
    builtin?: boolean;
    meta: string;
}

const AGENT_ICONS = ['🤖', '⚡', '📝', '🎯', '✨', '🚀'];

/**
 * 子 tab 头部合成的内置 general 行：运行时虚拟注入（registry 中无实体），
 * 点击进入只读详情（AgentEditor 的 general sentinel 分支）。
 */
const GENERAL_ROW: AgentRow = {
    id: 'general',
    name: DEFAULT_SUBAGENT_DEFINITION.name,
    def: DEFAULT_SUBAGENT_DEFINITION,
    builtin: true,
    // 双端文案对齐：desktop SettingsViews 合成行同款短文案；
    // 完整 description 留给编辑器详情页（initialDefinition）展示。
    meta: coreT({key: "ui.agent.general_note"}),
};

const TAB_HINTS: Record<AgentSettingsTab, string> = {
    primary: coreT({key: "ui.agent.list_primary_hint"}),
    subagent: coreT({key: "ui.agent.list_subagent_hint"}),
};

const EMPTY_TEXTS: Record<AgentSettingsTab, string> = {
    primary: coreT({key: "ui.agent.list_primary_empty"}),
    subagent: coreT({key: "ui.agent.list_subagent_empty"}),
};

function agentMeta(d: AgentDefinition, label: string, ws: boolean): string {
    const steps = d.runtime?.maxSteps ?? 20;
    const modelPart = ws ? coreT({key: "ui.agent.list_workspace_suffix", params: {label}}) : label;
    return `${modelPart} · ${coreT(storedConfig.AGENT_LIST_LABELS.maxSteps(steps))}`;
}

type Props = {
    /** 新建回调：携带当前 tab（Screen 层据此决定新定义的默认作用域）。 */
    onCreate?: (tab: AgentSettingsTab) => void;
};

export function AgentList({onCreate}: Props) {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const [tab, setTab] = useState<AgentSettingsTab>('primary');
    const [rows, setRows] = useState<AgentRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [menuAgentId, setMenuAgentId] = useState<string | undefined>();
    const [renamePrompt, setRenamePrompt] = useState<{agentId: string; initialName: string} | undefined>();
    const batch = useBatchSelection();

    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const dismissAllOverlays = useCallback(() => {
        setMenuAgentId(undefined);
        setRenamePrompt(undefined);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // nm-style: keep-local — 列表装载与工作区模型解析的状态链，内联回 useCallback 会让调用参数跨行
    const reloadAgentList = async (): Promise<Result<void, AppError>> => {
        setLoading(true);
        try {
            const {registry, state} = Services.get().agents;
            const ids = await registry.listAgentIds();
            const workspaceModel = await state.getCurrentModelId();
            // 失败沿 Result 接力（错误通道迁移四期）：焦点回归时 toast，删除后
            // 重载失败按各调用点原收场提示。
            if (!workspaceModel.ok) return Result.err(workspaceModel.error);
            const workspaceModelId = workspaceModel.value ?? undefined;
            let wsLabel = '—';
            if (workspaceModelId) {
                try {
                    const wsLabelResolved = await Services.get().providers.modelLabel(workspaceModelId);
                    wsLabel = wsLabelResolved.ok ? wsLabelResolved.value : workspaceModelId;
                } catch {
                    wsLabel = workspaceModelId;
                }
            }
            const enriched: AgentRow[] = [];
            for (const id of ids) {
                const raw = await registry.getRawWire(id);
                // 空值防御：getRawWire 只在「行已进 listIds、逐条读之前被并发删掉」的
                // 窗口里返回空；直接访问 raw.name 会崩（列表页白屏），跳过该行避免
                // 渲染半截行。注：内置 general 走 GENERAL_ROW 合成、不经本循环。
                if (raw == null) {
                    continue;
                }
                const health = storedConfig.AgentDefinitionWire.assess(raw);
                if (health.status === 'valid') {
                    const def = health.value;
                    let meta: string;
                    if (def.model) {
                        let label = def.model;
                        try {
                            const labelResolved = await Services.get().providers.modelLabel(def.model);
                            if (labelResolved.ok) label = labelResolved.value;
                        } catch {
                            /* 使用原始 model id */
                        }
                        meta = agentMeta(def, label, false);
                    } else {
                        meta = agentMeta(def, wsLabel, true);
                    }
                    enriched.push({
                        id,
                        name: def.name?.trim() || id,
                        def,
                        meta,
                    });
                } else {
                    enriched.push({
                        id,
                        name: AgentEditorFormState.agentDisplayNameFromWire(raw, id),
                        configInvalid: true,
                        meta: coreT(storedConfig.StoredConfigLabels.invalidReason(health.code)),
                    });
                }
            }
            setRows(enriched);
            return Result.ok(undefined);
        } finally {
            setLoading(false);
        }
    };
    const reload = useCallback(reloadAgentList, []);

    const onScreenFocus = useCallback(() => {
        reload()
            .then(r => {
                if (!r.ok) {
                    showToast(ToastMessage.toast(coreT({key: "ui.agent.list_load_failed"}), r.error));
                }
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.agent.list_load_failed"}), err)));
    }, [reload, showToast]);
    useFocusEffect(onScreenFocus);

    // 全量加载后前端过滤（不重载）；invalid 行读不到 mode，按 all 双边显示。
    // 子 tab 头部合成内置 general 行（GENERAL_ROW def.mode 为 subagent，
    // 天然只落在子侧）。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const visibleRows = useMemo(() => {
        const filtered = rows.filter(row => AgentModeTab.agentModeMatchesTab(row.def?.mode, tab));
        return tab === 'subagent' ? [GENERAL_ROW, ...filtered] : filtered;
    }, [rows, tab]);

    // nm-style: keep-local — 批量删除确认收口「勾选集快照 → 逐个删 → 退批选 → 刷新」，
    // 22 行生命周期内联进 ManageHeader 的 prop 会把共享的批选状态拆散。
    const confirmBatchDelete = () => {
        const ids = Array.from(batch.selectedIds);
        if (ids.length === 0) {
            return;
        }
        Alert.alert(coreT({key: "ui.agent.delete_agent_title"}), coreT({key: "ui.agent.delete_agents_confirm_msg", params: {count: ids.length}}), [
            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
            {
                text: coreT({key: "ui.common.delete"}),
                style: 'destructive',
                onPress: () => {
                    (async () => {
                        for (const agentId of ids) {
                            await Services.get().agents.registry.delete(agentId);
                        }
                        batch.exit();
                        const lr = await reload();
                        if (!lr.ok) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error));
                        }
                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err)));
                },
            },
        ]);
    };

    // 失效配置行仅允许删除，避免 strict get() 在重命名/复制时失败
    let menuItems: SheetMenuItem[];
    if (!menuAgentId) {
        menuItems = [];
    } else if (rows.find(r => r.id === menuAgentId)?.configInvalid) {
        menuItems = [{label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true}];
    } else {
        menuItems = [
            {label: coreT({key: "ui.common.rename"}), action: 'rename'},
            {label: coreT({key: "ui.transcript.menu.copy"}), action: 'duplicate'},
            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true},
        ];
    }

    return (
        <View style={styles.root}>
            <ManageHeader
                title="Agent"
                batchMode={batch.active}
                selectedCount={batch.selectedCount}
                onEnterBatch={batch.enter}
                onCancelBatch={batch.exit}
                onDelete={confirmBatchDelete}
                hint={coreT({key: "ui.agent.delete_select_title"})}
                normalActions={onCreate ? <PrimaryButton label={coreT({key: "ui.common.new"})} tokens={tokens} onPress={() => onCreate(tab)} /> : null}
            />
            {/* 切 tab 退出批量模式（照技能管理页先例，两侧勾选集不互通） */}
            <SegmentedControl
                options={[
                    {
                        value: 'primary',
                        label: coreT({key: "ui.agent.primary_tab"}),
                        testID: 'agents-tab-primary',
                    },
                    {
                        value: 'subagent',
                        label: coreT({key: "ui.agent.subagent_tab"}),
                        testID: 'agents-tab-subagent',
                    },
                ]}
                value={tab}
                onChange={next => {
                    setTab(next);
                    batch.exit();
                }}
                tokens={tokens}
            />
            <Text style={[styles.tabHint, {color: tokens.textSecondary}]}>{TAB_HINTS[tab]}</Text>
            {loading && rows.length === 0 ? (
                <ActivityIndicator style={styles.loader} />
            ) : (
                <FlatList
                    data={visibleRows}
                    keyExtractor={item => item.id}
                    contentContainerStyle={styles.listContent}
                    refreshControl={<RefreshControl refreshing={loading} onRefresh={reload} />}
                    ListEmptyComponent={<Text style={[styles.empty, {color: tokens.textSecondary}]}>{EMPTY_TEXTS[tab]}</Text>}
                    renderItem={({item, index}) => {
                        // mode 归一后为 all（显式/缺省）挂「全部」徽标；invalid 行读不到 def 也按 all
                        let modeBadge: React.ReactNode;
                        if (item.builtin) {
                            modeBadge = (
                                <View style={[styles.tagBadge, {backgroundColor: `${tokens.primary}1A`}]}>
                                    <Text style={[styles.tagBadgeText, {color: tokens.primary}]}>{coreT({key: "ui.common.builtin"})}</Text>
                                </View>
                            );
                        } else if ((item.def?.mode ?? 'all') === 'all') {
                            modeBadge = (
                                <View style={[styles.tagBadge, {backgroundColor: `${tokens.textTertiary}1A`}]}>
                                    <Text style={[styles.tagBadgeText, {color: tokens.textTertiary}]}>{coreT({key: "ui.common.all"})}</Text>
                                </View>
                            );
                        } else {
                            modeBadge = null;
                        }
                        return (
                        <ElevatedCard
                            tokens={tokens}
                            selected={!item.builtin && batch.isSelected(item.id)}
                            onPress={() => {
                                // 内置 general 行不可进入批量勾选：批量态下点击不响应。
                                if (item.builtin) {
                                    if (!batch.active) {
                                        navigation.navigate('AgentEditor', {agentId: item.id});
                                    }
                                    return;
                                }
                                if (batch.active) {
                                    batch.toggle(item.id);
                                } else {
                                    navigation.navigate('AgentEditor', {agentId: item.id});
                                }
                            }}
                        >
                            {batch.active && !item.builtin ? (
                                <BatchCheckbox checked={batch.isSelected(item.id)} onToggle={() => batch.toggle(item.id)} />
                            ) : (
                                <View style={[styles.avatar, {backgroundColor: tokens.bgSecondary}]}>
                                    <Text style={styles.avatarIcon}>{item.builtin ? '🤖' : EntityIcon.pick(item.id, AGENT_ICONS)}</Text>
                                </View>
                            )}
                            <View style={styles.info}>
                                <View style={styles.nameRow}>
                                    <Text style={[styles.name, {color: tokens.text}]} numberOfLines={1}>
                                        {item.name}
                                    </Text>
                                    {modeBadge}
                                </View>
                                {item.configInvalid ? (
                                    <View style={styles.metaRow}>
                                        <View style={[styles.invalidBadge, {backgroundColor: tokens.warningMuted}]}>
                                            <Text style={[styles.invalidBadgeText, {color: tokens.warning}]}>{coreT(storedConfig.AGENT_LIST_LABELS.configInvalid)}</Text>
                                        </View>
                                        <Text style={[styles.meta, {color: tokens.textSecondary, flex: 1}]} numberOfLines={1}>
                                            {item.meta}
                                        </Text>
                                    </View>
                                ) : (
                                    <Text style={[styles.meta, {color: tokens.textSecondary}]} numberOfLines={2}>
                                        {item.meta}
                                    </Text>
                                )}
                            </View>
                            {!batch.active && !item.builtin ? (
                                <>
                                    <Pressable
                                        hitSlop={8}
                                        onPress={e => {
                                            e.stopPropagation?.();
                                            setMenuAgentId(item.id);
                                        }}
                                    >
                                        <Text style={[styles.menuDots, {color: tokens.textSecondary}]}>⋮</Text>
                                    </Pressable>
                                    <Text style={[styles.chevron, {color: tokens.textTertiary}]}>›</Text>
                                </>
                            ) : null}
                        </ElevatedCard>
                        );
                    }}
                />
            )}
            <BottomSheetMenu
                visible={menuAgentId != null}
                items={menuItems}
                onClose={() => setMenuAgentId(undefined)}
                onSelect={action => {
                    const id = menuAgentId;
                    setMenuAgentId(undefined);
                    if (!id) {
                        return;
                    }
                    if (action === 'rename') {
                        const row = rows.find(r => r.id === id);
                        if (row) {
                            setRenamePrompt({agentId: id, initialName: row.name});
                        }
                    } else if (action === 'duplicate') {
                        void (async () => {
                            const {registry} = Services.get().agents;
                            const def = await registry.get(id);
                            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交 .catch 收口（React 回调，调用方改不动）
                            if (!def.ok) throw def.error;
                            const copyId = `agent-${Date.now()}`;
                            await registry.upsert(copyId, {
                                ...def.value,
                                name: `${def.value.name}-copy`,
                            });
                            await reload();
                            navigation.navigate('AgentEditor', {agentId: copyId});
                        })().catch(() => undefined);
                    } else if (action === 'delete') {
                        const displayName = rows.find(r => r.id === id)?.name ?? id;
                        Alert.alert(coreT({key: "ui.agent.delete_agent_title"}), coreT({key: "ui.agent.delete_agent_confirm_msg_named", params: {name: displayName}}), [
                            {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                            {
                                text: coreT({key: "ui.common.delete"}),
                                style: 'destructive',
                                onPress: () => {
                                    void (async () => {
                                        await Services.get().agents.registry.delete(id);
                                        const lr = await reload();
                                        if (!lr.ok) {
                                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error));
                                        }
                                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err)));
                                },
                            },
                        ]);
                    }
                }}
            />
            <TextPromptModal
                visible={renamePrompt != null}
                title={coreT({key: "ui.agent.rename_title"})}
                label={coreT({key: "ui.agent.display_name_label"})}
                placeholder={coreT({key: "ui.agent.agent_name_label"})}
                initialValue={renamePrompt?.initialName ?? ''}
                confirmLabel={coreT({key: "ui.common.save"})}
                onClose={() => setRenamePrompt(undefined)}
                onConfirm={async values => {
                    const prompt = renamePrompt;
                    setRenamePrompt(undefined);
                    if (prompt) {
                        const trimmed = values[0].trim();
                        if (trimmed !== '') {
                            const {registry} = Services.get().agents;
                            const def = await registry.get(prompt.agentId);
                            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交上层 catch（React 回调，调用方改不动）
                            if (!def.ok) throw def.error;
                            await registry.upsert(prompt.agentId, {
                                ...def.value,
                                name: trimmed,
                            });
                            await reload();
                        }
                    }
                }}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    root: {flex: 1},
    listContent: {paddingBottom: 24},
    loader: {marginTop: 32},
    empty: {textAlign: 'center', padding: 32},
    tabHint: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        fontSize: 12,
        lineHeight: 16,
    },
    avatar: {
        width: 44,
        height: 44,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarIcon: {fontSize: 22},
    info: {flex: 1, minWidth: 0, gap: 4},
    nameRow: {flexDirection: 'row', alignItems: 'center', gap: 6},
    name: {fontSize: 16, fontWeight: '600'},
    // 徽标胶囊形状对齐 SearchEnginesScreen 的 BuiltinTag；
    // 「内置」用 primary 色、「全部」用 muted 三级文本色。
    tagBadge: {
        borderRadius: 999,
        paddingHorizontal: 8,
        paddingVertical: 3,
    },
    tagBadgeText: {fontSize: 12, fontWeight: '600'},
    metaRow: {flexDirection: 'row', alignItems: 'center', gap: 6, minWidth: 0},
    invalidBadge: {
        borderRadius: 6,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    invalidBadgeText: {fontSize: 11, fontWeight: '600'},
    meta: {fontSize: 13, lineHeight: 18},
    menuDots: {fontSize: 18, paddingHorizontal: 4},
    chevron: {fontSize: 22, fontWeight: '300'},
});
