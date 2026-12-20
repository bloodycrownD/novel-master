/**
 * 设置 · 网站站点列表页（两级结构第一级）：站点行来自 `ipcWebsiteListSites`。
 * 每行 = 显示名 + 编号 / 说明副标 + 鉴权方式与缺失告警标签 + 启用开关 + ⋮ 菜单（删除）；
 * 点击行进详情页；页首「新建站点」进详情页 create 模式（`NEW_WEBSITE_SITE_SENTINEL` 哨兵，
 * 不新增 viewId）。详细说明收进页首「?」帮助弹窗。
 */
import { useCallback, useEffect, useState } from "react";
import type { WebsiteSiteDto } from "@shared/ipc-types";
import { ipcWebsiteDeleteSite, ipcWebsiteListSites, ipcWebsiteSaveSite } from "@/ipc/client";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { ContextMenu } from "@/components/ui/ContextMenu";
import { Switch } from "@/components/ui/Switch";
import { toastSettingsSuccess } from "@/utils/settings-feedback";
import { coreT } from "@shared/logic/core-i18n";
import { settingsTranslator } from "../../i18n/settings";
import type { SettingsNavHandle } from "./settings-nav";
import { NEW_WEBSITE_SITE_SENTINEL, WEBSITE_AUTH_TYPE_LABEL_KEYS } from "./website-site-meta";
import { SettingsListSection, SettingsPanel, SettingsStatus } from "./settings-ui";

export function WebsiteSitesView({ nav }: { nav: SettingsNavHandle }) {
    const [sites, setSites] = useState<readonly WebsiteSiteDto[] | null>(null);
    const [menu, setMenu] = useState<{ siteId: string; x: number; y: number } | null>(null);
    /** 开关 / 删除在途（行控件整体禁点，避免交错提交）。 */
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [helpOpen, setHelpOpen] = useState(false);
    /** 待确认删除的站点（null = 无）。 */
    const [deleteTarget, setDeleteTarget] = useState<WebsiteSiteDto | null>(null);

    const reload = useCallback(async (): Promise<void> => {
        const sitesRes = await ipcWebsiteListSites();
        if (sitesRes.ok) setSites(sitesRes.data);
        else setError(sitesRes.error.message);
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    // nm-style: keep-local — 删除失败也要收起确认框（错误经页内 SettingsStatus 展示），
    // 复用 busy 互斥态与回读；内联进 ConfirmModal onConfirm 会拆散收框不变量。
    const removeSite = async (): Promise<void> => {
        if (deleteTarget == null) return;
        setBusy(true);
        setError(undefined);
        try {
            const res = await ipcWebsiteDeleteSite({ siteId: deleteTarget.id });
            setDeleteTarget(null);
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            await reload();
            toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.deleted" }));
        } catch (e) {
            setDeleteTarget(null);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    const helpSections: ReadonlyArray<{ title: string; body: string }> = [
        { title: settingsTranslator({ key: "settings.website.help.toggle.title" }), body: settingsTranslator({ key: "settings.website.help.toggle.body" }) },
        { title: settingsTranslator({ key: "settings.website.help.auth.title" }), body: settingsTranslator({ key: "settings.website.help.auth.body" }) },
        { title: settingsTranslator({ key: "settings.website.help.template.title" }), body: settingsTranslator({ key: "settings.website.help.template.body.desktop" }) },
    ];

    return (
        <SettingsPanel>
            <SettingsListSection
                header={
                    <div className="settings-toolbar settings-toolbar--end">
                        <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={() => {
                                nav.navState.editingWebsiteSiteId = NEW_WEBSITE_SITE_SENTINEL;
                                nav.push("websiteSiteDetail");
                            }}
                        >
                            {settingsTranslator({ key: "settings.website.list.create" })}
                        </Button>
                        <button type="button" className="icon-btn" aria-label={settingsTranslator({ key: "settings.website.help.title" })} onClick={() => setHelpOpen(true)}>
                            ?
                        </button>
                    </div>
                }
            >
                {sites == null && error == null ? <p className="settings-hint">{settingsTranslator({ key: "settings.website.empty.loading.desktop" })}</p> : null}
                {(sites ?? []).map((site) => {
                    const name = site.displayName.trim() || site.id;
                    return (
                        <div key={site.id} className="settings-list-item-row">
                            <button
                                type="button"
                                className="settings-list-item"
                                onClick={() => {
                                    nav.navState.editingWebsiteSiteId = site.id;
                                    nav.push("websiteSiteDetail");
                                }}
                            >
                                <span className="settings-list-item__label">
                                    {name}
                                    <span className="settings-row__desc">
                                        {site.id}
                                        {site.description.trim().length === 0 ? "" : ` · ${site.description}`}
                                    </span>
                                </span>
                                <span className="settings-list-item__meta">
                                    <span className="settings-tag settings-tag--muted">{settingsTranslator({ key: WEBSITE_AUTH_TYPE_LABEL_KEYS[site.authType] })}</span>
                                    {site.authType === "apiKey" && !site.hasApiKey ? <span className="settings-tag settings-tag--warn">{settingsTranslator({ key: "settings.website.list.tag.key_missing" })}</span> : null}
                                    {site.authType === "oauth" && !site.authorized ? <span className="settings-tag settings-tag--warn">{settingsTranslator({ key: "settings.website.list.tag.unauthorized" })}</span> : null}
                                </span>
                                <span className="settings-list-item__chevron" aria-hidden="true">
                                    ›
                                </span>
                            </button>
                            <span className="settings-list-item__switch">
                                {/* 开关提交完整站点字段（apiKey 不传 = 保留已存密钥） */}
                                <Switch
                                    checked={site.enabled}
                                    disabled={busy}
                                    onChange={async (next) => {
                                        if (busy) return;
                                        setBusy(true);
                                        setError(undefined);
                                        try {
                                            const res = await ipcWebsiteSaveSite({ id: site.id, displayName: site.displayName, description: site.description, enabled: next, authType: site.authType, request: site.request });
                                            if (!res.ok) {
                                                setError(res.error.message);
                                                return;
                                            }
                                            await reload();
                                        } catch (e) {
                                            setError(e instanceof Error ? e.message : String(e));
                                        } finally {
                                            setBusy(false);
                                        }
                                    }}
                                    aria-label={settingsTranslator({ key: "settings.website.list.toggle_aria.desktop", params: { name } })}
                                />
                            </span>
                            <button
                                type="button"
                                className="settings-list-item__menu-btn"
                                aria-label={settingsTranslator({ key: "settings.website.list.more_menu_aria.desktop", params: { name } })}
                                disabled={busy}
                                onClick={(e) => {
                                    if (busy) return;
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setMenu({ siteId: site.id, x: Math.max(8, rect.left), y: Math.max(8, rect.bottom + 4) });
                                }}
                            >
                                ⋮
                            </button>
                        </div>
                    );
                })}
                {sites != null && sites.length === 0 ? <p className="settings-list__empty">{settingsTranslator({ key: "settings.website.list.empty" })}</p> : null}
            </SettingsListSection>
            <SettingsStatus error={error} />
            <ContextMenu
                open={menu != null}
                x={menu?.x ?? 0}
                y={menu?.y ?? 0}
                items={menu == null ? [] : [{ label: settingsTranslator({ key: "settings.website.list.menu.delete" }), action: "delete", danger: true, disabled: busy }]}
                onSelect={(action) => {
                    const site = sites?.find((item) => item.id === menu?.siteId);
                    if (site == null) return;
                    if (action === "delete") setDeleteTarget(site);
                }}
                onClose={() => setMenu(null)}
            />
            <ConfirmModal
                open={deleteTarget != null}
                title={settingsTranslator({ key: "settings.website.detail.delete_title" })}
                message={settingsTranslator({ key: "settings.website.list.delete_confirm.desktop", params: { name: deleteTarget?.displayName.trim() || deleteTarget?.id || "" } })}
                confirmLabel={settingsTranslator({ key: "settings.website.list.menu.delete" })}
                danger
                busy={busy}
                onConfirm={() => void removeSite()}
                onCancel={() => setDeleteTarget(null)}
            />
            {helpOpen ? (
                <div className="text-prompt-overlay" onClick={() => setHelpOpen(false)}>
                    <div className="text-prompt-modal text-prompt-modal--wide" role="dialog" aria-modal="true" aria-labelledby="website-help-title" onClick={(e) => e.stopPropagation()}>
                        <h3 id="website-help-title" className="text-prompt-modal__title">
                            {coreT({ key: "ui.nav.website_sites" })}
                        </h3>
                        {helpSections.map((section) => (
                            <p key={section.title} className="settings-hint">
                                <strong>{section.title}：</strong>
                                {section.body}
                            </p>
                        ))}
                        <div className="confirm-modal__actions">
                            <Button variant="primary" onClick={() => setHelpOpen(false)}>
                                {settingsTranslator({ key: "settings.website.help.dismiss" })}
                            </Button>
                        </div>
                    </div>
                </div>
            ) : null}
        </SettingsPanel>
    );
}
