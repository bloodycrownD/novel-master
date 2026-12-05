/**
 * 搜索配置列表页：全部已知引擎（六预置 + 自定义实例 + DDG）按
 * `readConfig().engines` 动态渲染 + 行内启用开关 + 行菜单（上移/下移/
 * 删除自定义实例）+ 顶栏「新建自定义引擎」动作位；点击行进详情页。
 *
 * 读写经服务注册表的 search 成员（core `createSearchConfigStore`
 * 装配）：对外状态只读配置读模型，不回显 key 明文。列表页不留长说明文案，
 * 开关语义 / 串行降级 / 模板说明 / 密钥安全收进标题栏「?」帮助弹窗（四段；
 * v3 起「测试消耗配额」段随测试搜索按钮退役删除）。
 */
import React, {useCallback, useRef, useState} from 'react';
import {RefreshControl, StyleSheet, Text, View} from 'react-native';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {SearchConfigPublic} from '@novel-master/core';
import {ApiKeyStatusTag} from '@/components/provider/ApiKeyStatusTag';
import {BuiltinTag} from '@/components/provider/BuiltinTag';
import {BottomSheetMenu} from '@/ui/sheet/BottomSheetMenu';
import {HelpSection} from '@/components/common/HelpSection';
import {HelpIcon} from '@/ui/icons/TabIcons';
import {ModalShell} from '@/ui/dialog/ModalShell';
import {Button} from '@/ui/button/Button';
import {IconButton} from '@/ui/button/IconButton';
import {ListCard} from '@/ui/list-card/ListCard';
import {ListStateView} from '@/ui/list-card/ListStateView';
import {PreferenceSwitch} from '@/ui/preference-row/PreferenceSwitch';
import {SettingsPage} from '@/ui/preference-row/SettingsPage';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/hooks/useFocusListReload';
import {useStackOverrideSetter} from '@/navigation/HeaderContext';
import type {RootStackParamList} from '@/navigation/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast} from '@/shell/providers/ToastHost';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/i18n/core';
import {settingsTranslator} from '@/i18n/settings';
import {Services} from '@/lib/service/services';
import {SearchEngineMeta} from './search-engine-meta';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type SearchEngineEntry = SearchConfigPublic['engines'][number];

const EMPTY_ROWS: readonly SearchEngineEntry[] = [];

export function SearchEnginesScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const navigation = useNavigation<Nav>();
    // 屏级 override：自动带 ownerRouteKey，转场期间不泄漏到相邻屏 header。
    const setStackOverride = useStackOverrideSetter();
    /** 行菜单当前指向的引擎（undefined = 收起）。 */
    const [menuEngineId, setMenuEngineId] = useState<string | undefined>();
    /** 排序写库进行中（互斥连点）。 */
    const [moving, setMoving] = useState(false);
    /** 开关写库进行中的引擎 id（互斥连点；用 ref 避免整表 disabled 态闪烁）。 */
    const togglingRef = useRef<string | undefined>(undefined);
    /** 待确认删除的自定义实例（undefined = 弹窗收起）。 */
    const [pendingDelete, setPendingDelete] = useState<string | undefined>();
    /** 删除写库进行中。 */
    const [deleting, setDeleting] = useState(false);
    /** 使用说明弹窗开关（标题栏「?」按钮）。 */
    const [helpVisible, setHelpVisible] = useState(false);

    const dismissAllOverlays = useCallback(() => {
        setMenuEngineId(undefined);
        setPendingDelete(undefined);
        setHelpVisible(false);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    // 标题栏 override：顶栏与页面同底色，菜单位是「?」帮助按钮、「新建」动作位与它并排
    // （AppHeader 经 stackOverride 消费 menuIcon/onMenu，见 ProviderDetailScreen 标题
    // override 同一链路）。用 useFocusEffect 而非 useEffect：进入详情页再返回时，
    // 详情页的 cleanup 会清空 header 覆盖，列表页须在重新聚焦时重设，否则「?」按钮与「新建」丢失。
    const syncHeaderOverride = useCallback(() => {
        setStackOverride({
            title: settingsTranslator({key: 'settings.search.list.title.mobile'}),
            blendWithPage: true,
            showMenu: true,
            menuIcon: <HelpIcon color={tokens.primary} />,
            onMenu: () => setHelpVisible(true),
            action: <IconButton line="plus-square" tone="primary" testID="search-engines-create" accessibilityLabel={settingsTranslator({key: 'settings.search.list.create_custom'})} onPress={() => navigation.navigate('SearchEngineDetail')} />,
        });
        return () => setStackOverride(undefined);
    }, [setStackOverride, tokens.text, navigation]);
    useFocusEffect(syncHeaderOverride);

    const {rows, loading, error, reload, setRows} = useFocusListReload({
        fetcher: useCallback(async () => {
            const config = await Services.get().search.readConfig();
            // nm-throw: keep — fetcher 槽位契约：读失败进 useFocusListReload 的 error 态（UI 边界展示通道，四期门⑦沿 Result 到这里转码）
            if (!config.ok) throw config.error;
            return config.value.engines;
        }, []),
        fallbackValue: EMPTY_ROWS,
    });

    /** 上移（delta=-1）/ 下移（delta=+1）：交换相邻位后整单写库并重读。 */
    const moveEngine = async (engineId: string, delta: -1 | 1) => {
        if (moving) {
            return;
        }
        const order = rows.map(row => row.id);
        const index = order.indexOf(engineId);
        const target = index + delta;
        if (index < 0 || target < 0 || target >= order.length) {
            return;
        }
        [order[index], order[target]] = [order[target], order[index]];
        setMoving(true);
        try {
            await Services.get().search.setEngineOrder(order);
            // 重读刷新：顺序与各引擎状态以库内新值为准。
            await reload({silent: true});
        } catch (cause) {
            showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.order_failed.mobile'}), cause), {kind: 'error'});
        } finally {
            setMoving(false);
        }
    };

    const menuRow = rows.find(row => row.id === menuEngineId);
    const menuIndex = menuRow == null ? -1 : rows.indexOf(menuRow);
    const deleteRow = rows.find(row => row.id === pendingDelete);
    // 删除确认文案提前拼好：模板串含 CJK 长文案，内联进 JSX 会被 prettier 拆行。
    let deleteNotice = '';
    if (pendingDelete != null) {
        // FIX-23：读模型 name 优先（拍板 5），静态表仅未知 id 兜底。
        const label = SearchEngineMeta.engineTitle(pendingDelete, deleteRow?.name);
        deleteNotice = settingsTranslator({key: 'settings.search.detail.delete_notice.mobile', params: {name: label}});
    }

    // 首载转圈 / 失败给重试 / 就绪渲染列表
    let bodyNode: React.ReactNode;
    if (loading && rows.length === 0) {
        bodyNode = <ListStateView kind="loading" testID="search-engines-state" />;
    } else if (error) {
        bodyNode = <ListStateView kind="error" message={error} actionLabel={settingsTranslator({key: 'settings.search.list.retry.mobile'})} onAction={() => void reload()} testID="search-engines-state" />;
    } else {
        bodyNode = (
            // 每个引擎一张独立卡片（与服务商列表同款）；状态标签放徽标位，开关与行菜单并排进行尾槽。
            <View style={styles.list} testID="search-engines-group">
                {rows.map(item => {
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
                            accessibilityLabel={SearchEngineMeta.engineTitle(item.id, item.name)}
                            // DDG 是内置兜底引擎（无模板、无凭据、参数说明出厂固定），没有详情页：点击无反应。
                            onPress={() => {
                                if (item.id === 'duckduckgo') {
                                    return;
                                }
                                navigation.navigate('SearchEngineDetail', {engineId: item.id});
                            }}
                            line="globe"
                            tintByName={item.name}
                            title={SearchEngineMeta.engineTitle(item.id, item.name)}
                            subtitle={issues.length === 0 ? hint : `${hint} · ${issues.join(' · ')}`}
                            badges={badges}
                            badgesOnSubtitle
                            trailing={
                                <View style={styles.rowMeta}>
                                    <PreferenceSwitch
                                        testID={`search-engine-switch-${item.id}`}
                                        accessibilityLabel={SearchEngineMeta.engineTitle(item.id, item.name)}
                                        value={item.enabled}
                                        disabled={deleting}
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
                                    <IconButton line="dots" testID={`search-engine-menu-${item.id}`} accessibilityLabel={coreT({key: 'ui.common.more'})} onPress={() => setMenuEngineId(item.id)} />
                                </View>
                            }
                        />
                    );
                })}
            </View>
        );
    }

    return (
        <SettingsPage testID="search-engines" refreshControl={<RefreshControl refreshing={loading} onRefresh={() => void reload()} />}>
            {bodyNode}
            <BottomSheetMenu
                visible={menuEngineId != null}
                title={menuRow && SearchEngineMeta.engineTitle(menuRow.id, menuRow.name)}
                items={[
                    {label: settingsTranslator({key: 'settings.search.list.menu.move_up'}), action: 'up', disabled: menuIndex <= 0 || moving},
                    {label: settingsTranslator({key: 'settings.search.list.menu.move_down'}), action: 'down', disabled: menuIndex < 0 || menuIndex >= rows.length - 1 || moving},
                    ...(menuRow?.isCustom === true ? [{label: settingsTranslator({key: 'settings.search.list.menu.delete'}), action: 'delete', danger: true, line: 'trash' as const, disabled: moving || deleting}] : []),
                ]}
                onClose={() => setMenuEngineId(undefined)}
                onSelect={action => {
                    const engineId = menuEngineId;
                    setMenuEngineId(undefined);
                    if (engineId == null) {
                        return;
                    }
                    if (action === 'up') {
                        moveEngine(engineId, -1).catch(() => undefined);
                    } else if (action === 'down') {
                        moveEngine(engineId, 1).catch(() => undefined);
                    } else if (action === 'delete') {
                        setPendingDelete(engineId);
                    }
                }}
            />
            {/* 删除确认：自定义实例的模板 / 密钥 / 排序项一并清除，不可撤销。 */}
            <ModalShell visible={pendingDelete != null} onClose={() => setPendingDelete(undefined)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                <Text style={[styles.helpTitle, {color: tokens.text}]}>{settingsTranslator({key: 'settings.search.detail.delete_title'})}</Text>
                <Text style={[styles.confirmBody, {color: tokens.textSecondary}]}>{deleteNotice}</Text>
                <View style={styles.confirmActions}>
                    <Button mode="text" tone="neutral" onPress={() => setPendingDelete(undefined)} disabled={deleting} testID="search-engines-delete-cancel">
                        {settingsTranslator({key: 'settings.search.list.cancel.mobile'})}
                    </Button>
                    <Button mode="text" tone="danger" loading={deleting} onPress={() => {
                        if (pendingDelete == null || deleting) {
                            return;
                        }
                        setDeleting(true);
                        void (async () => {
                            try {
                                // core 同步 prune orderV2 / enabledEngines / baseUrl / SKSP ref。
                                await Services.get().search.deleteCustomEngine(pendingDelete);
                                showToast(settingsTranslator({key: 'settings.search.toast.custom_engine_deleted.mobile'}), {kind: 'success'});
                                setPendingDelete(undefined);
                                await reload({silent: true});
                            } catch (cause) {
                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.search.toast.delete_failed.mobile'}), cause), {kind: 'error'});
                            } finally {
                                setDeleting(false);
                            }
                        })();
                    }} testID="search-engines-delete-confirm">
                        {settingsTranslator({key: 'settings.search.list.menu.delete'})}
                    </Button>
                </View>
            </ModalShell>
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
    );
}

const styles = StyleSheet.create({
    // 卡片之间的间距由 ListCard 自带（底部 8）；这里只给列表与顶栏、两侧的留白。
    list: {paddingTop: 8},
    rowMeta: {flexDirection: 'row', alignItems: 'center', gap: 8},
    helpPanel: {
        borderRadius: 16,
        width: '100%',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 8,
    },
    helpTitle: {fontSize: 17, fontWeight: '600', marginBottom: 14},
    confirmBody: {fontSize: 14, lineHeight: 21, marginBottom: 8},
    confirmActions: {flexDirection: 'row', justifyContent: 'flex-end', gap: 4},
});
