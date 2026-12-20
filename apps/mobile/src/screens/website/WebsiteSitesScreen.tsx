/**
 * 网站站点列表页：全部站点按 `websiteService.queryByParams({})` 动态渲染 + 行内启用开关；
 * 点击行进详情页，长按行进入多选（顶栏「已选 N 项」+ 全选，删除在底部胶囊）；顶栏右侧
 * 「新建」与「?」帮助。单个站点的删除入口在详情页顶栏。
 *
 * 每个站点一张卡片：显示名、编号与说明、鉴权方式徽标（缺失密钥 / 未授权的警示）、启用开关。
 * 长说明收进标题栏「?」帮助弹窗。
 */
import React, {useCallback, useState} from 'react';
import {RefreshControl, Text, View} from 'react-native';
import {useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {WebsiteAuthType, WebsiteSiteDto} from '@novel-master/core/model/website';
import type {SettingsMessageKey} from '@novel-master/core/model/settings';
import {Badge} from '@/ui/badge/Badge';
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
import {WebsiteDeleteConfirmDialog} from '@/components/website/WebsiteDeleteConfirmDialog';
import {BatchMode, useBatchModeBottomInset} from '@/components/batch/BatchMode';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useFocusListReload} from '@/lib/hooks/common/useFocusListReload';
import {useBatchSelection} from '@/lib/hooks/vfs/use-batch-selection';
import {Container} from '@/lib/container';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {useTheme} from '@/ui/theme/ThemeContext';
import {useToast, type ToastContextValue} from '@/ui/toast/toast-context';
import {ToastMessage} from '@/lib/errors/toast-message';
import {coreT} from '@/lib/utils/i18n/core';
import {settingsTranslator} from '@/lib/utils/i18n/settings';
import {websiteSitesStyles as styles} from '@/styles/screens/website/WebsiteSitesScreen.styles';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type WebsiteDeleteItem = {readonly id: string; readonly name: string};

const EMPTY_ROWS: readonly WebsiteSiteDto[] = [];

const AUTH_TYPE_LABEL_KEYS: Readonly<Record<WebsiteAuthType, SettingsMessageKey>> = {
    none: 'settings.website.detail.auth_none',
    apiKey: 'settings.website.detail.auth_api_key',
    oauth: 'settings.website.detail.auth_oauth',
};

interface DeleteBatchHooks {
    readonly exitBatch: () => void;
    readonly clearPending: () => void;
    readonly setDeleting: (deleting: boolean) => void;
    readonly reload: (options?: {silent?: boolean}) => Promise<unknown>;
    readonly showToast: ToastContextValue['showToast'];
}

/** 确认后批量删除站点：逐个删（中途失败即停，已删不回滚），finally 清空待删与 deleting 并重读列表。 */
async function removeWebsiteSitesConfirmed(items: readonly WebsiteDeleteItem[], hooks: DeleteBatchHooks): Promise<void> {
    try {
        for (const item of items) {
            const removed = await Container.get('websiteService').deleteByParams({id: item.id});
            if (!removed.ok) {
                hooks.showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.delete_failed.mobile'}), removed.error), {kind: 'error'});
                return;
            }
        }
        hooks.showToast(settingsTranslator({key: 'settings.website.toast.deleted'}), {kind: 'success'});
        hooks.exitBatch();
    } catch (cause) {
        hooks.showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.delete_failed.mobile'}), cause), {kind: 'error'});
    } finally {
        hooks.clearPending();
        hooks.setDeleting(false);
        await hooks.reload({silent: true});
    }
}

export function WebsiteSitesScreen() {
    const {tokens} = useTheme();
    const {showToast} = useToast();
    const websiteService = Container.get('websiteService');
    const navigation = useNavigation<Nav>();
    /** 行开关写库进行中的站点 id（互斥连点；在途时禁用全部行开关，与 deleting 同口径）。 */
    const [toggling, setToggling] = useState<string | undefined>();
    /** 待确认删除的站点（空数组 = 弹窗收起）。 */
    const [pendingDeleteItems, setPendingDeleteItems] = useState<readonly WebsiteDeleteItem[]>([]);
    /** 删除写库进行中。 */
    const [deleting, setDeleting] = useState(false);
    /** 使用说明弹窗开关（标题栏「?」按钮）。 */
    const [helpVisible, setHelpVisible] = useState(false);
    const batch = useBatchSelection();

    const dismissAllOverlays = useCallback(() => {
        setHelpVisible(false);
        setPendingDeleteItems([]);
    }, []);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    const {rows, loading, error, reload, setRows} = useFocusListReload({
        fetcher: useCallback(async () => {
            const read = await websiteService.queryByParams({});
            // nm-throw: keep — 本项目约定：fetcher 槽位以 throw 报失败；依赖方 = useFocusListReload 的 catch（收进 error 态，配重试）
            if (!read.ok) throw read.error;
            return read.value;
        }, [websiteService]),
        fallbackValue: EMPTY_ROWS,
    });

    const onRefresh = useCallback(() => {
        void reload();
    }, [reload]);

    const batchMode = (
        <BatchMode
            selection={batch}
            header={{
                showMenu: true,
                menuIcon: <HelpIcon color={tokens.primary} />,
                onMenu: () => setHelpVisible(true),
                action: <IconButton line="plus-square" tone="primary" testID="website-sites-create" accessibilityLabel={settingsTranslator({key: 'settings.website.list.create'})} onPress={() => navigation.navigate('WebsiteSiteDetail', undefined)} />,
            }}
            allIds={rows.map(row => row.id)}
            actions={[{key: 'delete', label: settingsTranslator({key: 'settings.website.list.menu.delete'}), line: 'trash', danger: true, onPress: () => setPendingDeleteItems(rows.filter(row => batch.selectedIds.has(row.id)).map(row => ({id: row.id, name: row.displayName.trim() || row.id})))}]}
            testIDPrefix="website-sites-batch"
            top="stack-header"
        />
    );
    const batchInset = useBatchModeBottomInset(batch.active);

    // 首载转圈 / 失败给重试 / 空态文案 / 就绪渲染列表
    let bodyNode: React.ReactNode;
    if (loading && rows.length === 0) {
        bodyNode = <ListStateView kind="loading" testID="website-sites-state" />;
    } else if (error) {
        bodyNode = <ListStateView kind="error" message={error} actionLabel={settingsTranslator({key: 'settings.website.list.retry.mobile'})} onAction={() => void reload()} testID="website-sites-state" />;
    } else if (rows.length === 0) {
        bodyNode = <ListStateView kind="empty" message={settingsTranslator({key: 'settings.website.list.empty'})} testID="website-sites-state" />;
    } else {
        bodyNode = (
            <View style={styles.list} testID="website-sites-group">
                {rows.map(site => {
                    const title = site.displayName.trim() || site.id;
                    const description = site.description.trim();
                    const subtitle = description.length === 0 ? site.id : `${site.id} · ${description}`;
                    const keyMissing = site.authType === 'apiKey' && !site.hasApiKey;
                    const unauthorized = site.authType === 'oauth' && !site.authorized;
                    return (
                        <ListCard
                            key={site.id}
                            testID={`website-site-row-${site.id}`}
                            accessibilityLabel={title}
                            selected={batch.active && batch.isSelected(site.id)}
                            onPress={() => (batch.active ? batch.toggle(site.id) : navigation.navigate('WebsiteSiteDetail', {siteId: site.id}))}
                            onLongPress={() => batch.longPress(site.id)}
                            line="globe"
                            tintByName={site.id}
                            title={title}
                            subtitle={subtitle}
                            badges={
                                <View style={styles.badges}>
                                    <Badge tone="neutral" variant="soft">{settingsTranslator({key: AUTH_TYPE_LABEL_KEYS[site.authType]})}</Badge>
                                    {keyMissing ? <Badge tone="warning" variant="soft">{settingsTranslator({key: 'settings.website.list.tag.key_missing'})}</Badge> : null}
                                    {unauthorized ? <Badge tone="warning" variant="soft">{settingsTranslator({key: 'settings.website.list.tag.unauthorized'})}</Badge> : null}
                                </View>
                            }
                            badgesOnSubtitle
                            trailing={
                                batch.active ? (
                                    <BatchCheckbox checked={batch.isSelected(site.id)} onToggle={() => batch.toggle(site.id)} accessibilityLabel={title} testID={`website-site-check-${site.id}`} />
                                ) : (
                                    <PreferenceSwitch
                                        testID={`website-site-switch-${site.id}`}
                                        accessibilityLabel={title}
                                        value={site.enabled}
                                        disabled={deleting || toggling != null}
                                        onChange={async next => {
                                            // 行开关：乐观翻转 + 失败回滚同一行；toggling 互斥保证同刻只有一行写库在途。
                                            if (toggling != null) {
                                                return;
                                            }
                                            setToggling(site.id);
                                            setRows(current => current.map(row => (row.id === site.id ? {...row, enabled: next} : row)));
                                            try {
                                                const updated = await websiteService.updateByParams({id: site.id, enabled: next, updatedAtMs: Date.now()});
                                                if (!updated.ok) {
                                                    setRows(current => current.map(row => (row.id === site.id ? {...row, enabled: !next} : row)));
                                                    showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.toggle_failed.mobile'}), updated.error), {kind: 'error'});
                                                    return;
                                                }
                                            } catch (cause) {
                                                setRows(current => current.map(row => (row.id === site.id ? {...row, enabled: !next} : row)));
                                                showToast(ToastMessage.toast(settingsTranslator({key: 'settings.website.toast.toggle_failed.mobile'}), cause), {kind: 'error'});
                                            } finally {
                                                setToggling(undefined);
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
            <SettingsPage testID="website-sites" bottomInset={batchInset} refreshControl={<RefreshControl refreshing={loading} onRefresh={onRefresh} />}>
                {bodyNode}
                <WebsiteDeleteConfirmDialog
                    items={pendingDeleteItems}
                    deleting={deleting}
                    onCancel={() => setPendingDeleteItems([])}
                    testIDPrefix="website-sites-delete"
                    onConfirm={() => {
                        if (pendingDeleteItems.length === 0 || deleting) {
                            return;
                        }
                        setDeleting(true);
                        void removeWebsiteSitesConfirmed(pendingDeleteItems, {
                            exitBatch: batch.exit,
                            clearPending: () => setPendingDeleteItems([]),
                            setDeleting,
                            reload,
                            showToast,
                        });
                    }}
                />
                {/* 使用说明弹窗：开关 / 鉴权与密钥 / 请求模板，无输入不避键盘。 */}
                <ModalShell visible={helpVisible} onClose={() => setHelpVisible(false)} variant="center" animationType="fade" panelStyle={styles.helpPanel}>
                    <Text style={styles.helpTitle}>{coreT({key: 'ui.nav.website_sites'})}</Text>
                    <HelpSection title={settingsTranslator({key: 'settings.website.help.toggle.title'})} body={settingsTranslator({key: 'settings.website.help.toggle.body'})} />
                    <HelpSection title={settingsTranslator({key: 'settings.website.help.auth.title'})} body={settingsTranslator({key: 'settings.website.help.auth.body'})} />
                    <HelpSection title={settingsTranslator({key: 'settings.website.help.template.title'})} body={settingsTranslator({key: 'settings.website.help.template.body.mobile'})} />
                    <Button mode="text" onPress={() => setHelpVisible(false)} testID="website-sites-help-dismiss">
                        {settingsTranslator({key: 'settings.website.help.dismiss'})}
                    </Button>
                </ModalShell>
            </SettingsPage>
            {batchMode}
        </>
    );
}
