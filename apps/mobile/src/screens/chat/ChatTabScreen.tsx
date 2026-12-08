/**
 * Chat tab: session list / project workspace tabs (subrow), conversation workspace.
 */
import React, {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactElement} from 'react';
import {Text, View} from 'react-native';
import {useFocusEffect, useNavigation, type CompositeNavigationProp} from '@react-navigation/native';
import type {BottomTabNavigationProp} from '@react-navigation/bottom-tabs';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {ChatSession} from '@novel-master/core/model/chat';
import {AppHeader} from '@/components/chrome/AppHeader';
import {ConfirmDialog} from '@/ui/dialog/ConfirmDialog';
import {TextInputDialog} from '@/ui/dialog/TextInputDialog';
import {type BatchCapsuleAction} from '@/ui/batch/BatchActionCapsule';
import {type BatchHeaderProps} from '@/ui/batch/BatchHeader';
import {BatchMode, type BatchSelectionView} from '@/components/batch/BatchMode';
import {BatchTopRelay} from '@/ui/batch/BatchTopRelay';
import {useAndroidChatBackHandler} from '@/lib/hooks/chat/useAndroidChatBackHandler';
import {useMobileScope} from '@/lib/hooks/common/useMobileScope';
import {useTheme} from '@/ui/theme/ThemeContext';
import type {MainTabParamList, RootStackParamList} from '@/lib/hooks/common/types';
import {promptEditorOnSavedSlot} from '@/lib/hooks/prompt/prompt-editor-callback';
import {TokenRanges} from '@/lib/logic/chat/token-ranges';
import {ComposerHighlight} from '@/lib/logic/chat/composer-highlight';
import {ChatComposerDraft} from '@/lib/logic/chat/composer-draft';
import {MessagesService} from '@/lib/service/chat/impl/messages.service';
import {SessionsApi} from '@/lib/service/chat/impl/sessions-api.service';
import {ChatConversationPanel} from '@/components/chat/ChatConversationPanel';
import {ChatSubrow} from '@/components/chat/ChatSubrow';
import {ChatTabNavigationProvider, useChatTabWorkspaceBackState} from '@/components/chat/ChatTabNavigationProvider';
import {ChatTabProvider, useChatTabContext} from '@/components/chat/ChatTabProvider';
import {ProjectDrawer} from '@/components/projects/ProjectDrawer';
import {SessionListPanel} from '@/components/chat/SessionListPanel';
import {WorkspacePanel} from '@/components/chat/WorkspacePanel';
import {useChatTabNavigation} from '@/components/context/ChatTabNavContext';
import {coreT} from '@/lib/infra/i18n/core';
import {type LineIconName} from '@/ui/icons/line-icons';
import {type VfsFileManagerHandle} from '@/lib/hooks/vfs/useVfsFileManager';
import {type VfsModelStateSnapshot} from '@/lib/model/vfs/vfs-file-manager';
import {chatTabStyles as styles} from '@/styles/screens/chat/ChatTabScreen.styles';

type Nav = CompositeNavigationProp<BottomTabNavigationProp<MainTabParamList, 'Chat'>, NativeStackNavigationProp<RootStackParamList>>;

/** 打开会话：持久化当前会话指针，命中 view cache 即同步采纳进 manager 的 idle 消息面防闪，再切到会话子视图。 */
async function openSessionConversation(session: ChatSession, projectId: string, setCurrentSession: (sessionId: string) => Promise<void>, ctx: ReturnType<typeof useChatTabContext>): Promise<void> {
    await setCurrentSession(session.id);
    // 会话切换防闪：view cache 命中即同步采纳进 manager 的 idle 消息面
    // （Step 7 收口：原 hook 的 hydrateFromSessionCache 等价迁移）。
    MessagesService.streamUnits().hydrateSessionMessages(session.id, projectId);
    ctx.setChatSubview('conversation');
    ctx.setConversationPanel('chat');
}

/** 批量复制选中会话：逐条走既有单会话复制链，串行避免并发重拉互相踩。 */
async function copySessionsInBatch(selectedIds: Iterable<string>, copySession: (sessionId: string) => Promise<unknown>): Promise<void> {
    for (const sessionId of selectedIds) {
        await copySession(sessionId);
    }
}

/** 工作区批量胶囊「更多」浮层菜单各项的单线图标，按 more 菜单的动作键取（与行尾菜单同一套 LineIcon）。 */
const TOOLBAR_MORE_ICONS: Record<string, LineIconName> = {export: 'upload', import: 'download', 'directory-rule': 'sliders'};

// nm-style: keep-public — 导航壳与内容面分两层：内容面 300 多行，单独成函数便于定位
function ChatTabScreenInner() {
    const ctx = useChatTabContext();
    const navigation = useNavigation<Nav>();

    const onOpenSessionDetail = useCallback(() => {
        if (ctx.projectId != null && ctx.sessionId != null) {
            navigation.navigate('SessionDetail', {
                projectId: ctx.projectId,
                sessionId: ctx.sessionId,
            });
        }
    }, [ctx.projectId, ctx.sessionId, navigation]);

    return (
        <ChatTabNavigationProvider
            sessionBatchActive={ctx.scope.sessionActions.batch.active}
            onExitSessionBatch={ctx.scope.sessionActions.batch.exit}
            onOpenSessionDetail={onOpenSessionDetail}
        >
            <ChatTabScreenContent />
        </ChatTabNavigationProvider>
    );
}

// nm-style: keep-public — 内容面单独成函数（同上），避免 370 行单函数
function ChatTabScreenContent() {
    const {tokens} = useTheme();
    const ctx = useChatTabContext();
    const nav = useChatTabNavigation();
    const {setCurrentProject, setCurrentSession} = useMobileScope();
    const navigation = useNavigation<Nav>();
    const {setOptions} = navigation;
    const setWorkspaceBackState = useChatTabWorkspaceBackState();

    const scope = ctx.scope;
    const actions = scope.sessionActions;
    const batch = actions.batch;
    const listPanel = scope.sessionListPanel;
    const listVisible = ctx.chatSubview === 'sessions';
    const projectsTabVisible = listVisible && listPanel === 'projects';

    useLayoutEffect(() => {
        setOptions({
            // 对话态整条隐藏底部主导航胶囊。
            tabBarStyle: ctx.chatSubview === 'conversation' ? {height: 0, display: 'none'} : {height: 0},
        });
    }, [setOptions, ctx.chatSubview]);

    const backState = {
        chatSubview: ctx.chatSubview,
        conversationPanel: ctx.conversationPanel,
        sessionListPanel: listPanel,
        sessionDrawerOpen: ctx.sessionDrawerOpen,
        mermaidViewerOpen: ctx.mermaidViewerOpen,
        messageMenuOpen: ctx.webMenuOpen,
        messageEditOpen: ctx.messageEditPrompt != null,
        modelPickerOpen: ctx.modelPickerOpen,
        agentPickerOpen: ctx.agentPickerOpen,
        sessionRenameOpen: actions.renamePrompt != null,
        projectDrawerOpen: scope.projectDrawerOpen,
        // 会话列表多选态的返回键退出；项目工作区多选由 BatchMode 自带的 useBatchBackExit 接管。
        sessionBatchActive: nav.state.sessionBatchActive,
        workspaceCanGoUp: nav.state.workspaceCanGoUp,
        workspaceGoUp: nav.actions.workspaceGoUp,
    };
    const backActions = {
        backFromConversation: nav.actions.backFromConversation,
        showChatPanel: nav.actions.showChatPanel,
        closeSessionDrawer: nav.actions.closeSessionDrawer,
        closeMermaidViewer: nav.actions.closeMermaidViewer,
        closeMessageMenu: nav.actions.closeMessageMenu,
        closeMessageEdit: nav.actions.closeMessageEdit,
        closeModelPicker: nav.actions.closeModelPicker,
        closeAgentPicker: nav.actions.closeAgentPicker,
        closeSessionRename: nav.actions.closeSessionRename,
        closeProjectDrawer: nav.actions.closeProjectDrawer,
        exitSessionBatch: nav.actions.exitSessionBatch,
        showSessionsPanel: nav.actions.showSessionsPanel,
    };
    useAndroidChatBackHandler(backState, backActions);

    const openConversation = useCallback(
        (session: ChatSession) => {
            const projectId = ctx.projectId;
            if (projectId == null) {
                return;
            }
            // 复制中 / 失败的占位不可进入：提示后停在列表（spec 禁入条）。
            if (!actions.openConversation(session)) {
                return;
            }
            void openSessionConversation(session, projectId, setCurrentSession, ctx);
        },
        [ctx, actions, setCurrentSession],
    );

    // 项目工作区的 Android 返回键逐级退目录：projects 标签可见时把浏览器句柄的
    // canGoUp/goUp 注册进 WorkspaceBackCtx；不可见（其它标签 / 进了会话）时注销，
    // 避免与聊天工作区的注册相互覆盖。句柄用独立的 projectVfsRef：
    // ctx.workspaceVfsRef 归会话浏览器（ChatConversationPanel），两浏览器共用一只
    // ref 时，进过会话再退回列表，会话面板卸载把 ref 置 null，而项目浏览器的
    // effect 依赖没变不会重写，项目工作区的返回键就永远拿不到句柄。
    const projectVfsRef = useRef<VfsFileManagerHandle | null>(null);
    // 项目浏览器的 toolbar / batch 状态镜像：ref 不触发渲染，标签行读这份快照渲染
    // 新建按钮与批量头部，动作仍经 ref 调句柄。
    const [projectVfsState, setProjectVfsState] = useState<VfsModelStateSnapshot | null>(null);

    // 底部主导航「对话 / 我的」胶囊平时照常显示；只有本页进入多选（会话 / 项目工作区）
    // 时才让位给同位置的批量操作胶囊，退出多选立即恢复。切到「我的」（失焦）先释放，
    // 主导航在别的 tab 照常出现；回焦再按当时的批量态重新占用。
    // 两路多选的占用登记都由各自的 BatchMode（claimBottom）负责，宿主不再手登。
    const [tabFocused, setTabFocused] = useState(true);
    useFocusEffect(
        useCallback(() => {
            setTabFocused(true);
            return () => setTabFocused(false);
        }, []),
    );
    const sessionBatchShown = tabFocused && listVisible && listPanel === 'sessions' && batch.active;
    const workspaceBatchShown = tabFocused && projectsTabVisible && (projectVfsState?.batch.active ?? false);

    // 两路多选共用一个顶栏槽位（ChatSubrow 的 batchTop）：同一时刻只有一路处于多选态，
    // 转交时取当前可见的那一路；自己退出多选后清掉行元素，不占着槽位。
    const [sessionBatchTop, setSessionBatchTop] = useState<ReactElement<BatchHeaderProps> | null>(null);
    const [workspaceBatchTop, setWorkspaceBatchTop] = useState<ReactElement<BatchHeaderProps> | null>(null);
    useEffect(() => {
        if (!batch.active) {
            setSessionBatchTop(null);
        }
        if (!(projectVfsState?.batch.active ?? false)) {
            setWorkspaceBatchTop(null);
        }
    }, [batch.active, projectVfsState?.batch.active]);

    // 会话批量复制：逐条走既有单会话复制链（占位 / 徽标 / toast 同款）；串行执行，
    // 避免并发重拉互相踩。没有任何选中项时按钮已置灰，这里不再拦。
    const copySelectedSessions = useCallback(() => {
        void copySessionsInBatch(batch.selectedIds, id => actions.copySession(id)).catch(() => undefined);
    }, [actions, batch.selectedIds]);

    const noneSelected = batch.selectedCount === 0;
    const sessionCapsuleActions: ReadonlyArray<BatchCapsuleAction> = [
        {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, disabled: noneSelected, onPress: () => actions.requestDelete([...batch.selectedIds])},
        {key: 'copy', label: coreT({key: 'ui.common.copy'}), line: 'copy', disabled: noneSelected, onPress: copySelectedSessions},
    ];
    const workspaceBatch = projectVfsState?.batch;
    const canOperate = workspaceBatch?.canMove ?? false;
    // 文件勾选状态的 BatchSelectionView 适配器：VfsBatchModel 给出 active / count / exit，
    // selectRange 转发给 selectAll——BatchMode 的全选开关只会按「全部行 id ↔ 空数组」
    // 二态调 selectRange，与 selectAll 的「未全选→勾当前目录全部，已全选→清空」正好是
    // 同一颗开关。快照按展示值判等重推，适配器身份只随快照换，exit 不随勾选抖动。
    const workspaceSelection = useMemo<BatchSelectionView>(
        () => ({
            active: workspaceBatch?.active ?? false,
            selectedCount: workspaceBatch?.count ?? 0,
            exit: () => projectVfsRef.current?.batch.exit(),
            selectRange: () => projectVfsRef.current?.batch.selectAll(),
        }),
        [workspaceBatch],
    );
    const workspaceCapsuleActions: ReadonlyArray<BatchCapsuleAction> = [
        {key: 'delete', label: coreT({key: 'ui.common.delete'}), line: 'trash', danger: true, disabled: !canOperate, onPress: () => projectVfsRef.current?.batch.remove()},
        {key: 'move', label: coreT({key: 'ui.common.move'}), line: 'folder-move', disabled: !canOperate, onPress: () => projectVfsRef.current?.batch.move()},
        // 「更多」承接原顶部 more 菜单的非批量项（导入 / 导出 / 目录规则）：锚定在这颗操作项上的浮层菜单；
        // 不依赖选中项，传输 busy 时整颗置灰。「导入」收起浮层后弹出居中的「导入形式」选项弹窗。
        {
            key: 'more',
            label: coreT({key: 'ui.common.more'}),
            line: 'dots',
            disabled: projectVfsState?.toolbar.busy ?? false,
            onPress: () => undefined,
            menu: (projectVfsRef.current?.toolbar.moreMenu?.items ?? [])
                .filter(item => item.key !== 'create-directory' && item.key !== 'create-file')
                .map(item => ({
                    label: item.label,
                    line: TOOLBAR_MORE_ICONS[item.key] ?? 'info',
                    disabled: item.disabled,
                    // 「导入」只记下导入目标目录（currentPath）并打开居中的导入形式弹窗；其余项直接派发。
                    onPress: () => (item.subMenu ? item.subMenu.open() : projectVfsRef.current?.toolbar.moreMenu?.onSelect(item.key)),
                })),
        },
    ];
    // 工作区普通态右上角新建按钮的浮窗菜单是否开着。
    const [createMenuOpen, setCreateMenuOpen] = useState(false);

    const emitProjectsWorkspaceBackState = useCallback(() => {
        if (setWorkspaceBackState == null) {
            return;
        }
        if (!projectsTabVisible) {
            setWorkspaceBackState(null);
            return;
        }
        // 只在可见性变化时注册，且不在这里读句柄：进入目录时句柄会换新，旧句柄的清理先把
        // ref 置 null，按目录变化重发会读到 null 把状态注销掉。存活函数在按键时才读 ref。
        setWorkspaceBackState({
            canGoUp: () => projectVfsRef.current?.canGoUp() ?? false,
            goUp: () => projectVfsRef.current?.goUp(),
        });
    }, [projectsTabVisible, setWorkspaceBackState, projectVfsRef]);

    useEffect(() => {
        emitProjectsWorkspaceBackState();
    }, [emitProjectsWorkspaceBackState, ctx.vfsRefreshKey]);

    // ⛶ 全屏编辑（照 onOpenSessionDetail 先例：chat-tab 目录零导航依赖，惯例是
    // 父层注入回调）：跳的就是智能体配置那套全屏编辑页（PromptEditor 的 composer
    // 变体——同一组件同一条键盘链，纯编辑态：预览/档位切换与保存按钮都不渲染，
    // 编辑器退出即回填，没有显式保存动作）。初始文本走路由参数；退出回填写进
    // 模块级存取（回调不可序列化，不走路由参数）。
    //
    // 回填链（chat-webview-unify Step 7 已验证闭合，两段都换了落点但语义不变）：
    //   `onExit(text)` → `writeChatComposerDraft` → `setDraftRestoreToken(bump)` →
    //   controller 的草稿水化 effect（依赖含 `draftRestoreToken`）重读 store →
    //   controller `text` state 变 → 传给宿主的 `composerText` prop 变 →
    //   宿主 M2 effect（外部写入判据 `composerText !== webTextRef`）下行 `setText`。
    // 本回调自身对 scope 缺 projectId/sessionId 时静默 return；面板侧另有
    // scopeReady 判据决定要不要注入，让 ⛶ 走既有 disabled 通路而不是变成点了
    // 没反应的死按钮。
    const setDraftRestoreToken = ctx.messages.setDraftRestoreToken;
    const onOpenComposerFullscreen = useCallback(
        (payload: {text: string}) => {
            const targetSessionId = ctx.sessionId;
            if (ctx.projectId == null || targetSessionId == null) {
                return;
            }
            // composer 变体没有保存按钮：编辑器卸载（返回/手势）即回填——写入会话草稿
            // （内联输入 onChangeText 落的是同一条 store），再 bump 草稿恢复令牌触发
            // 下游从草稿重读（undo_send 同款回填链路）。
            //
            // D1 带外路径：全屏编辑器只改文本不改区间，退出回填时用正式编辑前的旧草稿
            // 区间做一次 remap（全屏内的新 `$x` 不升格，与目标 5 一致）。旧草稿
            // `tokenRanges` 为 undefined → **原样写 undefined**（不传字段、不做扫描
            // 预处理），允许下一次水化兜底扫描一次（与旧版本草稿同语义）。
            promptEditorOnSavedSlot.set(text => {
                const previous = ChatComposerDraft.readState(targetSessionId);
                SessionsApi.writeComposerDraft(targetSessionId, text, previous.tokenRanges !== undefined ? TokenRanges.remapTokenRanges({prev: previous.text, next: text, ranges: previous.tokenRanges}) : undefined);
                setDraftRestoreToken(token => token + 1);
            });
            // D10 全屏守卫：进入全屏时的确认胶囊区间随路由带入（与 initialText 同一
            // 坐标系）。全屏内新插入的区间由屏幕自身累积；这里只负责把进屏前的
            // 草稿区间交过去，避免「已有胶囊贴尾 → 再插一颗」在无守卫时被整颗替换。
            // 正常路径下 payload.text 与草稿文本一致（打字/插入都同步落草稿），
            // remap 只是把「万一不一致」的坐标系对齐，相等时是恒等拷贝。
            const entryDraft = ChatComposerDraft.readState(targetSessionId);
            // 水化自愈落点③：区间必须以 **remap 后的 payload.text** 为基准逐条校验
            //（entryDraft.text 与 payload.text 可能不同，用错基准会把合法区间判成越界）。
            // 不合法的（旧格式 / 半截 / 越界）就地丢弃，全屏侧无需额外改动。
            let remappedRanges: ReturnType<typeof TokenRanges.remapTokenRanges> | undefined;
            if (entryDraft.tokenRanges !== undefined) {
                remappedRanges = TokenRanges.remapTokenRanges({prev: entryDraft.text, next: payload.text, ranges: entryDraft.tokenRanges}).filter(range => ComposerHighlight.isValidTokenRangeText(payload.text, range));
            }
            navigation.navigate('PromptEditor', {
                title: coreT({key: "ui.chat.edit_message_title"}),
                initialText: payload.text,
                variant: 'composer',
                // @/$ tag 的选择器需要 scope（技能合并视图 / 会话工作区）
                projectId: ctx.projectId,
                sessionId: targetSessionId,
                tokenRanges: remappedRanges,
            });
        },
        [ctx.projectId, ctx.sessionId, setDraftRestoreToken, navigation],
    );

    const sessionRenameModal = (
        <TextInputDialog
            visible={actions.renamePrompt != null}
            title={coreT({key: "ui.project.rename_session"})}
            label={coreT({key: "ui.session.name_label"})}
            placeholder={coreT({key: "ui.session.name_placeholder"})}
            initialValue={actions.renamePrompt?.initialTitle ?? ''}
            confirmLabel={coreT({key: "ui.common.save"})}
            onCancel={actions.cancelRename}
            onSubmit={value => {
                void actions.submitRename(value);
            }}
        />
    );

    return (
        <View style={styles.root}>
            <AppHeader
                pageKey="chat"
                menuDisabled={batch.active || (projectVfsState?.batch.active ?? false)}
                    subrow={
                        listVisible ? (
                            <ChatSubrow
                                crumbs={listPanel === 'projects' ? projectVfsState?.crumbs : undefined}
                                onGoTo={projectVfsState?.goTo}
                                value={listPanel}
                                onChange={scope.setSessionListPanel}
                                batchActive={batch.active || (projectVfsState?.batch.active ?? false)}
                                hasProject={ctx.projectId != null}
                                onCreateSession={() => {
                                    actions.createSession().catch(() => undefined);
                                }}
                                // 两路多选同一时刻只有一路激活（不同标签互斥），转交当前可见的那一路。
                                batchTop={sessionBatchTop ?? workspaceBatchTop}
                                fileToolbar={{
                                    // 快照为 null = 浏览器未挂载（无项目）：新建整体隐藏（ref 恒 null）。
                                    hasBrowser: projectVfsState != null,
                                    // 浮窗菜单二选一后走 more 菜单同一条动作链（命名弹窗在浏览器内）。
                                    createMenu: {
                                        visible: createMenuOpen,
                                        open: () => setCreateMenuOpen(true),
                                        onClose: () => setCreateMenuOpen(false),
                                        items: [
                                            {label: coreT({key: 'ui.vfs.menu_create_directory'}), line: 'folder-plus', testID: 'chat-new-entry-directory', onPress: () => projectVfsRef.current?.toolbar.moreMenu?.onSelect('create-directory')},
                                            {label: coreT({key: 'ui.vfs.create_file'}), line: 'file-plus', testID: 'chat-new-entry-file', onPress: () => projectVfsRef.current?.toolbar.moreMenu?.onSelect('create-file')},
                                        ],
                                    },
                                }}
                            />
                        ) : undefined
                    }
            />
            {ctx.chatSubview === 'conversation' ? <ChatConversationPanel tokens={tokens} onOpenComposerFullscreen={onOpenComposerFullscreen} /> : null}
            <SessionListPanel
                visible={listVisible && listPanel === 'sessions'}
                sessions={scope.sessions}
                currentSessionId={ctx.sessionId}
                activeIds={scope.activeIds}
                interruptedIds={scope.interruptedIds}
                batchActive={batch.active}
                selectedCount={batch.selectedCount}
                isSelected={batch.isSelected}
                onToggleSelect={batch.toggle}
                onBatchLongPress={batch.longPress}
                menuSessionId={actions.menuSessionId}
                onOpenMenu={actions.setMenuSessionId}
                onMenuDismiss={() => actions.setMenuSessionId(undefined)}
                onOpenConversation={openConversation}
                onRenameRequest={actions.openRenamePrompt}
                onCopySession={targetSessionId => {
                    actions.copySession(targetSessionId).catch(() => undefined);
                }}
                onDeleteRequest={targetSessionId => actions.requestDelete([targetSessionId])}
                onStopSession={actions.stopSession}
            />
            <View style={[styles.fill, !projectsTabVisible && styles.hidden]} pointerEvents={projectsTabVisible ? 'auto' : 'none'}>
                {scope.vfs != null && scope.projectWorktree != null && ctx.projectId != null ? (
                    <WorkspacePanel
                        projectId={ctx.projectId}
                        vfs={scope.vfs}
                        workplace={scope.projectWorktree}
                        vfsRefreshKey={ctx.vfsRefreshKey}
                        onOpenFile={path => ctx.onOpenFileEditor(path, 'project')}
                        onOpenFileHistory={path => navigation.navigate('FileHistory', {path})}
                        handleRef={projectVfsRef}
                        onDirectoryChange={emitProjectsWorkspaceBackState}
                        onModelState={setProjectVfsState}
                        visible={projectsTabVisible}
                    />
                ) : (
                    <View style={styles.placeholder}>
                        <Text style={styles.placeholderText}>{coreT({key: 'ui.chat.select_project_first'})}</Text>
                    </View>
                )}
            </View>
            {/* 会话多选态整套（顶栏行经 top 插槽转交 ChatSubrow、底部胶囊、主导航让位、返回键退出）
                都在这一个 BatchMode 里；只在「多选且本页可见」时挂载，不可见即整体卸载、胶囊位让出。 */}
            {sessionBatchShown ? (
                <BatchMode
                    selection={batch}
                    allIds={scope.sessions.map(session => session.id)}
                    actions={sessionCapsuleActions}
                    testIDPrefix="chat-session-batch"
                    top={top => <BatchTopRelay top={top} onRelay={setSessionBatchTop} />}
                    claimBottom="chat-session-batch"
                />
            ) : null}
            {/* 工作区文件多选态：与会话多选同一套 BatchMode（「更多」靠操作项自带 disabled 保留
                「不依赖选中项、只看忙不忙」的原条件）；顶栏行走同一个 batchTop 槽位。 */}
            {workspaceBatchShown ? (
                <BatchMode
                    selection={workspaceSelection}
                    allIds={projectVfsState?.rowIds ?? []}
                    actions={workspaceCapsuleActions}
                    testIDPrefix="chat-workspace-batch"
                    top={top => <BatchTopRelay top={top} onRelay={setWorkspaceBatchTop} />}
                    claimBottom="chat-workspace-batch"
                />
            ) : null}
            {sessionRenameModal}
            <ConfirmDialog
                visible={actions.deleteIds != null}
                title={coreT({key: "ui.common.confirm_delete"})}
                message={actions.deleteConfirmMessage}
                danger
                confirmLabel={coreT({key: "ui.common.delete"})}
                onCancel={actions.cancelDelete}
                onConfirm={() => {
                    actions.confirmDelete().catch(() => undefined);
                }}
            />
            <ProjectDrawer
                visible={scope.projectDrawerOpen}
                projects={scope.projects}
                currentProjectId={ctx.projectId}
                service={scope.projectsService}
                onClose={() => scope.setProjectDrawerOpen(false)}
                onSelect={async id => {
                    await setCurrentProject(id);
                    await scope.reloadLists();
                }}
                onCreateProject={scope.handleCreateProject}
                onRenameProject={scope.handleRenameProject}
                onCopyProject={scope.handleCopyProject}
                onDeleteProjects={scope.handleDeleteProjects}
            />
        </View>
    );
}

export function ChatTabScreen() {
    return (
        <ChatTabProvider>
            <ChatTabScreenInner />
        </ChatTabProvider>
    );
}
