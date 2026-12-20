/**
 * 设置 · 网站站点详情页（两级结构第二级）：`navState.editingWebsiteSiteId` 定位单站点，
 * 编辑 + create 模式（哨兵复用本 viewId）。
 * 表单字段：编号（规则同 MCP）/ 显示名 / 说明 / 启用 / 鉴权方式（none / apiKey / oauth）/
 * 请求模板（方法、地址、请求头 JSON 对象、默认请求体、参数说明）。
 * 详情页还提供：curl 导入解析回填、apiKey 写 / 清密钥、oauth 发起授权（main 侧 loopback
 * 回调，invoke 挂起至授权完成）、create 模式从出厂模板添加、出厂编号站点的恢复出厂内容、
 * 删除站点。
 */
import { useCallback, useEffect, useState } from "react";
import type { WebsiteAuthType, WebsiteRequest, WebsiteSiteDto } from "@shared/ipc-types";
import { WEBSITE_ID_PATTERN, WEBSITE_PRESET_SITES } from "@shared/logic/website";
import {
    ipcWebsiteClearApiKey,
    ipcWebsiteDeleteSite,
    ipcWebsiteListSites,
    ipcWebsiteOAuthStart,
    ipcWebsiteParseCurlImport,
    ipcWebsiteRestorePreset,
    ipcWebsiteSaveSite,
} from "@/ipc/client";
import { Button } from "@/components/ui/Button";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Switch } from "@/components/ui/Switch";
import { toastSettingsError, toastSettingsSuccess } from "@/utils/settings-feedback";
import { coreT } from "@shared/logic/core-i18n";
import { settingsTranslator } from "../../i18n/settings";
import type { SettingsNavHandle } from "./settings-nav";
import { NEW_WEBSITE_SITE_SENTINEL, WEBSITE_AUTH_TYPE_LABEL_KEYS } from "./website-site-meta";
import { ApiKeyStatusTag, SettingsField, SettingsFormSection, SettingsPanel, SettingsSection, SettingsStatus } from "./settings-ui";

/** 详情页表单草稿：请求头与请求体以文本承载，保存时再解析成请求模板。 */
type WebsiteSiteFormState = {
    id: string;
    displayName: string;
    description: string;
    enabled: boolean;
    authType: WebsiteAuthType;
    apiKeyHeader: string;
    method: "GET" | "POST";
    url: string;
    headersText: string;
    defaultBody: string;
    paramHint: string;
};

const EMPTY_FORM: WebsiteSiteFormState = {
    id: "",
    displayName: "",
    description: "",
    enabled: true,
    authType: "none",
    apiKeyHeader: "",
    method: "POST",
    url: "",
    headersText: '{\n  "Content-Type": "application/json",\n  "Accept": "application/json"\n}',
    defaultBody: "",
    paramHint: "",
};

export function WebsiteSiteDetailView({ nav }: { nav: SettingsNavHandle }) {
    const siteId = nav.navState.editingWebsiteSiteId;
    const [form, setForm] = useState<WebsiteSiteFormState>(EMPTY_FORM);
    const [site, setSite] = useState<WebsiteSiteDto | null>(null);
    /** 本会话保存后的真 id（新建保存成功即替换哨兵——后续保存带 id 更新而非再建）。 */
    const [savedId, setSavedId] = useState<string | null>(null);
    const [loaded, setLoaded] = useState(false);
    const [saving, setSaving] = useState(false);
    const [clearing, setClearing] = useState(false);
    const [authorizing, setAuthorizing] = useState(false);
    const [error, setError] = useState<string | undefined>();
    const [apiKey, setApiKey] = useState("");
    const [curlText, setCurlText] = useState("");
    const [importedKey, setImportedKey] = useState(false);
    const [presetId, setPresetId] = useState("");
    const [deleteOpen, setDeleteOpen] = useState(false);

    const isCreate = siteId === NEW_WEBSITE_SITE_SENTINEL && savedId == null;
    // 早退守卫保证 siteId 非空；`?? NEW_WEBSITE_SITE_SENTINEL` 只是类型收窄（闭包里拿不到早退信息）。
    const effectiveId = savedId ?? siteId ?? NEW_WEBSITE_SITE_SENTINEL;
    const isPresetSite = !isCreate && WEBSITE_PRESET_SITES.some((preset) => preset.id === effectiveId);

    const reload = useCallback(async (targetId: string | null | undefined): Promise<void> => {
        if (targetId == null || targetId === NEW_WEBSITE_SITE_SENTINEL) return;
        const res = await ipcWebsiteListSites();
        if (!res.ok) {
            setError(res.error.message);
            setLoaded(true);
            return;
        }
        const entry = res.data.find((item) => item.id === targetId) ?? null;
        setSite(entry);
        if (entry != null) {
            setForm({
                id: entry.id,
                displayName: entry.displayName,
                description: entry.description,
                enabled: entry.enabled,
                authType: entry.authType,
                method: entry.request.method,
                url: entry.request.url,
                headersText: JSON.stringify(entry.request.headers, null, 2),
                defaultBody: entry.request.defaultBody ?? "",
                paramHint: entry.request.paramHint,
                apiKeyHeader: entry.apiKeyHeader ?? "",
            });
        }
        setLoaded(true);
    }, []);

    useEffect(() => {
        if (siteId == null || siteId === NEW_WEBSITE_SITE_SENTINEL) {
            setLoaded(true);
            return;
        }
        void reload(siteId);
    }, [siteId, reload]);

    // navState 脏值（绕过列表页直跳）兜底：回到列表页
    if (siteId == null) {
        return (
            <SettingsPanel>
                <SettingsFormSection title={coreT({ key: "ui.nav.website_sites" })}>
                    <p className="settings-hint">{settingsTranslator({ key: "settings.website.detail.no_site_selected.desktop" })}</p>
                    <Button variant="secondary" onClick={() => nav.pop()}>
                        {settingsTranslator({ key: "settings.website.detail.back_to_list.desktop" })}
                    </Button>
                </SettingsFormSection>
            </SettingsPanel>
        );
    }

    // 编辑态首次读库完成前只显示加载提示（避免空表单闪一下再被回填覆盖）。
    if (!isCreate && !loaded) {
        return (
            <SettingsPanel>
                <p className="settings-hint">{settingsTranslator({ key: "settings.website.empty.loading.desktop" })}</p>
            </SettingsPanel>
        );
    }

    if (!isCreate && loaded && site == null) {
        return (
            <SettingsPanel>
                <SettingsFormSection title={coreT({ key: "ui.nav.website_sites" })}>
                    <p className="settings-hint">{settingsTranslator({ key: "settings.website.detail.site_missing.desktop" })}</p>
                    <Button variant="secondary" onClick={() => nav.pop()}>
                        {settingsTranslator({ key: "settings.website.detail.back_to_list.desktop" })}
                    </Button>
                </SettingsFormSection>
            </SettingsPanel>
        );
    }

    const busy = saving || clearing || authorizing;

    let saveButtonLabel = settingsTranslator({ key: "settings.website.detail.save_action.desktop" });
    if (saving) {
        saveButtonLabel = settingsTranslator({ key: "settings.website.detail.saving.desktop" });
    } else if (isCreate) {
        saveButtonLabel = settingsTranslator({ key: "settings.website.detail.create_action.desktop" });
    }

    const importCurl = async (): Promise<void> => {
        const res = await ipcWebsiteParseCurlImport({ text: curlText });
        if (!res.ok) {
            toastSettingsError(res.error.message);
            return;
        }
        const draft = res.data;
        setForm({
            ...form,
            method: draft.method,
            url: draft.url,
            headersText: JSON.stringify(draft.headers, null, 2),
            defaultBody: draft.method === "GET" ? "" : draft.defaultBody ?? "",
            apiKeyHeader: draft.apiKeyHeader ?? "",
        });
        if (draft.apiKey != null) setApiKey(draft.apiKey);
        setImportedKey(draft.apiKey != null);
        toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.curl_imported" }));
    };

    const applyPreset = (nextPresetId: string): void => {
        const preset = WEBSITE_PRESET_SITES.find((item) => item.id === nextPresetId);
        if (preset == null) return;
        setForm({
            id: preset.id,
            displayName: preset.displayName,
            description: preset.description,
            enabled: true,
            authType: preset.authType,
            method: preset.request.method,
            url: preset.request.url,
            headersText: JSON.stringify(preset.request.headers, null, 2),
            defaultBody: preset.request.defaultBody ?? "",
            paramHint: preset.request.paramHint,
            apiKeyHeader: preset.config?.apiKeyHeader ?? "",
        });
        setPresetId(preset.id);
        setError(undefined);
    };

    /**
     * 保存草稿（授权前也走这里，main 按已存行操作）。返回成功时的 siteId；失败置页内错误返回 null。
     * 编号空 / 非法 / 撞已有编号与请求头 JSON 形状在 renderer 拦，请求模板的细则由 main 侧
     * `validateRequest` 权威兜底；apiKey 输入框非空才传（缺省保留已存密钥）。
     */
    const save = async (): Promise<string | null> => {
        setSaving(true);
        setError(undefined);
        try {
            const nextId = form.id.trim();
            if (!WEBSITE_ID_PATTERN.test(nextId)) {
                setError(settingsTranslator({ key: nextId === "" ? "settings.website.validation.id_required" : "settings.website.validation.id_invalid" }));
                return null;
            }
            if (form.displayName.trim() === "") {
                setError(settingsTranslator({ key: "settings.website.validation.name_required" }));
                return null;
            }
            const listed = await ipcWebsiteListSites();
            if (listed.ok && listed.data.some((entry) => entry.id === nextId && entry.id !== effectiveId)) {
                setError(settingsTranslator({ key: "settings.website.validation.id_exists" }));
                return null;
            }
            let parsedHeaders: unknown;
            try {
                parsedHeaders = JSON.parse(form.headersText.trim() === "" ? "{}" : form.headersText);
            } catch {
                setError(settingsTranslator({ key: "settings.website.validation.headers_invalid_json" }));
                return null;
            }
            if (parsedHeaders == null || typeof parsedHeaders !== "object" || Array.isArray(parsedHeaders)) {
                setError(settingsTranslator({ key: "settings.website.validation.headers_not_object" }));
                return null;
            }
            const headerEntries = Object.entries(parsedHeaders as Record<string, unknown>);
            if (headerEntries.some(([, value]) => typeof value !== "string")) {
                setError(settingsTranslator({ key: "settings.website.validation.headers_values_string" }));
                return null;
            }
            const headers: Record<string, string> = {};
            for (const [headerName, value] of headerEntries) {
                headers[headerName] = value as string;
            }
            const request: WebsiteRequest = {
                method: form.method,
                url: form.url.trim(),
                headers,
                ...(form.method === "POST" && form.defaultBody.trim() !== "" ? { defaultBody: form.defaultBody.trim() } : {}),
                paramHint: form.paramHint,
            };
            const trimmedKey = apiKey.trim();
            const res = await ipcWebsiteSaveSite({
                id: nextId,
                ...(isCreate ? { create: true } : { previousId: effectiveId }),
                displayName: form.displayName.trim(),
                description: form.description.trim(),
                enabled: form.enabled,
                authType: form.authType,
                request,
                ...(trimmedKey === "" ? {} : { apiKey: trimmedKey }),
                ...(form.apiKeyHeader.trim() === "" ? {} : { apiKeyHeader: form.apiKeyHeader.trim() }),
            });
            if (!res.ok) {
                setError(res.error.message);
                return null;
            }
            setSavedId(res.data.siteId);
            // 换 ID 后把导航指针拨到新 id：reload 与后续保存都按新 id 找配置。
            nav.navState.editingWebsiteSiteId = res.data.siteId;
            setApiKey("");
            await reload(res.data.siteId);
            return res.data.siteId;
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            return null;
        } finally {
            setSaving(false);
        }
    };

    const clearKey = async (): Promise<void> => {
        setClearing(true);
        setError(undefined);
        try {
            const res = await ipcWebsiteClearApiKey({ siteId: effectiveId });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            await reload(effectiveId);
            toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.cleared.desktop" }));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setClearing(false);
        }
    };

    const restorePreset = async (): Promise<void> => {
        setSaving(true);
        setError(undefined);
        try {
            const res = await ipcWebsiteRestorePreset({ siteId: effectiveId });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            await reload(effectiveId);
            toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.restore_done" }));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setSaving(false);
        }
    };

    const startOAuth = async (): Promise<void> => {
        if (busy) return;
        setAuthorizing(true);
        try {
            const id = await save();
            if (id == null) return;
            const res = await ipcWebsiteOAuthStart({ siteId: id });
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            setError(undefined);
            await reload(id);
            toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.oauth_callback_ok" }));
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setAuthorizing(false);
        }
    };

    const deleteSite = async (): Promise<void> => {
        setSaving(true);
        setError(undefined);
        try {
            const res = await ipcWebsiteDeleteSite({ siteId: effectiveId });
            setDeleteOpen(false);
            if (!res.ok) {
                setError(res.error.message);
                return;
            }
            toastSettingsSuccess(settingsTranslator({ key: "settings.website.toast.deleted" }));
            nav.pop();
        } catch (e) {
            setDeleteOpen(false);
            setError(e instanceof Error ? e.message : String(e));
        } finally {
            setSaving(false);
        }
    };

    const wasCreate = isCreate;

    return (
        <SettingsPanel>
            <SettingsFormSection
                title={isCreate ? settingsTranslator({ key: "settings.website.list.create" }) : form.displayName.trim() || form.id}
                footer={
                    <Button
                        variant="primary"
                        disabled={busy}
                        onClick={() =>
                            void save().then((id) => {
                                if (id == null) return;
                                toastSettingsSuccess(settingsTranslator({ key: wasCreate ? "settings.website.toast.created" : "settings.website.toast.saved" }));
                            })
                        }
                    >
                        {saveButtonLabel}
                    </Button>
                }
            >
                {isCreate ? (
                    <SettingsSection title={settingsTranslator({ key: "settings.website.detail.from_preset" })} desc={settingsTranslator({ key: "settings.website.detail.from_preset_hint" })}>
                        <SettingsField label={settingsTranslator({ key: "settings.website.detail.from_preset_sheet" })}>
                            <select value={presetId} onChange={(e) => applyPreset(e.target.value)}>
                                <option value="">{settingsTranslator({ key: "settings.website.detail.from_preset_sheet" })}</option>
                                {WEBSITE_PRESET_SITES.map((preset) => (
                                    <option key={preset.id} value={preset.id}>
                                        {preset.displayName}
                                    </option>
                                ))}
                            </select>
                        </SettingsField>
                    </SettingsSection>
                ) : null}

                <SettingsSection title={settingsTranslator({ key: "settings.website.detail.site_section" })}>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.id_label" })}>
                        <input type="text" value={form.id} placeholder={settingsTranslator({ key: "settings.website.detail.id_placeholder" })} onChange={(e) => setForm({ ...form, id: e.target.value })} />
                        <span className="settings-hint">{settingsTranslator({ key: "settings.website.detail.id_hint" })}</span>
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.name_label" })}>
                        <input type="text" value={form.displayName} placeholder={settingsTranslator({ key: "settings.website.detail.name_placeholder" })} onChange={(e) => setForm({ ...form, displayName: e.target.value })} />
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.description_label" })}>
                        <input type="text" value={form.description} placeholder={settingsTranslator({ key: "settings.website.detail.description_placeholder" })} onChange={(e) => setForm({ ...form, description: e.target.value })} />
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.enabled_label" })} row>
                        <Switch checked={form.enabled} disabled={busy} onChange={(next) => setForm({ ...form, enabled: next })} aria-label={settingsTranslator({ key: "settings.website.detail.enabled_label" })} />
                    </SettingsField>
                </SettingsSection>

                <SettingsSection title={settingsTranslator({ key: "settings.website.detail.template_section" })}>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.method_label" })}>
                        <select value={form.method} onChange={(e) => setForm({ ...form, method: e.target.value as "GET" | "POST" })}>
                            <option value="GET">GET</option>
                            <option value="POST">POST</option>
                        </select>
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.url_label" })}>
                        <input type="text" value={form.url} placeholder={settingsTranslator({ key: "settings.website.detail.url_placeholder" })} onChange={(e) => setForm({ ...form, url: e.target.value })} />
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.headers_label" })}>
                        <textarea rows={5} value={form.headersText} onChange={(e) => setForm({ ...form, headersText: e.target.value })} />
                        <span className="settings-hint">{settingsTranslator({ key: "settings.website.detail.headers_hint" })}</span>
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.body_label" })}>
                        <textarea rows={3} value={form.defaultBody} onChange={(e) => setForm({ ...form, defaultBody: e.target.value })} />
                        <span className="settings-hint">{settingsTranslator({ key: "settings.website.detail.body_hint" })}</span>
                    </SettingsField>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.param_label" })}>
                        <textarea rows={3} value={form.paramHint} placeholder={settingsTranslator({ key: "settings.website.detail.param_placeholder" })} onChange={(e) => setForm({ ...form, paramHint: e.target.value })} />
                    </SettingsField>
                </SettingsSection>

                <SettingsSection title={settingsTranslator({ key: "settings.website.detail.auth_section" })}>
                    <SettingsField label={settingsTranslator({ key: "settings.website.detail.auth_label" })}>
                        <select value={form.authType} onChange={(e) => setForm({ ...form, authType: e.target.value as WebsiteAuthType })}>
                            <option value="none">{settingsTranslator({ key: WEBSITE_AUTH_TYPE_LABEL_KEYS.none })}</option>
                            <option value="apiKey">{settingsTranslator({ key: WEBSITE_AUTH_TYPE_LABEL_KEYS.apiKey })}</option>
                            <option value="oauth">{settingsTranslator({ key: WEBSITE_AUTH_TYPE_LABEL_KEYS.oauth })}</option>
                        </select>
                    </SettingsField>
                    {form.authType === "apiKey" ? (
                        <>
                            <SettingsField label={settingsTranslator({ key: "settings.website.detail.api_key_header_label" })}>
                                <input type="text" value={form.apiKeyHeader} onChange={(e) => setForm({ ...form, apiKeyHeader: e.target.value })} />
                                <span className="settings-hint">{settingsTranslator({ key: "settings.website.detail.api_key_header_hint" })}</span>
                            </SettingsField>
                            {!isCreate ? (
                                <SettingsField label={settingsTranslator({ key: "settings.website.auth.key_status_label" })} row>
                                    <ApiKeyStatusTag status={site?.hasApiKey === true ? "set" : "not set"} />
                                </SettingsField>
                            ) : null}
                            <SettingsField label={settingsTranslator({ key: !isCreate && site?.hasApiKey === true ? "settings.website.auth.new_key_label.desktop" : "settings.website.auth.api_key_label" })}>
                                <input type="password" value={apiKey} autoComplete="new-password" onChange={(e) => setApiKey(e.target.value)} />
                                {!isCreate && site?.hasApiKey === true ? (
                                    <Button variant="secondary" disabled={busy} onClick={() => void clearKey()}>
                                        {clearing ? settingsTranslator({ key: "settings.website.auth.clearing" }) : settingsTranslator({ key: "settings.website.auth.clear_key" })}
                                    </Button>
                                ) : null}
                            </SettingsField>
                        </>
                    ) : null}
                    {form.authType === "oauth" ? (
                        <>
                            {!isCreate ? (
                                <SettingsField label={settingsTranslator({ key: "settings.website.detail.oauth_status_label" })} row>
                                    <span className={site?.authorized === true ? "settings-tag settings-tag--ok" : "settings-tag settings-tag--muted"}>
                                        {site?.authorized === true ? settingsTranslator({ key: "settings.website.detail.authorized" }) : settingsTranslator({ key: "settings.website.detail.not_authorized" })}
                                    </span>
                                </SettingsField>
                            ) : null}
                            <Button variant="secondary" disabled={busy} onClick={() => void startOAuth()}>
                                {authorizing ? settingsTranslator({ key: "settings.website.detail.authorizing.desktop" }) : settingsTranslator({ key: "settings.website.detail.authorize" })}
                            </Button>
                        </>
                    ) : null}
                </SettingsSection>

                <SettingsSection title={settingsTranslator({ key: "settings.website.curl.section_title" })} desc={settingsTranslator({ key: "settings.website.curl.section_desc.desktop" })}>
                    <SettingsField label={settingsTranslator({ key: "settings.website.curl.command_label" })}>
                        <textarea rows={4} value={curlText} onChange={(e) => setCurlText(e.target.value)} />
                        <Button variant="secondary" disabled={busy || curlText.trim() === ""} onClick={() => void importCurl()}>
                            {settingsTranslator({ key: "settings.website.curl.parse_action" })}
                        </Button>
                        {importedKey ? <p className="settings-hint">{settingsTranslator({ key: "settings.website.curl.key_detected" })}</p> : null}
                    </SettingsField>
                </SettingsSection>

                {isPresetSite ? (
                    <SettingsSection title={settingsTranslator({ key: "settings.website.detail.restore_preset" })}>
                        <Button variant="secondary" disabled={busy} onClick={() => void restorePreset()}>
                            {settingsTranslator({ key: "settings.website.detail.restore_preset" })}
                        </Button>
                    </SettingsSection>
                ) : null}

                {!isCreate ? (
                    <SettingsSection title={settingsTranslator({ key: "settings.website.detail.delete_section" })} desc={settingsTranslator({ key: "settings.website.detail.delete_hint.desktop" })}>
                        <Button variant="danger" disabled={busy} onClick={() => setDeleteOpen(true)}>
                            {settingsTranslator({ key: "settings.website.detail.delete_title" })}
                        </Button>
                    </SettingsSection>
                ) : null}

                <SettingsStatus error={error} />
            </SettingsFormSection>
            <ConfirmModal
                open={deleteOpen}
                title={settingsTranslator({ key: "settings.website.detail.delete_title" })}
                message={settingsTranslator({ key: "settings.website.detail.delete_confirm.desktop", params: { name: form.displayName.trim() || form.id } })}
                confirmLabel={settingsTranslator({ key: "settings.website.list.menu.delete" })}
                danger
                busy={busy}
                onConfirm={() => void deleteSite()}
                onCancel={() => setDeleteOpen(false)}
            />
        </SettingsPanel>
    );
}
