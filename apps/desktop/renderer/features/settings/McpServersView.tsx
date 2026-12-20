/**
 * 设置 · MCP 服务器列表页（两级结构第一级，照搜索引擎配置页同构）：
 * 配置行来自 `ipcMcpListServers`（core 归一配置，工具清单落库在服务器行 `tools`）。
 * 不再展示连接状态：没拉取过工具的服务器在行尾提示「还没有拉取工具，点刷新」，拉过的显示工具数；
 * 每行 = ID + 描述副标 + 工具摘要 + 启用开关 + ⋮ 菜单（刷新工具 / 删除）；点击行进详情页；
 * 页首「新建服务器」进详情页 create 模式（`NEW_MCP_SERVER_SENTINEL` 哨兵，不新增 viewId）。
 * 详细说明收进页首「?」帮助弹窗，页内不铺长文案（双端同构口径）。
 */
import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { McpServer } from "@shared/ipc-types";
import { ipcMcpDeleteServer, ipcMcpListServers, ipcMcpRefreshTools, ipcMcpSaveServer, isIpcAborted } from "@/ipc/client";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { ContextMenu } from "@/components/ui/ContextMenu";
import { Switch } from "@/components/ui/Switch";
import { toastSettingsError, toastSettingsSuccess } from "@/utils/settings-feedback";
import { coreT } from "@shared/logic/core-i18n";
import { settingsTranslator } from "../../i18n/settings";
import type { SettingsNavHandle } from "./settings-nav";
import { NEW_MCP_SERVER_SENTINEL } from "./mcp-server-meta";
import { SettingsListSection, SettingsPanel, SettingsStatus } from "./settings-ui";

export function McpServersView({ nav }: { nav: SettingsNavHandle }) {
    const [servers, setServers] = useState<readonly McpServer[] | null>(null);
    const [menu, setMenu] = useState<{ serverId: string; x: number; y: number } | null>(null);
    /** 开关 / 刷新 / 删除在途（行控件整体禁点，避免交错提交）。 */
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [helpOpen, setHelpOpen] = useState(false);
    /** 待确认删除的 server（null = 无）。 */
    const [deleteTarget, setDeleteTarget] = useState<McpServer | null>(null);

    /** 只重读服务器列表（工具清单随行带回来）。写操作之后也走这里，均不发起连接。 */
    const reload = useCallback(async (): Promise<void> => {
        const serversRes = await ipcMcpListServers();
        if (serversRes.ok) setServers(serversRes.data);
        else setError(serversRes.error.message);
    }, []);

    useEffect(() => {
        void reload();
    }, [reload]);

    // nm-style: keep-local — 删除失败也要收起确认框（错误经页内 SettingsStatus 展示），
    // 复用 busy 互斥态与回读；内联进 ConfirmModal onConfirm 会拆散收框不变量。
    const removeServer = async (): Promise<void> => {
        if (deleteTarget == null) return;
        setBusy(true);
        setError(undefined);
        try {
            const res = await ipcMcpDeleteServer({ serverId: deleteTarget.id });
            // 失败也收起确认框：错误经页内 SettingsStatus 展示，避免弹窗挡住原因
            setDeleteTarget(null);
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            await reload();
            toastSettingsSuccess(settingsTranslator({ key: "settings.mcp.toast.deleted" }));
        } catch (e) {
            setDeleteTarget(null);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setBusy(false);
        }
    };

    /** 帮助弹窗分段（K-1 事实口径：只说这个选项是什么，不写建议句）。 */
    const helpSections: ReadonlyArray<{ title: string; body: string }> = [
        { title: settingsTranslator({ key: "settings.mcp.help.tools.title.desktop" }), body: settingsTranslator({ key: "settings.mcp.help.tools.body.desktop" }) },
        { title: settingsTranslator({ key: "settings.mcp.help.auth.title" }), body: settingsTranslator({ key: "settings.mcp.help.auth.body" }) },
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
                                nav.navState.editingMcpServerId = NEW_MCP_SERVER_SENTINEL;
                                nav.push("mcpServerDetail");
                            }}
                        >
                            {settingsTranslator({ key: "settings.mcp.list.create" })}
                        </Button>
                        <button type="button" className="icon-btn" aria-label={coreT({ key: "ui.nav.mcp_servers" })} onClick={() => setHelpOpen(true)}>
                            ?
                        </button>
                    </div>
                }
            >
                {servers == null && error == null ? <p className="settings-hint">{settingsTranslator({ key: "settings.mcp.list.loading.desktop" })}</p> : null}
                {(servers ?? []).map((server) => {
                    const toolCount = Object.keys(server.tools).length;
                    let statusMeta: ReactNode = null;
                    if (toolCount === 0) {
                        statusMeta = <span>{settingsTranslator({ key: "settings.mcp.detail.tools_empty" })}</span>;
                    } else {
                        statusMeta = <span>{settingsTranslator({ key: "settings.mcp.list.tool_count", params: { count: toolCount } })}</span>;
                    }
                    return (
                        <div key={server.id} className="settings-list-item-row">
                            <button
                                type="button"
                                className="settings-list-item"
                                onClick={() => {
                                    nav.navState.editingMcpServerId = server.id;
                                    nav.push("mcpServerDetail");
                                }}
                            >
                                <span className="settings-list-item__label">
                                    {server.id}
                                    {server.description.trim().length === 0 ? null : <span className="settings-row__desc">{server.description}</span>}
                                </span>
                                <span className="settings-list-item__meta">
                                    {statusMeta}
                                </span>
                                <span className="settings-list-item__chevron" aria-hidden="true">
                                    ›
                                </span>
                            </button>
                            <span className="settings-list-item__switch">
                                {/* 开关提交完整草稿（bearerToken 不传 = 保留已存值） */}
                                <Switch
                                    checked={server.enabled}
                                    disabled={busy}
                                    onChange={async (next) => {
                                        if (busy) return;
                                        setBusy(true);
                                        setError(undefined);
                                        try {
                                            const res = await ipcMcpSaveServer({ id: server.id, description: server.description, transportType: server.transportType, url: server.url, timeoutMs: server.settings.timeoutMs, authType: server.authType, enabled: next });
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
                                    aria-label={server.id}
                                />
                            </span>
                            <button
                                type="button"
                                className="settings-list-item__menu-btn"
                                aria-label={server.id}
                                disabled={busy}
                                onClick={(e) => {
                                    if (busy) return;
                                    const rect = e.currentTarget.getBoundingClientRect();
                                    setMenu({ serverId: server.id, x: Math.max(8, rect.left), y: Math.max(8, rect.bottom + 4) });
                                }}
                            >
                                ⋮
                            </button>
                        </div>
                    );
                })}
                {servers != null && servers.length === 0 ? <p className="settings-list__empty">{settingsTranslator({ key: "settings.mcp.list.empty" })}</p> : null}
            </SettingsListSection>
            <SettingsStatus error={error} />
            <ContextMenu
                open={menu != null}
                x={menu?.x ?? 0}
                y={menu?.y ?? 0}
                items={
                    menu == null
                        ? []
                        : [
                                { label: settingsTranslator({ key: "settings.mcp.detail.refresh_tools" }), action: "refresh", disabled: busy },
                                { label: settingsTranslator({ key: "settings.mcp.list.menu.delete" }), action: "delete", danger: true, disabled: busy },
                            ]
                }
                onSelect={async (action) => {
                    const server = servers?.find((item) => item.id === menu?.serverId);
                    if (server == null) return;
                    if (action === "delete") {
                        setDeleteTarget(server);
                        return;
                    }
                    if (action !== "refresh" || busy) return;
                    setBusy(true);
                    setError(undefined);
                    try {
                        const res = await ipcMcpRefreshTools({ serverId: server.id });
                        if (!res.ok) {
                            if (!isIpcAborted(res)) toastSettingsError(res.error.message);
                            return;
                        }
                        await reload();
                    } catch (e) {
                        toastSettingsError(e instanceof Error ? e.message : String(e));
                    } finally {
                        setBusy(false);
                    }
                }}
                onClose={() => setMenu(null)}
            />
            <ConfirmModal
                open={deleteTarget != null}
                title={settingsTranslator({ key: "settings.mcp.delete_title" })}
                message={settingsTranslator({ key: "settings.mcp.delete_notice", params: { id: deleteTarget?.id ?? "" } })}
                confirmLabel={settingsTranslator({ key: "settings.mcp.list.menu.delete" })}
                danger
                busy={busy}
                onConfirm={() => void removeServer()}
                onCancel={() => setDeleteTarget(null)}
            />
            {helpOpen ? (
                <div className="text-prompt-overlay" onClick={() => setHelpOpen(false)}>
                    <div className="text-prompt-modal text-prompt-modal--wide" role="dialog" aria-modal="true" aria-labelledby="mcp-help-title" onClick={(e) => e.stopPropagation()}>
                        <h3 id="mcp-help-title" className="text-prompt-modal__title">
                            {coreT({ key: "ui.nav.mcp_servers" })}
                        </h3>
                        {helpSections.map((section) => (
                            <p key={section.title} className="settings-hint">
                                <strong>{section.title}：</strong>
                                {section.body}
                            </p>
                        ))}
                        <div className="confirm-modal__actions">
                            <Button variant="primary" onClick={() => setHelpOpen(false)}>
                                {settingsTranslator({ key: "settings.mcp.help.dismiss" })}
                            </Button>
                        </div>
                    </div>
                </div>
            ) : null}
        </SettingsPanel>
    );
}
