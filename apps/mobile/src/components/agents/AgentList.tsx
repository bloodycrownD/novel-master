/**
 * Agent 列表 with context menu (rename, duplicate, delete).
 * 双 tab（主智能体 / 子智能体）：过滤口径统一走 core 的 agentModeMatchesTab。
 * general 是真实文件（/meta/agents/general.yaml，合并清单固定首位），
 * 与普通条目同循环渲染，「内置」徽标按 id 判定；valid general 的删除由
 * core 的只读门拒绝（改展示名/复制不受限，§3.4 拍板）。
 * 长按行进入多选；「新建」在顶栏动作位（多选态让位）。
 */
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import React, {useCallback, useMemo, useState} from 'react';
import {RefreshControl, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {AGENT_LIST_LABELS, Agent, AgentDefinitionWire, GENERAL_AGENT_ID, STORED_CONFIG_LABELS, StoredConfigLabels, type AgentDefinition, type StoredConfigLabelDescriptors} from '@novel-master/core/model/agent';
import {Result, AppError, SerializationParseText} from '@novel-master/core/common';
import {AgentModeTab} from '@/lib/logic/agents/agent-mode-tab';
import type {AgentSettingsTab} from '@/lib/model/agents/agent-mode-tab';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import {FloatingTabRow} from '@/ui/tabs/FloatingTabRow';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {IconButton} from '@/ui/button/IconButton';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Badge, type BadgeTone} from '@/ui/badge/Badge';
import {TextPromptModal} from '@/ui/dialog/TextPromptModal';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {Container} from '@/lib/container';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {AgentEditorFormState} from '@/lib/hooks/agents/useAgentEditorFormState';
import {coreT} from '@/lib/utils/i18n/core';
import {AppConfirm} from '@/lib/app-confirm';
import {agentListStyles} from '@/styles/components/agents/agent-list.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const AGENT_CONFIG_LABELS: StoredConfigLabelDescriptors = {
    invalidReason: StoredConfigLabels.invalidReason,
    ...STORED_CONFIG_LABELS,
    ...AGENT_LIST_LABELS,
};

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

const EMPTY_TEXTS: Record<AgentSettingsTab, string> = {
    primary: coreT({key: "ui.agent.list_primary_empty"}),
    subagent: coreT({key: "ui.agent.list_subagent_empty"}),
};

function agentMeta(d: AgentDefinition, label: string, ws: boolean, labels: StoredConfigLabelDescriptors): string {
    const steps = d.runtime?.maxSteps ?? 20;
    const modelPart = ws ? coreT({key: "ui.agent.list_workspace_suffix", params: {label}}) : label;
    return `${modelPart} · ${coreT(labels.maxSteps(steps))}`;
}

/** 逐个删除勾选的智能体，删完退批选并刷新列表；失败 toast。 */
async function deleteAgentsByIds(ids: readonly string[], batch: {exit: () => void}, reload: () => Promise<Result<void, AppError>>, showToast: ToastContextValue['showToast']): Promise<void> {
    const service = Container.get('agentsService');
    for (const agentId of ids) {
        await service.deleteByParams({layer: 'global', id: agentId});
    }
    batch.exit();
    const lr = await reload();
    if (!lr.ok) {
        showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error), {kind: 'error'});
    }
}

/** 复制智能体：按新 id 落一份 `-copy` 后进编辑页；失败交 .catch 收口。 */
async function duplicateAgentAndOpen(agentId: string, reload: () => Promise<Result<void, AppError>>, navigation: Nav): Promise<void> {
    const service = Container.get('agentsService');
    const def = await service.queryAgentFromGlobal(agentId);
    // nm-throw: keep — UI 回调解包边界：失败位转 throw 交 .catch 收口（React 回调，调用方改不动）
    if (!def.ok || def.value == null) throw def.ok ? new AppError('AGENT_NOT_FOUND', {agentId}) : def.error;
    const copyId = `agent-${Date.now()}`;
    const copied = await service.insert(new Agent(copyId, 'global', null, null, '', Result.ok({
        ...def.value,
        name: `${def.value.name}-copy`,
    })));
    // nm-throw: keep — UI 回调解包边界：失败位转 throw 交 .catch 收口（React 回调，调用方改不动）
    if (!copied.ok) throw copied.error;
    await reload();
    navigation.navigate('AgentEditor', {agentId: copyId});
}

/** 确认后删除单个智能体并刷新列表；失败 toast。 */
async function deleteAgentAndReload(agentId: string, reload: () => Promise<Result<void, AppError>>, showToast: ToastContextValue['showToast']): Promise<void> {
    await Container.get('agentsService').deleteByParams({layer: 'global', id: agentId});
    const lr = await reload();
    if (!lr.ok) {
        showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), lr.error), {kind: 'error'});
    }
}

type Props = {
    /** 新建回调：携带当前 tab（Screen 层据此决定新定义的默认作用域）。 */
    onCreate?: (tab: AgentSettingsTab) => void;
};

export function AgentList({onCreate}: Props) {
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
            const service = Container.get('agentsService');
            // 健康判定与失效文案 descriptor 走 model 层导出，宿主自译。
            const labels = AGENT_CONFIG_LABELS;
            const listed = await service.queryMergedByProjectId();
            if (!listed.ok) {
                return Result.err(listed.error);
            }
            const workspaceModel = await Container.get('state').getCurrentModelId();
            // 失败沿 Result 接力（错误通道迁移四期）：焦点回归时 toast，删除后
            // 重载失败按各调用点原收场提示。
            if (!workspaceModel.ok) return Result.err(workspaceModel.error);
            const workspaceModelId = workspaceModel.value ?? undefined;
            let wsLabel = '—';
            if (workspaceModelId) {
                // 展示层解析不报错（结构化三态经服务口转文本）：关闭态带「已关闭」、缺失态用占位，不回退裸 UUID。
                wsLabel = await ModelDisplayLabel.label(workspaceModelId);
            }
            const enriched: AgentRow[] = [];
            for (const agent of listed.value) {
                const parsed = agent.source != null ? SerializationParseText.parse(agent.source, 'yaml') : null;
                const raw = parsed != null && parsed.ok ? parsed.value : null;
                const health = AgentDefinitionWire.resolveFromStorage(raw);
                if (health.status === 'valid') {
                    const def = health.value;
                    let meta: string;
                    if (def.model) {
                        meta = agentMeta(def, await ModelDisplayLabel.label(def.model), false, labels);
                    } else {
                        meta = agentMeta(def, wsLabel, true, labels);
                    }
                    enriched.push({
                        id: agent.id,
                        name: def.name?.trim() || agent.id,
                        def,
                        // 内置 general 行短文案（对齐原合成行）：完整 description 在编辑器详情展示。
                        ...(agent.id === GENERAL_AGENT_ID ? {meta: coreT({key: "ui.agent.general_note"})} : {meta}),
                    });
                } else {
                    enriched.push({
                        id: agent.id,
                        name: AgentEditorFormState.agentDisplayNameFromWire(raw, agent.id),
                        configInvalid: true,
                        meta: coreT(labels.invalidReason(health.code)),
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
        void AppConfirm.confirm({title: coreT({key: "ui.agent.delete_agent_title"}), message: coreT({key: "ui.agent.delete_agents_confirm_msg", params: {count: ids.length}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}}).then(picked => {
            if (picked !== 'confirm') {
                return;
            }
            deleteAgentsByIds(ids, batch, reload, showToast).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
        });
    };

    // 行菜单动作（显隐已由 PopoverMenu 收起，这里只管派发；id 由行直接带上）。
    const handleRowMenuAction = (agentId: string, action: 'rename' | 'duplicate' | 'delete') => {
        if (action === 'rename') {
            const row = rows.find(r => r.id === agentId);
            if (row) {
                setRenamePrompt({agentId, initialName: row.name});
            }
        } else if (action === 'duplicate') {
            void duplicateAgentAndOpen(agentId, reload, navigation).catch(() => undefined);
        } else {
            const displayName = rows.find(r => r.id === agentId)?.name ?? agentId;
            void AppConfirm.confirm({title: coreT({key: "ui.agent.delete_agent_title"}), message: coreT({key: "ui.agent.delete_agent_confirm_msg_named", params: {name: displayName}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                void deleteAgentAndReload(agentId, reload, showToast).catch(err => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), err), {kind: 'error'}));
            });
        }
    };

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 +「新建」（宿主给了 onCreate 才有）；多选态
    // 顶栏换「已选 N 项」+ 全选、返回键退出，底部胶囊只有删除。general 真实条目照普通条目
    // 参与勾选（valid general 的删除由 core 的只读门拒绝）。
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
    // 失效徽标文案 descriptor 从 model 层常量自取（宿主自译）。
    const labels = AGENT_CONFIG_LABELS;
    return (
        <>
        <SettingsPage
            testID="agents-settings"
            bottomInset={batchInset}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
            topOverlay={
                // 页签行悬浮钉住（与模型管理页 / 技能管理页同款）：
                // 切 tab 退出批量模式（照技能管理页先例，两侧勾选集不互通）。
                <FloatingTabRow options={TAB_OPTIONS} value={tab} testIDPrefix="agents-tab" disabled={batch.active} onChange={setTab} testID="agents-tabs" />
            }
        >
            {listState}
            {listState == null ? (
                <View style={agentListStyles.list}>
                    {visibleRows.map(item => {
                        // 失效徽标优先（只有一个徽标位）；general 挂「内置」；mode 归一后为 all（显式/缺省）挂「全部」。
                        let badge: string | undefined;
                        let badgeTone: BadgeTone = 'neutral';
                        if (item.configInvalid) {
                            badge = coreT(labels.configInvalid);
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
                            const service = Container.get('agentsService');
                            const found = await service.queryByParams({layer: 'global', id: prompt.agentId});
                            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交上层 catch（React 回调，调用方改不动）
                            if (!found.ok) throw found.error;
                            const agent = found.value[0];
                            // nm-throw: keep — 列表行竞态：找不到有效定义时中止改名，交上层 catch 收口
                            if (agent == null || !agent.valid || agent.definition == null) throw new Error(coreT({key: "ui.agent.not_found", params: {agent_id: prompt.agentId}}));
                            const updated = await service.updateByParams({layer: 'global', id: prompt.agentId}, agent.with({definition: {...agent.definition, name: trimmed}}));
                            // nm-throw: keep — 改名写入失败交上层 catch 收口（React 回调，调用方改不动）
                            if (!updated.ok) throw updated.error;
                            await reload();
                        }
                    }
                }}
            />
        </>
    );
}
