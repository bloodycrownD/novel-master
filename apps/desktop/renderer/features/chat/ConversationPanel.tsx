import {
    ChatParts,
    ComposerDraftSchema,
    type RollbackMode,
} from '@shared/logic/chat';
import { coreT } from '@shared/logic/core-i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ChatMessageDto, MessageAttachmentDto } from '@shared/ipc-types';
import type {
    AgentRunFailedPayload,
    AgentRunFinishedPayload,
    AgentRunStartedPayload,
    AgentStepCommittedPayload,
} from "@shared/logic/events";
import { useAgentStream, type UseAgentStreamCallbacks } from '@/hooks/useAgentStream';
import { useAgentRunLifecycle, DefaultAgentRunLifecycleService } from '@/hooks/useAgentRunLifecycle';
import { useChatMessagesScrollFollow } from '@/hooks/useChatMessagesScrollFollow';
import { useAgentStreamMetrics } from '@/hooks/useAgentStreamMetrics';
import { createDesktopStreamTokenEstimator } from '@/hooks/stream-token-estimator';
import { useDesktopAgentActive } from '@/hooks/useDesktopAgentActive';
import {
    ipcAppUiGet,
    ipcAgentAbort,
    ipcAgentRunIsActive,
    ipcCompactionManual,
    ipcMessagesEdit,
    ipcMessagesFork,
    ipcMessagesList,
    ipcMessagesRollback,
    ipcMessagesRollbackConfirm,
    ipcMessagesSetFloor,
    ipcPromptChatTokenLabel,
    ipcSessionsGetComposerDraft,
    ipcSessionsProjectComposerStatus,
    ipcSessionsSetComposerDraft,
    onPromptChatTokenUpdated,
} from '@/ipc/client';
import { useShellNav } from '@/providers/ShellNavProvider';
import { ConfirmModal } from '@/components/ui/ConfirmModal';
import { showToast } from '@/components/ui/show-toast';
import { formatUserError } from '@/utils/format-user-error';
import { chatTranslator } from '@/i18n/chat';
import { ChatComposer } from './ChatComposer';
import { unionComposerStatusWithAnnotate } from './chat-annotate-draft';
import {
    deriveComposerSendState,
    findLastVisibleMessageDto,
    chatMessageFromDto,
} from './composer-send-state';
import {
    resolveComposerDraftPersistPayload,
    type HydratedComposerDraft,
} from './composer-draft-passthrough';
import {
    buildMessageActionItems,
    editableTextFromMessage,
} from './message-edit';
import { resolveComposerDraftAfterRollbackSuccess } from './rollback-composer';
import { applyUndoAnnotateRestore } from './rollback-annotate-restore';
import { MessageEditModal } from './MessageEditModal';
import {
    handleRunFinishedAbortRetain,
    handleStepCommittedAbortRetain,
    shouldReloadOnRunFinished,
} from './conversation-abort-retain';
import { MessageList } from './MessageList';
import { RealPromptPanel } from './RealPromptPanel';
import { AgentStreamMetricsBar } from './AgentStreamMetricsBar';
import { MetricsDetailPopover } from './MetricsDetailPopover';
import { useReadOnlyRunProbe } from './useReadOnlyRunProbe';

interface ConversationPanelProps {
    projectId: string;
    sessionId: string;
    onOpenSessionActions: (anchor: HTMLElement) => void;
    /**
   * 只读模式：用于子智能体会话浏览。开启后不渲染 Composer、不写入草稿 IPC、
   * 不允许消息右键菜单（hide/edit/rollback 等写操作）。读消息 / 跳转预览仍可用。
   */
    readOnly?: boolean;
    /** 点击 task 工具卡片时跳转只读子会话面板；仅需在父面板传入。 */
    onOpenSubagentSession?: (sessionId: string) => void;
    /**
   * 运行态上报（Phase 3 Step 23）：只读子会话面板的停止按钮需要知道
   * 子 agent 是否在跑。父级（ChatRail）用这个回调订阅 running 变化。
   */
    onRunningChange?: (running: boolean) => void;
}

type RollbackConfirmContext = {
    rollbackMode: RollbackMode;
    restoreText: string | null;
    restoreAttachments: readonly MessageAttachmentDto[] | null;
};

type ConfirmState =
    | { kind: 'set-floor'; messageId: string }
    | ({ kind: 'rollback'; messageId: string } & RollbackConfirmContext)
    | ({
            kind: 'rollback-backfill';
            messageId: string;
            missingLogicalPaths: readonly string[];
        } & RollbackConfirmContext)
    | ({
            kind: 'rollback-degraded';
            messageId: string;
            errorMessage: string;
        } & RollbackConfirmContext)
    | null;

type ExecuteRollbackOptions = {
    skipVfsReconcile?: boolean;
    revisionHeadBackfill?: boolean;
    rollbackMode?: RollbackMode;
    restoreText?: string | null;
    restoreAttachments?: readonly MessageAttachmentDto[] | null;
};

export function ConversationPanel({
    projectId,
    sessionId,
    onOpenSessionActions,
    readOnly = false,
    onOpenSubagentSession,
    onRunningChange,
}: ConversationPanelProps) {
    const {
        notifyWorkspaceMutated,
        openSession,
        projectName,
        openChatWorkspacePreview,
        openChatLink,
        reloadFooter,
        viewPromptRequest,
    } = useShellNav();
    const vfsMutatedInRunRef = useRef(false);
    const [tab, setTab] = useState<'chat' | 'realPrompt'>('chat');
    const [messages, setMessages] = useState<ChatMessageDto[]>([]);

    const runLifecycle = useAgentRunLifecycle();
    const {
        uiRunning: running,
        activeRunId,
        acceptRunEvent,
        beginUiRun,
        abortUiRun: abortUiRunBase,
        getUiRunning,
        getTranscriptFreezeCount,
        getAbortRetainPending,
        clearAbortRetainPending,
        onRunStarted,
        onRunFinished: finishUiRun,
        onRunFailed: failUiRun,
        resetUiForSessionChange,
        markExternalRunActive,
        markExternalRunEnded,
    } = runLifecycle;

    const abortUiRun = useCallback(() => {
        // Phase 3 Step 19：abort 单元自己经 IPC 调 core registry，
        // ChatComposer / ChatRail 停止按钮只调本函数即可，不再单独发 ipcAgentAbort。
        abortUiRunBase(messages.length);
        void ipcAgentAbort({ sessionId });
    }, [abortUiRunBase, messages.length, sessionId]);

    const agentActive = useDesktopAgentActive();

    // Phase 3 Step 20：stream 单元提前实例化，拿回 streamingText /
    // streamingThinking / streamingTextRef / onStreamReset 给下面的
    // session 切换 effect 与 onStepCommitted / onRunFinished / onRunFailed 使用。
    // 回调集合走 ref（callbacksRef）：本帧稍后定义完回调再写入 ref.current，
    // useAgentStream 在事件到达时现读——不依赖定义顺序，与 Mobile P1-2 对称。
    const streamCallbacksRef = useRef<UseAgentStreamCallbacks>({
        acceptRunEvent: () => false,
        getUiRunning: () => false,
    });
    const {
        streamingText,
        streamingThinking,
        streamingTextRef,
        onStreamReset,
    } = useAgentStream({
        sessionId,
        callbacksRef: streamCallbacksRef,
        batchEnabled: true,
    });

    useEffect(() => {
        if (running) {
            vfsMutatedInRunRef.current = false;
        }
    }, [running]);

    // Phase 3 Step 23：把 running 上报给父级（ChatRail 只读面板的停止按钮用）。
    useEffect(() => {
        onRunningChange?.(running);
    }, [running, onRunningChange]);
    // run 身份（sessionId + activeRunId）随 run 变化驱动采样序列重 seed：
    // 同一会话连续 run 时只靠 running 边沿可能在真值抵达前就复用上一轮样本。
    const metricsRunKey = `${sessionId}:${activeRunId ?? ''}`;
    const {
        metrics: streamMetrics,
        noteTextDelta: noteMetricsTextDelta,
        noteThinkingDelta: noteMetricsThinkingDelta,
        noteUsage: noteMetricsUsage,
    } = useAgentStreamMetrics(running, metricsRunKey, createDesktopStreamTokenEstimator);
    const [composerError, setComposerError] = useState<string | undefined>();
    const [composerText, setComposerText] = useState('');
    const [composerAttachments, setComposerAttachments] = useState<
        MessageAttachmentDto[]
    >([]);
    const composerDraftHydratedRef = useRef(false);
    // D6：水化时的 { text, tokenRanges } 快照；写回仅在正文未编辑时原样透传 ranges。
    const composerDraftSnapshotRef = useRef<HydratedComposerDraft | null>(null);
    const [chatRichText, setChatRichText] = useState(true);
    const [messageMenu, setMessageMenu] = useState<{
        message: ChatMessageDto;
        x: number;
        y: number;
    } | null>(null);
    const [messageEdit, setMessageEdit] = useState<{
        messageId: string;
        initialText: string;
    } | null>(null);
    const [confirmState, setConfirmState] = useState<ConfirmState>(null);

    // ===== metric-detail-sheet：指标条用量详情弹窗状态 =====
    // 弹窗独立于流式采样（打开只取一次，不随 250ms 级 tick 重渲）。
    const metricsBarButtonRef = useRef<HTMLButtonElement | null>(null);
    const [metricsDetailOpen, setMetricsDetailOpen] = useState(false);
    // 「上下文占用」行现成读数：打开时经 drawer 同通道（ipcPromptChatTokenLabel）
    // 取一次并格式化，弹窗内只渲染不取数（P0-2 拍板，与 chip 同源）。
    const [metricsContextUsageLabel, setMetricsContextUsageLabel] = useState<
        string | null
    >(null);

    const openMetricsDetail = useCallback(() => {
        void ipcPromptChatTokenLabel({ projectId, sessionId })
            .then(res => {
                // stats.label 由 main 侧 core formatContextUsageLabel 单源拼好
                // （tl 后 drawer/chip 同源），renderer 纯透传（X1）。
                //
                // data 为 null = 读口本轮被抑制（run 在途）/ 中途弃权（r3-dt-align）：
                // 与抽屉 chip 同口径——不写 state，弹窗里已有的读数原样留着，不退化成
                // 占位/空值。main 会在 run 结束后补跑一拍并推送精确档。
                if (res.ok && res.data != null) {
                    setMetricsContextUsageLabel(res.data.label);
                }
            })
            .catch(() => {
                setMetricsContextUsageLabel(null);
            })
            .finally(() => {
                setMetricsDetailOpen(true);
            });
    }, [projectId, sessionId]);

    // 切换会话即关弹窗：锚点与数据都按会话归属，跨会话残留会显示错读数。
    useEffect(() => {
        setMetricsDetailOpen(false);
        setMetricsContextUsageLabel(null);
    }, [sessionId]);

    // 两阶段读数的第二相（与 SessionDetailDrawer 同源通道）：弹窗打开期间 main
    // 后台精确计数完成 → 把「上下文占用」行从估算档（`gpt ≈`）升级为家族记号。
    // 推送恒为精确档，弹窗不做「不回退」判断（它自己那次取数可能落后于推送）。
    useEffect(() => {
        if (!metricsDetailOpen || sessionId == null) {
            return;
        }
        return onPromptChatTokenUpdated((payload) => {
            if (payload.sessionId !== sessionId || payload.stats.estimated) {
                return;
            }
            setMetricsContextUsageLabel(payload.stats.label);
        });
    }, [metricsDetailOpen, sessionId]);

    const reloadMessages = useCallback(async () => {
        const result = await ipcMessagesList({ sessionId });
        if (result.ok) {
            setMessages(result.data);
        }
        // messages changed → 刷新页脚 token（与 Mobile refreshChatTokenLabel 对称）
        reloadFooter();
    }, [sessionId, reloadFooter]);

    const composerSendState = useMemo(
        () => deriveComposerSendState(findLastVisibleMessageDto(messages)),
        [messages],
    );

    useEffect(() => {
        void reloadMessages();
    }, [reloadMessages]);

    // 手动压缩成功后重新拉取消息列表（旧消息 hidden 已在 DB 置 true，前端需刷新才能看到降透明度）
    useEffect(() => {
        const handler = (e: Event) => {
            if ((e as CustomEvent<{ sessionId: string }>).detail?.sessionId === sessionId) {
                void reloadMessages();
            }
        };
        window.addEventListener('session-compacted', handler);
        return () => window.removeEventListener('session-compacted', handler);
    }, [sessionId, reloadMessages]);

    // 详情抽屉「查看提示词」请求：切到 realPrompt tab
    useEffect(() => {
        if (viewPromptRequest?.token && viewPromptRequest.token > 0) {
            setTab('realPrompt');
        }
    }, [viewPromptRequest]);

    // 切换会话：重置 UI 运行态；从 DB 水化 attach+text 并投影状态条
    const hydrateComposerDraft = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const [draftRes, statusRes] = await Promise.all([
            ipcSessionsGetComposerDraft({ sessionId }),
            ipcSessionsProjectComposerStatus({ sessionId }),
        ]);
        if (isCancelled()) {
            return;
        }
        const draft = ComposerDraftSchema.parseJson(draftRes.ok ? draftRes.data : null);
        const status = statusRes.ok ? statusRes.data : [];
        // D6：快照连同 tokenRanges 一起存 ref（desktop 无胶囊 UI，读侧渲染语义不变）；
        // 写回时用它判断正文是否被编辑，未编辑才原样透传。
        composerDraftSnapshotRef.current = {
            text: draft.text,
            ...(draft.tokenRanges !== undefined
                ? { tokenRanges: draft.tokenRanges }
                : {}),
        };
        setComposerText(draft.text);
        // 历史 draft attach chip 丢弃；文件引用只认正文 `@路径`
        // 投影直接作状态条，再 ∪ annotate（切会话回来 store 未清则 chip 仍在）
        setComposerAttachments(unionComposerStatusWithAnnotate(status, sessionId));
        composerDraftHydratedRef.current = true;
    }, [sessionId]);
    useEffect(() => {
        resetUiForSessionChange();
        onStreamReset();
        setComposerError(undefined);
        composerDraftHydratedRef.current = false;
        composerDraftSnapshotRef.current = null;
        setComposerText('');
        setComposerAttachments([]);

        if (readOnly) {
            // 只读面板不水化草稿、不订阅写 IPC。
            return;
        }

        let cancelled = false;
        void hydrateComposerDraft(() => cancelled);

        return () => {
            cancelled = true;
        };
    }, [sessionId, resetUiForSessionChange, onStreamReset, readOnly, hydrateComposerDraft]);

    // 水化完成后：仅持久 attach+text（状态条不进列）
    useEffect(() => {
        if (readOnly) {
            return;
        }
        if (!composerDraftHydratedRef.current) {
            return;
        }
        // draft attach 恒空；仅持久正文（含 `@路径`）。D6：正文未编辑时原样透传 tokenRanges，
        // 已编辑则省略字段（undefined ≠ []，交给 mobile 侧兜底扫描）。
        const draftSnapshot = composerDraftSnapshotRef.current;
        const payload = resolveComposerDraftPersistPayload(draftSnapshot, composerText);
        const draftJson = ComposerDraftSchema.serializeJson(payload);
        void ipcSessionsSetComposerDraft({ sessionId, draftJson });
    }, [sessionId, composerText, composerAttachments, readOnly]);

    useEffect(() => {
        ipcAppUiGet('chatRichText')
            .then(res =>
                setChatRichText(res.ok && res.data != null ? res.data !== 'false' : true),
            )
            .catch(() => undefined);
    }, []);

    const abortRetainLifecycle = useMemo(
        () => ({
            getUiRunning,
            getTranscriptFreezeCount,
            getAbortRetainPending,
            clearAbortRetainPending,
        }),
        [
            getUiRunning,
            getTranscriptFreezeCount,
            getAbortRetainPending,
            clearAbortRetainPending,
        ],
    );

    const onStepCommitted = useCallback(
        (payload: AgentStepCommittedPayload) => {
            handleStepCommittedAbortRetain( payload, abortRetainLifecycle, reloadMessages, onStreamReset );
            // Desktop-only 实时消费方 ①：Agent 工具突变后立即刷新 Explorer
            if (payload.vfsMutated) {
                vfsMutatedInRunRef.current = true;
                notifyWorkspaceMutated();
            }
        },
        [
            abortRetainLifecycle,
            reloadMessages,
            onStreamReset,
            notifyWorkspaceMutated,
        ],
    );

    const onRunFinished = useCallback(
        (payload: AgentRunFinishedPayload) => {
            // r3-run-1 步骤 4（前奏终态强制 reload）：runId 为空串 = core 在前奏检查点
            // 命中、runner 从未起步。这种 run 一条 delta / step 都没发过，面板上除了
            // 「已落库的用户消息」之外没有任何可增量更新的东西，所以全量 reload 是唯一
            // （且安全的）收口方式。
            //
            // 不强制会坏在哪：「发送→立刻停止」——abortUiRun 先行（uiRunning=false、
            // freezeCount!=null），DefaultAgentRunLifecycleService.shouldApply 两个判据都不满足 →
            // shouldReload=false；而本轮既没有 step 也没有 assistant 增量，
            // abort-retain 的 overlay 兜底又是空的（没有半截流式文本）→ 用户消息
            // 已落库却永不刷新，而 composer 正文已被清空 = 消息凭空消失。
            // 判据实现与理由见 shouldReloadOnRunFinished 的注释。
            const shouldReload = shouldReloadOnRunFinished( getUiRunning(), getTranscriptFreezeCount(), payload.runId );
            const accepted = handleRunFinishedAbortRetain(payload, abortRetainLifecycle, {
                finishUiRun,
                shouldReloadAfterFinish: shouldReload,
                streamingText: streamingTextRef.current,
                sessionId,
                reloadMessages,
                onStreamReset,
            });
            if (!accepted) {
                return;
            }
            if (payload.vfsMutated) {
                notifyWorkspaceMutated();
            }
            vfsMutatedInRunRef.current = false;
        },
        [
            abortRetainLifecycle,
            finishUiRun,
            getUiRunning,
            getTranscriptFreezeCount,
            streamingTextRef,
            sessionId,
            reloadMessages,
            onStreamReset,
            notifyWorkspaceMutated,
        ],
    );

    const onRunFailed = useCallback(
        (payload: AgentRunFailedPayload) => {
            const shouldReload = DefaultAgentRunLifecycleService.shouldApply(getUiRunning(), getTranscriptFreezeCount());
            if (!failUiRun(payload)) {
                return;
            }
            onStreamReset();
            if (vfsMutatedInRunRef.current) {
                notifyWorkspaceMutated();
            }
            vfsMutatedInRunRef.current = false;
            setComposerError(formatUserError(payload.error));
            showToast(payload.error);
            if (shouldReload) {
                void reloadMessages();
            }
        },
        [
            failUiRun,
            reloadMessages,
            notifyWorkspaceMutated,
            getUiRunning,
            getTranscriptFreezeCount,
            onStreamReset,
        ],
    );

    // ===== FR8-1：readOnly 子面板放宽守卫（对齐 mobile SubagentSessionScreen）=====
    //
    // readOnly 子会话的典型时序是「面板晚于 run 启动」：mount 时 RUN_STARTED 已是历史。
    // 主会话的 beginUiRun + DefaultAgentRunLifecycleService.shouldAccept 守卫在这个场景断裂（beginUiRun 先把
    // activeRunId 置 null，迟到 RUN_FINISHED 被守卫拒绝 → uiRunning 卡死）。
    // 这里另起一套回调：acceptRunEvent 放宽为非空 runId 即接受、不碰 activeRunId、
    // 只翻 uiRunning + 触发 reload。
    const readOnlyAcceptRunEvent = useCallback(
        (runId: string | undefined) => runId != null && runId !== '',
        [],
    );
    const readOnlyOnRunStarted = useCallback(
        (_payload: AgentRunStartedPayload) => {
            markExternalRunActive();
            void reloadMessages();
        },
        [markExternalRunActive, reloadMessages],
    );
    const readOnlyOnRunFinished = useCallback(
        (payload: AgentRunFinishedPayload) => {
            markExternalRunEnded();
            onStreamReset();
            if (payload.vfsMutated) {
                notifyWorkspaceMutated();
            }
            void reloadMessages();
        },
        [markExternalRunEnded, onStreamReset, reloadMessages, notifyWorkspaceMutated],
    );
    const readOnlyOnRunFailed = useCallback(
        (_payload: AgentRunFailedPayload) => {
            markExternalRunEnded();
            onStreamReset();
            if (vfsMutatedInRunRef.current) {
                notifyWorkspaceMutated();
            }
            vfsMutatedInRunRef.current = false;
            void reloadMessages();
        },
        [markExternalRunEnded, onStreamReset, reloadMessages, notifyWorkspaceMutated],
    );

    // readOnly mount probe：主动查 IPC 该 session 是否有 in-flight run，
    // 若有则 markExternalRunActive 初始化 uiRunning=true（不调 beginUiRun、不动 activeRunId）。
    //
    // FR8-1 风险4 IPC 往返竞态防护：useAgentStream 的 bus 订阅比本 effect 先 mount，
    // 极端时序下 run 可能在 IPC 往返期间结束——迟到 RUN_FINISHED 先到→markExternalRunEnded
    // 把 endedRef 置位→markExternalRunActive 退化为 no-op，uiRunning 不会错误翻回 true。
    // 再补一次复询：若第二次查询返回 false（run 确实已结束），markExternalRunEnded 兑底。
    // readOnly mount probe：主动查 IPC 该 session 是否有 in-flight run（含一次复询兑底）
    const probeExternalRun = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const res = await ipcAgentRunIsActive({ sessionId });
        if (isCancelled()) {
            return;
        }
        if (res.ok && res.data) {
            markExternalRunActive();
            void reloadMessages();
            // 竞态校正：IPC 往返期间 run 可能已结束，复询一次兑底。
            const recheck = await ipcAgentRunIsActive({ sessionId });
            if (isCancelled()) {
                return;
            }
            if (recheck.ok && !recheck.data) {
                markExternalRunEnded();
            }
        }
    }, [sessionId, markExternalRunActive, markExternalRunEnded, reloadMessages]);
    useEffect(() => {
        if (!readOnly || sessionId == null) {
            return;
        }
        let cancelled = false;
        void probeExternalRun(() => cancelled);
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- 仅 mount / sessionId 切换时 probe
    }, [sessionId, readOnly]);

    // ===== readOnly 子面板「生成中」状态兜底（避免事件丢失导致 uiRunning 永久残留） =====
    //
    // 逻辑抽到 useReadOnlyRunProbe，这里只注入依赖。跨进程查 main 的 in-flight 状态，
    // 比.mobile 的 registry 查询语义更强；但 IPC 可能短暂抖动，所以 hook 内部查到 false 后会复询一次防抖。
    useReadOnlyRunProbe({
        enabled: readOnly,
        sessionId,
        isRunActive: getUiRunning,
        onRunEnded: () => {
            markExternalRunEnded();
            onStreamReset();
            void reloadMessages();
        },
    });

    // Phase 3 Step 20：stream 单元在组件顶部已实例化（拿回 streamingText /
    // streamingTextRef / onStreamReset）。这里把定义完的生命周期回调 + 守卫
    // 同步写入 callbacksRef，让 useAgentStream 的事件订阅现读最新值。
    streamCallbacksRef.current = readOnly
        ? {
                acceptRunEvent: readOnlyAcceptRunEvent,
                getUiRunning,
                noteTextDelta: noteMetricsTextDelta,
                noteThinkingDelta: noteMetricsThinkingDelta,
                noteUsage: noteMetricsUsage,
                onRunStarted: readOnlyOnRunStarted,
                onStepCommitted,
                onRunFinished: readOnlyOnRunFinished,
                onRunFailed: readOnlyOnRunFailed,
            }
        : {
                acceptRunEvent,
                getUiRunning,
                noteTextDelta: noteMetricsTextDelta,
                noteThinkingDelta: noteMetricsThinkingDelta,
                noteUsage: noteMetricsUsage,
                onRunStarted,
                onStepCommitted,
                onRunFinished,
                onRunFailed,
            };

    const chatMessagesRef = useRef<HTMLDivElement>(null);
    useChatMessagesScrollFollow(chatMessagesRef, {
        streamingText: running ? streamingText : undefined,
        streamingThinking: running ? streamingThinking : undefined,
        streamTailGenerating: running,
        messagesLength: messages.length,
        running,
        sessionId,
    });

    const closeMessageMenu = useCallback(() => {
        setMessageMenu(null);
    }, []);

    useEffect(() => {
        const onDocClick = () => closeMessageMenu();
        document.addEventListener('click', onDocClick);
        return () => document.removeEventListener('click', onDocClick);
    }, [closeMessageMenu]);

    const openMessageMenu = useCallback(
        (message: ChatMessageDto, position: { x: number; y: number }) => {
            setMessageMenu({
                message,
                x: Math.max(8, Math.min(position.x, window.innerWidth - 180)),
                y: Math.max(8, Math.min(position.y, window.innerHeight - 200)),
            });
        },
        [],
    );

    const menuItems = useMemo(
        () => (messageMenu ? buildMessageActionItems(messageMenu.message) : []),
        [messageMenu],
    );

    const copyMessage = useCallback(async (message: ChatMessageDto) => {
        const text = editableTextFromMessage(message) ?? message.bodyText?.trim();
        if (!text) {
            showToast(coreT({key: "ui.chat.message_no_copyable_text"}));
            return;
        }
        try {
            await navigator.clipboard.writeText(text);
            showToast(coreT({key: "ui.common.copied"}));
        } catch {
            showToast(coreT({key: "ui.common.copy_failed"}));
        }
    }, []);

    const resolveRollbackContext = useCallback(
        (messageId: string): RollbackConfirmContext => {
            const target = messages.find(m => m.id === messageId);
            if (target == null) {
                return {
                    rollbackMode: 'rewind',
                    restoreText: null,
                    restoreAttachments: null,
                };
            }
            const chatMsg = chatMessageFromDto(target);
            return {
                rollbackMode: ChatParts.isUndoSendEligible(chatMsg)
                    ? 'undo_send'
                    : 'rewind',
                restoreText: editableTextFromMessage(target),
                restoreAttachments: target.attachments ?? null,
            };
        },
        [messages],
    );

    const rollbackToMessage = useCallback(
        async (messageId: string) => {
            if (running) {
                showToast(coreT({key: "ui.chat.agent_running_rollback_blocked"}));
                return;
            }
            setConfirmState({
                kind: 'rollback',
                messageId,
                ...resolveRollbackContext(messageId),
            });
        },
        [running, resolveRollbackContext],
    );

    const executeRollback = useCallback(
        async ( messageId: string, options?: ExecuteRollbackOptions ) => {
            const rollbackMode = options?.rollbackMode ?? 'rewind';
            const restoreText = options?.restoreText ?? null;
            const restoreAttachments = options?.restoreAttachments ?? null;
            const result = await ipcMessagesRollback({
                projectId,
                sessionId,
                messageId,
                // R20：mode 即锚点角色（wire 形 undo-send；renderer 内部 RollbackMode 用 undo_send 拼写），
                // main 经核心 rollbackWithDraft 按角色清空/恢复批注草稿，反投影补偿仍走 applyUndoAnnotateRestore。
                mode: rollbackMode === 'undo_send' ? 'undo-send' : 'rewind',
                ...(options?.skipVfsReconcile ? { skipVfsReconcile: true } : {}),
                ...(options?.revisionHeadBackfill
                    ? { revisionHeadBackfill: true }
                    : {}),
            });
            if (!result.ok) {
                if (result.error.code === 'SESSION_FS_ROLLBACK_REVISION_BACKFILL_REQUIRED') {
                    setConfirmState({
                        kind: 'rollback-backfill',
                        messageId,
                        missingLogicalPaths: result.error.missingLogicalPaths ?? [],
                        rollbackMode,
                        restoreText,
                        restoreAttachments,
                    });
                    return;
                }
                if (
                    result.error.code === 'SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED' ||
                    result.error.code === 'SESSION_FS_ROLLBACK_UNDO_SEND_EMPTY_TARGET'
                ) {
                    setConfirmState({
                        kind: 'rollback-degraded',
                        messageId,
                        errorMessage: result.error.message,
                        rollbackMode,
                        restoreText,
                        restoreAttachments,
                    });
                    return;
                }
                showToast(result.error.message);
                return;
            }
            onStreamReset();
            await reloadMessages();
            if (!options?.skipVfsReconcile) {
                notifyWorkspaceMutated();
            }
            // 通知 SessionDetailDrawer 这类订阅方刷新（与 session-compacted 同范式，按 sessionId 过滤）
            window.dispatchEvent( new CustomEvent('messages-rollback', { detail: { sessionId } }) );
            // D8：main 已推空 ops；renderer 仅正文 + annotate ∪（禁止用 prev 盖回旧 user_ops chip）
            setComposerText(prevText => {
                const next = resolveComposerDraftAfterRollbackSuccess( { text: prevText, attachments: [] }, rollbackMode, { text: restoreText, attachments: restoreAttachments } );
                // undo_send ↔ user 锚点：保留未发送草稿 + 反投影；rewind ↔ assistant 锚点：清空。
                const restored = applyUndoAnnotateRestore( sessionId, rollbackMode === 'undo_send' ? 'user' : 'assistant', rollbackMode === 'undo_send' ? restoreAttachments : null, [] );
                setComposerAttachments(restored);
                return next.text;
            });
            showToast(options?.skipVfsReconcile ? coreT({key: "ui.chat.rollback_truncated"}) : coreT({key: "ui.chat.rollback_success"}));
        },
        [projectId, sessionId, reloadMessages, notifyWorkspaceMutated, onStreamReset],
    );

    const handleMessageAction = useCallback(
        async (message: ChatMessageDto, action: string) => {
            if (action === 'edit') {
                const initial = editableTextFromMessage(message);
                if (initial == null) {
                    showToast(coreT({key: "ui.chat.message_no_editable_text"}));
                    return;
                }
                // 编辑走 MessageEditModal，不写 Composer；否则取消后输入框会残留消息正文。
                // T-TX2 的 Composer 回填仅适用于 undo_send。
                setMessageEdit({ messageId: message.id, initialText: initial });
                return;
            }
            if (action === 'copy') {
                await copyMessage(message);
                return;
            }
            if (action === 'set-floor') {
                if (running) {
                    showToast(coreT({key: "ui.chat.agent_running_set_floor_blocked"}));
                    return;
                }
                setConfirmState({ kind: 'set-floor', messageId: message.id });
                return;
            }
            if (action === 'fork') {
                if (running) {
                    showToast(coreT({key: "ui.chat.agent_running_fork_blocked"}));
                    return;
                }
                const result = await ipcMessagesFork({
                    sessionId,
                    messageId: message.id,
                });
                if (!result.ok) {
                    showToast(result.error.message);
                    return;
                }
                onStreamReset();
                await openSession(result.data, projectName ?? '—');
                return;
            }
            if (action === 'rollback') {
                await rollbackToMessage(message.id);
            }
        },
        [
            running,
            sessionId,
            copyMessage,
            rollbackToMessage,
            openSession,
            projectName,
            onStreamReset,
        ],
    );

    const saveMessageEdit = useCallback(
        async (messageId: string, text: string) => {
            const result = await ipcMessagesEdit({ messageId, text });
            if (!result.ok) {
                showToast(result.error.message);
                return;
            }
            await reloadMessages();
        },
        [reloadMessages],
    );

    const handleConfirm = useCallback(async () => {
        const state = confirmState;
        setConfirmState(null);
        if (!state) return;
        if (state.kind === 'rollback') {
            await executeRollback(state.messageId, {
                rollbackMode: state.rollbackMode,
                restoreText: state.restoreText,
                restoreAttachments: state.restoreAttachments,
            });
        } else if (state.kind === 'rollback-backfill') {
            await executeRollback(state.messageId, {
                revisionHeadBackfill: true,
                rollbackMode: state.rollbackMode,
                restoreText: state.restoreText,
                restoreAttachments: state.restoreAttachments,
            });
        } else if (state.kind === 'rollback-degraded') {
            await executeRollback(state.messageId, {
                skipVfsReconcile: true,
                rollbackMode: state.rollbackMode,
                restoreText: state.restoreText,
                restoreAttachments: state.restoreAttachments,
            });
        } else if (state.kind === 'set-floor') {
            const result = await ipcMessagesSetFloor({
                projectId,
                sessionId,
                messageId: state.messageId,
            });
            if (!result.ok) {
                showToast(result.error.message);
                return;
            }
            const changed = result.data.hiddenCount + result.data.shownCount > 0;
            await reloadMessages();
            notifyWorkspaceMutated();
            showToast(changed ? coreT({key: "ui.chat.set_floor_done"}) : coreT({key: "ui.chat.context_up_to_date"}));
            // 置位改变了上下文范围，token 计数随之变化。派发 context-changed 让
            // SessionDetailDrawer 这类订阅方按 sessionId 过滤后刷新自己的统计（回滚仍走 messages-rollback，不复用同一事件以免语义混淆）。
            window.dispatchEvent( new CustomEvent('context-changed', { detail: { sessionId } }) );
        }
    }, [
        confirmState,
        projectId,
        sessionId,
        executeRollback,
        reloadMessages,
        notifyWorkspaceMutated,
    ]);

    // 回滚确认文案 descriptor：构造收进核心 ChatPartsService，经 rollbackConfirm
    // 端点按 confirmState 异步取（端点失败按空文案渲染，原同步构造无失败通道）。
    const [rollbackConfirmText, setRollbackConfirmText] = useState('');
    useEffect(() => {
        if (!confirmState || confirmState.kind === 'set-floor') {
            setRollbackConfirmText('');
            return;
        }
        let cancelled = false;
        let req: { mode: typeof confirmState.rollbackMode; kind: 'degraded' | 'backfill' | 'primary'; missingPaths?: readonly string[] };
        if (confirmState.kind === 'rollback-degraded') {
            req = { mode: confirmState.rollbackMode, kind: 'degraded' as const };
        } else if (confirmState.kind === 'rollback-backfill') {
            req = { mode: confirmState.rollbackMode, kind: 'backfill' as const, missingPaths: confirmState.missingLogicalPaths };
        } else {
            req = { mode: confirmState.rollbackMode, kind: 'primary' as const };
        }
        void ipcMessagesRollbackConfirm(req).then((r) => {
            if (!cancelled) {
                setRollbackConfirmText(r.ok ? chatTranslator(r.data) : '');
            }
        });
        return () => {
            cancelled = true;
        };
    }, [confirmState]);

    const confirmMessage = (() => {
        if (!confirmState) return '';
        if (confirmState.kind === 'set-floor') {
            return coreT({key: "ui.chat.set_floor_confirm_msg"});
        }
        if (confirmState.kind === 'rollback-degraded') {
            return `${confirmState.errorMessage}\n\n${rollbackConfirmText}`;
        }
        return rollbackConfirmText;
    })();

    let confirmTitle: string;
    switch (confirmState?.kind) {
        case 'set-floor':
            confirmTitle = coreT({key: "ui.chat.set_floor_confirm_title"});
            break;
        case 'rollback-degraded':
            confirmTitle = coreT({key: "ui.chat.workspace_restore_fail_title"});
            break;
        case 'rollback-backfill':
            confirmTitle = coreT({key: "ui.chat.snapshot_missing"});
            break;
        default:
            confirmTitle = coreT({key: "ui.common.confirm_op"});
            break;
    }

    let confirmLabel: string;
    switch (confirmState?.kind) {
        case 'set-floor':
            confirmLabel = coreT({key: "ui.transcript.menu.set_floor"});
            break;
        case 'rollback-degraded':
            confirmLabel = coreT({key: "ui.chat.rollback_degraded_title"});
            break;
        case 'rollback-backfill':
            confirmLabel = coreT({key: "ui.chat.rollback_continue"});
            break;
        default:
            confirmLabel = coreT({key: "ui.common.confirm"});
            break;
    }

    return (
        <>
            <div className="conversation-tabs" role="tablist" aria-label={coreT({key: "ui.chat.tab_conversation"})}>
                <button
                    type="button"
                    className={`conversation-tab${tab === 'chat' ? ' is-active' : ''}`}
                    data-conversation-tab="chat"
                    role="tab"
                    aria-selected={tab === 'chat'}
                    onClick={() => setTab('chat')}
                >
                    {coreT({key: "ui.chat.tab_chat"})}
                </button>
                <button
                    type="button"
                    className={`conversation-tab${
            tab === 'realPrompt' ? ' is-active' : ''
          }`}
                    data-conversation-tab="realPrompt"
                    role="tab"
                    aria-selected={tab === 'realPrompt'}
                    onClick={() => setTab('realPrompt')}
                >
                    {coreT({key: "ui.chat.tab_prompt"})}
                </button>
            </div>
            <div
                className={`conversation-panel${tab === 'chat' ? ' is-visible' : ''}`}
                data-conversation-panel="chat"
                hidden={tab !== 'chat'}
            >
                {streamMetrics != null ? (
                    <AgentStreamMetricsBar
                        metrics={streamMetrics}
                        buttonRef={metricsBarButtonRef}
                        onClick={openMetricsDetail}
                    />
                ) : null}
                {metricsDetailOpen && metricsBarButtonRef.current != null ? (
                    <MetricsDetailPopover
                        anchorEl={metricsBarButtonRef.current}
                        sessionId={sessionId}
                        contextUsageLabel={metricsContextUsageLabel}
                        onClose={() => setMetricsDetailOpen(false)}
                    />
                ) : null}
                <div ref={chatMessagesRef} className="chat-messages" id="chat-messages">
                    <MessageList
                        messages={messages}
                        projectId={projectId}
                        uiRunning={running}
                        streamingText={running ? streamingText : undefined}
                        streamingThinking={running ? streamingThinking : undefined}
                        streamTailGenerating={running}
                        agentRunning={agentActive}
                        chatRichText={chatRichText}
                        onOpenMessageMenu={readOnly ? undefined : openMessageMenu}
                        onOpenToolFile={openChatWorkspacePreview}
                        onLinkClick={openChatLink}
                        onOpenSubagentSession={onOpenSubagentSession}
                    />
                </div>
                <div
                    id="message-actions-menu"
                    className={`message-actions-menu${messageMenu ? '' : ' hidden'}`}
                    role="menu"
                    aria-label={coreT({key: "ui.transcript.message_actions"})}
                    hidden={!messageMenu}
                    style={
                        messageMenu
                            ? { left: messageMenu.x, top: messageMenu.y }
                            : undefined
                    }
                    onClick={e => e.stopPropagation()}
                >
                    {menuItems.map(item => (
                        <button
                            key={item.action}
                            type="button"
                            data-message-action={item.action}
                            className={item.danger ? 'is-danger' : undefined}
                            onClick={() => {
                                const target = messageMenu?.message;
                                closeMessageMenu();
                                if (target) {
                                    void handleMessageAction(target, item.action);
                                }
                            }}
                        >
                            {item.label}
                        </button>
                    ))}
                </div>
                <MessageEditModal
                    open={messageEdit != null}
                    title={coreT({key: "ui.chat.edit_message_title"})}
                    initialValue={messageEdit?.initialText ?? ''}
                    onClose={() => setMessageEdit(null)}
                    onConfirm={async value => {
                        const edit = messageEdit;
                        setMessageEdit(null);
                        if (edit) {
                            await saveMessageEdit(edit.messageId, value);
                        }
                    }}
                />
                {readOnly ? null : (
                    <ChatComposer
                        projectId={projectId}
                        sessionId={sessionId}
                        value={composerText}
                        onChange={setComposerText}
                        attachments={composerAttachments}
                        onAttachmentsChange={setComposerAttachments}
                        running={running}
                        canResumeWithoutInput={composerSendState.canResumeWithoutInput}
                        lastMessageIsPlainUserText={
                            composerSendState.lastMessageIsPlainUserText
                        }
                        error={composerError}
                        onErrorChange={setComposerError}
                        beginUiRun={beginUiRun}
                        abortUiRun={abortUiRun}
                        onStreamReset={onStreamReset}
                        onMessagesChanged={reloadMessages}
                        onOpenSessionActions={onOpenSessionActions}
                    />
                )}
            </div>
            <div
                className={`conversation-panel${
          tab === 'realPrompt' ? ' is-visible' : ''
        }`}
                data-conversation-panel="realPrompt"
                hidden={tab !== 'realPrompt'}
            >
                <RealPromptPanel
                    projectId={projectId}
                    sessionId={sessionId}
                    visible={tab === 'realPrompt'}
                />
            </div>
            <ConfirmModal
                open={confirmState != null}
                title={confirmTitle}
                message={confirmMessage}
                confirmLabel={confirmLabel}
                danger={
                    confirmState?.kind === 'rollback' ||
                    confirmState?.kind === 'rollback-backfill' ||
                    confirmState?.kind === 'rollback-degraded'
                }
                onConfirm={() => void handleConfirm()}
                onCancel={() => setConfirmState(null)}
            />
        </>
    );
}

/** 手动压缩：成功后派发 session-compacted 事件，让 ConversationPanel 重新拉取消息列表。 */
// nm-style: keep-local — session-detail-drawer.test 以源码正则锁名（runCompaction…new CustomEvent('context-changed',）与 compaction-handler.test 的注释链都指名本函数；内联/改名会破坏测试锁名。
export async function runCompaction( projectId: string, sessionId: string ): Promise<void> {
    const result = await ipcCompactionManual({ projectId, sessionId });
    if (!result.ok) {
        showToast(result.error.message);
        return;
    }
    if (!result.data.ok) {
        showToast(coreT({key: "ui.chat.compact_partial_failed"}));
        return;
    }
    showToast(coreT({key: "ui.chat.compact_done"}));
    // 压缩成功后 DB 里旧消息的 hidden 已置 true，但前端内存里的消息列表不会自动刷新。
    // session-compacted：让 ConversationPanel 重新拉取消息列表，使隐藏样式即时生效。
    window.dispatchEvent( new CustomEvent('session-compacted', { detail: { sessionId } }) );
    // context-changed：上下文范围变了，token 计数也要刷新。SessionDetailDrawer
    // 订阅它来 reload 自己的统计（与置位共用同一事件，便于统一维护）。
    window.dispatchEvent( new CustomEvent('context-changed', { detail: { sessionId } }) );
}
