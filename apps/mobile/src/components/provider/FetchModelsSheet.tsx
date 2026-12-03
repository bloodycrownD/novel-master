/**
 * Pull remote model list for a provider and save selected models.
 * 勾选 + 批量添加，支持过滤后全选。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, FlatList, StyleSheet, Text, View} from 'react-native';
import {Services} from '@/lib/service/services';
import {FormatError} from '@/lib/errors/format-error';
import {ModalShell} from '../../ui/dialog/ModalShell';
import {FormTextInput} from '../form/FormTextInput';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useTheme} from '../../theme/ThemeProvider';
import {Button} from '@/ui/button/Button';
import {ListRow} from '@/ui/list-card/ListRow';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {coreT} from '@/i18n/core';

type SuggestionRow = {
    vendorModelId: string;
    displayName: string | null;
};

type Props = {
    visible: boolean;
    providerId: string;
    onClose: () => void;
    onSaved: () => void;
};

export function FetchModelsSheet({visible, providerId, onClose, onSaved}: Props) {
    const {tokens} = useTheme();
    const batch = useBatchSelection();
    const {exit: exitBatch} = batch;
    const [rows, setRows] = useState<SuggestionRow[]>([]);
    const [loading, setLoading] = useState(false);
    // load 失败（拉取异常）会替换列表为错误+重试；保存失败只挂在底部一条文案，
    // 列表与勾选保留，方便重试。
    const [error, setError] = useState<string | undefined>();
    const [saveError, setSaveError] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);
    const [addedIds, setAddedIds] = useState<Set<string>>(() => new Set());
    const [query, setQuery] = useState('');

    const addedSet = useMemo(() => new Set(addedIds), [addedIds]);

    // 过滤只作用展示层：addedIds 不随过滤词变化。
    const filteredRows = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (q === '') {
            return rows;
        }
        return rows.filter(item => item.displayName?.trim().toLowerCase().includes(q) || item.vendorModelId.toLowerCase().includes(q));
    }, [rows, query]);

    // 当前过滤结果里还能勾选（未添加）的行：全选只作用于这一组。
    const selectableRows = useMemo(() => filteredRows.filter(item => !addedSet.has(item.vendorModelId)), [filteredRows, addedSet]);
    // 全量（未过滤）可选行：计数条展示基准。过滤后无可选行时计数仍需可见
    // （隐藏勾选无处清空），与 desktop FetchModelsModal 口径一致。
    const allSelectableCount = useMemo(() => rows.filter(item => !addedSet.has(item.vendorModelId)).length, [rows, addedSet]);

    const allSelected = selectableRows.length > 0 && selectableRows.every(item => batch.isSelected(item.vendorModelId));

    const toggleSelectAll = useCallback(() => {
        batch.selectRange(allSelected ? [] : selectableRows.map(item => item.vendorModelId));
    }, [batch, allSelected, selectableRows]);

    // 键盘避让（上移 + maxHeight 收缩）由 ModalShell 的 adaptive 策略统一处理。

    const load = useCallback(async () => {
        setLoading(true);
        setError(undefined);
        try {
            const fetched = await Services.get().providers.providerModels.fetch(providerId);
            // nm-throw: keep — UI 回调解包边界：失败位转 throw 交本地 catch 设错误态（React 回调，调用方改不动）
            if (!fetched.ok) throw fetched.error;
            const suggestions = await Services.get().providers.providerModels.suggestList(providerId);
            // nm-throw: keep — UI 回调解包边界：同上，交本地 catch 设错误态
            if (!suggestions.ok) throw suggestions.error;
            setRows(suggestions.value.filter(s => !s.stale));
        } catch (cause) {
            setRows([]);
            setError(FormatError.format(cause));
        } finally {
            setLoading(false);
        }
    }, [providerId]);

    useEffect(() => {
        if (visible) {
            setAddedIds(new Set());
            setQuery('');
            setSaveError(undefined);
            // exit 为稳定引用（useCallback([])），不会引起 effect 重跑；batch 对象随勾选变化，不能进依赖
            exitBatch();
            load().catch(() => undefined);
        }
    }, [visible, load, exitBatch]);

    // 逐个保存勾选的模型；任一失败即停止并展示错误，
    // 已成功的行标「已添加」，勾选清到只剩未保存的行（方便失败后重试）。
    const saveSelected = async () => {
        if (batch.selectedCount === 0 || saving) {
            return;
        }
        setSaving(true);
        setError(undefined);
        setSaveError(undefined);
        const selected = rows.filter(item => batch.isSelected(item.vendorModelId) && !addedSet.has(item.vendorModelId));
        const savedNow: string[] = [];
        try {
            for (const item of selected) {
                try {
                    const savedModel = await Services.get().providers.providerModels.save(providerId, item.vendorModelId, item.displayName ?? undefined);
                    // nm-throw: keep — UI 回调解包边界：失败位转 throw 交内层 catch 展示（React 回调，调用方改不动）
                    if (!savedModel.ok) throw savedModel.error;
                    savedNow.push(item.vendorModelId);
                } catch (cause) {
                    setSaveError(FormatError.format(cause));
                    break;
                }
            }
        } finally {
            if (savedNow.length > 0) {
                setAddedIds(prev => {
                    const next = new Set(prev);
                    for (const id of savedNow) {
                        next.add(id);
                    }
                    return next;
                });
                onSaved();
            }
            const savedNowSet = new Set(savedNow);
            batch.selectRange(selected.filter(item => !savedNowSet.has(item.vendorModelId)).map(item => item.vendorModelId));
            setSaving(false);
        }
    };

    const confirmLabel = batch.selectedCount > 0 ? coreT({key: "ui.provider.add_count_confirm", params: {count: batch.selectedCount}}) : coreT({key: "ui.common.add"});

    // 加载中转圈；失败态给出错误与重试入口；否则渲染过滤列表主体
    let stateNode: React.ReactNode;
    if (loading) {
        stateNode = <ListStateView kind="loading" />;
    } else if (error) {
        stateNode = <ListStateView kind="error" message={error} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void load()} />;
    } else {
        stateNode = (
            <>
                <View style={styles.searchWrap}>
                    <FormTextInput tokens={tokens} value={query} onChangeText={setQuery} placeholder={coreT({key: "ui.provider.filter_models_placeholder"})} />
                </View>
                {allSelectableCount > 0 ? (
                    <View style={styles.selectBar}>
                        {selectableRows.length > 0 ? (
                            <Button mode="text" compact onPress={toggleSelectAll} disabled={saving} accessibilityLabel={allSelected ? coreT({key: "ui.common.select_none"}) : coreT({key: "ui.common.select_all"})}>
                                {allSelected ? coreT({key: "ui.common.select_none"}) : coreT({key: "ui.common.select_all"})}
                            </Button>
                        ) : null}
                        <Text style={{color: tokens.textSecondary, fontSize: 13}}>{coreT({key: "ui.common.selected_count", params: {count: batch.selectedCount}})}</Text>
                    </View>
                ) : null}
                {/* key 技巧：过滤词变化时重建 FlatList，滚动位置归零 */}
                <FlatList
                    data={filteredRows}
                    key={query}
                    keyExtractor={item => item.vendorModelId}
                    style={styles.list}
                    ListEmptyComponent={<ListStateView kind="empty" message={rows.length === 0 ? coreT({key: "ui.provider.no_models_fetched"}) : coreT({key: "ui.provider.no_matching_models"})} />}
                    renderItem={({item}) => {
                        const saved = addedSet.has(item.vendorModelId);
                        const label = item.displayName?.trim() || item.vendorModelId;
                        // 保存进行中的行转圈；已保存行显示「已添加」；其余不渲染
                        let rowStatusNode: React.ReactNode = null;
                        if (saving && batch.isSelected(item.vendorModelId) && !saved) {
                            rowStatusNode = <ActivityIndicator size="small" />;
                        } else if (saved) {
                            rowStatusNode = <Text style={{color: tokens.textSecondary}}>{coreT({key: "ui.common.added"})}</Text>;
                        }
                        return (
                            <ListRow
                                testID={`fetch-model-row-${item.vendorModelId}`}
                                accessibilityLabel={label}
                                batchMode
                                selected={batch.isSelected(item.vendorModelId)}
                                onToggleSelect={() => batch.toggle(item.vendorModelId)}
                                onPress={() => batch.toggle(item.vendorModelId)}
                                disabled={saved || saving}
                                title={label}
                                help={item.displayName?.trim() && item.displayName.trim() !== item.vendorModelId ? item.vendorModelId : undefined}
                                trailing={rowStatusNode ?? <View />}
                            />
                        );
                    }}
                />
            </>
        );
    }

    const body = (
        <>
            <Text style={[styles.title, {color: tokens.text}]}>{coreT({key: "ui.provider.fetch_models_title"})}</Text>
            <Text style={[styles.subtitle, {color: tokens.textSecondary}]}>{coreT({key: "ui.provider.fetch_models_hint"})}</Text>
            {stateNode}
            {saveError ? <Text style={[styles.saveError, {color: tokens.danger}]}>{saveError}</Text> : null}
            <View style={styles.actionRow}>
                <View style={styles.doneBtn}>
                    <Button mode="text" tone="neutral" onPress={onClose} disabled={saving} accessibilityLabel={coreT({key: "ui.common.done"})}>
                        {coreT({key: "ui.common.done"})}
                    </Button>
                </View>
                <View style={styles.confirmBtn}>
                    <Button mode="contained" onPress={() => saveSelected().catch(() => undefined)} loading={saving && batch.selectedCount > 0} disabled={batch.selectedCount === 0} accessibilityLabel={confirmLabel}>
                        {saving ? coreT({key: "ui.common.adding"}) : confirmLabel}
                    </Button>
                </View>
            </View>
        </>
    );

    return (
        <ModalShell visible={visible} onClose={onClose} variant="bottom" animationType="slide" keyboardAvoid={{kind: 'adaptive', maxHeightRatio: 0.75}} panelStyle={styles.sheet}>
            {body}
        </ModalShell>
    );
}

/** 底部弹层圆角：与 BottomSheetMenu 同值；圆角 token 待补。 */
const SHEET_TOP_RADIUS = 12;

const styles = StyleSheet.create({
    sheet: {
        // maxHeight（含键盘收缩）由 useAdaptiveKeyboardSheetStyle 管
        borderTopLeftRadius: SHEET_TOP_RADIUS,
        borderTopRightRadius: SHEET_TOP_RADIUS,
        paddingTop: 16,
        paddingBottom: 24,
    },
    title: {
        fontSize: 18,
        fontWeight: '600',
        textAlign: 'center',
    },
    subtitle: {
        fontSize: 13,
        textAlign: 'center',
        marginTop: 4,
        marginBottom: 8,
        paddingHorizontal: 20,
    },
    list: {maxHeight: 420, flexShrink: 1},
    searchWrap: {paddingHorizontal: 16, paddingBottom: 8},
    selectBar: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 16,
        paddingBottom: 4,
    },
    actionRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingTop: 12,
    },
    saveError: {
        fontSize: 12,
        lineHeight: 16,
        textAlign: 'center',
        paddingTop: 8,
    },
    doneBtn: {flex: 1},
    confirmBtn: {flex: 1},
});
