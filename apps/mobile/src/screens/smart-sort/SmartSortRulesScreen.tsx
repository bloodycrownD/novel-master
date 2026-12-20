/**
 * Smart sort rule management: list + toggle + reorder + batch
 * (spec smart-filename-sort Step 13; 调序走行菜单按钮——上移/下移/置顶/
 * 置底，拖拽方案已按设计定案 D8 移除).
 */
import React, {useCallback, useState, type ReactNode} from 'react';
import {RefreshControl, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {SmartSortRule} from '@novel-master/core/model/smart-sort-rule';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {IconButton} from '@/ui/button/IconButton';
import {LineIcon} from '@/ui/icons/line-icons';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {PopoverMenu, type PopoverMenuItem} from '@/ui/popover-menu/PopoverMenu';
import {useBatchDeleteConfirm} from '@/lib/hooks/common/useBatchDeleteConfirm';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {Container} from '@/lib/container';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {smartSortRulesStyles as styles} from '@/styles/screens/smart-sort/SmartSortRulesScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;

const EMPTY_RULES: SmartSortRule[] = [];

/** 确认后删除智能排序规则并静默刷新列表；失败交 .catch toast。 */
async function deleteRuleAndReload(id: number, reload: (options?: {silent?: boolean}) => Promise<unknown>): Promise<void> {
    await Container.get('smartSortRule').rule.deleteByParams({ids: [id]});
    await reload({silent: true});
}

export function SmartSortRulesScreen() {
    const {showToast} = useToast();
    const {tokens} = useTheme();
    const navigation = useNavigation<Nav>();
    const batch = useBatchSelection();
    /** 行 ⋮ 菜单锚定的规则。 */
    const [menuRule, setMenuRule] = useState<SmartSortRule | null>(null);
    /** 顶栏「更多」菜单（恢复默认）。 */
    const [moreMenuVisible, setMoreMenuVisible] = useState(false);

    const {rows, loading, reload, setRows} = useFocusListReload<SmartSortRule[]>({
        fetcher: useCallback(async () => {
            const listed = await Container.get('smartSortRule').rule.queryByParams({});
            if (!listed.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.load_failed"}), listed.error), {kind: 'error'});
                return EMPTY_RULES;
            }
            return [...listed.value].sort((a, b) => a.sortOrder - b.sortOrder);
        }, [showToast]),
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
        async (id: number, to: 'up' | 'down' | 'top' | 'bottom') => {
            const ids = rows.map(r => r.id);
            const from = ids.indexOf(id);
            if (from < 0) {
                return;
            }
            let target = from;
            if (to === 'top') {
                target = 0;
            } else if (to === 'bottom') {
                target = ids.length - 1;
            } else if (to === 'up') {
                target = Math.max(0, from - 1);
            } else {
                target = Math.min(ids.length - 1, from + 1);
            }
            if (target !== from) {
                ids.splice(from, 1);
                ids.splice(target, 0, id);
            }
            try {
                await Container.get('smartSortRule').rule.reorderByIds(ids);
                await reload({silent: true});
            } catch (error) {
                showToast(ToastMessage.toast(coreT({key: "ui.smart_sort.adjust_failed"}), error), {kind: 'error'});
            }
        },
        [reload, rows, showToast],
    );

    const deleteRuleWithConfirm = useCallback(
        (rule: SmartSortRule) => {
            void AppConfirm.confirm({title: coreT({key: "ui.smart_sort.delete_title"}), message: coreT({key: "ui.smart_sort.delete_confirm_named", params: {name: rule.name}}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.delete"}), danger: true}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                deleteRuleAndReload(rule.id, reload).catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.delete_failed"}), error), {kind: 'error'}));
            });
        },
        [reload, showToast],
    );

    // 行菜单动作（显隐已由 PopoverMenu 收起；规则由行直接带上，不再读 menuRule）。
    const handleRowMenuAction = useCallback(
        (rule: SmartSortRule, action: string) => {
            switch (action) {
                case 'edit':
                    navigation.navigate('SmartSortRuleEditor', {id: rule.id});
                    break;
                case 'top':
                case 'up':
                case 'down':
                case 'bottom':
                    void moveRule(rule.id, action);
                    break;
                case 'delete':
                    deleteRuleWithConfirm(rule);
                    break;
                default:
                    break;
            }
        },
        [navigation, moveRule, deleteRuleWithConfirm],
    );

    // ---- 行内启停（乐观更新，失败回滚） ----

    const toggleEnabled = useCallback(
        (rule: SmartSortRule, next: boolean) => {
            setRows(prev => prev.map(r => (r.id === rule.id ? {...r, enabled: next} : r)));
            Container.get('smartSortRule').rule.setEnabledByParams({ids: [rule.id], enabled: next}).catch(error => {
                setRows(prev => prev.map(r => (r.id === rule.id ? {...r, enabled: rule.enabled} : r)));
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
            async (idKey: string) => {
                // 内置规则由 service 整体拒绝；这里逐条走 deleteByParams 保持部分成功语义。
                const deleted = await Container.get('smartSortRule').rule.deleteByParams({ids: [Number(idKey)]});
                return deleted.map(() => undefined);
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
        if (rows.some(r => batch.selectedIds.has(String(r.id)) && r.builtin)) {
            showToast(coreT({key: "ui.smart_sort.builtin_delete_block_mobile"}));
            return;
        }
        confirmBatchDelete(ids);
    }, [batch.selectedIds, confirmBatchDelete, rows, showToast]);

    const runBatchSetEnabled = useCallback(
        (enabled: boolean) => {
            const ids = Array.from(batch.selectedIds).map(Number);
            if (ids.length === 0) {
                return;
            }
            const setEnabledPromise = Container.get('smartSortRule').rule.setEnabledByParams({ids, enabled});
            setEnabledPromise
                .then(async result => {
                    if (!result.ok) {
                        showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), result.error), {kind: 'error'});
                        return;
                    }
                    await reload({silent: true});
                })
                .catch(error => {
                    showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), error), {kind: 'error'});
                });
        },
        [batch.selectedIds, reload, showToast],
    );

    // 顶栏与多选态整套交给 BatchMode：普通态灰底 + 「新建」、恢复默认收进顶栏菜单（dots）；
    // 多选态顶栏换「已选 N 项」+ 全选、返回键退出，操作在底部胶囊：删除 / 启用 / 停用三颗直接摆（不收「更多」）。
    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                showMenu: true,
                // 顶栏「更多」（恢复默认）：AppHeader 的菜单按钮在外层按压，
                // PopoverMenu 负责量锚与弹卡片（锚就是按钮里的 dots 图标）。
                menuIcon: (
                    <PopoverMenu
                        visible={moreMenuVisible}
                        onClose={() => setMoreMenuVisible(false)}
                        testID="smart-sort-library-menu"
                        items={[
                            {label: coreT({key: "ui.common.reset_default"}), line: 'restore', onPress: () => handleResetDefaults()},
                        ]}
                    >
                        <LineIcon name="dots" color={tokens.primary} size={22} />
                    </PopoverMenu>
                ),
                onMenu: () => setMoreMenuVisible(true),
                action: <IconButton line="plus-square" tone="primary" onPress={() => navigation.navigate('SmartSortRuleEditor', {})} accessibilityLabel={coreT({key: "ui.common.new"})} testID="smart-sort-new" />,
            }}
            allIds={rows.map(r => String(r.id))}
            actions={[
                {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, onPress: runBatchDelete},
                {key: 'enable', label: coreT({key: 'ui.common.enable'}), line: 'check', onPress: () => runBatchSetEnabled(true)},
                {key: 'disable', label: coreT({key: 'ui.common.disable'}), line: 'x', onPress: () => runBatchSetEnabled(false)},
            ]}
            testIDPrefix="smart-sort-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    // ---- 恢复默认 ----

    const handleResetDefaults = useCallback(
        () => {
            setMoreMenuVisible(false);
            void AppConfirm.confirm({title: coreT({key: "ui.common.reset_default"}), message: coreT({key: "ui.smart_sort.reset_confirm_mobile"}), cancel: {label: coreT({key: "ui.common.cancel"})}, confirm: {label: coreT({key: "ui.common.restore"})}}).then(picked => {
                if (picked !== 'confirm') {
                    return;
                }
                Container.get('smartSortRule').rule
                    .resetDefaults()
                    .then(async result => {
                        if (!result.ok) {
                            showToast(ToastMessage.toast(coreT({key: "ui.common.restore_failed"}), result.error), {kind: 'error'});
                            return;
                        }
                        await reload({silent: true});
                        showToast(coreT({key: "ui.smart_sort.reset_done"}), {kind: 'success'});
                    })
                    .catch(error => showToast(ToastMessage.toast(coreT({key: "ui.common.restore_failed"}), error), {kind: 'error'}));
            });
        },
        [reload, showToast],
    );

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
                    const rowTestID = `smart-sort-rule-${item.id}`;
                    return (
                        <ListCard
                            key={item.id}
                            testID={rowTestID}
                            accessibilityLabel={item.name}
                            line="sort"
                            tintByName={item.name}
                            title={item.name}
                            subtitle={`${item.builtin ? coreT({key: "ui.smart_sort.builtin_prefix"}) : ''}${item.description ?? '—'}`}
                            selected={batch.active && batch.isSelected(String(item.id))}
                            onPress={() => {
                                if (batch.active) {
                                    batch.toggle(String(item.id));
                                } else {
                                    navigation.navigate('SmartSortRuleEditor', {id: item.id});
                                }
                            }}
                            // 始终传回调：多选态下长按松手若回调消失，RN 手势会退回触发 onPress 把刚勾上的行点掉；batch.longPress 在多选态不响应。
                            onLongPress={() => batch.longPress(String(item.id))}
                            trailing={batch.active ? (
                                <BatchCheckbox checked={batch.isSelected(String(item.id))} onToggle={() => batch.toggle(String(item.id))} accessibilityLabel={item.name} testID={`${rowTestID}-check`} />
                            ) : (
                                <View style={styles.rowMeta}>
                                    <PreferenceSwitch value={item.enabled} onChange={next => toggleEnabled(item, next)} accessibilityLabel={item.name} testID={`smart-sort-rule-switch-${item.id}`} />
                                    <PopoverMenu
                                        visible={menuRule?.id === item.id}
                                        onClose={() => setMenuRule(null)}
                                        testID={`smart-sort-rule-menu-content-${item.id}`}
                                        items={[
                                            {label: coreT({key: "ui.common.edit"}), line: 'edit', onPress: () => handleRowMenuAction(item, 'edit')},
                                            {label: coreT({key: "ui.common.move_top"}), onPress: () => handleRowMenuAction(item, 'top')},
                                            {label: coreT({key: "ui.common.move_up"}), onPress: () => handleRowMenuAction(item, 'up')},
                                            {label: coreT({key: "ui.common.move_down"}), onPress: () => handleRowMenuAction(item, 'down')},
                                            {label: coreT({key: "ui.common.move_bottom"}), onPress: () => handleRowMenuAction(item, 'bottom')},
                                            // 内置规则仅可禁用不可删除（spec D3）。
                                            ...(item.builtin ? [] : [{label: coreT({key: "ui.common.delete"}), line: 'trash' as const, danger: true as const, onPress: () => handleRowMenuAction(item, 'delete')}]),
                                        ]}
                                    >
                                        <IconButton line="dots" onPress={() => setMenuRule(item)} accessibilityLabel={coreT({key: "ui.common.more"})} testID={`smart-sort-rule-menu-${item.id}`} />
                                    </PopoverMenu>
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
                bottomInset={batchInset}
                refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}
            >
                {content}
            </SettingsPage>
            {batchMode}
        </>
    );
}
