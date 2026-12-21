import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { coreT } from "@shared/logic/core-i18n";
import type { Skill } from "@shared/logic/skills";
import type {
    MessageAttachmentDto,
    WorkplaceListRowDto,
} from "@shared/ipc-types";
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea";
import { handleMultilineSubmitKeyDown } from "@/utils/textarea-enter-shortcuts";
import { Tooltip } from "@/components/ui/Tooltip";
import {
    ipcAgentRun,
    ipcMessagesComposerQuery,
    ipcMessagesComposerReplace,
    ipcMessagesSendIntent,
    ipcPreferencesGetLlmStream,
    ipcPromptAgentMeta,
    ipcSessionsProjectComposerStatus,
    ipcSkillsEffective,
    ipcVfsResolveRoot,
    ipcWorkplaceBuildListRows,
    onComposerAttachmentsSuggest,
    onUserMessageAppended,
} from "@/ipc/client";
import { useShellNav } from "@/providers/ShellNavProvider";
import { ComposerStatusChips } from "./AttachmentDraftChips";
import { AtPathTypeahead } from "./AtPathTypeahead";
import { ComposerAtPathInput } from "./ComposerAtPathInput";
import type { AtPathRef } from "./composer-at-path";
import {
    annotateDraftService,
    unionComposerStatusWithAnnotate,
} from "./chat-annotate-draft";
import {
    shouldClearComposerBodyAfterAgentStarted,
    shouldClearComposerBodyOnUserMessageAppended,
} from "./composer-body-clear";
import { isNoModelLabel } from "./composer-send-intent";
import { FileReferencePicker } from "./FileReferencePicker";
import { SkillTypeahead } from "./SkillTypeahead";
import { SkillPicker } from "@/features/skills/SkillPicker";

interface ChatComposerProps {
    projectId: string;
    sessionId: string;
    value: string;
    onChange: (text: string) => void;
    attachments: readonly MessageAttachmentDto[];
    onAttachmentsChange: (attachments: MessageAttachmentDto[]) => void;
    running: boolean;
    /** 末条为 user 时可空发续跑。 */
    canResumeWithoutInput: boolean;
    /** 末条为 plain user 文本时禁用输入。 */
    lastMessageIsPlainUserText: boolean;
    /** 受控内联错误（由 ConversationPanel 提升状态）。 */
    error?: string;
    /** 内联错误变更回调；未传入时回退到组件内 local state。 */
    onErrorChange?: (msg: string | undefined) => void;
    beginUiRun: () => void;
    abortUiRun: () => void;
    onStreamReset: () => void;
    onMessagesChanged: () => void | Promise<void>;
    /** 打开会话操作菜单；由父级定位并渲染菜单。 */
    onOpenSessionActions?: (anchor: HTMLElement) => void;
}

function rowsToAtPathRefs(rows: readonly WorkplaceListRowDto[]): AtPathRef[] {
    return rows
        .filter((r) => r.path !== "/")
        .map((r) => ({
            path: r.path,
            kind: r.kind === "dir" ? ("dir" as const) : ("file" as const),
        }));
}

export function ChatComposer({
    projectId,
    sessionId,
    value,
    onChange,
    attachments,
    onAttachmentsChange,
    running,
    canResumeWithoutInput,
    lastMessageIsPlainUserText,
    error: controlledError,
    onErrorChange,
    beginUiRun,
    abortUiRun,
    onStreamReset,
    onMessagesChanged,
    onOpenSessionActions,
}: ChatComposerProps) {
    const { agentConfigRevision } = useShellNav();
    const textareaRef = useRef<HTMLTextAreaElement>(null);
    const [localError, setLocalError] = useState<string | undefined>();
    const [hasModel, setHasModel] = useState(false);
    const [pickerOpen, setPickerOpen] = useState(false);
    const [skillPickerOpen, setSkillPickerOpen] = useState(false);
    const [cursor, setCursor] = useState(0);
    const [typeaheadRows, setTypeaheadRows] = useState<WorkplaceListRowDto[]>([]);
    const [skillRows, setSkillRows] = useState<Skill[]>([]);

    const checkModel = useCallback(async () => {
        const result = await ipcPromptAgentMeta({ projectId, sessionId });
        if (result.ok) {
            // 模型已关闭（modelDisabled）不算无模型：label 正常、可输入可发送，运行时才报错。
            setHasModel(!isNoModelLabel(result.data.modelLabel));
        }
    }, [projectId, sessionId]);

    useEffect(() => {
        void checkModel();
    }, [checkModel, sessionId, agentConfigRevision]);

    const attachmentsRef = useRef(attachments);
    attachmentsRef.current = attachments;

    useEffect(() => {
        return onComposerAttachmentsSuggest(payload => {
            if (payload.sessionId !== sessionId) {
                return;
            }
            onAttachmentsChange( unionComposerStatusWithAnnotate(payload.attachments, sessionId) );
        });
    }, [sessionId, onAttachmentsChange]);

    // annotate store 变更时重合并状态条（删光 path → chip 消失等）
    useEffect(() => {
        return annotateDraftService.subscribe((changedSessionId: string) => {
            if (changedSessionId !== sessionId) {
                return;
            }
            onAttachmentsChange( unionComposerStatusWithAnnotate( attachmentsRef.current.filter((a) => a.action !== "annotate"), sessionId ) );
        });
    }, [sessionId, onAttachmentsChange]);

    // 仅 append 成功推送后清 annotate + 正文（禁止 started:true 清；B4 对齐 Mobile）。
    // annotate：发送后 main 已清 store；此处清 chip 即可（禁止 renderer 直接写 store）。
    // 始终按 payload.sessionId 清 annotate store，避免切会话后漏清、再回来重带旧批注。
    useEffect(() => {
        return onUserMessageAppended((payload) => {
            annotateDraftService.clear(payload.sessionId);
            if (
                !shouldClearComposerBodyOnUserMessageAppended( payload.sessionId, sessionId )
            ) {
                return;
            }
            onChange("");
            // projected 一并清空（发送后 chip 空）；annotate store 已清，无需再 ∪
            onAttachmentsChange([]);
        });
    }, [sessionId, onAttachmentsChange, onChange]);

    useAutoResizeTextarea(textareaRef, value, 200);

    // 光标处未完成的 `@…`/`$…` 查询：判定收进核心 ChatPartsService，经 composerQuery
    // 端点异步取（IPC 失败按无查询处理，typeahead 不弹）。
    const [activeAt, setActiveAt] = useState<{ readonly start: number; readonly query: string } | null>(null);
    const [activeSkill, setActiveSkill] = useState<{ readonly start: number; readonly query: string } | null>(null);
    useEffect(() => {
        let cancelled = false;
        void ipcMessagesComposerQuery({ text: value, cursor, trigger: "@" }).then((r) => {
            if (!cancelled) {
                setActiveAt(r.ok ? r.data : null);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [value, cursor]);
    // `$技能名` 手输查询：与 `@` 共用参数化 trigger，空白边界天然互斥
    useEffect(() => {
        let cancelled = false;
        void ipcMessagesComposerQuery({ text: value, cursor, trigger: "$" }).then((r) => {
            if (!cancelled) {
                setActiveSkill(r.ok ? r.data : null);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [value, cursor]);

    // `@` 引用列会话工作区（与提示词 workplace 区同一子树，决定 A 的面板口径）；
    // 根按业务编号经 IPC 取，不自拼 `/projects/{id}/…` 模板（vfs-path-interface §5.4）。
    const loadTypeaheadRows = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const root = await ipcVfsResolveRoot({ scope: "sessionWorkplace", projectId, sessionId });
        if (isCancelled() || !root.ok) {
            return;
        }
        const result = await ipcWorkplaceBuildListRows({ rootPath: root.data.rootPath });
        if (isCancelled() || !result.ok) {
            return;
        }
        setTypeaheadRows(result.data);
    }, [projectId, sessionId]);
    useEffect(() => {
        if (activeAt == null) {
            return;
        }
        let cancelled = false;
        void loadTypeaheadRows(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [activeAt != null, loadTypeaheadRows, projectId, sessionId]);

    // 技能候选走 IPC effective（合并视图），不走工作区浏览器
    const loadSkillRows = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const result = await ipcSkillsEffective({ projectId });
        if (isCancelled() || !result.ok) {
            return;
        }
        setSkillRows(result.data);
    }, [projectId]);
    useEffect(() => {
        if (activeSkill == null) {
            return;
        }
        let cancelled = false;
        void loadSkillRows(() => cancelled);
        return () => {
            cancelled = true;
        };
    }, [activeSkill != null, loadSkillRows, projectId]);

    const typeaheadCandidates = useMemo(() => {
        if (activeAt == null) {
            return [];
        }
        const q = activeAt.query.trim().toLowerCase();
        const out: AtPathRef[] = [];
        for (const ref of rowsToAtPathRefs(typeaheadRows)) {
            if (ref.path === "/") {
                continue;
            }
            const pathLower = ref.path.toLowerCase();
            const parts = ref.path.split("/").filter(Boolean);
            const base = (parts[parts.length - 1] ?? ref.path).toLowerCase();
            if (q === "" || pathLower.includes(q) || base.includes(q)) {
                out.push(ref);
                if (out.length >= 5) {
                    break;
                }
            }
        }
        return out;
    }, [activeAt, typeaheadRows]);

    // 名称/描述模糊匹配，最多 5 条；无效技能不出现（手打 token 由 hydrate 容错）
    const skillTypeaheadCandidates = useMemo(() => {
        if (activeSkill == null) {
            return [];
        }
        const q = activeSkill.query.toLowerCase();
        return skillRows
            .filter((s) => s.valid)
            .filter(
                (s) =>
                    s.name.toLowerCase().includes(q) ||
                    (s.description ?? "").toLowerCase().includes(q),
            )
            .slice(0, 5);
    }, [activeSkill, skillRows]);

    const isControlled = onErrorChange != null;
    const displayError = isControlled ? controlledError : localError;

    const reportError = useCallback(
        (msg: string | undefined) => {
            if (onErrorChange) {
                onErrorChange(msg);
            } else {
                setLocalError(msg);
            }
        },
        [onErrorChange],
    );

    const insertTokensIntoComposer = useCallback(
        (tokens: readonly string[]) => {
            if (tokens.length === 0) {
                return;
            }
            const el = textareaRef.current;
            const selStart = el?.selectionStart ?? value.length;
            const selEnd = el?.selectionEnd ?? selStart;
            // 有未完成 @…/$… 时从 trigger 起替换到光标，避免残留半截查询
            const activeTokenQuery = activeAt ?? activeSkill;
            const replaceStart = activeTokenQuery != null ? activeTokenQuery.start : selStart;
            const replaceEnd = activeTokenQuery != null ? selStart : selEnd;
            const before = value.slice(0, replaceStart);
            const after = value.slice(replaceEnd);
            const gapBefore = before.length === 0 || /\s$/.test(before) ? "" : " ";
            const joined = tokens.join(" ");
            // 对齐 replaceActiveAtWithToken：after 为空或非空白开头时补尾空格
            const gapAfter = after.length === 0 || !/^\s/.test(after) ? " " : "";
            const inserted = `${gapBefore}${joined}${gapAfter}`;
            const next = `${before}${inserted}${after}`;
            onChange(next);
            const nextCursor = before.length + inserted.length;
            requestAnimationFrame(() => {
                const ta = textareaRef.current;
                if (ta != null) {
                    ta.focus();
                    ta.setSelectionRange(nextCursor, nextCursor);
                    setCursor(nextCursor);
                }
            });
        },
        [activeAt, activeSkill, onChange, value],
    );

    const applyTypeaheadToken = useCallback(
        (token: string) => {
            if (activeAt == null) {
                return;
            }
            // token 替换收进核心 ChatPartsService，经 composerReplace 端点异步取。
            void ipcMessagesComposerReplace({ text: value, cursor, start: activeAt.start, token }).then((next) => {
                if (!next.ok) {
                    return;
                }
                onChange(next.data.text);
                requestAnimationFrame(() => {
                    const ta = textareaRef.current;
                    if (ta != null) {
                        ta.focus();
                        ta.setSelectionRange(next.data.cursor, next.data.cursor);
                        setCursor(next.data.cursor);
                    }
                });
            });
        },
        [activeAt, cursor, onChange, value],
    );

    // 点选技能建议：插 `$技能名` token 并补尾空格
    const applySkillToken = useCallback(
        (name: string) => {
            if (activeSkill == null) {
                return;
            }
            void ipcMessagesComposerReplace({ text: value, cursor, start: activeSkill.start, token: `$${name}` }).then((next) => {
                if (!next.ok) {
                    return;
                }
                onChange(next.data.text);
                requestAnimationFrame(() => {
                    const ta = textareaRef.current;
                    if (ta != null) {
                        ta.focus();
                        ta.setSelectionRange(next.data.cursor, next.data.cursor);
                        setCursor(next.data.cursor);
                    }
                });
            });
        },
        [activeSkill, cursor, onChange, value],
    );

    const runAgent = useCallback(
        async (content: string, allowResumeWithoutInput: boolean) => {
            const modelCheck = await ipcPromptAgentMeta({ projectId, sessionId });
            // 无模型（未选择 / 未配置 / 模型不存在占位）才拦；已关闭放行，运行时报错。
            if (modelCheck.ok && isNoModelLabel(modelCheck.data.modelLabel)) {
                reportError(coreT({key: "ui.chat.configure_model_first"}));
                return false;
            }

            reportError(undefined);
            onStreamReset();
            beginUiRun();

            // workplace 走常驻前缀 S0 注入，不构造附件；文件引用由 Core 扫描正文 `@path` 生成 attach
            // B4：禁止 started:true 清正文/projected；append 推送后再清（对齐 Mobile）
            // annotate：禁止在 started 清 store；reproject 时 ∪ store 保留至 append
            const annotateDrafts = annotateDraftService.list(sessionId);
            // 防御观测（D-15 定性遗留）：composer 批注 chip 在而 store 读空——正常流程不应发生
            // （append 推送后才清 store），留痕供 e2e errors 收集定位（launchApp 只收 console.error）
            if (
                attachmentsRef.current.some((a) => a.action === "annotate") &&
                annotateDrafts.length === 0
            ) {
                console.error( `[annotate-guard] 发送时批注 chip 在而 store 读空 sessionId=${sessionId}` );
            }

            const streamResult = await ipcPreferencesGetLlmStream();
            const stream = streamResult.ok ? streamResult.data : true;
            const result = await ipcAgentRun({
                projectId,
                sessionId,
                userContent: content,
                stream,
                allowResumeWithoutInput,
                annotateDrafts:
                    annotateDrafts.length > 0 ? annotateDrafts : undefined,
            });

            if (!result.ok) {
                reportError(result.error.message);
                abortUiRun();
                return false;
            }

            // B4：started 不清正文（契约由 shouldClearComposerBodyAfterAgentStarted 钉死）
            if (shouldClearComposerBodyAfterAgentStarted()) {
                onChange("");
            }

            await onMessagesChanged();
            const statusRes = await ipcSessionsProjectComposerStatus({ sessionId });
            if (statusRes.ok) {
                // 用 live ref：若 append 已晚清 attachments，避免 stale previous 写回
                onAttachmentsChange( unionComposerStatusWithAnnotate(statusRes.data, sessionId) );
            }
            return true;
        },
        [
            abortUiRun,
            beginUiRun,
            onMessagesChanged,
            onStreamReset,
            projectId,
            reportError,
            sessionId,
            onChange,
            onAttachmentsChange,
        ],
    );

    const send = async () => {
        if (running) {
            abortUiRun();
            return;
        }

        // 发送门闩判定收进核心 ChatAttachmentScanService，经 sendIntent 端点取；
        // 端点失败按不可发送处理（与门闩保守侧一致）。
        const intentResult = await ipcMessagesSendIntent({
            text: value,
            canResumeWithoutInput,
            hasAnnotateDrafts: annotateDraftService.has(sessionId),
            hasModel,
            running,
        });
        if (!intentResult.ok) {
            return;
        }
        const content = value.trim();
        const { hasSendable, allowResumeWithoutInput } = intentResult.data;
        if (!hasSendable && !allowResumeWithoutInput) {
            return;
        }

        if (content && lastMessageIsPlainUserText) {
            return;
        }

        await runAgent(content, allowResumeWithoutInput);
    };

    const inputDisabled = (!hasModel && !running) || lastMessageIsPlainUserText;
    // 发送按钮禁用态：同上经 sendIntent 端点异步判定；首帧按可点渲染，
    // 点击仍走 send() 的完整判定，不会漏拦。
    const [sendDisabled, setSendDisabled] = useState(false);
    useEffect(() => {
        let cancelled = false;
        void ipcMessagesSendIntent({
            text: value,
            canResumeWithoutInput,
            hasAnnotateDrafts: annotateDraftService.has(sessionId),
            hasModel,
            running,
        }).then((r) => {
            if (!cancelled && r.ok) {
                setSendDisabled(r.data.sendDisabled);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [value, canResumeWithoutInput, hasModel, running, sessionId, attachments]);

    const inputPlaceholder = hasModel ? coreT({key: "ui.chat.placeholder_desktop"}) : coreT({key: "ui.chat.composer_disabled_hint"});

    return (
        <>
            {displayError ? (
                <p className="chat-composer__error">{displayError}</p>
            ) : null}
            <div className="chat-composer" id="chat-composer">
                <div className="chat-composer__box">
                    {/* 状态 chip 在输入框内顶部：不可叉；无文件引用 attach chip */}
                    <ComposerStatusChips
                        attachments={attachments}
                        disabled={inputDisabled}
                    />
                    <div className="chat-composer__input-wrap">
                        <AtPathTypeahead
                            open={activeAt != null && !inputDisabled}
                            candidates={typeaheadCandidates}
                            onSelect={applyTypeaheadToken}
                        />
                        <SkillTypeahead
                            open={activeSkill != null && !inputDisabled}
                            candidates={skillTypeaheadCandidates}
                            onSelect={applySkillToken}
                        />
                        <ComposerAtPathInput
                            textareaRef={textareaRef}
                            value={value}
                            onChange={onChange}
                            onSelectChange={setCursor}
                            disabled={inputDisabled}
                            placeholder={inputPlaceholder}
                            aria-label={coreT({key: "ui.chat.message_input_aria"})}
                            onKeyDown={(e) => {
                                handleMultilineSubmitKeyDown(
                                    e,
                                    () => void send(),
                                    { disabled: sendDisabled },
                                );
                            }}
                        />
                    </div>
                    <div className="chat-composer__toolbar">
                        <Tooltip content={coreT({key: "ui.chat.more_options"})}>
                            <button
                                type="button"
                                className="chat-composer__more"
                                data-action="open-session-actions"
                                aria-label={coreT({key: "ui.chat.more_options"})}
                                aria-haspopup="menu"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    onOpenSessionActions?.(e.currentTarget);
                                }}
                            >
                                ⋯
                            </button>
                        </Tooltip>
                        <div className="chat-composer__toolbar-spacer" />
                        <Tooltip content={coreT({key: "ui.chat.reference_files"})}>
                            <button
                                type="button"
                                className="chat-composer__at"
                                aria-label={coreT({key: "ui.chat.reference_files"})}
                                disabled={inputDisabled}
                                onClick={() => setPickerOpen(true)}
                            >
                                @
                            </button>
                        </Tooltip>
                        <Tooltip content={coreT({key: "ui.chat.reference_skills"})}>
                            <button
                                type="button"
                                className="chat-composer__at"
                                aria-label={coreT({key: "ui.chat.reference_skills"})}
                                disabled={inputDisabled}
                                onClick={() => setSkillPickerOpen(true)}
                            >
                                $
                            </button>
                        </Tooltip>
                        <Tooltip content={running ? coreT({key: "ui.common.stop"}) : coreT({key: "ui.common.send"})}>
                            <button
                                type="button"
                                className="chat-composer__send"
                                disabled={sendDisabled}
                                aria-label={running ? coreT({key: "ui.common.stop"}) : coreT({key: "ui.common.send"})}
                                onClick={() => void send()}
                            >
                                {running ? "■" : "↑"}
                            </button>
                        </Tooltip>
                    </div>
                </div>
            </div>
            <FileReferencePicker
                open={pickerOpen}
                projectId={projectId}
                sessionId={sessionId}
                onClose={() => setPickerOpen(false)}
                onConfirm={(tokens) => {
                    insertTokensIntoComposer(tokens);
                }}
            />
            <SkillPicker
                open={skillPickerOpen}
                projectId={projectId}
                onClose={() => setSkillPickerOpen(false)}
                onConfirm={(tokens) => {
                    insertTokensIntoComposer(tokens);
                }}
            />
        </>
    );
}
