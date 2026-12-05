/**
 * 远程拉取模型页（服务商详情「新建 → 远程拉取」的落点，风格稿 fetch-models）。
 *
 * 整个页面就是一个多选态，没有平时状态：顶栏「返回 · 已选 N 项 · 全选」、底部胶囊「添加 (N)」
 * （没选中置灰），打开即自动拉取。点卡是勾选；全选只作用于当前过滤结果里未添加的行；
 * 已在模型列表里的模型整卡变灰、行尾「已添加」、不可勾。按返回键直接离开页面（exit = goBack）。
 * 保存成功不退出、不清搜索，可以接着挑下一批；详情页的模型列表靠它的聚焦重载刷新。
 */
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {StyleSheet, Text, View} from 'react-native';
import {useNavigation, useRoute} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {RouteProp} from '@react-navigation/native';
import type {RootStackParamList} from '@/navigation/types';
import {Services} from '@/lib/service/services';
import {FormatError} from '@/lib/errors/format-error';
import {BatchMode, useBatchModeBottomInset, type BatchSelectionView} from '@/lib/components/batch/BatchMode';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {DialogField} from '@/ui/dialog/TextInputDialog';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {coreT} from '@/i18n/core';
import {useTheme} from '@/ui/theme/ThemeContext';

type SuggestionRow = {
    vendorModelId: string;
    displayName: string | null;
};

type Nav = NativeStackNavigationProp<RootStackParamList>;
type FetchRoute = RouteProp<RootStackParamList, 'ProviderFetchModels'>;

const EMPTY_ROWS: SuggestionRow[] = [];

export function ProviderFetchModelsScreen() {
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const route = useRoute<FetchRoute>();
    const providerId = route.params.providerId;

    const [rows, setRows] = useState<SuggestionRow[]>(EMPTY_ROWS);
    const [loading, setLoading] = useState(true);
    // load 失败（拉取异常）替换列表为错误+重试；保存失败只挂底部一条文案，列表与勾选保留，方便重试。
    const [error, setError] = useState<string | undefined>();
    const [saveError, setSaveError] = useState<string | undefined>();
    const [saving, setSaving] = useState(false);
    const [addedIds, setAddedIds] = useState<ReadonlySet<string>>(() => new Set());
    const [selected, setSelected] = useState<ReadonlySet<string>>(() => new Set());
    const [query, setQuery] = useState('');

    // 整页即多选态：selection 常开，退出 = 离开页面（顶栏返回键与 Android 返回键同源）。
    const selection = useMemo<BatchSelectionView>(() => ({active: true, selectedCount: selected.size, exit: navigation.goBack, selectRange: ids => setSelected(new Set(ids))}), [navigation, selected]);
    const isSelected = useCallback((id: string) => selected.has(id), [selected]);
    const toggle = useCallback((id: string) => {
        setSelected(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    }, []);

    const addedSet = useMemo(() => new Set(addedIds), [addedIds]);

    // 过滤只作用展示层：addedIds 与勾选不随过滤词变化。
    const filteredRows = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (q === '') {
            return rows;
        }
        return rows.filter(item => item.displayName?.trim().toLowerCase().includes(q) || item.vendorModelId.toLowerCase().includes(q));
    }, [rows, query]);
    // 当前过滤结果里还没添加的行：allIds / 全选只作用于这一组。
    const selectableIds = useMemo(() => filteredRows.filter(item => !addedSet.has(item.vendorModelId)).map(item => item.vendorModelId), [filteredRows, addedSet]);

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
            const saved = await Services.get().providers.providerModels.savedList(providerId);
            // nm-throw: keep — UI 回调解包边界：同上，交本地 catch 设错误态
            if (!saved.ok) throw saved.error;
            setAddedIds(new Set(saved.value.map(model => model.vendorModelId)));
        } catch (cause) {
            setRows(EMPTY_ROWS);
            setError(FormatError.format(cause));
        } finally {
            setLoading(false);
        }
    }, [providerId]);

    useEffect(() => {
        load().catch(() => undefined);
    }, [load]);

    // 加载中转圈；失败态给出错误与重试入口；否则渲染搜索框 + 模型卡列表
    let body: React.ReactNode;
    if (loading) {
        body = <ListStateView kind="loading" testID="provider-fetch-models-state" />;
    } else if (error) {
        body = <ListStateView kind="error" message={error} actionLabel={coreT({key: "ui.common.retry"})} onAction={() => void load()} testID="provider-fetch-models-state" />;
    } else {
        body = (
            <View testID="provider-fetch-models-content">
                    <View style={styles.searchWrap}>
                        {/* 搜索框在灰底页面上：用与卡片相同的白底，否则和页面底色融成一片。 */}
                        <DialogField testID="provider-fetch-models-search" value={query} onChangeText={setQuery} placeholder={coreT({key: "ui.provider.search_models_placeholder"})} label={coreT({key: "ui.provider.search_models_placeholder"})} clearable style={{backgroundColor: tokens.surface}} />
                    </View>
                    {filteredRows.length === 0 ? (
                    <ListStateView kind="empty" message={rows.length === 0 ? coreT({key: "ui.provider.no_models_fetched"}) : coreT({key: "ui.provider.no_matching_models"})} testID="provider-fetch-models-state" />
                ) : (
                    <View testID="provider-fetch-models-list">
                        {filteredRows.map(item => {
                            const added = addedSet.has(item.vendorModelId);
                            const label = item.displayName?.trim() || item.vendorModelId;
                            return (
                                <ListCard
                                    key={item.vendorModelId}
                                    testID={`fetch-model-row-${item.vendorModelId}`}
                                    accessibilityLabel={label}
                                    selected={!added && isSelected(item.vendorModelId)}
                                    onPress={() => {
                                        if (!added && !saving) {
                                            toggle(item.vendorModelId);
                                        }
                                    }}
                                    body={
                                        <View style={styles.row}>
                                            <Text numberOfLines={1} style={[styles.rowTitle, {color: added ? tokens.textTertiary : tokens.text}]}>
                                                {label}
                                            </Text>
                                            {added ? <Text style={[styles.addedTag, {color: tokens.textSecondary}]}>{coreT({key: "ui.common.added"})}</Text> : <BatchCheckbox checked={isSelected(item.vendorModelId)} onToggle={() => toggle(item.vendorModelId)} accessibilityLabel={label} disabled={saving} testID={`fetch-model-row-${item.vendorModelId}-check`} />}
                                        </View>
                                    }
                                />
                            );
                        })}
                    </View>
                )}
                {saveError ? <Text style={[styles.saveError, {color: tokens.danger}]}>{saveError}</Text> : null}
            </View>
        );
    }

    const batchInset = useBatchModeBottomInset(true);

    return (
        <>
        <SettingsPage testID="provider-fetch-models" bottomInset={batchInset}>
            {body}
        </SettingsPage>
        <BatchMode
            selection={selection}
            allIds={selectableIds}
            actions={[{
                key: 'add',
                label: saving ? coreT({key: "ui.common.adding"}) : coreT({key: "ui.provider.add_count_confirm", params: {count: selected.size}}),
                line: 'plus-square',
                disabled: saving || selected.size === 0,
                onPress: () => {
                    // 逐个保存勾选的模型；任一失败即停止并展示错误，已成功的行标「已添加」，
                    // 勾选清到只剩未保存的行（方便失败后重试）。全程 Result 判位，不会 reject。
                    if (selected.size === 0 || saving) {
                        return;
                    }
                    void (async () => {
                        setSaving(true);
                        setSaveError(undefined);
                        const targets = rows.filter(item => selected.has(item.vendorModelId) && !addedSet.has(item.vendorModelId));
                        const savedNow: string[] = [];
                        for (const item of targets) {
                            const savedModel = await Services.get().providers.providerModels.save(providerId, item.vendorModelId, item.displayName ?? undefined);
                            if (!savedModel.ok) {
                                setSaveError(FormatError.format(savedModel.error));
                                break;
                            }
                            savedNow.push(item.vendorModelId);
                        }
                        if (savedNow.length > 0) {
                            setAddedIds(prev => {
                                const next = new Set(prev);
                                for (const id of savedNow) {
                                    next.add(id);
                                }
                                return next;
                            });
                        }
                        const savedNowSet = new Set(savedNow);
                        setSelected(new Set(targets.filter(item => !savedNowSet.has(item.vendorModelId)).map(item => item.vendorModelId)));
                        setSaving(false);
                    })();
                },
            }]}
            testIDPrefix="provider-fetch-models"
            top="stack-header"
        />
        </>
    );
}

const styles = StyleSheet.create({
    searchWrap: {paddingBottom: 10},
    row: {flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10},
    rowTitle: {flex: 1, fontSize: 15, fontWeight: '600'},
    addedTag: {fontSize: 12, flexShrink: 0},
    saveError: {fontSize: 12, lineHeight: 16, textAlign: 'center', marginTop: 8},
});
