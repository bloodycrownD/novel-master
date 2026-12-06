import { useCallback, useEffect, useRef, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import type { ModelPickerCurrentDto } from "@shared/ipc-types";
import { VFS_VERSION_RETENTION_DEFAULT } from "@shared/logic/preferences";
import {
    ipcAgentListPicker,
    ipcAgentResolveCurrent,
    ipcAgentSetCurrent,
    ipcAppUiGet,
    ipcAppUiSet,
    ipcCompactionConditionsGet,
    ipcCompactionConditionsSet,
    ipcModelListPicker,
    ipcModelSetCurrent,
    ipcPreferencesGetLlmStream,
    ipcPreferencesGetSubagentStream,
    ipcPreferencesGetThinkingContext,
    ipcPreferencesGetVfsVersionRetentionLimit,
    ipcPreferencesSetLlmStream,
    ipcPreferencesSetSubagentStream,
    ipcPreferencesSetThinkingContext,
    ipcPreferencesSetVfsVersionRetentionLimit,
} from "@/ipc/client";

import { toastSettingsError, toastSettingsSuccess } from "@/utils/settings-feedback";
import { useShellNav } from "@/providers/ShellNavProvider";
import { PickerModal } from "@/components/ui/PickerModal";
import { Switch } from "@/components/ui/Switch";

import {
    SettingsField,
    SettingsPanel,
    SettingsRow,
    SettingsRows,
    SettingsSection,
    SettingsSwitchRow,
} from "./settings-ui";

const KEY_CHAT_RICH_TEXT = "chatRichText";

export function WorkspaceSettingsView() {
    const { notifyAgentConfigChanged } = useShellNav();
    // 默认模型行状态：picker 响应的 currentModel 直接带 label + enabled（rows 已过滤，
    // 不再从 rows.find 推导——关闭的模型不在 rows 里，模型开关 spec §5.4 desktop 2）。
    const [currentModelInfo, setCurrentModelInfo] = useState<ModelPickerCurrentDto | undefined>();
    const [agentLabel, setAgentLabel] = useState("—");
    const [llmStream, setLlmStream] = useState(true);
    const [subagentStream, setSubagentStream] = useState(true);
    const [thinkingContext, setThinkingContext] = useState(true);
    const [chatRichText, setChatRichText] = useState(true);
    const [compactionEnabled, setCompactionEnabled] = useState(false);
    const [compactionTokenRatio, setCompactionTokenRatio] = useState("0.8");
    // hideStartDepth 默认值 6，对齐 core 的 DEFAULT_HIDE_START_DEPTH
    const [compactionHideStartDepth, setCompactionHideStartDepth] = useState("6");
    // 版本保留上限草稿（字符串承载输入原文）；初始值仅在读取返回前占位。
    const [retentionLimit, setRetentionLimit] = useState(String(VFS_VERSION_RETENTION_DEFAULT));
    const [picker, setPicker] = useState<"model" | "agent" | null>(null);
    const [modelRows, setModelRows] = useState<Array<{ id: string; label: string }>>([]);
    const [agentRows, setAgentRows] = useState<Array<{ id: string; label: string }>>([]);
    const [currentModelId, setCurrentModelId] = useState<string | undefined>();
    const [currentAgentId, setCurrentAgentId] = useState<string | undefined>();

    const refresh = useCallback(async () => {
        const [
            agentRes,
            modelRes,
            streamRes,
            richRes,
            compactionRes,
            thinkingRes,
            subagentStreamRes,
            retentionRes,
        ] = await Promise.all([
            ipcAgentResolveCurrent(),
            ipcModelListPicker(),
            ipcPreferencesGetLlmStream(),
            ipcAppUiGet(KEY_CHAT_RICH_TEXT),
            ipcCompactionConditionsGet(),
            ipcPreferencesGetThinkingContext(),
            ipcPreferencesGetSubagentStream(),
            ipcPreferencesGetVfsVersionRetentionLimit(),
        ]);
        if (agentRes.ok) {
            setAgentLabel(agentRes.data.agentName);
            setCurrentAgentId(agentRes.data.agentId);
        }
        if (modelRes.ok) {
            setModelRows( modelRes.data.rows.map((r) => ({ id: r.savedModelId, label: r.label })) );
            setCurrentModelId(modelRes.data.currentId);
            setCurrentModelInfo(modelRes.data.currentModel);
        }
        if (streamRes.ok) {
            setLlmStream(streamRes.data);
        }
        if (subagentStreamRes.ok) {
            setSubagentStream(subagentStreamRes.data);
        }
        if (thinkingRes.ok) {
            setThinkingContext(thinkingRes.data);
        }
        if (richRes.ok) {
            setChatRichText( richRes.data != null ? richRes.data !== "false" : true );
        }
        if (compactionRes.ok && compactionRes.data) {
            setCompactionEnabled(compactionRes.data.enabled);
            setCompactionTokenRatio( compactionRes.data.tokenRatio != null ? String(compactionRes.data.tokenRatio) : "" );
            setCompactionHideStartDepth( compactionRes.data.hideStartDepth != null ? String(compactionRes.data.hideStartDepth) : "6" );
        }
        if (retentionRes.ok) {
            setRetentionLimit(String(retentionRes.data));
        }
    }, []);

    useEffect(() => {
        refresh().catch(() => undefined);
    }, [refresh]);

    const openPicker = async (kind: "model" | "agent") => {
        if (kind === "model") {
            const res = await ipcModelListPicker();
            if (res.ok) {
                setModelRows(res.data.rows.map((r) => ({ id: r.savedModelId, label: r.label })));
                setCurrentModelId(res.data.currentId);
                // 选完模型后由 onSelect 的 refresh 回填行值；打开 picker 的这一次响应
                // 也同步 currentModel，保证行值与 currentId 同源（第 2 轮复审补充）。
                setCurrentModelInfo(res.data.currentModel);
            }
        } else {
            const res = await ipcAgentListPicker();
            if (res.ok) {
                setAgentRows(res.data.rows.map((r) => ({ id: r.agentId, label: r.label })));
                setCurrentAgentId(res.data.currentId);
            }
        }
        setPicker(kind);
    };

    /**
   * 保存压缩条件。
   * ⚠️ 本函数**必须只读入参，禁止读任何 state**：
   * 防抖定时器捕获的是击键那一帧的闭包，读 state 只会拿到「本次击键之前」的值，
   * 导致最后一次输入永远丢失。草稿值统一由 compactionDraftRef 提供。
   */
    const saveCompaction = useCallback(
        async (nextEnabled: boolean, tokenRatio: string, hideStartDepth: string) => {
            const res = await ipcCompactionConditionsSet({
                conditions: {
                    schemaVersion: 4,
                    enabled: nextEnabled,
                    ...(tokenRatio.trim() ? { tokenRatio: Number(tokenRatio) } : {}),
                    ...(hideStartDepth.trim()
                        ? { hideStartDepth: Number(hideStartDepth) }
                        : {}),
                },
            });
            if (res.ok) {
                toastSettingsSuccess(coreT({key: "ui.common.saved"}));
            } else {
                toastSettingsError(res.error.message);
            }
        },
        [],
    );

    // 压缩条件的最新草稿，供防抖定时器读取（避免闭包捕获上一帧值）。
    // 600ms 窗口远大于 effect 时延，时序上没有窗口；若将来把防抖窗口缩到 0ms，必须重评此处。
    const compactionDraftRef = useRef({
        enabled: compactionEnabled,
        tokenRatio: compactionTokenRatio,
        hideStartDepth: compactionHideStartDepth,
    });
    useEffect(() => {
        compactionDraftRef.current = {
            enabled: compactionEnabled,
            tokenRatio: compactionTokenRatio,
            hideStartDepth: compactionHideStartDepth,
        };
    }, [compactionEnabled, compactionTokenRatio, compactionHideStartDepth]);

    // 防抖保存：hideStartDepth / tokenRatio 改动后 600ms 自动保存
    const compactionSaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scheduleCompactionSave = useCallback(() => {
        if (compactionSaveTimer.current != null) {
            clearTimeout(compactionSaveTimer.current);
        }
        compactionSaveTimer.current = setTimeout(() => {
            const draft = compactionDraftRef.current;
            void saveCompaction(draft.enabled, draft.tokenRatio, draft.hideStartDepth);
        }, 600);
    }, [saveCompaction]);

    // 组件卸载时清掉定时器，避免泄漏
    useEffect(() => {
        return () => {
            if (compactionSaveTimer.current != null) {
                clearTimeout(compactionSaveTimer.current);
            }
        };
    }, []);

    // 版本保留上限：600ms 防抖提交（与压缩条件同窗）；非法输入（非 ≥1 整数）回落默认 20（变更点 41）。
    const retentionDraftRef = useRef(retentionLimit);
    useEffect(() => {
        retentionDraftRef.current = retentionLimit;
    }, [retentionLimit]);
    const retentionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const commitRetention = useCallback(async (text: string) => {
        const parsed = Number.parseInt(text, 10);
        const next = Number.isInteger(parsed) && parsed >= 1 ? parsed : VFS_VERSION_RETENTION_DEFAULT;
        setRetentionLimit(String(next));
        const res = await ipcPreferencesSetVfsVersionRetentionLimit(next);
        if (res.ok) {
            toastSettingsSuccess(coreT({key: "ui.common.saved"}));
        } else {
            toastSettingsError(res.error.message);
        }
    }, []);
    const scheduleRetentionSave = useCallback(() => {
        if (retentionTimer.current != null) {
            clearTimeout(retentionTimer.current);
        }
        retentionTimer.current = setTimeout(() => void commitRetention(retentionDraftRef.current), 600);
    }, [commitRetention]);
    useEffect(() => {
        return () => {
            if (retentionTimer.current != null) {
                clearTimeout(retentionTimer.current);
            }
        };
    }, []);

    // 默认模型行值（模型开关 spec §5.4 desktop 2）：关闭/不存在带重选提示与警示色。
    let modelRowValue = "—";
    let modelRowWarn = false;
    if (currentModelInfo != null) {
        if (currentModelInfo.enabled) {
            modelRowValue = currentModelInfo.label;
        } else {
            modelRowValue = coreT({key: "ui.provider.model_disabled_hint", params: {label: currentModelInfo.label}});
            modelRowWarn = true;
        }
    } else if (currentModelId != null) {
        modelRowValue = coreT({key: "ui.provider.model_missing_hint"});
        modelRowWarn = true;
    }

    return (
        <SettingsPanel>
            <SettingsSection
                title={coreT({key: "ui.chat_config.default_section"})}
                desc={coreT({key: "ui.chat_config.default_hint"})}
            >
                <SettingsRows>
                    <SettingsRow
                        label={coreT({key: "ui.session.current_model"})}
                        value={modelRowValue}
                        valueWarn={modelRowWarn}
                        onClick={() => void openPicker("model")}
                    />
                    <SettingsRow
                        label={coreT({key: "ui.session.current_agent"})}
                        value={agentLabel}
                        onClick={() => void openPicker("agent")}
                    />
                </SettingsRows>
            </SettingsSection>

            <SettingsSection
                title={coreT({key: "ui.chat_config.chat_prefs_section"})}
                desc={coreT({key: "ui.chat_config.chat_prefs_hint"})}
            >
                <SettingsRows>
                    <SettingsSwitchRow
                        label={coreT({key: "ui.chat_config.stream_parent"})}
                        desc={coreT({key: "ui.chat_config.stream_parent_desc"})}
                        checked={llmStream}
                        onChange={async (next) => {
                            setLlmStream(next);
                            await ipcPreferencesSetLlmStream(next);
                        }}
                    />
                    <SettingsSwitchRow
                        label={coreT({key: "ui.chat_config.stream_sub"})}
                        desc={coreT({key: "ui.chat_config.stream_sub_desc"})}
                        checked={subagentStream}
                        onChange={async (next) => {
                            setSubagentStream(next);
                            await ipcPreferencesSetSubagentStream(next);
                        }}
                    />
                    <SettingsSwitchRow
                        label={coreT({key: "ui.chat_config.thinking_prompt"})}
                        desc={coreT({key: "ui.chat_config.thinking_prompt_hint"})}
                        checked={thinkingContext}
                        onChange={async (next) => {
                            setThinkingContext(next);
                            await ipcPreferencesSetThinkingContext(next);
                        }}
                    />
                    <SettingsSwitchRow
                        label={coreT({key: "ui.chat_config.rich_text"})}
                        checked={chatRichText}
                        onChange={async (next) => {
                            setChatRichText(next);
                            await ipcAppUiSet(KEY_CHAT_RICH_TEXT, next ? "true" : "false");
                        }}
                    />
                </SettingsRows>

                <div className="compaction-card">
                    <SettingsField label={coreT({key: "ui.chat_config.hidden_start_depth"})} row>
                        <input
                            type="number"
                            min="0"
                            value={compactionHideStartDepth}
                            onChange={(e) => {
                                setCompactionHideStartDepth(e.target.value);
                                scheduleCompactionSave();
                            }}
                        />
                    </SettingsField>
                    <SettingsField label={coreT({key: "ui.chat_config.auto_compact"})} row>
                        <Switch
                            checked={compactionEnabled}
                            onChange={(next) => {
                                setCompactionEnabled(next);
                                void saveCompaction(
                                    next,
                                    compactionTokenRatio,
                                    compactionHideStartDepth,
                                );
                            }}
                        />
                    </SettingsField>
                    {compactionEnabled ? (
                        <SettingsField label={coreT({key: "ui.chat_config.token_ratio"})} row>
                            <input
                                type="number"
                                step="0.01"
                                min="0.01"
                                max="1"
                                value={compactionTokenRatio}
                                onChange={(e) => {
                                    setCompactionTokenRatio(e.target.value);
                                    scheduleCompactionSave();
                                }}
                            />
                        </SettingsField>
                    ) : null}
                </div>
            </SettingsSection>

            <SettingsSection title={coreT({key: "ui.chat_config.version_section"})}>
                <SettingsRows>
                    <SettingsField label={coreT({key: "ui.chat_config.version_retention_limit"})} row>
                        <input
                            type="number"
                            min="1"
                            value={retentionLimit}
                            onChange={(e) => {
                                setRetentionLimit(e.target.value);
                                scheduleRetentionSave();
                            }}
                        />
                    </SettingsField>
                </SettingsRows>
            </SettingsSection>

            <PickerModal
                open={picker === "model"}
                title={coreT({key: "ui.chat_config.select_model"})}
                rows={modelRows}
                currentId={currentModelId}
                onClose={() => setPicker(null)}
                onSelect={async (id) => {
                    setPicker(null);
                    if (!id) return;
                    await ipcModelSetCurrent({ savedModelId: id });
                    await refresh();
                    notifyAgentConfigChanged();
                }}
            />
            <PickerModal
                open={picker === "agent"}
                title={coreT({key: "ui.session.agent_picker_title"})}
                rows={agentRows}
                currentId={currentAgentId}
                onClose={() => setPicker(null)}
                onSelect={async (id) => {
                    setPicker(null);
                    if (!id) return;
                    await ipcAgentSetCurrent({ agentId: id });
                    await refresh();
                    notifyAgentConfigChanged();
                }}
            />
        </SettingsPanel>
    );
}
