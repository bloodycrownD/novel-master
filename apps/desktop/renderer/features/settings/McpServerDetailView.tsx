/**
 * 设置 · MCP 服务器详情页（两级结构第二级，照搜索引擎详情页同构）：
 * `navState.editingMcpServerId` 定位单 server，编辑 + create 模式（哨兵复用本 viewId）。
 * 表单：ID（`mcp__<ID>__<tool>` 的服务器段，只允许英文字母、数字和下划线，编辑时可改——
 * 换 ID 由 main 侧 rename 并迁移密钥）/ 描述（选填）/ 传输类型（HTTP /
 * SSE——与移动端同选项集；存量 stdio 配置做归一但不可连，不可用原因由 server 状态位置的
 * `failure.detail` 事实提示承担）/ 地址 / 超时时间 / 认证三态（无 / Bearer / OAuth）。
 * Bearer 明文只在输入框停留，保存经 IPC 写入密钥管理器（留空保留、清除按钮传空串）；OAuth 区
 * 显示授权状态并在「发起授权」时走 main 侧 loopback 回调（invoke 挂起至浏览器授权完成），
 * 授权成功后界面再连一次并回读状态行（处理器只做原子操作，连接由界面编排）。
 * 状态行进页读一次（不加订阅；连接在途时显示「连接中」，返回重进或点测试连接可刷新）。
 * 工具分组（编辑态、有工具时才出现）：该 server 每个工具的启停开关，描述默认两行截断、
 * 点描述展开/收起；被关的工具不注册进 agent（过滤在连接管理器缓存出口，无需重连）；
 * 工具清单只读连接管理器缓存，不触发连接。
 * 测试连接先静默保存（main 按已存配置测），结果读 `McpServerStatus`——失败时 `failure.detail`
 * 原文展示。
 */
import { useCallback, useEffect, useState } from "react";
import { McpId } from "@shared/logic/mcp-id";
import type { McpAuthType, McpServerStatus, McpToolRowDto, McpTransportType } from "@shared/ipc-types";
import { ipcMcpListServers, ipcMcpOAuthStart, ipcMcpOAuthStatuses, ipcMcpSaveServer, ipcMcpSetToolDisabled, ipcMcpConnect, ipcMcpServerStatuses, ipcMcpToolList } from "@/ipc/client";
import { Button } from "@/components/ui/Button";
import { Switch } from "@/components/ui/Switch";
import { toastSettingsSuccess } from "@/utils/settings-feedback";
import { coreT } from "@shared/logic/core-i18n";
import { settingsTranslator } from "../../i18n/settings";
import type { SettingsNavHandle } from "./settings-nav";
import { mcpStatusLabel, NEW_MCP_SERVER_SENTINEL } from "./mcp-server-meta";
import { SettingsField, SettingsFormSection, SettingsPanel, SettingsSection, SettingsStatus } from "./settings-ui";

/** 表单草稿（timeout 以文本承载，提交时才数值化；空串 = 用默认）。 */
type McpServerFormState = {
    id: string;
    description: string;
    transportType: McpTransportType;
    url: string;
    timeoutText: string;
    authType: McpAuthType;
};

const EMPTY_FORM: McpServerFormState = { id: "", description: "", transportType: "http", url: "", timeoutText: "", authType: "none" };

export function McpServerDetailView({ nav }: { nav: SettingsNavHandle }) {
    const serverId = nav.navState.editingMcpServerId;
    const [form, setForm] = useState<McpServerFormState>(EMPTY_FORM);
    const [token, setToken] = useState("");
    /** 本会话保存后的真 id（新建保存成功即替换哨兵——后续保存带 id 更新而非再建）。 */
    const [savedId, setSavedId] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [saving, setSaving] = useState(false);
    const [testing, setTesting] = useState(false);
    const [authorizing, setAuthorizing] = useState(false);
    const [error, setError] = useState<string | undefined>();
    /** 该 server 的连接状态（进页读一次 + 测试连接后刷新；不加订阅，null = 还没读到）。 */
    const [status, setStatus] = useState<McpServerStatus | null>(null);
    const [oauthAuthorized, setOauthAuthorized] = useState(false);
    /** 该 server 的工具行（快照条目 + 禁用位；空 = 未连接或无工具，分组不显示）。 */
    const [tools, setTools] = useState<readonly McpToolRowDto[]>([]);
    /** 描述展开中的工具名（默认两行截断，点描述切换）。 */
    const [expandedTools, setExpandedTools] = useState<ReadonlySet<string>>(new Set());

    const isCreate = serverId === NEW_MCP_SERVER_SENTINEL && savedId == null;
    // 早退守卫保证 serverId 非空；`?? NEW_MCP_SERVER_SENTINEL` 只是类型收窄（闭包里拿不到早退信息）。
    const effectiveId = savedId ?? serverId ?? NEW_MCP_SERVER_SENTINEL;

    const reloadOAuth = useCallback(async (id: string): Promise<void> => {
        const res = await ipcMcpOAuthStatuses();
        if (res.ok) setOauthAuthorized(res.data[id] === true);
    }, []);

    const reload = useCallback(async (): Promise<void> => {
        if (serverId == null || serverId === NEW_MCP_SERVER_SENTINEL) return;
        const res = await ipcMcpListServers();
        if (!res.ok) {
            setError(res.error.message);
            setLoaded(true);
            return;
        }
        const entry = res.data.find((server) => server.id === serverId);
        if (entry != null) {
            setForm({ id: entry.id, description: entry.description, transportType: entry.transport.type, url: entry.transport.type === "stdio" ? "" : entry.transport.url, timeoutText: String(entry.timeoutMs), authType: entry.auth.type });
            if (entry.auth.type === "oauth") void reloadOAuth(entry.id);
        }
        // 工具行渐次填充（只读连接管理器缓存，不触发连接）；拉取失败不阻断表单，
        // 保持旧列表（连接失败在状态行与「测试连接」区可见）。
        const toolsRes = await ipcMcpToolList({ serverId });
        if (toolsRes.ok) {
            setTools(toolsRes.data);
            setExpandedTools(new Set());
        }
        // 状态行：进页只读一次，不加订阅（连接在途时显示「连接中」，返回重进或点测试连接可刷新）。
        const statusesRes = await ipcMcpServerStatuses();
        if (statusesRes.ok) setStatus(statusesRes.data.find((entry) => entry.serverId === serverId) ?? null);
        setLoaded(true);
    }, [serverId, reloadOAuth]);

    useEffect(() => {
        if (serverId == null || serverId === NEW_MCP_SERVER_SENTINEL) {
            setLoaded(true);
            return;
        }
        void reload();
    }, [serverId, reload]);

    // navState 脏值（绕过列表页直跳）兜底：回到列表页
    if (serverId == null) {
        return (
            <SettingsPanel>
                <SettingsFormSection title={coreT({ key: "ui.nav.mcp_servers" })}>
                    <p className="settings-hint">{settingsTranslator({ key: "settings.mcp.list.empty" })}</p>
                    <Button variant="secondary" onClick={() => nav.pop()}>
                        {settingsTranslator({ key: "settings.mcp.detail.back_to_list.desktop" })}
                    </Button>
                </SettingsFormSection>
            </SettingsPanel>
        );
    }

    // 编辑态首次读库完成前只显示加载提示（避免空表单闪一下再被回填覆盖）。
    if (!isCreate && !loaded) {
        return (
            <SettingsPanel>
                <p className="settings-hint">{settingsTranslator({ key: "settings.mcp.list.loading.desktop" })}</p>
            </SettingsPanel>
        );
    }

    const busy = saving || testing || authorizing;

    let saveButtonLabel = settingsTranslator({ key: "settings.mcp.detail.save_action" });
    if (saving) {
        saveButtonLabel = settingsTranslator({ key: "settings.mcp.detail.saving.desktop" });
    } else if (isCreate) {
        saveButtonLabel = settingsTranslator({ key: "settings.mcp.detail.create.desktop" });
    }

    /**
     * 保存草稿（测试连接 / 发起授权前也走这里，main 按已存配置操作）。
     * 返回成功时的 serverId（新建 / 换 ID 后即得真 id）；失败置页内错误返回 null。
     * ID 空与非法在 renderer 拦（i18n 文案），撞已有 ID 预查列表后同样拦；main 的
     * create / rename 是权威兜底。bearerToken：输入框非空 → 覆盖；clearToken=true →
     * 传空串清除；否则不传（换 ID 时保留随迁的旧值）。
     */
    const save = async (clearToken = false): Promise<string | null> => {
        setSaving(true);
        setError(undefined);
        try {
            const timeoutValue = Number(form.timeoutText.trim());
            const nextId = form.id.trim();
            if (!McpId.isValid(nextId)) {
                setError(settingsTranslator({ key: nextId === "" ? "settings.mcp.validation.id_required" : "settings.mcp.validation.id_invalid" }));
                return null;
            }
            const listed = await ipcMcpListServers();
            if (listed.ok && listed.data.some((server) => server.id === nextId && server.id !== effectiveId)) {
                setError(settingsTranslator({ key: "settings.mcp.validation.id_exists" }));
                return null;
            }
            // bearer 明文：填了新值就带上；没填但勾了清除就带空串；都没有则不传（保留原密钥）。
            const bearerField: { bearerToken?: string } = {};
            const trimmedToken = token.trim();
            if (trimmedToken !== "") {
                bearerField.bearerToken = trimmedToken;
            } else if (clearToken) {
                bearerField.bearerToken = "";
            }
            const res = await ipcMcpSaveServer({
                id: nextId,
                ...(isCreate ? { create: true } : { previousId: effectiveId }),
                description: form.description.trim(),
                transportType: form.transportType,
                url: form.transportType === "stdio" ? undefined : form.url.trim(),
                timeoutMs: form.timeoutText.trim() !== "" && Number.isFinite(timeoutValue) && timeoutValue > 0 ? timeoutValue : undefined,
                authType: form.authType,
                ...bearerField,
            });
            if (!res.ok) {
                setError(res.error.message);
                return null;
            }
            setSavedId(res.data.serverId);
            // 换 ID 后把导航指针拨到新 id：reload 与后续保存都按新 id 找配置。
            nav.navState.editingMcpServerId = res.data.serverId;
            setToken(""); // 密码框回落空白（不留明文残影）
            await reload();
            if (form.authType === "oauth") void reloadOAuth(res.data.serverId);
            return res.data.serverId;
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            return null;
        } finally {
            setSaving(false);
        }
    };

    /** 保存成功后后台连一次，连完回读状态行（停用的服务器连接管理器不联网，直接返回）。 */
    const connectSaved = (id: string): void => {
        void ipcMcpConnect({ serverId: id }).then(() => void reload());
    };

    return (
        <SettingsPanel>
            <SettingsFormSection
                title={isCreate ? settingsTranslator({ key: "settings.mcp.detail.create_action" }) : form.id}
                footer={
                    <Button variant="primary" disabled={busy} onClick={() => void save().then((id) => (id == null ? undefined : (toastSettingsSuccess(settingsTranslator({ key: "settings.mcp.toast.saved" })), connectSaved(id))))}>
                        {saveButtonLabel}
                    </Button>
                }
            >
                <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.id_label" })}>
                    <input type="text" value={form.id} placeholder={settingsTranslator({ key: "settings.mcp.detail.id_placeholder" })} onChange={(e) => setForm({ ...form, id: e.target.value })} />
                </SettingsField>
                <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.description_label" })}>
                    <input type="text" value={form.description} placeholder={settingsTranslator({ key: "settings.mcp.detail.description_placeholder" })} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                </SettingsField>
                <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.transport_label" })}>
                    <select value={form.transportType} onChange={(e) => setForm({ ...form, transportType: e.target.value as McpTransportType })}>
                        <option value="http">{settingsTranslator({ key: "settings.mcp.detail.transport_http" })}</option>
                        <option value="sse">{settingsTranslator({ key: "settings.mcp.detail.transport_sse" })}</option>
                    </select>
                </SettingsField>
                {form.transportType !== "stdio" ? (
                    <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.url_label" })}>
                        <input type="text" value={form.url} placeholder={settingsTranslator({ key: "settings.mcp.detail.url_placeholder" })} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                    </SettingsField>
                ) : null}
                <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.timeout_label" })}>
                    <input type="text" inputMode="numeric" value={form.timeoutText} placeholder="120000" onChange={(e) => setForm({ ...form, timeoutText: e.target.value })} />
                    <span className="settings-hint">{settingsTranslator({ key: "settings.mcp.detail.timeout_hint.desktop" })}</span>
                </SettingsField>
                <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.auth_label" })}>
                    <select value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value as McpAuthType })}>
                        <option value="none">{settingsTranslator({ key: "settings.mcp.detail.auth_none" })}</option>
                        <option value="bearer">{settingsTranslator({ key: "settings.mcp.detail.auth_bearer.desktop" })}</option>
                        <option value="oauth">{settingsTranslator({ key: "settings.mcp.detail.auth_oauth" })}</option>
                    </select>
                </SettingsField>
                {form.authType === "bearer" ? (
                    <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.bearer_token_label.desktop" })}>
                        <input type="password" value={token} autoComplete="new-password" onChange={(e) => setToken(e.target.value)} />
                        {!isCreate ? (
                            <Button variant="secondary" disabled={busy} onClick={() => void save(true).then((id) => id != null && toastSettingsSuccess(settingsTranslator({ key: "settings.mcp.toast.saved" })))}>
                                {settingsTranslator({ key: "settings.mcp.detail.clear_key.desktop" })}
                            </Button>
                        ) : null}
                    </SettingsField>
                ) : null}
                {form.authType === "oauth" ? (
                    <SettingsSection title={settingsTranslator({ key: "settings.mcp.detail.oauth_section.desktop" })}>
                        <SettingsField label={settingsTranslator({ key: "settings.mcp.detail.oauth_status_label" })} row>
                            <span className={oauthAuthorized ? "settings-tag settings-tag--ok" : "settings-tag settings-tag--muted"}>{oauthAuthorized ? settingsTranslator({ key: "settings.mcp.detail.authorized" }) : settingsTranslator({ key: "settings.mcp.detail.not_authorized" })}</span>
                        </SettingsField>
                        {/* 发起授权：先保存（拿真 id）再走 main loopback——main 侧开系统浏览器，invoke 挂起至授权完成（busy 互斥态就地维护）；授权成功后连一次并回读状态。 */}
                        <Button
                            variant="secondary"
                            disabled={busy}
                            onClick={async () => {
                                if (busy) return;
                                setAuthorizing(true);
                                try {
                                    const id = await save();
                                    if (id == null) return;
                                    const res = await ipcMcpOAuthStart({ serverId: id });
                                    if (!res.ok) {
                                        setError(res.error.message);
                                        return;
                                    }
                                    setError(undefined);
                                    await reloadOAuth(id);
                                    toastSettingsSuccess(settingsTranslator({ key: "settings.mcp.toast.oauth_callback_ok" }));
                                    // 授权成功即存好令牌：处理器只做原子操作，这里再连一次并回读状态行（与保存同口径）。
                                    connectSaved(id);
                                } catch (e) {
                                    setError(e instanceof Error ? e.message : String(e));
                                } finally {
                                    setAuthorizing(false);
                                }
                            }}
                        >
                            {authorizing ? settingsTranslator({ key: "settings.mcp.detail.authorizing.desktop" }) : settingsTranslator({ key: "settings.mcp.detail.reauthorize.desktop" })}
                        </Button>
                    </SettingsSection>
                ) : null}
                <SettingsStatus message={status != null ? mcpStatusLabel(status) : undefined} error={error} />
            </SettingsFormSection>
            {!isCreate && tools.length > 0 ? (
                <SettingsSection title={settingsTranslator({ key: "settings.mcp.detail.tools_section" })}>
                    {tools.map((tool) => {
                        const expanded = expandedTools.has(tool.toolName);
                        const hasDesc = tool.toolDescription != null && tool.toolDescription.trim() !== "";
                        return (
                            <div key={tool.toolName} className="settings-mcp-tool">
                                <div className="settings-mcp-tool__text">
                                    <span className="settings-mcp-tool__name">{tool.toolName}</span>
                                    {hasDesc ? (
                                        // 描述默认两行截断，点描述文字展开/收起（移动端 descriptionLines=2 同口径）
                                        <span
                                            className={expanded ? "settings-mcp-tool__desc settings-mcp-tool__desc--open" : "settings-mcp-tool__desc"}
                                            onClick={() =>
                                                setExpandedTools((current) => {
                                                    const next = new Set(current);
                                                    if (next.delete(tool.toolName)) return next;
                                                    next.add(tool.toolName);
                                                    return next;
                                                })
                                            }
                                        >
                                            {tool.toolDescription}
                                        </span>
                                    ) : null}
                                </div>
                                {/* 每工具启停：乐观翻转 + 写 KKV 禁用表，失败回滚列表并置页内错误；被关的工具下一次装配自然不注册，无需重连。 */}
                                <Switch
                                    checked={!tool.disabled}
                                    aria-label={tool.toolName}
                                    onChange={(next) => {
                                        const previous = tools;
                                        setTools(previous.map((entry) => (entry.toolName === tool.toolName ? { ...entry, disabled: !next } : entry)));
                                        void ipcMcpSetToolDisabled({ serverId: effectiveId, toolName: tool.toolName, disabled: !next }).then((res) => {
                                            if (!res.ok) {
                                                setTools(previous);
                                                setError(res.error.message);
                                            }
                                        });
                                    }}
                                />
                            </div>
                        );
                    })}
                </SettingsSection>
            ) : null}
            <SettingsSection title={settingsTranslator({ key: "settings.mcp.detail.test_connection" })}>
                {/* 测试连接 = 先保存表单，再连一次并显示结果；失败态展示 failure.detail 原文（busy 互斥态就地维护）。 */}
                <Button
                    variant="secondary"
                    disabled={busy}
                    onClick={async () => {
                        if (busy) return;
                        setTesting(true);
                        try {
                            const id = await save();
                            if (id == null) return;
                            const res = await ipcMcpConnect({ serverId: id });
                            if (!res.ok) {
                                setError(res.error.message);
                                return;
                            }
                            setStatus(res.data);
                            setError(undefined);
                            if (res.data.state !== "ready") setError(res.data.failure?.detail ?? mcpStatusLabel(res.data));
                        } catch (e) {
                            setError(e instanceof Error ? e.message : String(e));
                        } finally {
                            setTesting(false);
                        }
                    }}
                >
                    {testing ? settingsTranslator({ key: "settings.mcp.detail.testing" }) : settingsTranslator({ key: "settings.mcp.detail.test_connection" })}
                </Button>
            </SettingsSection>
        </SettingsPanel>
    );
}
