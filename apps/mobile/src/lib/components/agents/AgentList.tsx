/**
 * Agent registry list with context menu (rename, duplicate, delete).
 * 双 tab（主智能体 / 子智能体）：过滤口径统一走 core 的 agentModeMatchesTab。
 * general 是真实文件（/meta/agents/general.yaml，listAgentIds 固定首位），
 * 与普通条目同循环渲染，「内置」徽标按 id 判定；valid general 的删除由
 * core registry 的不可删门拒绝（改展示名/复制不受限，§3.4 拍板）。
 * 长按行进入多选；「新建」在顶栏动作位（多选态让位）。
 */
import React, {useCallback, useMemo, useState} from 'react';
import {Alert, RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {AgentDefinition} from '@novel-master/core/agent';
import {Result, AppError} from '@novel-master/core/errors';
import {AgentModeTab, type AgentSettingsTab} from '@/lib/hooks/agents';
import * as storedConfig from '@novel-master/core/stored-config-validity';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import {Tabs} from '@/ui/tabs/Tabs';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {IconButton} from '@/ui/button/IconButton';
import {BatchMode, useBatchModeBottomInset} from '@/lib/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {TextPromptModal} from '@/ui/dialog/TextPromptModal';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {Services} from '@/lib/service/services';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {AgentEditorFormState} from './agent-editor/useAgentEditorFormState';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** 内置 general 的真实文件身份（文件名即 id，registry.listAgentIds 固定首位）。 */
const GENERAL_AGENT_ID = 'general';

interface AgentRow {
    id: string;
    name: string;
    def?: AgentDefinition;
    configInvalid?: boolean;
    meta: string;
}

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
                // 渲染半截行。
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
                        // 内置 general 行短文案（对齐原合成行）：完整 description 在编辑器详情展示。
                        ...(id === GENERAL_AGENT_ID ? {meta: coreT({key: "ui.agent.general_note"})} : {meta}),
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

    // 全量加载后前端过滤（不重合）；invalid 行读不到 mode，按 all 双边显示。
    // general 真实条目 mode 为 subagent（出厂定义），自然落在子 tab。
    // nm-style: keep-local — React hook：多行回调 + deps 无法单行（prettier@80 必折行）
    const visibleRows = useMemo(() => rows.filter(row => AgentModeTab.agentModeMatchesTab(row.def?.mode, tab)), [rows, tab]);

    // nm-style: keep-local — 批量删除确认收口「勾选集快照 → 逐个删 → 退批选 → 刷新」，
    // 22 行生命周期内联进胶囊操作项的 onPress 会把共享的批选状态拆散。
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

    // 行菜单动作（显隐已由 PopoverMenu 收起，这里只管派发；id 由行直接带上）。
    const handleRowMenuAction = (agentId: string, action: 'rename' | 'duplicate' | 'delete') => {
        if (action === 'rename') {
            const row = rows.find(r => r.id === agentId);
            if (row) {
                setRenamePrompt({agentId, initialName: row.name});
            }
        } else if (action === 'duplicate') {
            void (async () => {
                const {registry} = Services.get().agents;
                const def = await registry.get(undefined, agentId);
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
        } else {
            const displayName = rows.find(r => r.id === agentId)?.name ?? agentId;
            Alert.alert(coreT({key: "ui.agent.delete_agent_title"}), coreT({key: "ui.agent.delete_agent_confirm_msg_named", params: {name: displayName}}), [
                {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                {
                    text: coreT({key: "ui.common.delete"}),
                    style: 'destructive',
                    onPress: () => {
                        void (async () => {
                            await Services.get().agents.registry.delete(agentId);
                            const lr = await reload();
                            if (!lr.ok) {
                                showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error), {kind: 'error'});
                            }
                        })().catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
                    },
                },
            ]);
        }
    };

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 +「新建」（宿主给了 onCreate 才有）；多选态
    // 顶栏换「已选 N 项」+ 全选、返回键退出，底部胶囊只有删除。general 真实条目照普通条目
    // 参与勾选（valid general 的删除由 core registry 的不可删门拒绝）。
    const batchMode = (
        <BatchMode
            selection={batch}
            header={onCreate ? {action: <IconButton line="plus-square" tone="primary" accessibilityLabel={coreT({key: 'ui.common.new'})} onPress={() => onCreate(tab)} testID="agents-new" />} : undefined}
            allIds={visibleRows.map(row => row.id)}
            actions={[{key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: confirmBatchDelete}]}
            testIDPrefix="agents-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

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
            bottomInset={batchInset}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
        >
            <View>
                {/* 切 tab 退出批量模式（照技能管理页先例，两侧勾选集不互通） */}
                <Tabs options={TAB_OPTIONS} value={tab} variant="card" testIDPrefix="agents-tab" disabled={batch.active} onChange={setTab} />
                <Text style={[styles.tabHint, {color: tokens.textSecondary}]}>{TAB_HINTS[tab]}</Text>
            </View>
            {listState}
            {listState == null ? (
                <View style={styles.list}>
                    {visibleRows.map(item => {
                        // 失效徽标优先（只有一个徽标位）；general 挂「内置」；mode 归一后为 all（显式/缺省）挂「全部」。
                        let badge: string | undefined;
                        let badgeTone: BadgeTone = 'neutral';
                        if (item.configInvalid) {
                            badge = coreT(storedConfig.AGENT_LIST_LABELS.configInvalid);
                            badgeTone = 'warning';
                        } else if (item.id === GENERAL_AGENT_ID) {
                            badge = coreT({key: "ui.common.builtin"});
                            badgeTone = 'primary';
                        } else if ((item.def?.mode ?? 'all') === 'all') {
                            badge = coreT({key: "ui.common.all"});
                        }
                        // 行尾槽只有一个节点：批量态是勾选框；普通态是 ⋮ 菜单（general 真实条目照普通条目）。
                        let trailing: React.ReactNode;
                        if (batch.active) {
                            trailing = <BatchCheckbox checked={batch.isSelected(item.id)} onToggle={() => batch.toggle(item.id)} accessibilityLabel={item.name} testID={`agent-row-${item.id}-check`} />;
                        } else {
                            // 失效配置行仅允许删除（strict get() 在重命名 / 复制时会失败）。
                            const rowItems: PopoverMenuItem[] = item.configInvalid
                                ? [{label: coreT({key: "ui.common.delete"}), line: 'trash', danger: true, onPress: () => handleRowMenuAction(item.id, 'delete')}]
                                : [
                                      {label: coreT({key: "ui.common.rename"}), line: 'edit', onPress: () => handleRowMenuAction(item.id, 'rename')},
                                      {label: coreT({key: "ui.transcript.menu.copy"}), line: 'copy', onPress: () => handleRowMenuAction(item.id, 'duplicate')},
                                      {label: coreT({key: "ui.common.delete"}), line: 'trash', danger: true, onPress: () => handleRowMenuAction(item.id, 'delete')},
                                  ];
                            trailing = (
                                <PopoverMenu visible={menuAgentId === item.id} onClose={() => setMenuAgentId(undefined)} testID={`agent-menu-content-${item.id}`} items={rowItems}>
                                    <IconButton line="dots" accessibilityLabel={coreT({key: "ui.common.more"})} onPress={() => setMenuAgentId(item.id)} testID={`agent-menu-${item.id}`} />
                                </PopoverMenu>
                            );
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
                                selected={batch.active && batch.isSelected(item.id)}
                                badges={badge ? <Badge tone={badgeTone} variant="soft">{badge}</Badge> : undefined}
                                onPress={() => {
                                    if (batch.active) {
                                        batch.toggle(item.id);
                                    } else {
                                        navigation.navigate('AgentEditor', {agentId: item.id});
                                    }
                                }}
                                // 始终传回调；多选态下长按松手若回调消失，RN 手势会退回触发 onPress 把刚勾上的行点掉。
                                onLongPress={() => batch.longPress(item.id)}
                                trailing={trailing}
                            />
                        );
                    })}
                </View>
            ) : null}
        </SettingsPage>
        {batchMode}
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
                            const def = await registry.get(undefined, prompt.agentId);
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
