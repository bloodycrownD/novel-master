/**
 * Agent registry list with context menu (rename, duplicate, delete).
 * 双 tab（主智能体 / 子智能体）：过滤口径统一走 core 的 agentModeMatchesTab；
 * 内置 general 子智能体在子 tab 以只读合成行展示（不可勾选、不可增删）。
 * 长按行进入多选；「新建」在顶栏动作位（多选态让位）。
 */
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {Alert, RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {DEFAULT_SUBAGENT_DEFINITION} from '@novel-master/core/agent';
import type {AgentDefinition} from '@novel-master/core/agent';
import {Result, AppError} from '@novel-master/core/errors';
import {AgentModeTab, type AgentSettingsTab} from '@/config-forms/agent';
import * as storedConfig from '@novel-master/core/stored-config-validity';
import {BottomSheetMenu, type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {Tabs} from '@/ui/tabs/Tabs';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {IconButton} from '@/ui/button/IconButton';
import {BatchHeaderActions} from '@/ui/batch/BatchHeaderActions';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {TextPromptModal} from '../ui/TextPromptModal';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '../../navigation/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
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

const TAB_OPTIONS: ReadonlyArray<{value: AgentSettingsTab; label: string}> = [
    {value: 'primary', label: coreT({key: "ui.agent.primary_tab"})},
    {value: 'subagent', label: coreT({key: "ui.agent.subagent_tab"})},
];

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
    useBatchBackExit(batch.active, batch.exit);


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
                    showToast(ToastMessage.toast(coreT({key: "ui.agent.list_load_failed"}), r.error), {kind: 'error'});
                }
            })
            .catch(err => showToast(ToastMessage.toast(coreT({key: "ui.agent.list_load_failed"}), err), {kind: 'error'}));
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
    // 22 行生命周期内联进顶栏动作的 prop 会把共享的批选状态拆散。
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
                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error), {kind: 'error'});
                        }
                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
                },
            },
        ]);
    };

    // 顶栏与页面同底色：「新建」在动作位（宿主给了 onCreate 才有）。多选态标题换成「已选 N 项」、
    // 返回键退出多选、动作位是删除（与会话列表等三处列表的多选表头同一套，不在顶栏下另起一行）。
    // confirmBatchDelete 每次渲染都是新函数，经 ref 转交，顶栏定制只随多选状态变化重写。
    const confirmBatchDeleteRef = useRef(confirmBatchDelete);
    confirmBatchDeleteRef.current = confirmBatchDelete;
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        let action: React.ReactNode;
        if (batch.active) {
            action = <BatchHeaderActions selectedCount={batch.selectedCount} onDelete={() => confirmBatchDeleteRef.current()} testID="agents-batch-actions" />;
        } else if (onCreate) {
            action = <IconButton line="plus-square" tone="primary" accessibilityLabel={coreT({key: 'ui.common.new'})} onPress={() => onCreate(tab)} testID="agents-new" />;
        } else {
            action = undefined;
        }
        setStackOverride({
            blendWithPage: true,
            title: batch.active ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}}) : undefined,
            onBack: batch.active ? batch.exit : undefined,
            action,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, batch.active, batch.selectedCount, batch.exit, onCreate, tab]);

    // 失效配置行仅允许删除，避免 strict get() 在重命名/复制时失败
    let menuItems: SheetMenuItem[];
    if (!menuAgentId) {
        menuItems = [];
    } else if (rows.find(r => r.id === menuAgentId)?.configInvalid) {
        menuItems = [{label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'}];
    } else {
        menuItems = [
            {label: coreT({key: "ui.common.rename"}), action: 'rename', line: 'edit'},
            {label: coreT({key: "ui.transcript.menu.copy"}), action: 'duplicate', line: 'copy'},
            {label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'},
        ];
    }

    // 列表区三选一：首载转圈 / 空态 / 行分组；前两种共用 agents-state。
    let listState: React.ReactNode = null;
    if (loading && rows.length === 0) {
        listState = <ListStateView kind="loading" testID="agents-state" />;
    } else if (visibleRows.length === 0) {
        listState = <ListStateView kind="empty" message={EMPTY_TEXTS[tab]} testID="agents-state" />;
    }
    return (
        <>
        <SettingsPage
            testID="agents-settings"
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        >
            <View>
                {/* 切 tab 退出批量模式（照技能管理页先例，两侧勾选集不互通） */}
                <Tabs options={TAB_OPTIONS} value={tab} variant="card" testIDPrefix="agents-tab" onChange={next => { setTab(next); batch.exit(); }} />
                <Text style={[styles.tabHint, {color: tokens.textSecondary}]}>{TAB_HINTS[tab]}</Text>
            </View>
            {listState}
            {listState == null ? (
                <View style={styles.list}>
                    {visibleRows.map(item => {
                        // 失效徽标优先（只有一个徽标位）；内置行挂「内置」；mode 归一后为 all（显式/缺省）挂「全部」。
                        let badge: string | undefined;
                        let badgeTone: BadgeTone = 'neutral';
                        if (item.configInvalid) {
                            badge = coreT(storedConfig.AGENT_LIST_LABELS.configInvalid);
                            badgeTone = 'warning';
                        } else if (item.builtin) {
                            badge = coreT({key: "ui.common.builtin"});
                            badgeTone = 'primary';
                        } else if ((item.def?.mode ?? 'all') === 'all') {
                            badge = coreT({key: "ui.common.all"});
                        }
                        const batchMode = batch.active && !item.builtin;
                        // 行尾槽只有一个节点：批量态是勾选框；普通态非内置行是 ⋮ 菜单；内置行在两个态都没有行尾。
                        let trailing: React.ReactNode;
                        if (batchMode) {
                            trailing = <BatchCheckbox checked={batch.isSelected(item.id)} onToggle={() => batch.toggle(item.id)} accessibilityLabel={item.name} testID={`agent-row-${item.id}-check`} />;
                        } else if (!batch.active && !item.builtin) {
                            trailing = <IconButton line="dots" accessibilityLabel={coreT({key: "ui.common.more"})} onPress={() => setMenuAgentId(item.id)} testID={`agent-menu-${item.id}`} />;
                        } else {
                            trailing = undefined;
                        }
                        return (
                            <ListCard
                                key={item.id}
                                testID={`agent-row-${item.id}`}
                                accessibilityLabel={item.name}
                                line="user"
                                tintByName={item.name}
                                title={item.name}
                                subtitle={item.meta}
                                selected={batchMode && batch.isSelected(item.id)}
                                badges={badge ? <Badge tone={badgeTone} variant="soft">{badge}</Badge> : undefined}
                                onPress={() => {
                                    // 内置 general 行不可进入批量勾选：批量态下点击不响应。
                                    if (batchMode) {
                                        batch.toggle(item.id);
                                    } else if (!batch.active) {
                                        navigation.navigate('AgentEditor', {agentId: item.id});
                                    }
                                }}
                                // 始终传回调（内置行除外，它不参与批量）；多选态下回调消失会让 RN 手势退回触发 onPress 把刚勾上的行点掉。
                                onLongPress={item.builtin ? undefined : () => batch.longPress(item.id)}
                                trailing={trailing}
                            />
                        );
                    })}
                </View>
            ) : null}
        </SettingsPage>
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
                                            showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error), {kind: 'error'});
                                        }
                                    })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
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
        </>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与页签、两侧的留白。
    list: {paddingTop: 8},
    tabHint: {
        paddingHorizontal: 12,
        paddingTop: 6,
        paddingBottom: 2,
        fontSize: 12,
        lineHeight: 16,
    },
});
