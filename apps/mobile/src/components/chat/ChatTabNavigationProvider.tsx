/**
 * Chat tab 顶栏导航态：供 AppHeader / Android 返回消费。
 * context、hook 与类型定义在 navigation/ChatTabNavContext（cr-fix-spec
 * arch/C-1），本组件只负责聚合并写入，避免 components 反向依赖 screens。
 */
import React, {createContext, useCallback, useContext, useMemo, useRef, type Dispatch, type ReactNode, type SetStateAction} from 'react';
import {useChatTabContext} from '@/components/chat/ChatTabProvider';
import {ChatTabNavigationCtx} from '@/components/context/ChatTabNavContext';
import type {ChatTabNavigationActions, ChatTabNavigationState} from '@/components/context/ChatTabNavContext';

// 两项都是按调用时读句柄的活函数：目录变化不重发状态，返回键每次都拿到当前目录的判断。
type WorkspaceBackState = {canGoUp: () => boolean; goUp: () => void};
type WorkspaceBackContextValue = Dispatch<SetStateAction<WorkspaceBackState | null>> | null;
const WorkspaceBackCtx = createContext<WorkspaceBackContextValue>(null);

type ChatTabNavigationProviderProps = {
    children: ReactNode;
    sessionBatchActive: boolean;
    onExitSessionBatch: () => void;
    /** 会话视图时三线按钮触发：跳转详情页（由父组件注入 navigation）。 */
    onOpenSessionDetail?: () => void;
};

export function ChatTabNavigationProvider({children, sessionBatchActive, onExitSessionBatch, onOpenSessionDetail}: ChatTabNavigationProviderProps) {
    const ctx = useChatTabContext();
    // 返回键的「能否退目录」存 ref 而不是 state：它只在按键时被读，不需要驱动渲染。
    // 存 state 的话每次切到工作区 tab 都会让本 Provider 重渲染、导航 context 换新值，
    // 整个页面跟着再渲染一遍（切 tab 卡顿的第二轮渲染就是它）。
    const workspaceBackRef = useRef<WorkspaceBackState | null>(null);
    const setWorkspaceBackState = useCallback<Dispatch<SetStateAction<WorkspaceBackState | null>>>(next => {
        workspaceBackRef.current = typeof next === 'function' ? next(workspaceBackRef.current) : next;
    }, []);

    const state = useMemo(
        (): ChatTabNavigationState => ({
            chatSubview: ctx.chatSubview === 'conversation' ? 'conversation' : 'list',
            sessionListPanel: ctx.scope.sessionListPanel,
            projectName: ctx.scope.currentProject?.name,
            sessionTitle: ctx.scope.currentSession?.title ?? ctx.scope.currentSession?.id,
            sessionDrawerOpen: ctx.sessionDrawerOpen,
            projectDrawerOpen: ctx.scope.projectDrawerOpen,
            sessionBatchActive,
            workspaceCanGoUp: () => workspaceBackRef.current?.canGoUp() ?? false,
        }),
        [ctx.chatSubview, ctx.scope.sessionListPanel, ctx.scope.currentProject, ctx.scope.currentSession, ctx.sessionDrawerOpen, ctx.scope.projectDrawerOpen, sessionBatchActive],
    );

    const actions = useMemo(
        (): ChatTabNavigationActions => ({
            backFromConversation: ctx.scope.backFromConversation,
            showChatPanel: () => ctx.setConversationPanel('chat'),
            closeSessionDrawer: () => ctx.setSessionDrawerOpen(false),
            closeMermaidViewer: ctx.closeMermaidViewer,
            closeProjectDrawer: () => ctx.scope.setProjectDrawerOpen(false),
            showSessionsPanel: () => ctx.scope.setSessionListPanel('sessions'),
            openDrawer: () => {
                if (ctx.chatSubview === 'conversation') {
                    // 三线按钮在会话视图：跳详情页（不再弹 SessionActionsDrawer）
                    if (onOpenSessionDetail != null) {
                        onOpenSessionDetail();
                    } else {
                        ctx.setSessionDrawerOpen(true);
                    }
                } else {
                    ctx.scope.setProjectDrawerOpen(true);
                }
            },
            closeMessageMenu: ctx.closeMessageMenu,
            closeMessageEdit: () => ctx.setMessageEditPrompt(undefined),
            closeModelPicker: () => ctx.setModelPickerOpen(false),
            closeAgentPicker: () => ctx.setAgentPickerOpen(false),
            closeSessionRename: () => ctx.scope.sessionActions.cancelRename(),
            exitSessionBatch: onExitSessionBatch,
            workspaceGoUp: () => workspaceBackRef.current?.goUp(),
        }),
        [ctx, onExitSessionBatch, onOpenSessionDetail],
    );

    const value = useMemo(() => ({state, actions}), [state, actions]);

    return (
        <WorkspaceBackCtx.Provider value={setWorkspaceBackState}>
            <ChatTabNavigationCtx.Provider value={value}>{children}</ChatTabNavigationCtx.Provider>
        </WorkspaceBackCtx.Provider>
    );
}

export function useChatTabWorkspaceBackState() {
    return useContext(WorkspaceBackCtx);
}
