/**
 * Shell navigation: chat rail drill-down + workspace panel root sync.
 */

import {

    createContext,

    useCallback,

    useContext,

    useEffect,

    useMemo,

    useRef,

    useState,

    type ReactNode,

} from "react";

import type {
    ProjectDto,
    SessionDto,
    PreviewFileSelection,
    WorkplaceListRowDto,
} from "@shared/ipc-types";
import {
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_STEP_COMMITTED,
    type AgentRunFinishedPayload,
    type AgentStepCommittedPayload,
} from "@shared/logic/events";
import { previewTabKey } from "../layout/preview-tab-utils";

import {

    ipcAppOpenExternal,

    ipcMcpConnectUnconnected,

    ipcProjectsList,

    ipcSessionsListByProject,

    ipcVfsPath,

    ipcVfsResolveChatLink,

    ipcVfsResolveRoot,

    onAgentStream,

    onWorkspaceMutated,

} from "../ipc/client";

import { resolveChatLinkAction } from "../features/chat/chat-link-route";
import { ChatParts } from "@shared/logic/chat";
import { coreT } from "@shared/logic/core-i18n";
import { showToast } from "@/components/ui/show-toast";

import {
    markPreviewTabsDeletedUnderPathInList,
    syncPreviewTabsWithFileRows,
} from "../features/workspace/preview-tab-sync";
import { useWorkspaceFooterReload } from "../features/chat/useWorkspaceFooterReload";

import { loadDesktopScope, setDesktopProject, setDesktopSession } from "../state/desktop-scope";

import { type NavViewId } from "../state/nav-workspace";



interface ShellNavContextValue {

    viewId: NavViewId;

    /**
   * 当前导航上下文对应的工作区面板根（绝对路径）：projects 视图 = 全库真树根
   * `/`，会话视图 = 当前会话 workplace 根；未选会话为 null（面板空态）。
   */
    workspaceRoot: string | null;

    projectId: string | undefined;

    projectName: string | undefined;

    sessionId: string | undefined;

    /**
   * 工作区展示用的 session id。
   *
   * 子会话面板与父会话共享工作区（子会话没有独立工作区），因此该字段
   * 恒等于 sessionId（父 session）。保留字段本身做恒等映射，
   * ExplorerPane / WorkspaceTree 等消费方无需感知这一语义。
   */
    workspaceSessionId: string | undefined;

    /** 进入子会话只读 view：记录子 sessionId 并切到 subagent-conversation view。 */
    openSubagentSession: (childSessionId: string, label?: string) => void;

    /** 退出子会话只读 view：回到主会话 conversation view。 */
    exitSubagentSession: () => void;

    /** 当前子会话 view 的子 sessionId（供 ChatRail 标题 / 停止按钮等使用）。 */
    subagentSessionId: string | undefined;

    /** 当前子会话 view 的展示名。 */
    subagentSessionName: string | undefined;

    sessionName: string | undefined;

    updateSessionName: (name: string) => void;

    showNavView: (viewId: NavViewId) => void;

    openProject: (project: ProjectDto) => Promise<void>;

    openSession: (session: SessionDto, projectName: string) => Promise<void>;

    goBackToProjects: () => void;

    goBackToSessions: () => void;

    previewTabs: PreviewFileSelection[];
    activePreviewKey: string | null;
    /** 当前激活的预览文件（由 active tab 派生） */
    previewFile: PreviewFileSelection | null;
    /** 打开预览 tab；`name` 由调用方带出（行数据 `name` 或 `ipcVfsPath` basename）。 */
    selectPreviewFile: (path: string, name: string) => void;
    closePreviewTab: (path: string) => void;
    closePreviewTabsUnderPath: (path: string) => void;
    /** 将路径下预览 tab 标为已删除（VS Code 式，不关闭 tab） */
    markPreviewTabsDeletedUnderPath: (path: string) => void;
    /** 工作区重命名后同步预览 tab 的路径与文件名 */
    renamePreviewTab: (oldPath: string, newPath: string, newName: string) => void;
    /** 工作区树重载后，用 file 行校验 open tab 是否存在 */
    syncPreviewTabsFromFileRows: (rows: WorkplaceListRowDto[]) => void;
    clearPreviewFile: () => void;
    treeRefreshToken: number;
    /** Desktop 消费方 ①：VFS / 规则变更后立即刷新 Explorer（100ms 去抖） */
    notifyWorkspaceMutated: () => void;
    /** @deprecated 使用 notifyWorkspaceMutated */
    refreshWorkspaceTrees: () => void;
    treeExpandRequest: { path: string; token: number } | null;
    requestTreeExpandPath: (path: string) => void;
    /** Bumps when workspace model/agent selection changes (footer, settings, etc.). */
    agentConfigRevision: number;
    notifyAgentConfigChanged: () => void;
    /** 强制重挂 WorkspaceFooter / 重拉 token IPC（run finished、messages changed）。 */
    footerKey: number;
    reloadFooter: () => void;
    /** 注册 Preview 列可见性回调（由 App 注入 toggleColumn）。 */
    registerEnsurePreviewVisible: (fn: () => void) => void;
    /** 在聊天工作区 Preview 打开文件（裸路径入口：先经 IPC 取文件名再选 tab）；若 Preview 列隐藏则先显示。 */
    openChatWorkspacePreview: (path: string) => Promise<void>;
    /**
   * 聊天 markdown 链接点击路由（chat-link-file-nav）：识别与探测在
   * chat-link-route 纯函数完成，这里只执行意图——工作区文件进 Preview，
   * http(s) 外跳系统浏览器，mailto/未命中 no-op。
   */
    openChatLink: (href: string) => void;
    /** 详情抽屉「查看提示词」请求：bump 后由 ConversationPanel 切到 realPrompt tab。 */
    viewPromptRequest: { token: number } | null;
    requestViewPrompt: () => void;
}



const WORKSPACE_MUTATED_DEBOUNCE_MS = 100;

const ShellNavContext = createContext<ShellNavContextValue | undefined>(undefined);



/** Maps reconciled scope pointers to the chat-rail drill-down view. */

function viewIdForScope( projectId: string | undefined, sessionId: string | undefined ): NavViewId {

    if (projectId == null) {

        return "projects";

    }

    if (sessionId == null) {

        return "sessions";

    }

    return "conversation";

}



export function ShellNavProvider({ children }: { children: ReactNode }) {

    const [viewId, setViewId] = useState<NavViewId>("projects");

    const [projectId, setProjectId] = useState<string | undefined>();

    const [projectName, setProjectName] = useState<string | undefined>();

    const [sessionId, setSessionId] = useState<string | undefined>();

    const [sessionName, setSessionName] = useState<string | undefined>();

    // 子会话只读 view 的 sessionId 在 Provider 层维护（不进持久化 nav state），
    // 仅供导航展示（ChatRail 标题 / 停止按钮等）使用。子会话与父会话共享工作区，
    // workspaceSessionId 恒等 sessionId，不随子会话 view 切换。
    const [subagentSessionId, setSubagentSessionId] = useState<string | undefined>();
    const [subagentSessionName, setSubagentSessionName] = useState<string | undefined>();

    // 工作区 session id：子会话没有独立工作区，恒等于 sessionId（父 session）。
    const workspaceSessionId = sessionId;

    // 面板根随导航上下文派生（不再有独立 scope state）：projects 视图 = 全库真树根
    // `/`（树根本身不是业务根，字面量合法）；会话视图 = 经 IPC 按业务编号向 main 要
    // 当前会话的工作区根（界面不许自拼 `/projects/{id}/…` 模板，vfs-path-interface §2），
    // 未选会话为 null = 空态，根未到位前也按 null（空态）渲染。
    const [workspaceRoot, setWorkspaceRoot] = useState<string | null>(null);

    useEffect(() => {
        if (viewId === "projects") {
            setWorkspaceRoot("/");
            return;
        }
        if (projectId == null || workspaceSessionId == null) {
            setWorkspaceRoot(null);
            return;
        }
        let cancelled = false;
        void ipcVfsResolveRoot({ scope: "sessionWorkplace", projectId, sessionId: workspaceSessionId }).then((result) => {
            if (!cancelled && result.ok) {
                setWorkspaceRoot(result.data.rootPath);
            }
        });
        return () => {
            cancelled = true;
        };
    }, [viewId, projectId, workspaceSessionId]);

    const [previewTabs, setPreviewTabs] = useState<PreviewFileSelection[]>([]);
    const [activePreviewKey, setActivePreviewKey] = useState<string | null>(null);
    const [treeRefreshToken, setTreeRefreshToken] = useState(0);
    const [treeExpandRequest, setTreeExpandRequest] = useState<{
        path: string;
        token: number;
    } | null>(null);
    const [agentConfigRevision, setAgentConfigRevision] = useState(0);
    const [viewPromptRequest, setViewPromptRequest] = useState<{
        token: number;
    } | null>(null);
    const mutateDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const ensurePreviewVisibleRef = useRef<(() => void) | null>(null);

    const registerEnsurePreviewVisible = useCallback((fn: () => void) => {
        ensurePreviewVisibleRef.current = fn;
    }, []);

    const bumpTreeRefresh = useCallback(() => {
        setTreeRefreshToken((t) => t + 1);
    }, []);

    const notifyWorkspaceMutated = useCallback(() => {
        if (mutateDebounceRef.current != null) {
            clearTimeout(mutateDebounceRef.current);
        }
        mutateDebounceRef.current = setTimeout(() => {
            mutateDebounceRef.current = null;
            bumpTreeRefresh();
        }, WORKSPACE_MUTATED_DEBOUNCE_MS);
    }, [bumpTreeRefresh]);

    useEffect(() => {
        return () => {
            if (mutateDebounceRef.current != null) {
                clearTimeout(mutateDebounceRef.current);
            }
        };
    }, []);

    // 用 ref 持有面板根：订阅只注册一次，payload 匹配读最新值。
    const workspaceRootRef = useRef(workspaceRoot);
    workspaceRootRef.current = workspaceRoot;

    useEffect(() => {
        return onWorkspaceMutated((payload) => {
            // main push 的工作区变更命中当前面板根才刷新：根为 null 不匹配，根为全树
            // `/` 恒命中；任一 changedDirs 在根之下（dir === root 或 dir.startsWith(root + "/")）
            // 或根位于 dir 之上（root.startsWith(dir + "/")，祖先链结构变化）都算命中。
            const root = workspaceRootRef.current;
            const hit = root != null && (root === "/" || payload.changedDirs.some((dir) => dir === root || dir.startsWith(`${root}/`) || root.startsWith(`${dir}/`)));
            if (hit) {
                notifyWorkspaceMutated();
            }
        });
    }, [notifyWorkspaceMutated]);

    // 子 agent（子 session）的 VFS 写入落在父 session 工作区（共享父工作区），
    // 但 step / run 事件挂在子 session 的 run 上——ConversationPanel 的
    // useAgentStream 守卫（sessionId + acceptRunEvent）只放行本面板自己的
    // run，子 session 的事件被拒收，父面板文件树就不会刷新。main 侧其实把
    // 所有事件都转发到了 renderer（forward-event-bus），所以这里旁路订阅
    // agent stream：只看 STEP_COMMITTED / RUN_FINISHED。本会话自己的 run 已由
    // ConversationPanel 处理，跳过它避免双触发（防抖下无害，跳过更干净）。
    // notifyWorkspaceMutated 自带 100ms 防抖，重复触发无副作用。
    useEffect(() => {
        return onAgentStream((envelope) => {
            const { type, payload } = envelope;
            if (
                type !== EVENT_AGENT_STEP_COMMITTED &&
                type !== EVENT_AGENT_RUN_FINISHED
            ) {
                return;
            }
            const p = payload as AgentStepCommittedPayload | AgentRunFinishedPayload;
            if (p.vfsMutated !== true || p.sessionId === workspaceSessionId) {
                return;
            }
            notifyWorkspaceMutated();
        });
    }, [workspaceSessionId, notifyWorkspaceMutated]);

    const selectPreviewFile = useCallback(
        (path: string, name: string) => {
            const key = previewTabKey(path);
            setPreviewTabs((prev) => {
                const index = prev.findIndex((tab) => tab.path === path);
                if (index !== -1) {
                    const tab = prev[index]!;
                    if (!tab.isDeleted) {
                        return prev;
                    }
                    const next = [...prev];
                    next[index] = { ...tab, isDeleted: false };
                    return next;
                }
                return [...prev, { path, name, isDeleted: false }];
            });
            setActivePreviewKey(key);
        },
        [],
    );

    // 裸路径入口（聊天链接、工具卡）手里没有行数据：文件名经 IPC basename 取，
    // 不再自己 slice（vfs-path-interface §5.4）。
    const openChatWorkspacePreview = useCallback(
        async (path: string) => {
            const base = await ipcVfsPath({ op: "basename", path });
            if (base.ok && base.data.path != null) {
                selectPreviewFile(path, base.data.path);
            }
            ensurePreviewVisibleRef.current?.();
        },
        [selectPreviewFile],
    );

    // 聊天链接路由：意图识别留在界面（resolveChatLinkAction：http 外跳、识别不出
    // 静默、已解析 target 传给 main）；候选根探测整条搬主进程 ipcVfsResolveChatLink
    // （vfs-path-interface §5.4）；执行 preview 时复用 openChatWorkspacePreview 的
    // 「选 tab + 确保可见」链路；外跳消费现成 ipcAppOpenExternal（nm:shell/openExternal），
    // 失败静默兜底。探测 miss 由 main 留日志（MF-5：生产可观测）。
    const openChatLink = useCallback(
        (href: string) => {
            void resolveChatLinkAction(href, { resolve: ipcVfsResolveChatLink, projectId, sessionId }).then((action) => {
                if (action.kind === "external") {
                    void ipcAppOpenExternal(action.url).catch(() => undefined);
                    return;
                }
                if (action.kind === "preview") {
                    void openChatWorkspacePreview(action.path);
                    return;
                }
                if (action.kind === "not-found") {
                    // 路径型链接全部候选根未命中：用户拍板弹提示，不再静默无动作
                    showToast(coreT(ChatParts.chatLinkNotFoundMessage(action.path)));
                }
            });
        },
        [openChatWorkspacePreview, projectId, sessionId],
    );

    const closePreviewTab = useCallback(
        (path: string) => {
            const key = previewTabKey(path);
            setPreviewTabs((prev) => {
                const index = prev.findIndex((tab) => tab.path === path);
                if (index === -1) {
                    return prev;
                }
                const next = prev.filter((_, i) => i !== index);
                setActivePreviewKey((activeKey) => {
                    if (activeKey !== key) {
                        return activeKey;
                    }
                    if (next.length === 0) {
                        return null;
                    }
                    const nextIndex = Math.min(index, next.length - 1);
                    const tab = next[nextIndex]!;
                    return previewTabKey(tab.path);
                });
                return next;
            });
        },
        [],
    );

    const closePreviewTabsUnderPath = useCallback(
        (path: string) => {
            setPreviewTabs((prev) => {
                const next = prev.filter(
                    (tab) => tab.path !== path && !tab.path.startsWith(`${path}/`),
                );
                if (next.length === prev.length) {
                    return prev;
                }
                setActivePreviewKey((activeKey) => {
                    if (activeKey == null) {
                        return null;
                    }
                    const stillOpen = next.some((tab) => previewTabKey(tab.path) === activeKey);
                    if (stillOpen) {
                        return activeKey;
                    }
                    if (next.length === 0) {
                        return null;
                    }
                    const tab = next[next.length - 1]!;
                    return previewTabKey(tab.path);
                });
                return next;
            });
        },
        [],
    );

    const markPreviewTabsDeletedUnderPath = useCallback(
        (path: string) => {
            setPreviewTabs((prev) => markPreviewTabsDeletedUnderPathInList(prev, path));
        },
        [],
    );

    const renamePreviewTab = useCallback(
        (oldPath: string, newPath: string, newName: string) => {
            const oldKey = previewTabKey(oldPath);
            const newKey = previewTabKey(newPath);
            setPreviewTabs((prev) =>
                prev.map((tab) =>
                    tab.path === oldPath
                        ? {
                                ...tab,
                                path: newPath,
                                name: newName,
                                isDeleted: false,
                            }
                        : tab,
                ),
            );
            setActivePreviewKey((activeKey) =>
                activeKey === oldKey ? newKey : activeKey,
            );
        },
        [],
    );

    const syncPreviewTabsFromFileRows = useCallback(
        (rows: WorkplaceListRowDto[]) => {
            setPreviewTabs((prev) => syncPreviewTabsWithFileRows(prev, rows));
        },
        [],
    );

    const clearPreviewFile = useCallback(() => {
        setPreviewTabs([]);
        setActivePreviewKey(null);
    }, []);

    const previewFile = useMemo(() => {
        if (activePreviewKey == null) {
            return null;
        }
        return (
            previewTabs.find((tab) => previewTabKey(tab.path) === activePreviewKey) ?? null
        );
    }, [previewTabs, activePreviewKey]);

    const refreshWorkspaceTrees = notifyWorkspaceMutated;

    const requestTreeExpandPath = useCallback((path: string) => {
        setTreeExpandRequest((prev) => ({
            path,
            token: (prev?.token ?? 0) + 1,
        }));
    }, []);

    const requestViewPrompt = useCallback(() => {
        setViewPromptRequest((prev) => ({ token: (prev?.token ?? 0) + 1 }));
    }, []);

    const { footerKey, reloadFooter } = useWorkspaceFooterReload();

    const notifyAgentConfigChanged = useCallback(() => {
        setAgentConfigRevision((r) => r + 1);
        reloadFooter();
    }, [reloadFooter]);

    const updateSessionName = useCallback((name: string) => {
        setSessionName(name);
    }, []);

    const showNavView = useCallback((nextViewId: NavViewId) => {

        setViewId(nextViewId);

    }, []);

    // 子会话只读 view 进入 / 退出。子 sessionId 在 Provider 层维护，仅用于导航展示，
    // 工作区根不受影响（子会话与父会话共享工作区）。
    const openSubagentSession = useCallback(
        (childSessionId: string, label?: string) => {
            setSubagentSessionId(childSessionId);
            setSubagentSessionName(label ?? coreT({key: "ui.nav.subagent_session_view"}));
            showNavView("subagent-conversation");
        },
        [showNavView],
    );

    const exitSubagentSession = useCallback(() => {
        showNavView("conversation");
    }, [showNavView]);



    const openProject = useCallback(

        async (project: ProjectDto) => {

            clearPreviewFile();

            setProjectId(project.id);

            setProjectName(project.name);

            setSessionId(undefined);

            setSessionName(undefined);

            await setDesktopProject(project.id);

            showNavView("sessions");

        },

        [showNavView, clearPreviewFile],

    );



    const openSession = useCallback(

        async (session: SessionDto, parentProjectName: string) => {

            clearPreviewFile();

            setProjectId(session.projectId);

            setProjectName(parentProjectName);

            setSessionId(session.id);

            setSessionName(session.title ?? coreT({key: "ui.nav.untitled_session"}));

            await setDesktopSession(session.projectId, session.id);

            showNavView("conversation");

        },

        [showNavView, clearPreviewFile],

    );



    const goBackToProjects = useCallback(() => {

        clearPreviewFile();

        setProjectId(undefined);

        setProjectName(undefined);

        setSessionId(undefined);

        setSessionName(undefined);

        showNavView("projects");

    }, [showNavView, clearPreviewFile]);



    const goBackToSessions = useCallback(() => {

        clearPreviewFile();

        setSessionId(undefined);

        setSessionName(undefined);

        showNavView("sessions");

    }, [showNavView, clearPreviewFile]);



    // mount 时从 PersistentState 水化 chat-rail 导航（缺失 id 由 main 兜底，renderer 解析显示名与下钻视图）
    const hydrateNavScope = useCallback(async (isCancelled: () => boolean): Promise<void> => {

        const scope = await loadDesktopScope();

        if (isCancelled()) {

            return;

        }



        let nextProjectId = scope.projectId;

        let nextSessionId = scope.sessionId;

        let nextProjectName: string | undefined;

        let nextSessionName: string | undefined;



        const projectsResult = await ipcProjectsList();

        if (isCancelled()) {

            return;

        }

        const projects = projectsResult.ok ? projectsResult.data : [];



        if (nextProjectId != null) {

            const project = projects.find((p) => p.id === nextProjectId);

            if (!project) {

                // Stored project no longer exists — fall back to project list.

                nextProjectId = undefined;

                nextSessionId = undefined;

            } else {

                nextProjectName = project.name;

            }

        }



        if (nextProjectId != null && nextSessionId != null) {

            const sessionsResult = await ipcSessionsListByProject({

                projectId: nextProjectId,

            });

            if (isCancelled()) {

                return;

            }

            const sessions = sessionsResult.ok ? sessionsResult.data : [];

            const session = sessions.find((s) => s.id === nextSessionId);

            if (!session) {

                // Stored session missing — stay on sessions list for the project.

                nextSessionId = undefined;

            } else {

                nextSessionName = session.title ?? coreT({key: "ui.nav.untitled_session"});

            }

        }



        const nextViewId = viewIdForScope(nextProjectId, nextSessionId);

        setProjectId(nextProjectId);

        setProjectName(nextProjectName);

        setSessionId(nextSessionId);

        setSessionName(nextSessionName);

        setViewId(nextViewId);

    }, []);

    useEffect(() => {

        let cancelled = false;



        void hydrateNavScope(() => cancelled).catch(() => {

            // Scope hydration failure is non-fatal; user stays on default projects view.

        });



        return () => {

            cancelled = true;

        };

    }, [hydrateNavScope]);



    // 切会话触发 MCP 进页连接（桌面没有等价钩子，以会话切换为准）：对从未尝试 /
    // 已断开的服务器后台发起一轮连接，不引入 state、不等结果（聊天页不等连接）。

    useEffect(() => {

        if (sessionId != null) {

            void ipcMcpConnectUnconnected();

        }

    }, [sessionId]);



    const value = useMemo<ShellNavContextValue>(

        () => ({

            viewId,

            workspaceRoot,

            projectId,

            projectName,

            sessionId,

            workspaceSessionId,

            openSubagentSession,

            exitSubagentSession,

            subagentSessionId,

            subagentSessionName,

            sessionName,

            updateSessionName,

            showNavView,

            openProject,

            openSession,

            goBackToProjects,

            goBackToSessions,

            previewTabs,

            activePreviewKey,

            previewFile,

            selectPreviewFile,

            closePreviewTab,

            closePreviewTabsUnderPath,

            markPreviewTabsDeletedUnderPath,

            renamePreviewTab,

            syncPreviewTabsFromFileRows,

            clearPreviewFile,

            treeRefreshToken,

            notifyWorkspaceMutated,

            refreshWorkspaceTrees,

            treeExpandRequest,

            requestTreeExpandPath,

            agentConfigRevision,

            notifyAgentConfigChanged,

            footerKey,

            reloadFooter,

            registerEnsurePreviewVisible,

            openChatWorkspacePreview,

            openChatLink,

            viewPromptRequest,

            requestViewPrompt,

        }),

        [

            viewId,

            workspaceRoot,

            projectId,

            projectName,

            sessionId,

            workspaceSessionId,

            openSubagentSession,

            exitSubagentSession,

            subagentSessionId,

            subagentSessionName,

            sessionName,

            updateSessionName,

            showNavView,

            openProject,

            openSession,

            goBackToProjects,

            goBackToSessions,

            previewTabs,

            activePreviewKey,

            previewFile,

            selectPreviewFile,

            closePreviewTab,

            closePreviewTabsUnderPath,

            markPreviewTabsDeletedUnderPath,

            renamePreviewTab,

            syncPreviewTabsFromFileRows,

            clearPreviewFile,

            treeRefreshToken,

            notifyWorkspaceMutated,

            refreshWorkspaceTrees,

            treeExpandRequest,

            requestTreeExpandPath,

            agentConfigRevision,

            notifyAgentConfigChanged,

            footerKey,

            reloadFooter,

            registerEnsurePreviewVisible,

            openChatWorkspacePreview,

            openChatLink,

            viewPromptRequest,

            requestViewPrompt,

        ],

    );



    return (

        <ShellNavContext.Provider value={value}>{children}</ShellNavContext.Provider>

    );

}



export function useShellNav(): ShellNavContextValue {

    const ctx = useContext(ShellNavContext);

    if (!ctx) {

        // nm-throw: keep — 与 React ErrorBoundary 机制的真边界：Context hook 缺 Provider 属渲染期编程错误，React 组件没有失败返回值可走、ErrorBoundary 只以 throw 报错；依赖它的是组件树上层的 ErrorBoundary（接住后展示可读文案而非白屏）

        throw new Error("useShellNav must be used within ShellNavProvider");

    }

    return ctx;

}
