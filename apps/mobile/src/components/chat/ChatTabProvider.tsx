/**
 * Chat tab 组合层 Context：收敛对话子树状态与低频回调。
 *
 * Step 6 起屏幕退化为单元投影的订阅者：本 Provider 不再装配任何运行态
 * （流式缓冲/中止状态机/生命周期/重进注入/探针均由 SessionStreamUnitManager
 * 的 per-session 单元承担），只负责——
 * - 订阅 manager 投影（subscribe + sync 模式）并把当前会话的
 *   SessionStreamUnitView 放进 ctx（运行态的唯一出口，消费方自行派生）；
 * - 会话/引擎/子页变化时把 webview 句柄 attach/detach 进 manager（流式
 *   推送与控制消息广播的接线面）；
 * - 消息面（Step 7 收口）：单一来源 manager——有单元走投影、无单元走
 *   manager 的 idle 消息路径，Provider 不再持有消息 state；
 * - 非运行态（draftRestoreToken / DeviceEventEmitter 监听）继续由
 *   useChatTabMessages 承担（数据管线已退役）。
 *
 * Step 8：legacy-rn 转录引擎开关随本迭代退役（Q1，2026-10-01 拍板）——
 * 本文件原有的 7 处 `useWebviewTranscript` 门控（引擎派生、滚动缓存分流、
 * webview 句柄 attach 的前置条件等）全部消失，转录面只剩统一宿主一条路径。
 * 引擎 KKV 键仍被读一次（值丢弃），口径见 `storage/chat-transcript-engine.ts`。
 */
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
    type ReactNode,
} from 'react';
import {useFocusEffect, useNavigation} from '@react-navigation/native';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import { type StoredNovelMasterChatMessage } from '@novel-master/core/model/message';
import type {VfsService} from '@/api/vfs/vfs.service';
/**
 * 主会话 webview 句柄类型（chat-webview-unify Step 7 起为**统一宿主**的句柄：
 * 转录七方法一字未改，外加一个 M7 命令式 `setComposerText`）。
 *
 * 这里必须用扩展后的类型而不能继续用 `ChatTranscriptWebViewHandle`：面板侧要把同一个
 * ref 同时交给「单元流式 attach」（只要七方法）与「composer controller 的命令式写入
 * 通道」（要 `setComposerText`）。扩展类型是七方法的子类型，attach 那侧零改动。
 * `import type` 会被擦除，不会把宿主组件拖进 Provider 的运行时依赖。
 */
import type { ChatTranscriptWebViewHandle } from "@/components/chat/ChatConversationWebView";
import type {VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import type {ChatTranscriptScrollSnapshot} from '@/lib/model/chat/ChatTranscriptBridge';
import type {TranscriptStreamingMessage} from '@/lib/model/chat/ChatTranscriptBridge';
import {EMPTY_STREAM_ROW_IDS, TranscriptStreamProjection} from '@/lib/logic/chat/transcript-stream-projection';
import type { ChatAgentMeta } from '@/lib/model/chat/chat-agent-meta';
import type {SessionStreamUnitManager, SessionStreamUnitView} from '@/lib/service/chat';
import {SessionStreamWebviewAdapter} from '@/lib/logic/chat/session-stream-webview-adapter';
import {ComposerSendState} from '@/lib/logic/chat/composer-send-state';
import {useToast, type ToastOptions} from '@/ui/toast/toast-context';
import {useMobileScope} from '@/lib/hooks/common/useMobileScope';
import {useDismissOverlaysOnBlur} from '@/lib/hooks/common/useDismissOverlaysOnBlur';
import {useNovelMaster} from '@/components/app/novel-master-context';
import type {RootStackParamList} from '@/lib/hooks/common/types';
import {Container} from '@/lib/container';
import {useChatTabMessages} from '@/lib/hooks/chat/useChatTabMessages';
import {
    useChatTabScope,
    type ChatSubview,
    type ConversationPanel,
} from '@/lib/hooks/chat/useChatTabScope';
import {useChatTabScrollCache} from '@/lib/hooks/chat/useChatTabScrollCache';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** 主会话 webview 句柄在单元注册表里的稳定标识（attach/detach 对账用）。 */
const CHAT_TAB_HANDLE_ID = 'chat-tab-transcript';

type ChatTabContextValue = {
    readonly tokens?: never;
    readonly projectId: string | undefined;
    readonly sessionId: string | undefined;
    readonly conversationPanel: ConversationPanel;
    readonly setConversationPanel: (panel: ConversationPanel) => void;
    readonly chatSubview: ChatSubview;
    readonly setChatSubview: (subview: ChatSubview) => void;
    /** 未加载窗口为 undefined（锁定/占位渲染）；agentId:null 仅在核心返回后出现。 */
    readonly agentMeta: ChatAgentMeta | undefined;
    /**
   * 当前会话的单元投影（运行态唯一事实源）：水合未完成或无单元为 null。
   * 消费方自行派生（运行中 = status 为 starting|running；流式 partial =
   * partialText/partialThinking；任务卡 pending 映射 = pendingChildrenByTitle）。
   */
    readonly unitView: SessionStreamUnitView | null;
    /**
   * 流式行投影（spec C12）：最后一条是当前 streaming 行，前几条可能是
   * finished-未接管行。`buildStreamingRows` 自带输入引用缓存，unitView 的
   * metric tick 不换引用（宿主 memo 不被每 64ms 打穿）。
   */
    readonly streamingRows: readonly TranscriptStreamingMessage[];
    /** DB message id → streamId 接管映射（宿主把 DB 行改写成流式行身份）。 */
    readonly streamRowIds: ReadonlyMap<string, string>;
    /** 全局任意会话运行中（refcount 视图）。 */
    readonly agentActive: boolean;
    readonly chatMessages: readonly StoredNovelMasterChatMessage[];
    readonly hasMoreMessages: boolean;
    readonly loadingMoreMessages: boolean;
    readonly onMessagesChanged: (options?: {immediate?: boolean}) => void;
    readonly canResumeWithoutInput: boolean;
    readonly lastMessageIsPlainUserText: boolean;
    readonly draftRestoreToken: number;
    /** 单树 VFS（统一路径模型）：会话/项目两域共用同一实例。 */
    readonly vfs: VfsService | null;
    readonly vfsRefreshKey: number;
    readonly hasWorkspaceModel: boolean;
    readonly bumpWorktreeUiToken: () => void;
    readonly chatScrollKey: string | null;
    /** v2 滚动快照（唯一读源；Step 8 起无 legacy v1 回落）。 */
    readonly restoredTranscriptScroll: ChatTranscriptScrollSnapshot | undefined;
    readonly defaultChatScrollToBottom: boolean;
    readonly onChatScrollSnapshot: (snap: ChatTranscriptScrollSnapshot) => void;
    readonly sessionDrawerOpen: boolean;
    readonly setSessionDrawerOpen: (open: boolean) => void;
    readonly modelPickerOpen: boolean;
    readonly setModelPickerOpen: (open: boolean) => void;
    readonly agentPickerOpen: boolean;
    readonly setAgentPickerOpen: (open: boolean) => void;
    readonly messageEditPrompt:
        | {messageId: string; initialText: string}
        | undefined;
    readonly setMessageEditPrompt: (
        prompt: {messageId: string; initialText: string} | undefined,
    ) => void;
    readonly chatRichTextEnabled: boolean;
    /**
   * pending task 工具的子会话映射（title → childSessionId）。
   * Step 6 起从当前会话的单元投影读取（pendingChildrenByTitle）——
   * 执行中的 task 卡片可点击进入子会话。
   */
    readonly pendingSubagentSessions: ReadonlyMap<string, string>;
    readonly richRenderEpoch: number;
    readonly webMenuCloseSignal: number;
    readonly webMenuOpen: boolean;
    readonly setWebMenuOpen: (open: boolean) => void;
    /** mermaid 全屏查看器开着（WebView 上浮；Android 返回键据此先关全屏）。 */
    readonly mermaidViewerOpen: boolean;
    readonly setMermaidViewerOpen: (open: boolean) => void;
    /** 递增时由 ChatTranscriptWebView 下发 closeMermaidViewer（照 webMenuCloseSignal 先例）。 */
    readonly mermaidViewerCloseSignal: number;
    /** WebView onReady 接线：bump ready 世代，驱动句柄 attach 进 manager。 */
    readonly onTranscriptWebviewReady: () => void;
    /**
   * WebView ready 世代（每次 onReady 递增，0 = 尚未 ready）：句柄 attach 的
   * 驱动。中断 partial 已改由单元 `streamRows` 投影随普通快照下发，不再有
   * 「ready 前到达的合成行提交」补交链。
   */
    readonly transcriptReadyEpoch: number;
    readonly onLoadOlderMessages: () => void;
    readonly onOpenFileEditor: (
        path: string,
        kind: 'project' | 'session',
    ) => void;
    readonly onNeedModel: () => void;
    readonly onRefreshChatMeta: () => void;
    readonly transcriptWebRef: React.RefObject<ChatTranscriptWebViewHandle | null>;
    readonly workspaceVfsRef: React.RefObject<VfsFileManagerHandle | null>;
    readonly scope: ReturnType<typeof useChatTabScope>;
    readonly messages: ReturnType<typeof useChatTabMessages>;
    readonly navigation: Nav;
    readonly showToast: (message: string, options?: ToastOptions) => void;
    readonly setCurrentSession: (sessionId: string) => Promise<void>;
    readonly closeMessageMenu: () => void;
    /** 返回键关闭 mermaid 全屏查看器：复位拦截态并递增下发信号。 */
    readonly closeMermaidViewer: () => void;
};

const ChatTabCtx = createContext<ChatTabContextValue | null>(null);

export function useChatTabContext(): ChatTabContextValue {
    const ctx = useContext(ChatTabCtx);
    if (ctx == null) {
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useChatTabContext 须在 ChatTabProvider 内使用');
    }
    return ctx;
}

/** 消息面变更后的回源刷新：强制拉会话尾部（DB 失败不阻塞），再刷 token 标签。 */
async function reloadSessionTailAndTokenLabel(manager: SessionStreamUnitManager, sessionId: string | undefined, projectId: string | undefined, refreshChatTokenLabel: () => Promise<void>): Promise<void> {
    if (sessionId != null) {
        try {
            await manager.loadSessionTailMessages(sessionId, {force: true, projectId});
        } catch {
            // DB 失败不阻塞 token 标签刷新
        }
    }
    void refreshChatTokenLabel().catch(() => undefined);
}

export function ChatTabProvider({children}: {children: ReactNode}) {
    const {showToast} = useToast();
    const {
        projectId,
        sessionId,
        setCurrentProject,
        setCurrentSession,
        refreshScope,
    } = useMobileScope();
    const navigation = useNavigation<Nav>();
    const {appUi, richRenderEpoch} = useNovelMaster();

    const scope = useChatTabScope({
        appUi,
        projectId,
        sessionId,
        setCurrentProject,
        setCurrentSession,
        refreshScope,
        showToast,
        navigation,
    });

    const messages = useChatTabMessages({
        sessionId,
        onTranscriptChanged: scope.refreshChatTokenLabel,
    });

    const {refreshChatMeta} = scope;
    useEffect(() => {
        if (scope.chatSubview === 'conversation' && sessionId != null) {
            refreshChatMeta().catch(() => undefined);
        }
    }, [scope.chatSubview, sessionId, refreshChatMeta]);

    const manager = Container.get('chatMessages').streamUnits();

    const [modelPickerOpen, setModelPickerOpen] = useState(false);
    const [agentPickerOpen, setAgentPickerOpen] = useState(false);
    const transcriptWebRef = useRef<ChatTranscriptWebViewHandle>(null);
    const workspaceVfsRef = useRef<VfsFileManagerHandle>(null);
    const [chatRichTextEnabled, setChatRichTextEnabled] = useState(false);
    const [webMenuOpen, setWebMenuOpen] = useState(false);
    const [webMenuCloseSignal, setWebMenuCloseSignal] = useState(0);
    const [mermaidViewerOpen, setMermaidViewerOpen] = useState(false);
    const [mermaidViewerCloseSignal, setMermaidViewerCloseSignal] = useState(0);
    const [messageEditPrompt, setMessageEditPrompt] = useState<
        {messageId: string; initialText: string} | undefined
    >();

    const scroll = useChatTabScrollCache({projectId, sessionId});

    // ===== 单元投影 + 消息面订阅（subscribe + useEffect + sync 模式） =====
    // 当前会话的运行态唯一事实源：水合未完成 / 无单元为 null。事件同步总线
    // 保证 manager 订阅先于 UI 建立——UI 侧同名事件回调执行时投影已更新。
    // 消息面（Step 7 收口）单一来源 manager：readMessagesSnapshot 有单元走
    // 投影、无单元走 idle 视图，Provider 不再持有第二套消息 state。
    const [unitView, setUnitView] = useState<SessionStreamUnitView | null>(() =>
        sessionId != null ? manager.snapshot(sessionId) : null,
    );
    const [messagesView, setMessagesView] = useState<
        ReturnType<typeof manager.readMessagesSnapshot>
    >(() => (sessionId != null ? manager.readMessagesSnapshot(sessionId) : null));
    const [lastRunFailed, setLastRunFailed] = useState(false);
    const lastRunFailedSessionRef = useRef<string | undefined>(sessionId);
    useEffect(() => {
        if (lastRunFailedSessionRef.current !== sessionId) {
            lastRunFailedSessionRef.current = sessionId;
            setLastRunFailed(false);
            return;
        }
        if (unitView?.status === 'failed') {
            setLastRunFailed(true);
        } else if (
            unitView?.status === 'starting' ||
            unitView?.status === 'running' ||
            unitView?.status === 'finished' ||
            unitView?.status === 'interrupted'
        ) {
            setLastRunFailed(false);
        }
    }, [sessionId, unitView]);
    useEffect(() => {
        const sync = () => {
            if (sessionId == null) {
                setUnitView(null);
                setMessagesView(null);
                return;
            }
            setUnitView(manager.snapshot(sessionId));
            setMessagesView(manager.readMessagesSnapshot(sessionId));
        };
        sync();
        return manager.subscribe(sync);
    }, [manager, sessionId]);

    const hasUnit = unitView != null;

    // 流式投影（spec C12）：有单元走单元投影；单元出表后映射交接在 idle 视图。
    // 单元刚建立时 streamRowIds 是空 Map（不是 null），`??` 会把它当成有效来源
    // 遮住 idle 里上一轮交接的映射——所以按**非空优先**取（P1-3），避免已接管
    // 行回退 DB id 触发 remount。
    // 引用稳定性由 `buildStreamingRows` 自己的输入缓存保证（spec P1-5），不再套 useMemo。
    const streamingRows = TranscriptStreamProjection.buildStreamingRows(unitView);
    const unitRowIds = unitView?.streamRowIds;
    const viewRowIds = messagesView?.streamRowIds;
    const hasUnitRowIds = unitRowIds != null && unitRowIds.size > 0;
    const fallbackRowIds = viewRowIds ?? EMPTY_STREAM_ROW_IDS;
    const streamRowIds = hasUnitRowIds ? unitRowIds : fallbackRowIds;

    // 消息面 tail 水合：会话切换或单元出现时取 tail（非 force——缓存命中即
    // 采纳的会话切换语义；运行中单元的后续刷新由 step/settle 边界自驱）。
    // 无单元（非运行态会话）同样走 manager 的 idle 路径（Step 7 收口后双源
    // 合一，hook 数据管线已退役）。
    const chatSubview = scope.chatSubview;
    useEffect(() => {
        if (sessionId == null || chatSubview !== 'conversation') {
            return;
        }
        const tail = manager.loadSessionTailMessages(sessionId, {projectId});
        void tail.catch(() => undefined);
    }, [manager, sessionId, projectId, chatSubview, hasUnit]);

    // ===== webview 句柄 attach/detach =====
    // webview ready 世代：每次 onReady 递增（重挂/切会话后 webview 是空基线，
    // 句柄必须在 ready 之后挂进单元——注入与流式推送才有落点）。epoch 为 0
    // 表示当前挂载的 webview 尚未 ready，不 attach。
    const [transcriptReadyEpoch, setTranscriptReadyEpoch] = useState(0);
    const onTranscriptWebviewReady = useCallback(() => {
        setTranscriptReadyEpoch(epoch => epoch + 1);
    }, []);

    useEffect(() => {
        if (
            sessionId == null ||
            scope.chatSubview !== 'conversation' ||
            transcriptReadyEpoch === 0
        ) {
            return;
        }
        const web = transcriptWebRef.current;
        if (web == null) {
            return;
        }
        const sid = sessionId;
        // 单元流式载荷/控制消息 → webview handle 的适配层（哑引擎契约不动，
        // 映射细节见 lib/logic/chat/session-stream-webview-adapter）。
        const handle = SessionStreamWebviewAdapter.create(CHAT_TAB_HANDLE_ID, web);
        manager.attachWebview(sid, handle);
        return () => {
            manager.detachWebview(sid, handle.handleId);
        };
    }, [manager, sessionId, scope.chatSubview, transcriptReadyEpoch, hasUnit]);

    // ===== 消息面（单一来源 manager，Step 7 收口） =====
    // readMessagesSnapshot：有单元（含宽限中的 settled / 水合的 interrupted）
    // 走投影，无单元（非运行态会话）走 idle 视图；单元销毁时 manager 已把
    // 投影消息面交接进 idle，屏幕侧无迁移沿要补偿。
    const chatMessages = useMemo(
        () => messagesView?.messages ?? EMPTY_CHAT_MESSAGES,
        [messagesView],
    );
    const hasMoreMessages = messagesView?.hasMoreMessages ?? false;
    const loadingMoreMessages = messagesView?.loadingMoreMessages ?? false;

    // 发送态推导基于显示源：用户消息 append 后 force 回源刷新（有单元走
    // 投影、无单元走 idle），推导随消息面即时更新。
    const composerSendState = useMemo(() => {
        const lastVisibleMessage = ComposerSendState.findLastVisibleMessage(chatMessages);
        const derived = ComposerSendState.derive(lastVisibleMessage, Container.get('chat').isPlainUserText, lastRunFailed);
        // 中断现场解锁输入：被杀 run 的尾部 user 消息是「没回完」的历史现场，
        // 不是「等待回复中」。partial 非空的中断由流式行投影呈现（单元
        // `streamRows` → 宿主快照）；partial 为空的（首字前被杀）没有任何可呈现
        // 内容，锁死将无出口；再发消息会替换吸收中断单元，是合法操作。
        if (unitView?.status === 'interrupted') {
            return {...derived, lastMessageIsPlainUserText: false};
        }
        return derived;
    }, [chatMessages, unitView?.status, lastRunFailed]);

    const onLoadOlderMessages = useCallback(() => {
        if (sessionId != null) {
            const older = manager.loadOlderSessionMessages(sessionId, projectId);
            void older.catch(() => undefined);
        }
    }, [manager, sessionId, projectId]);

    // composer 的 onUserMessageAppended / onSettled 回调驱动：force 回源刷新
    // 消息面（用户消息行进基线；低频调用不合并）+ 刷新 token 讇签。
    const refreshChatTokenLabel = scope.refreshChatTokenLabel;
    const handleMessagesChanged = useCallback(
        (options?: {immediate?: boolean}) => {
            void reloadSessionTailAndTokenLabel(manager, sessionId, projectId, refreshChatTokenLabel);
        },
        [manager, sessionId, projectId, refreshChatTokenLabel],
    );

    const [agentActive, setAgentActive] = useState(() => Container.get('agentActivity').isActive());
    useEffect(() => Container.get('agentActivity').subscribe(setAgentActive), []);

    const {setProjectDrawerOpen, setSessionDrawerOpen, sessionActions} = scope;

    const closeMessageMenu = useCallback(() => {
        setWebMenuOpen(false);
        setWebMenuCloseSignal(signal => signal + 1);
    }, []);

    const closeMermaidViewer = useCallback(() => {
        setMermaidViewerOpen(false);
        setMermaidViewerCloseSignal(signal => signal + 1);
    }, []);

    const dismissAllOverlays = useCallback(() => {
        setProjectDrawerOpen(false);
        setSessionDrawerOpen(false);
        setModelPickerOpen(false);
        setAgentPickerOpen(false);
        closeMessageMenu();
        closeMermaidViewer();
        setMessageEditPrompt(undefined);
        sessionActions.cancelRename();
        sessionActions.setMenuSessionId(undefined);
    }, [closeMessageMenu, closeMermaidViewer, setProjectDrawerOpen, setSessionDrawerOpen, sessionActions]);

    useDismissOverlaysOnBlur(dismissAllOverlays);

    const refreshChatRichTextPref = useCallback(async () => {
        // 富文本偏好走 chatConfig 服务（同键同默认， Repositories 盲口随片5 清零）。
        setChatRichTextEnabled(await Container.get('chatConfig').richText.read());
    }, []);

    /**
   * 引擎键的读取入口（Step 8 后**只读不判**）：值恒为 `webview`，legacy-rn
   * 转录引擎已随本迭代退役，键保留读取只是为了让这个历史 KKV 键有个显式
   * 消费点（口径见 `storage/chat-transcript-engine.ts` 文件头）。
   */
    const refreshChatTranscriptEngine = useCallback(async () => {
        await Container.get('chatTranscriptEngine').read();
    }, []);

    const refreshOnFocus = useCallback(() => {
        refreshChatRichTextPref().catch(() => undefined);
        refreshChatTranscriptEngine().catch(() => undefined);
        refreshChatMeta().catch(() => undefined);
    }, [refreshChatRichTextPref, refreshChatTranscriptEngine, refreshChatMeta]);

    useFocusEffect(refreshOnFocus);

    const value = useMemo(
        (): ChatTabContextValue => ({
            projectId,
            sessionId,
            conversationPanel: scope.conversationPanel,
            setConversationPanel: scope.setConversationPanel,
            chatSubview: scope.chatSubview,
            setChatSubview: scope.setChatSubview,
            agentMeta: scope.agentMeta,
            unitView,
            streamingRows,
            streamRowIds,
            agentActive,
            chatMessages,
            hasMoreMessages,
            loadingMoreMessages,
            onMessagesChanged: handleMessagesChanged,
            canResumeWithoutInput: composerSendState.canResumeWithoutInput,
            lastMessageIsPlainUserText: composerSendState.lastMessageIsPlainUserText,
            draftRestoreToken: messages.draftRestoreToken,
            vfs: scope.vfs,
            vfsRefreshKey: scope.vfsRefreshKey,
            hasWorkspaceModel: scope.hasWorkspaceModel,
            bumpWorktreeUiToken: scope.bumpWorktreeUiToken,
            chatScrollKey: scroll.chatScrollKey,
            restoredTranscriptScroll: scroll.restoredTranscriptScroll,
            defaultChatScrollToBottom: scroll.defaultChatScrollToBottom,
            onChatScrollSnapshot: scroll.handleChatScrollSnapshot,
            sessionDrawerOpen: scope.sessionDrawerOpen,
            setSessionDrawerOpen: scope.setSessionDrawerOpen,
            modelPickerOpen,
            setModelPickerOpen,
            agentPickerOpen,
            setAgentPickerOpen,
            messageEditPrompt,
            setMessageEditPrompt,
            chatRichTextEnabled,
            pendingSubagentSessions:
                unitView?.pendingChildrenByTitle ?? EMPTY_PENDING_SUBAGENT_SESSIONS,
            richRenderEpoch,
            webMenuCloseSignal,
            webMenuOpen,
            setWebMenuOpen,
            mermaidViewerOpen,
            setMermaidViewerOpen,
            mermaidViewerCloseSignal,
            onTranscriptWebviewReady,
            transcriptReadyEpoch,
            onLoadOlderMessages,
            onOpenFileEditor: scope.openFileEditor,
            onNeedModel: () => setModelPickerOpen(true),
            onRefreshChatMeta: () => scope.refreshChatMeta().catch(() => undefined),
            transcriptWebRef,
            workspaceVfsRef,
            scope,
            messages,
            navigation,
            showToast,
            setCurrentSession,
            closeMessageMenu,
            closeMermaidViewer,
        }),
        [
            projectId,
            sessionId,
            scope,
            unitView,
            streamingRows,
            streamRowIds,
            agentActive,
            chatMessages,
            hasMoreMessages,
            loadingMoreMessages,
            handleMessagesChanged,
            composerSendState,
            messages,
            scroll,
            modelPickerOpen,
            agentPickerOpen,
            messageEditPrompt,
            chatRichTextEnabled,
            richRenderEpoch,
            webMenuCloseSignal,
            webMenuOpen,
            mermaidViewerOpen,
            mermaidViewerCloseSignal,
            onTranscriptWebviewReady,
            transcriptReadyEpoch,
            onLoadOlderMessages,
            navigation,
            showToast,
            setCurrentSession,
            closeMessageMenu,
            closeMermaidViewer,
        ],
    );

    return <ChatTabCtx.Provider value={value}>{children}</ChatTabCtx.Provider>;
}

const EMPTY_PENDING_SUBAGENT_SESSIONS: ReadonlyMap<string, string> = new Map();

const EMPTY_CHAT_MESSAGES: readonly StoredNovelMasterChatMessage[] = [];
