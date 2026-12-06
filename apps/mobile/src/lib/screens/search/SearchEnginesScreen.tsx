/**
 * 搜索配置列表页：全部已知引擎（六预置 + 自定义实例 + DDG）按
 * `readConfig().engines` 动态渲染 + 行内启用开关；点击行进详情页，长按行进入多选
 * （顶栏「已选 N 项」+ 全选，底部胶囊给上移 / 下移 / 删除——内置引擎不能删，选中项里
 * 有内置时「删除」置灰）；顶栏右侧「新建」与「?」帮助并排。自定义实例的单个删除入口
 * 在详情页顶栏。
 *
 * 读写经服务注册表的 search 成员（core `createSearchConfigStore`
 * 装配）：对外状态只读配置读模型，不回显 key 明文。列表页不留长说明文案，
 * 开关语义 / 串行降级 / 模板说明 / 密钥安全收进标题栏「?」帮助弹窗（四段；
 * v3 起「测试消耗配额」段随测试搜索按钮退役删除）。
 */
import React, {useCallback, useRef, useState} from 'react';
import {RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {SearchConfigPublic} from '@novel-master/core';
import {ApiKeyStatusTag} from '@/lib/components/provider/ApiKeyStatusTag';
import {BuiltinTag} from '@/lib/components/provider/BuiltinTag';
import {HelpSection} from '@/ui/help-section/HelpSection';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {BatchCheckbox} from '@/ui/batch/BatchCheckbox';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {BatchMode, useBatchModeBottomInset} from '@/lib/components/batch/BatchMode';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {AppConfirm} from '@/lib/app-confirm';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {settingsTranslator} from '@/i18n/settings';
import {Services} from '@/lib/service/services';
import {SearchEngineMeta} from './search-engine-meta';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type SearchEngineEntry = SearchConfigPublic['engines'][number];

const EMPTY_ROWS: readonly SearchEngineEntry[] = [];

/** 多选态下「上移 / 下移」的落点：被选中的各往上（或往下）挪一位，相对顺序不变。 */
function movedOrder(rows: readonly SearchEngineEntry[], selectedIds: ReadonlySet<string>, delta: -1 | 1): string[] | null {
    const order = rows.map(row => row.id);
    const indexes = order.map((id, index) => (selectedIds.has(id) ? index : -1)).filter(index => index >= 0);
    const edge = delta === -1 ? 0 : order.length - 1;
    // 有任何一项已经在边界上就整体不动（免得一部分挪了一部分没挪）。
    if (indexes.length === 0 || indexes.includes(edge)) {
        return null;
    }
    // 上移从上往下处理、下移从下往上处理，相邻两次交换才不会互相打架。
    const visit = delta === -1 ? indexes : [...indexes].reverse();
    for (const index of visit) {
        const target = index + delta;
        [order[index], order[target]] = [order[target], order[index]];
    }
    return order;
}

export function SearchEnginesScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    const batch = useBatchSelection();
    /** 排序 / 删除写库进行中（互斥连点）。 */
    const [writing, setWriting] = useState(false);
    /** 开关写库进行中的引擎 id（互斥连点；用 ref 避免整表 disabled 态闪烁）。 */
    const togglingRef = useRef<string | undefined>(undefined);
    /** 使用说明弹窗开关（标题栏「?」按钮）。 */
    const [helpVisible, setHelpVisible] = useState(false);

    const dismissAllOverlays = useCallback(() => {
        setHelpVisible(false);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    const {rows, loading, error, reload, setRows} = useFocusListReload({
        fetcher: useCallback(async () => {
            const config = await Services.get().search.readConfig();
            // nm-throw: keep — fetcher 槽位契约：读失败进 useFocusListReload 的 error 态（UI 边界展示通道，四期门⑦沿 Result 到这里转码）
            if (!config.ok) throw config.error;
            return config.value.engines;
        }, []),
        fallbackValue: EMPTY_ROWS,
    });

    const selectedIds = new Set(batch.selectedIds);
    const selectedRows = rows.filter(row => selectedIds.has(row.id));
    const nextOrderUp = movedOrder(rows, selectedIds, -1);
    const nextOrderDown = movedOrder(rows, selectedIds, 1);

    /** 按多选态算好的新顺序整单写库并重读。 */
    const applyOrder = async (order: string[] | null) => {
        if (order == null || writing) {
            return;
        }
        setWriting(true);
        try {
            await Services.get().search.setEngineOrder(order);
            // 重读刷新：顺序与各引擎状态以库内新值为准。
            await reload({silent: true});
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.order_failed.mobile'}), cause), {kind: 'error'});
        } finally {
            setWriting(false);
        }
    };

    // nm-style: keep-local — 确认 → 逐个删除 → 退出多选 → 重读是一段带 await 的编排，内联进胶囊操作项会把那一行撑成一大段
    /** 删除选中的自定义实例：确认后逐个删，任一失败即停并提示，结束后退出多选并重读。 */
    const deleteSelected = async () => {
        if (writing || selectedRows.length === 0) {
            return;
        }
        const names = selectedRows.map(row => SearchEngineMeta.engineTitle(row.id, row.name)).join('、');
        const picked = await AppConfirm.confirm({
            title: settingsTranslator({key: 'settings.search.detail.delete_title'}),
            message: settingsTranslator({key: 'settings.search.detail.delete_notice.mobile', params: {name: names}}),
            cancel: {label: settingsTranslator({key: 'settings.search.list.cancel.mobile'})},
            confirm: {label: settingsTranslator({key: 'settings.search.list.menu.delete'}), danger: true},
        });
        if (picked !== 'confirm') {
            return;
        }
        setWriting(true);
        try {
            for (const row of selectedRows) {
                // core 同步 prune orderV2 / enabledEngines / baseUrl / SKSP ref。
                await Services.get().search.deleteCustomEngine(row.id);
            }
            showToast(settingsTranslator({key: 'settings.search.toast.custom_engine_deleted.mobile'}), {kind: 'success'});
            batch.exit();
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.delete_failed.mobile'}), cause), {kind: 'error'});
        } finally {
            setWriting(false);
            await reload({silent: true});
        }
    };

    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                title: settingsTranslator({key: 'settings.search.list.title.mobile'}),
                showMenu: true,
                menuIcon: <HelpIcon color={tokens.primary} />,
                onMenu: () => setHelpVisible(true),
                action: <IconButton line="plus-square" tone="primary" testID="search-engines-create" accessibilityLabel={settingsTranslator({key: 'settings.search.list.create_custom'})} onPress={() => navigation.navigate('SearchEngineDetail')} />,
            }}
            allIds={rows.map(row => row.id)}
            actions={[
                {key: 'move-up', label: settingsTranslator({key: 'settings.search.list.menu.move_up'}), line: 'arrow-up', disabled: writing || nextOrderUp == null, onPress: () => void applyOrder(nextOrderUp)},
                {key: 'move-down', label: settingsTranslator({key: 'settings.search.list.menu.move_down'}), line: 'arrow-down', disabled: writing || nextOrderDown == null, onPress: () => void applyOrder(nextOrderDown)},
                {key: 'delete', label: settingsTranslator({key: 'settings.search.list.menu.delete'}), line: 'trash', danger: true, disabled: writing || selectedRows.some(row => row.isCustom !== true), onPress: () => void deleteSelected()},
            ]}
            testIDPrefix="search-engines-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    // 首载转圈 / 失败给重试 / 就绪渲染列表
    let bodyNode: React.ReactNode;
    if (loading && rows.length === 0) {
        bodyNode = <ListStateView kind="loading" testID="search-engines-state" />;
    } else if (error) {
        bodyNode = <ListStateView kind="error" message={error} actionLabel={settingsTranslator({key: 'settings.search.list.retry.mobile'})} onAction={() => void reload()} testID="search-engines-state" />;
    } else {
        bodyNode = (
            // 每个引擎一张独立卡片（与服务商 / MCP 列表同款）；状态标签放徽标位，开关进行尾槽，多选态行尾换勾选框。
            <View style={styles.list} testID="search-engines-group">
                {rows.map(item => {
                    const title = SearchEngineMeta.engineTitle(item.id, item.name);
                    const hint = SearchEngineMeta.engineHint(item.id);
                    // 开关本身已表达启停态，副标题只说「还缺什么才能用」。
                    const issues = [
                        ...(item.needsKey && !item.hasKey ? [settingsTranslator({key: 'settings.search.list.issue.key_missing.mobile'})] : []),
                        ...(item.needsBaseUrl ? [settingsTranslator({key: 'settings.search.list.issue.base_url_missing.mobile'})] : []),
                    ];
                    // DDG 内置兜底出专属徽标；其余按缺什么凭据给状态标
                    let badges: React.ReactNode = null;
                    if (item.id === 'duckduckgo') {
                        badges = <BuiltinTag tokens={tokens} />;
                    } else if (item.needsKey) {
                        badges = <ApiKeyStatusTag status={item.hasKey ? 'set' : 'not set'} />;
                    } else if (item.needsBaseUrl) {
                        badges = <ApiKeyStatusTag status={item.baseUrl == null ? 'not set' : 'set'} />;
                    }
                    return (
                        <ListCard
                            key={item.id}
                            testID={`search-engine-row-${item.id}`}
                            accessibilityLabel={title}
                            selected={batch.active && batch.isSelected(item.id)}
                            // DDG 是内置兜底引擎（无模板、无凭据、参数说明出厂固定），没有详情页：点击无反应。
                            onPress={() => {
                                if (batch.active) {
                                    batch.toggle(item.id);
                                } else if (item.id !== 'duckduckgo') {
                                    navigation.navigate('SearchEngineDetail', {engineId: item.id});
                                }
                            }}
                            onLongPress={() => batch.longPress(item.id)}
                            line="globe"
                            tintByName={item.name}
                            title={title}
                            subtitle={issues.length === 0 ? hint : `${hint} · ${issues.join(' · ')}`}
                            badges={badges}
                            badgesOnSubtitle
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(item.id)} onToggle={() => batch.toggle(item.id)} accessibilityLabel={title} testID={`search-engine-check-${item.id}`} />
                                ) : (
                                    <PreferenceSwitch
                                        testID={`search-engine-switch-${item.id}`}
                                        accessibilityLabel={title}
                                        value={item.enabled}
                                        disabled={writing}
                                        onChange={async next => {
                                            // 行开关：乐观翻转 + 失败回滚同一行；togglingRef 互斥保证同刻只有一行写库在途。
                                            if (togglingRef.current != null) {
                                                return;
                                            }
                                            togglingRef.current = item.id;
                                            setRows(current => current.map(row => (row.id === item.id ? {...row, enabled: next} : row)));
                                            try {
                                                await Services.get().search.setEnabled(item.id, next);
                                            } catch (cause) {
                                                setRows(current => current.map(row => (row.id === item.id ? {...row, enabled: !next} : row)));
                                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.toggle_failed.mobile'}), cause), {kind: 'error'});
                                            } finally {
                                                togglingRef.current = undefined;
                                            }
                                        }}
                                    />
                                )
                            }
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <>
            <SettingsPage testID="search-engines" bottomInset={batchInset} refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} tintColor={tokens.primary} />}>
                {bodyNode}
                {/* 使用说明弹窗：开关 / 优先级 / 模板 / 密钥安全，无输入不避键盘。 */}
                <ModalShell visible={helpVisible} onClose={() => setHelpVisible(false)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                    <Text style={[styles.helpTitle, {color: tokens.text}]}>{settingsTranslator({key: 'settings.search.help.title'})}</Text>
                    <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.search.help.toggle.title'})} body={settingsTranslator({key: 'settings.search.help.toggle.body'})} />
                    <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.search.help.priority.title'})} body={settingsTranslator({key: 'settings.search.help.priority.body'})} />
                    <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.search.help.custom_engine.title'})} body={settingsTranslator({key: 'settings.search.help.custom_engine.body.mobile'})} />
                    <HelpSection tokens={tokens} title={settingsTranslator({key: 'settings.search.help.key_security.title'})} body={settingsTranslator({key: 'settings.search.help.key_security.body'})} />
                    <Button mode="text" onPress={() => setHelpVisible(false)} testID="search-engines-help-dismiss">
                        {settingsTranslator({key: 'settings.search.help.dismiss'})}
                    </Button>
                </ModalShell>
            </SettingsPage>
            {batchMode}
        </>
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
    helpPanel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    helpTitle: {fontSize: 17, fontWeight: '600', marginBottom: 14},
});
