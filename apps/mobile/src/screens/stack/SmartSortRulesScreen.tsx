/**
 * Smart sort rule management: list + toggle + reorder + batch + YAML I/O
 * (spec smart-filename-sort Step 13; 调序走行菜单按钮——上移/下移/置顶/
 * 置底，拖拽方案已按设计定案 D8 移除).
 */
import React, {useCallback, useEffect, useState, type ReactNode} from 'react';
import {Alert, RefreshControl, StyleSheet, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import {SmartSortRule} from '@novel-master/core/smart-sort-rule';
import {BatchHeaderActions} from '@/ui/batch/BatchHeaderActions';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
import {LineIcon} from '@/ui/icons/line-icons';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {BottomSheetMenu, type SheetMenuItem} from '@/ui/sheet/BottomSheetMenu';
import {useBatchDeleteConfirm} from '@/hooks/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useBatchBackExit} from '@/lib/hooks/common/useBatchBackExit';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {Services} from '@/lib/service/services';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const EMPTY_RULES: SmartSortRule[] = [];

export function SmartSortRulesScreen() {
    const {showToast} = useToast();
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const batch = useBatchSelection();
    /** 行 ⋮ 菜单锚定的规则。 */
    const [menuRule, setMenuRule] = useState<SmartSortRule | null>(null);
    /** 顶栏「更多」菜单（导入/导出/恢复默认）。 */
    const [moreMenuVisible, setMoreMenuVisible] = useState(false);

    useBatchBackExit(batch.active, batch.exit);

    const {rows, loading, reload, setRows} = useFocusListReload<SmartSortRule[]>({
        fetcher: useCallback(async () => {
            const list = await Services.get().smartSortRule.rule.listRules();
            return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
        }, []),
        fallbackValue: EMPTY_RULES,
        onError: useCallback(
            (cause: unknown) => {
                showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), cause), {kind: 'error'});
            },
            [showToast],
        ),
    });

    // ---- 行内操作（⋮ 菜单） ----

    const moveRule = useCallback(
        async (ruleId: string, to: 'up' | 'down' | 'top' | 'bottom') => {
            try {
                await Services.get().smartSortRule.rule.moveRule(ruleId, to);
                await reload({silent: true});
            } catch (error) {
                showToast(ToastMessage.toast(coreT({key: "ui.smart_sort.adjust_failed"}), error), {kind: 'error'});
            }
        },
        [reload, showToast],
    );

    const deleteRuleWithConfirm = useCallback(
        (rule: SmartSortRule) => {
            Alert.alert(coreT({key: "ui.smart_sort.delete_title"}), coreT({key: "ui.smart_sort.delete_confirm_named", params: {name: rule.name}}), [
                {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                {
                    text: coreT({key: "ui.common.delete"}),
                    style: 'destructive',
                    onPress: () => {
                        (async () => {
                            await Services.get().smartSortRule.rule.deleteRule(rule.ruleId);
                            await reload({silent: true});
                        })().catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), error), {kind: 'error'}));
                    },
                },
            ]);
        },
        [reload, showToast],
    );

    const handleRowMenuSelect = useCallback(
        (action: string) => {
            const rule = menuRule;
            setMenuRule(null);
            if (!rule) {
                return;
            }
            switch (action) {
                case 'edit':
                    navigation.navigate('SmartSortRuleEditor', {ruleId: rule.ruleId});
                    break;
                case 'top':
                case 'up':
                case 'down':
                case 'bottom':
                    void moveRule(rule.ruleId, action);
                    break;
                case 'delete':
                    deleteRuleWithConfirm(rule);
                    break;
                default:
                    break;
            }
        },
        [menuRule, navigation, moveRule, deleteRuleWithConfirm],
    );

    // ---- 行内启停（乐观更新，失败回滚） ----

    const toggleEnabled = useCallback(
        (rule: SmartSortRule, next: boolean) => {
            setRows(prev => prev.map(r => (r.ruleId === rule.ruleId ? {...r, enabled: next} : r)));
            Services.get().smartSortRule.rule.setEnabled(rule.ruleId, next).catch(error => {
                setRows(prev => prev.map(r => (r.ruleId === rule.ruleId ? {...r, enabled: rule.enabled} : r)));
                showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), error), {kind: 'error'});
            });
        },
        [setRows, showToast],
    );

    // ---- 批量 ----

    const confirmBatchDelete = useBatchDeleteConfirm<string>({
        title: coreT({key: "ui.smart_sort.delete_title"}),
        message: ids => coreT({key: "ui.smart_sort.delete_batch_confirm", params: {count: ids.length}}),
        deleteOne: useCallback(
            async (ruleId: string) => {
                // builtin- 由 service 整体拒绝；这里逐条走 deleteRule 保持部分成功语义。
                return Services.get().smartSortRule.rule.deleteRule(ruleId);
            },
            [],
        ),
        onDone: async () => {
            batch.exit();
            await reload();
        },
    });

    const runBatchDelete = useCallback(() => {
        const ids = Array.from(batch.selectedIds);
        if (ids.some(id => SmartSortRule.isBuiltinId(id))) {
            showToast(coreT({key: "ui.smart_sort.builtin_delete_block_mobile"}));
            return;
        }
        confirmBatchDelete(ids);
    }, [batch.selectedIds, confirmBatchDelete, showToast]);

    const runBatchSetEnabled = useCallback(
        (enabled: boolean) => {
            const ids = Array.from(batch.selectedIds);
            if (ids.length === 0) {
                return;
            }
            const setEnabledPromise = Services.get().smartSortRule.rule.setEnabledBatch(ids, enabled);
            setEnabledPromise
                .then(async () => {
                    await reload({silent: true});
                })
                .catch(error => {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), error), {kind: 'error'});
                });
        },
        [batch.selectedIds, reload, showToast],
    );

    // 顶栏与页面同底色：「新建」在动作位、导入/导出/恢复默认收进顶栏菜单（dots）。
    // 多选态标题换成「已选 N 项」、返回键退出多选，动作位是删除 + 全选，「启用 / 停用」收进行尾「更多」浮窗。
    const setStackOverride = useStackOverrideSetter();
    useEffect(() => {
        const allSelected = rows.length > 0 && batch.selectedCount === rows.length;
        setStackOverride({
            blendWithPage: true,
            title: batch.active ? coreT({key: 'ui.common.selected_count', params: {count: String(batch.selectedCount)}}) : undefined,
            onBack: batch.active ? batch.exit : undefined,
            showMenu: !batch.active,
            menuIcon: <LineIcon name="dots" color={tokens.primary} size={22} />,
            onMenu: () => setMoreMenuVisible(true),
            action: batch.active ? (
                <BatchHeaderActions
                    selectedCount={batch.selectedCount}
                    onSelectAll={rows.length > 0 ? () => batch.selectRange(rows.map(r => r.ruleId)) : undefined}
                    allSelected={allSelected}
                    onDelete={runBatchDelete}
                    more={[
                        {label: coreT({key: 'ui.common.enable'}), line: 'check', onPress: () => runBatchSetEnabled(true)},
                        {label: coreT({key: 'ui.common.disable'}), line: 'x', onPress: () => runBatchSetEnabled(false)},
                    ]}
                    testID="smart-sort-batch-actions"
                />
            ) : (
                <IconButton line="plus-square" tone="primary" onPress={() => navigation.navigate('SmartSortRuleEditor', {})} accessibilityLabel={coreT({key: "ui.common.new"})} testID="smart-sort-new" />
            ),
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, batch.active, batch.selectedCount, batch.exit, batch.selectRange, rows, runBatchDelete, runBatchSetEnabled, navigation, tokens.text]);

    // ---- YAML 导入导出 / 恢复默认 ----

    const handleMoreSelect = useCallback(
        (action: string) => {
            setMoreMenuVisible(false);
            switch (action) {
                case 'import':
                    Alert.alert(coreT({key: "ui.smart_sort.import_title"}), coreT({key: "ui.smart_sort.import_confirm"}), [
                        {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                        {
                            text: coreT({key: "ui.common.import"}),
                            onPress: () => {
                                // 替换式导入（spec D10）：schema/decode 单源在 core
                                // `smart-sort-rule-io`；存储/事务类故障原样透传、其余照旧套
                                // 「YAML 无效」前缀——判据与前缀都在 core 的
                                // `Errors.normalizeSmartSortImport` 里（desktop 侧调同一个函数）。
                                Services.get().smartSortRule.importRules()
                                    .then(async imported => {
                                        if (!imported.ok) {
                                            showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), imported.error), {kind: 'error'});
                                            return;
                                        }
                                        if (imported.value == null) {
                                            return;
                                        }
                                        await reload({silent: true});
                                        showToast(coreT({key: "ui.smart_sort.imported_count", params: {count: imported.value}}), {kind: 'success'});
                                    })
                                    .catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.import_failed"}), error), {kind: 'error'}));
                            },
                        },
                    ]);
                    break;
                case 'export':
                    // YAML 导出（spec smart-filename-sort Step 13 / D10）；文本序列化单源在 core。
                    Services.get().smartSortRule.exportRules()
                        .then(result => {
                            if (result === 'saved') {
                                showToast(coreT({key: "ui.smart_sort.exported"}), {kind: 'success'});
                            }
                        })
                        .catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.export_failed"}), error), {kind: 'error'}));
                    break;
                case 'reset':
                    Alert.alert(coreT({key: "ui.common.reset_default"}), coreT({key: "ui.smart_sort.reset_confirm_mobile"}), [
                        {text: coreT({key: "ui.common.cancel"}), style: 'cancel'},
                        {
                            text: coreT({key: "ui.common.restore"}),
                            onPress: () => {
                                Services.get().smartSortRule.rule
                                    .resetDefaults()
                                    .then(async () => {
                                        await reload({silent: true});
                                        showToast(coreT({key: "ui.smart_sort.reset_done"}), {kind: 'success'});
                                    })
                                    .catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.restore_failed"}), error), {kind: 'error'}));
                            },
                        },
                    ]);
                    break;
                default:
                    break;
            }
        },
        [reload, showToast],
    );

    let rowMenuItems: SheetMenuItem[] = [];
    if (menuRule) {
        rowMenuItems = [
            {label: coreT({key: "ui.common.edit"}), action: 'edit', line: 'edit'},
            {label: coreT({key: "ui.common.move_top"}), action: 'top'},
            {label: coreT({key: "ui.common.move_up"}), action: 'up'},
            {label: coreT({key: "ui.common.move_down"}), action: 'down'},
            {label: coreT({key: "ui.common.move_bottom"}), action: 'bottom'},
        ];
        // 内置规则仅可禁用不可删除（spec D3）。
        if (!SmartSortRule.isBuiltinId(menuRule.ruleId)) {
            rowMenuItems.push({label: coreT({key: "ui.common.delete"}), action: 'delete', danger: true, line: 'trash'});
        }
    }

    const emptyRows = rows.length === 0;

    let content: ReactNode;
    if (loading && emptyRows) {
        content = <ListStateView kind="loading" testID="smart-sort-rules-state" />;
    } else if (emptyRows) {
        content = <ListStateView kind="empty" testID="smart-sort-rules-state" message={coreT({key: "ui.smart_sort.empty"})} />;
    } else {
        content = (
            // 每条规则一张独立卡片（与服务商列表同款）；多选态行尾是勾选框，普通态是开关 + ⋮ 菜单。
            <View style={styles.list}>
                {rows.map(item => {
                    const rowTestID = `smart-sort-rule-${item.ruleId}`;
                    return (
                        <ListCard
                            key={item.ruleId}
                            testID={rowTestID}
                            accessibilityLabel={item.name}
                            line="sort"
                            tintByName={item.name}
                            title={item.name}
                            subtitle={`${SmartSortRule.isBuiltinId(item.ruleId) ? coreT({key: "ui.smart_sort.builtin_prefix"}) : ''}${item.description ?? '—'}`}
                            selected={batch.active && batch.isSelected(item.ruleId)}
                            onPress={() => {
                                if (batch.active) {
                                    batch.toggle(item.ruleId);
                                } else {
                                    navigation.navigate('SmartSortRuleEditor', {ruleId: item.ruleId});
                                }
                            }}
                            // 始终传回调：多选态下长按松手若回调消失，RN 手势会退回触发 onPress 把刚勾上的行点掉；batch.longPress 在多选态不响应。
                            onLongPress={() => batch.longPress(item.ruleId)}
                            trailing={batch.active ? (
                                <BatchCheckbox checked={batch.isSelected(item.ruleId)} onToggle={() => batch.toggle(item.ruleId)} accessibilityLabel={item.name} testID={`${rowTestID}-check`} />
                            ) : (
                                <View style={styles.rowMeta}>
                                    <PreferenceSwitch value={item.enabled} onChange={next => toggleEnabled(item, next)} accessibilityLabel={item.name} testID={`smart-sort-rule-switch-${item.ruleId}`} />
                                    <IconButton line="dots" onPress={() => setMenuRule(item)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`smart-sort-rule-menu-${item.ruleId}`} />
                                </View>
                            )}
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <>
            <SettingsPage
                testID="smart-sort-rules"
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
            >
                {content}
            </SettingsPage>
            <BottomSheetMenu visible={menuRule != null} title={menuRule?.name} items={rowMenuItems} onSelect={handleRowMenuSelect} onClose={() => setMenuRule(null)} />
            <BottomSheetMenu
                visible={moreMenuVisible}
                title={coreT({key: "ui.smart_sort.library_title"})}
                items={[
                    {label: coreT({key: "ui.agent.import_yaml"}), action: 'import', line: 'import'},
                    {label: coreT({key: "ui.agent.export_yaml"}), action: 'export', line: 'export'},
                    {label: coreT({key: "ui.common.reset_default"}), action: 'reset', line: 'restore'},
                ]}
                onSelect={handleMoreSelect}
                onClose={() => setMoreMenuVisible(false)}
            />
        </>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
    // 普通态行尾：启停开关 + 行菜单按钮并排。
    rowMeta: {flexDirection: 'row', alignItems: 'center', gap: 8},
});
