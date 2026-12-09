/**
 * Chat tab local UI scope: projects/sessions lists, subviews, drawers, VFS handles.
 */
import {useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState} from 'react';
import {Linking} from 'react-native';
import {AppToast} from '@/lib/app-toast';
import type {NativeStackNavigationProp} from '@react-navigation/native-stack';
import type {ChatProject} from '@novel-master/core/model/chat';
import type {SkillToolRef} from '@novel-master/core/model/chat';
import {ABORT_KEY} from '@novel-master/core/model/abort';
import {ToastMessage} from '@/lib/errors/toast-message';
import type {ToastOptions} from '@/ui/toast/toast-context';
import {ChatAgentMeta as ChatAgentMetaService} from '@/lib/logic/chat/chat-agent-meta';
import type {ChatAgentMeta} from '@/lib/logic/chat/chat-agent-meta';
import {ModelDisplayLabel} from '@/lib/logic/providers/model-display-label';
import * as promptTokens from '@/lib/service/chat/impl/chat-prompt-tokens.service';
import {FilesService} from '@/lib/service/files/impl/files.service';
import type {VfsServiceHandle, WorkplaceHandle} from '@/lib/service/files/port/files.port';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import type {RootStackParamList} from '@/lib/hooks/common/types';
// nm-style: keep-local — 三具名 + service 路径单行化超 80 列
import {fileEditorOnSessionVfsSavedSlot} from '@/lib/hooks/files/file-editor-saved-callback';
import {promptTurnDetailSlot} from '@/lib/hooks/prompt/prompt-turn-callback';
import {ChatLinkNav} from '@/lib/logic/chat/chat-link-nav';
import {ChatLinkResolver} from '@novel-master/core/common';
import {VfsRoots} from '@novel-master/core/model/vfs';
import {SessionLifecycleManager} from '@/lib/service/chat/impl/session-lifecycle.service';
import {Result, AppError} from '@novel-master/core/common';
import {coreT} from '@/lib/utils/i18n/core';
import {createProjectsService} from '@/lib/service/projects/impl/projects.service';
import {createSessionsService} from '@/lib/service/chat/impl/sessions.service';
import {useSessionList} from '@/lib/hooks/chat/useSessionList';
import {useSessionActions} from '@/lib/hooks/chat/useSessionActions';
import type {UiPrefStore} from '@/lib/service/service-set.port';

// nm-style: keep-local — 本文件的 React hooks（useEffect/useLayoutEffect/useCallback/
// useMemo）、setTimeout 与两处带泛型的 useState 解构，在 prettier@80 下都会折行；
// 外提回调会改变闭包/deps 语义，故按「规则无法两全选可读性」保留拆行。
export type SessionListPanel = 'sessions' | 'projects';
export type ChatSubview = 'sessions' | 'conversation';
export type ConversationPanel = 'chat' | 'workspace';

/** token 标签刷新防抖槽（单槽服务当前会话）。 */
type ChatTokenSlot = {
    key: string;
    hasLabel: boolean;
    sessionId: string | null;
    timer: ReturnType<typeof setTimeout> | null;
    deferred: {
        promise: Promise<void>;
        resolve: (value: Promise<void>) => void;
    } | null;
    running: Promise<void> | null;
};

/** refreshChatMeta 的在途复用槽。 */
type ChatMetaInflight = {
    key: string;
    round: number;
    promise: Promise<void>;
};

type Nav = NativeStackNavigationProp<RootStackParamList>;

type UseChatTabScopeParams = {
    /** 外观偏好 KKV 口；项目自选 emoji 存这里（未就绪时图片图标仍可用）。 */
    appUi: UiPrefStore | undefined;
    projectId: string | undefined;
    sessionId: string | undefined;
    setCurrentProject: (projectId: string) => Promise<void>;
    setCurrentSession: (sessionId: string) => Promise<void>;
    refreshScope: () => Promise<void>;
    showToast: (message: string, options?: ToastOptions) => void;
    navigation: Nav;
};

// nm-style: keep-public — React hook 不能内联进组件（rules of hooks）；唯一调用方是 ChatTabProvider。
export function useChatTabScope({appUi, projectId, sessionId, setCurrentProject, setCurrentSession, refreshScope, showToast, navigation}: UseChatTabScopeParams) {
    // runtime 经 holder 取（片5：runtime 上游总切断）；重建（retry）后 holder 换新
    // 实例，下面以 runtime 为依赖的 useMemo/useCallback 随之重建，与原 Provider
    // 注入同一实例的语义一致。
    const runtime = RuntimeHolder.get();
    const [projects, setProjects] = useState<ChatProject[]>([]);
    const [currentProject, setCurrentProjectMeta] = useState<ChatProject | undefined>();
    const [panel, setPanel] = useState<SessionListPanel>('sessions');
    const [chatSubview, setSubview] = useState<ChatSubview>('sessions');
    // chatSubview 的同步镜像：chip 精确升级轮的弃权判据要在异步链里同步读
    // 「视图是否还在对话」——state 本身闭包老化，ref 永远最新。
    // 赋值放 useLayoutEffect 而非 render body（cr2-B-1）：并发根下被丢弃的
    // 渲染同样会执行 render body 的赋值，ref 可能停在从未提交过的值上；误判
    // 方向对称，其中「误判在 conversation」恰好让 2.2s 计数照跑。同文件
    // tokenLabelSessionRef 是同一口径的先例。
    const chatSubviewRef = useRef<ChatSubview>(chatSubview);
    useLayoutEffect(() => {
        chatSubviewRef.current = chatSubview;
    }, [chatSubview]);
    const [convPanel, setConvPanel] = useState<ConversationPanel>('chat');
    const [projectDrawerOpen, setProjectDrawerOpen] = useState(false);
    const [sessionDrawerOpen, setSessionDrawerOpen] = useState(false);
    const [vfsRefreshKey, setVfsKey] = useState(0);
    // agentMeta 未加载窗口用 undefined 表达（au/B-1）：undefined = 锁定/占位，
    // 绝不用 source:'none' 占位冒充「已删待重选」——none 仅在 loadChatAgentMeta
    // 归一（agent 解析失败）成功落位后才出现。
    const [agentMeta, setAgentMeta] = useState<ChatAgentMeta>();
    const [hasWorkspaceModel, setHasWorkspaceModel] = useState(false);

    // ===== 会话侧（spec Step 12 迁出直管段）：页面 → service → manager → repository =====
    // core 会话口只在这里进 service 的装配；本文件此后不再直接调 runtime 会话方法。
    const sessionsService = useMemo(
        () =>
            createSessionsService({
                sessions: runtime.sessions,
                activeSessionIds: () => runtime.sessionStreamUnitManager.activeSessionIds(),
                interruptedSessionIds: () => runtime.sessionStreamUnitManager.interruptedSessionIds(),
                subscribe: listener => runtime.sessionStreamUnitManager.subscribe(listener),
                stop: key => runtime.sessionStreamUnitManager.stop(key),
                evict: (targetSessionId, targetProjectId) =>
                    SessionLifecycleManager.evict(targetSessionId, {
                        projectId: targetProjectId,
                        forgetSession: id => runtime.sessionStreamUnitManager.forgetSession(id),
                        sessions: runtime.sessions,
                    }),
            }),
        [runtime],
    );
    const sessionList = useSessionList({service: sessionsService, projectId});
    const sessionActions = useSessionActions({
        service: sessionsService,
        projectId,
        sessions: sessionList.sessions,
        currentSessionId: sessionId,
        reload: sessionList.reload,
        refreshScope,
        setChatSubview: setSubview,
        showToast,
    });

    // token 标签刷新防抖窗口（message-token-cache Step 4 / T-TC6）：300ms
    // trailing。transcript 变化、回滚、置位/压缩、meta 刷新链尾等多个触发源
    // 会在短时间内连发，这里在 hook 读口把它们合并成一次 service 调用。
    // 与 desktop service 层同款语义：窗口内触发重置计时共享同一次执行；
    // 在途时新触发复用在途并安排追赶轮（最后一次触发必产生一次计算）。
    // 进会话首刷曾单设 1200ms 错峰窗口（token-count-perf-r2 Part D 由 1200→300
    // 收回）：当时设 1200 的理由是「首帧轮整串装配+读口 0.2~1.2s 重活会堵切会话
    // 交互」——如今侧滑取消已落地（tnc）、精确计数挪进 Kotlin 原生线程、JS 侧
    // 只剩 ~200-400ms 装配，错峰保护的收益没了、代价（chip 晚 1s 亮）却全在用户
    // 脸上。首刷回落与常规刷新同档 300ms，多触发源合并语义不变。
    const CHAT_TOKEN_LABEL_DEBOUNCE_MS = 300;

    // 升级回调的会话身份闸（cr-fix-spec-r2 s2/B-1 场景①）：记录最近一次
    // 刷新所属会话，升级回调写回前比对——跨会话切换后，旧会话在途升级的
    // 精确标签不得写进新会话的 meta（service 层 gen 闸之外的双保险）。
    const tokenLabelSessionRef = useRef<string | null>(null);

    // 切会话立即清 chip（2026-09-30 用户实报「切换会话显示上一个会话的
    // token 才刷新」）：token 标签属于它会话——会话一变就同步归位 '…'
    // （加载态），并让身份闸接管所有权（旧会话迟到的一切写回被丢弃）。
    // 原本下方两处「保留旧值」的注释以为 loadChatAgentMeta 重建 meta 时会
    // 清场，实现里 `...meta` 不含 tokenLabel、显式的 `prev?.tokenLabel` 又
    // 把旧值带进来——残留整整一轮刷新窗口（防抖 300ms + 装配/读数 ~1s）的
    // **错误数字**。同会话内的刷新（压缩/发送后重算）不受影响：sessionId
    // 没变，本 effect 不触发，保留旧值的语义照旧成立。
    // 用 useLayoutEffect 而非 useEffect（r4-app-2）：清场必须发生在**提交后、
    // 绘制前**——useEffect 是 post-paint 的，切会话那一帧仍可能把旧数字绘出来，
    // 「一帧不漏」就只剩注释里的口号。布局阶段同步归位后（布局期写 state 的
    // 补渲染也在绘制前完成），旧数字没有任何一帧可见；跨会话切换一次会话
    // 才走一遍，这次额外渲染的代价可忽略。
    useLayoutEffect(() => {
        tokenLabelSessionRef.current = sessionId ?? null;
        setAgentMeta(prev => (prev == null || sessionId == null ? prev : {...prev, tokenLabel: '…'}));
    }, [sessionId]);

    // 防抖槽（复用 refreshChatMetaInflightRef 的在途槽模式，单槽服务当前会话）：
    // - deferred：trailing 计时挂起中，窗口内所有 caller 共享「这一次执行」；
    // - running：在途执行链（到期执行若上一轮仍在途则挂其后串行，绝不并发）；
    // - hasLabel：本会话是否已刷出过非空标签——run 在途冻结的「有东西可看」
    //   判据（声明在 runChatTokenLabelRefresh 之前，供其在执行时读写）；
    // - sessionId：挂起计时器**那一轮**的会话身份（scheduleTrailing 里与 timer
    //   同处写入）——换会话/卸载时按它收口精确升级的延迟计时，cancel 打的是
    //   发起轮而非当前轮。其余消费点不读它。
    const initialSlot: ChatTokenSlot = {
        key: '',
        hasLabel: false,
        sessionId: null,
        timer: null,
        deferred: null,
        running: null,
    };
    const chatTokenLabelDebounceRef = useRef<ChatTokenSlot>(initialSlot);

    // nm-style: keep-local — 回调承载 token 标签防抖槽/在途/弃权状态机，内联回 useCallback 会让调用参数跨行
    const runRefreshImpl = async () => {
        // meta 未加载（undefined）时保持未加载态：partial 更新不能凭空造出
        // 残缺的 meta 对象（缺字段的假 meta 会被当成已加载渲染）。
        if (projectId == null || sessionId == null) {
            setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel: ''}));
            return;
        }
        tokenLabelSessionRef.current = sessionId;
        // run 在途冻结（2026-09-30 拍板「chip 首帧先修」）：run 进行中提示词
        // 不变，而一次首帧刷新 = 整串装配 0.7~1.2s + 读口 resolve 1.2~1.7s，
        // 与流式渲染同拍挤占 JS 线程与单 SQLite 连接（append/settle 各一轮
        // ~2.4s，真机实锤）。判定放在防抖**执行时**而非排程时：run 结束沿
        // （onSettled / 末条转录事件）触发的刷新 300ms 后才执行，彼时 core 的
        // finally 已反注册 abortRegistry，补刷照常落地。只在该会话已显示过
        // 标签时冻结——切进运行中会话的首帧不冻，否则 chip 会空白到 run 结束。
        const slot = chatTokenLabelDebounceRef.current;
        if (slot.key === `${projectId}#${sessionId}` && slot.hasLabel && runtime.abortRegistry.has(ABORT_KEY.agent(sessionId))) {
            return;
        }
        // 已有标签时保留旧值而非 '…'：压缩/发送后的重算在大上下文上可达数秒
        // （native 整串计数），旧读数先顶着、新值落地即替换；会话切换路径由
        // loadChatAgentMeta 重建 meta（tokenLabel 归 ''）先清场，不会串显。
        setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel: prev.tokenLabel || '…'}));
        try {
            const tokenLabelOptions: promptTokens.TokenLabelOptions = {
                // 两阶段升级回调（统计优先口径）：首帧若是估算档（如切模型后无 api
                // 基线），后台跑完家族真分词器精确计数后回填——`glm =` 稍后到位，
                // 首帧 `gpt ≈` 先顶着，不再干等原生整串计数 ~5.8s。写回前过会话
                // 身份闸：本回调发起后若已切到别的会话，旧会话的标签就地丢弃。
                onPreciseUpgrade: upgraded => {
                    if (tokenLabelSessionRef.current !== sessionId) {
                        return;
                    }
                    setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel: upgraded}));
                },
                // 中途弃权（2026-09-30 回滚竞态）：本刷新起跑后 run 才注册时，冻结闸
                // 管不到已经在跑的这一轮——build 分段间检查本判定，run 起步即弃权
                // 返回空串，把 JS 线程与 SQLite 让给发送链（曾把 POST 从 +1.2s 拖到
                // +19.6s）。只在已有标签可保时弃权：切进运行中会话的首帧照算。
                shouldBail: () =>
                    // 视图已切走（2026-10-01 切会话后卡顿）：这轮刷新没有观众——
                    // 弃权空串保旧标签，重进会话时触发链会重新算。不受 hasLabel
                    // 限制：新会话首刷撞上退出同样该弃（chip 空白到下次进入，可接受）。
                    chatSubviewRef.current !== 'conversation' || (chatTokenLabelDebounceRef.current.hasLabel && runtime.abortRegistry.has(ABORT_KEY.agent(sessionId))),
                // 精确升级轮的追加弃权（2026-10-01 侧滑退出被堵 2.2s 实锤）：升级是
                // 秒级后台重活，视图已切走（退出/切会话）就别再跑了——它占着 JS
                // 线程与原生模块队列，正是堵返回键的那只手。
                //
                // 双条件（cr2-E-2）：只看视图不够——会话 A→B 切换时 chatSubview 仍是
                // conversation，A 的挂起升级会越窗照跑（build 0.7~1.2s + 整串计数，
                // 合计 2.2s 堵 JS），恰好落在本轮要消灭的「切会话后卡」窗口；快速
                // 进出同一会话同理。这里闭包里的 sessionId 是**发起这一轮**的身份，
                // 与 tokenLabelSessionRef（当前展示身份）不等即说明已经切走。
                shouldBailPrecise: () => chatSubviewRef.current !== 'conversation' || tokenLabelSessionRef.current !== sessionId,
            };
            const tokenLabelPromise = promptTokens.ChatPromptTokenLabel.loadResilient(runtime, {projectId, sessionId}, tokenLabelOptions);
            const labelResult = await tokenLabelPromise;
            // 真失败（错误通道迁移四期：build/resolve/fallback 的已知失败走
            // Result.err）：清标签同样过闸——旧会话的失败不得抹掉新会话的显示。
            // 这里**刻意不过 frozen**：真失败（DB 读取、家族解析）时宁可清空，
            // 也不留一个可能过时的精确值（原 catch 注释口径不变）。
            if (!labelResult.ok) {
                if (tokenLabelSessionRef.current === sessionId) {
                    setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel: ''}));
                }
                return;
            }
            const tokenLabel = labelResult.value;
            // 空串 = 中途弃权：保留旧标签，不写 meta、不置 hasLabel。
            // 落地前过会话身份闸（2026-09-30 切会话残留第三源）：防抖槽换 key 不
            // 取消在途轮，本刷新闭包里的 sessionId 若已被切走，读数就地丢弃——
            // 与升级回调（上方 upgraded 闸）同一口径。
            // run 在途冻结（token-source-freeze，2026-11-06）：发送期间已有标签时，
            // 本次读数不写——首帧估算档（cl100k 近似，标签 `gpt ≈`）会把上一轮精确的
            // `deepseek =` 顶掉，用户看到的就是「一发消息 chip 就退回 gpt」。旧值只差
            // 新增的一条消息，run 结束后的刷新（onSettled → transcript 变化）会算出
            // 新的精确值；首刷（hasLabel=false）不冻，否则切进运行中会话时 chip 会
            // 空白到 run 结束。
            const frozen = slot.hasLabel && runtime.abortRegistry.has(ABORT_KEY.agent(sessionId));
            if (tokenLabel && tokenLabelSessionRef.current === sessionId && !frozen) {
                setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel}));
                // 冻结判据维护：刷出非空标签后，本会话才有「可冻结的旧值」可保。
                if (chatTokenLabelDebounceRef.current.key === `${projectId}#${sessionId}`) {
                    chatTokenLabelDebounceRef.current.hasLabel = true;
                }
            }
        } catch {
            // 失败清标签同样过闸：旧会话的失败不得抹掉新会话的显示。
            // 这里**刻意不过 frozen**：真失败（DB 读取抛错、家族解析
            // 异常）时宁可清空，也不留一个可能过时的精确值。代价是 run 在途且本次
            // 刷新恰好 reject 的窗口里 chip 仍会被清空——已知边界，见 cr-fix-spec
            // K 节 P3；触发概率极低（该路径只在底层读取整体失败时走到）。
            if (tokenLabelSessionRef.current === sessionId) {
                setAgentMeta(prev => (prev == null ? prev : {...prev, tokenLabel: ''}));
            }
        }
    };
    const runRefreshDeps = [runtime, projectId, sessionId];
    const runRefresh = useCallback(runRefreshImpl, runRefreshDeps);

    // nm-style: keep-local — 回调承载防抖槽与会话身份闸状态机，内联回 useCallback 会让调用参数跨行
    const refreshLabelImpl = (): Promise<void> => {
        const key = `${projectId ?? ''}#${sessionId ?? ''}`;
        const slot = chatTokenLabelDebounceRef.current;
        if (slot.key !== key) {
            // 换会话：旧 key 的计时作废（在途一轮让它自然落定，不再挂新 caller）。
            //
            // 顺带收口旧会话挂起的**精确升级延迟计时**（cr2-E-2）：那一轮已经没人
            // 看得上了，越窗后跑起来正是堵返回键的那只手。cancel 的目标必须是
            // 「发起那一轮」的会话身份，所以在 slot.key 赋值之前读 slot.sessionId
            // ——写在赋值之后读到的是新会话，cancel 会打偏。
            const stale = slot.sessionId;
            promptTokens.PreciseUpgrade.cancelDelay(stale);
            // 在途原生计数一并撤掉（tokenizer-native-cancel）：延迟收口只管得到
            // 「还没过桥」的那些，已起跑的那轮是秒级重活，正是堵返回键的元凶。
            // 同用 stale——身份必须取自 slot.key 赋值之前。
            promptTokens.PreciseUpgrade.cancel(runtime, stale);
            if (slot.timer != null) {
                clearTimeout(slot.timer);
                slot.timer = null;
            }
            slot.key = key;
            // 换会话即换「有东西可看」判据：新会话还没刷出过标签，冻结不生效。
            slot.hasLabel = false;
            slot.sessionId = null;
            slot.deferred = null;
            slot.running = null;
        }
        const scheduleTrailing = () => {
            if (slot.timer != null) {
                clearTimeout(slot.timer);
            }
            const timerKey = key;
            // 首刷错峰窗口已于 token-count-perf-r2 Part D 撤回（1200→300，与常规
            // 刷新同档，多触发源合并语义不变）。若日后要恢复首刷差异化窗口，必须
            // 同时回看 PRECISE_UPGRADE_START_DELAY_MS 与取消链路是否还兜得住。
            const win = CHAT_TOKEN_LABEL_DEBOUNCE_MS;
            // 与本轮 timer 同生命周期记下会话身份：换会话/卸载时按它收口升级延迟。
            slot.sessionId = sessionId ?? null;
            // nm-style: keep-local — 回调承载防抖计时收口与在途复用状态机，内联回 setTimeout 会让调用参数跨行
            const onDebounceElapsed = () => {
                slot.timer = null;
                // 计时期间又切了会话（无新触发清理）：本轮按旧 key 作废。
                if (slot.key !== timerKey) {
                    return;
                }
                const deferred = slot.deferred;
                slot.deferred = null;
                const previousRun = slot.running;
                const run = (previousRun ? previousRun.catch(() => undefined) : Promise.resolve()).then(() => runRefresh());
                slot.running = run;
                const settle = () => {
                    if (slot.running === run) {
                        slot.running = null;
                    }
                };
                run.then(settle, settle);
                // runner 内部已全 try/catch、理论上不 reject；这里仍挂兜底，保证
                // caller（多为 void 调用）不接 rejection 也不产生 unhandled。
                run.catch(() => undefined);
                if (deferred != null) {
                    deferred.resolve(run);
                }
            };
            slot.timer = setTimeout(onDebounceElapsed, win);
        };
        if (slot.running != null) {
            // 在途复用：并发触发直接挂正在跑的一轮；追赶轮保证新触发最终被计算。
            scheduleTrailing();
            return slot.running;
        }
        if (slot.deferred == null) {
            let resolve!: (value: Promise<void>) => void;
            const promise = new Promise<void>(res => {
                resolve = res;
            });
            slot.deferred = {promise, resolve};
        }
        scheduleTrailing();
        return slot.deferred.promise;
    };
    const refreshDeps = [projectId, sessionId, runRefresh];
    const refreshChatTokenLabel = useCallback(refreshLabelImpl, refreshDeps);

    // 卸载清理：别让挂起的防抖计时在组件卸载后再触发 setState；同时收口它那一轮
    // 已挂起的精确升级延迟计时（组件已死，没人消费升级标签，秒级重活纯浪费）。
    // 保持 [] 依赖 + 经 ref 读：ref 永远是最新一轮的会话身份，天然正确。
    useEffect(
        () => () => {
            const slot = chatTokenLabelDebounceRef.current;
            if (slot.timer != null) {
                clearTimeout(slot.timer);
                slot.timer = null;
            }
            promptTokens.PreciseUpgrade.cancelDelay(slot.sessionId);
            // 在途原生计数一并撤掉（tokenizer-native-cancel）：组件已死，没人消费
            // 升级标签，已过桥的那轮秒级重活纯浪费。
            promptTokens.PreciseUpgrade.cancel(runtime, slot.sessionId);
        },
        [],
    );

    // refreshChatMeta 的在途复用槽：首屏三处触发（本 hook 的 dep effect、
    // Provider 的 conversation effect、useFocusEffect）在同一挂载周期内
    // 重入，同参调用共享在途 promise，只跑一轮查询。
    // round 是落地的会话身份闸（r4-app-1）：每新起一轮自增，落定前与槽内
    // 轮次比对——只有仍是槽内最新一轮的读数才许落地。切会话后旧会话在途的
    // loadChatAgentMeta 落定（含失败）一律丢弃，否则旧会话的 agentName /
    // modelLabel 会写进新会话（tokenLabel 因显式保留恰好幸免，其余字段不是）。
    const refreshChatMetaInflightRef = useRef<ChatMetaInflight | null>(null);
    const refreshChatMetaRoundRef = useRef(0);

    // showToast 经 ref 取用：它随渲染可能换引用（消费方 context mock 每次
    // 渲染给新函数），若进 refreshChatMeta 依赖会连锁重建 → dep effect 无限
    // 重跑。ref 保住依赖稳定，调用时取最新引用。
    const showToastRef = useRef(showToast);
    useEffect(() => void (showToastRef.current = showToast), [showToast]);

    // nm-style: keep-local — 回调承载 meta 在途槽与轮次闸状态机，内联回 useCallback 会让调用参数跨行
    const metaRefreshImpl = () => {
        const key = `${projectId ?? ''}#${sessionId ?? ''}`;
        const inflight = refreshChatMetaInflightRef.current;
        if (inflight != null && inflight.key === key) {
            return inflight.promise;
        }
        const round = ++refreshChatMetaRoundRef.current;
        // 落地权判据：在途槽里还是这一轮（中途没被别的会话/参数的轮次顶掉）。
        const isCurrentRound = () => refreshChatMetaInflightRef.current?.round === round;
        // 一轮 meta 装载：读当前模型可用性 + 拉会话 agent meta 并写状态（身份闸过滤旧轮落地）。
        const loadAndApplyChatMeta = async (): Promise<void> => {
            // getCurrentModelId 与 loadChatAgentMeta 互不依赖（后者只需
            // projectId/sessionId），并行发起；两路赋值顺序保持
            // （先 hasWorkspaceModel 后 agentMeta），失败语义不变。
            let metaPromise;
            if (projectId != null && sessionId != null) {
                metaPromise = ChatAgentMetaService.load(runtime, projectId, sessionId);
            }
            // 兜底挂接：getCurrentModelId 先失败提前退出时，在途 meta 查询的
            // 拒绝不会变成 unhandled rejection（其结果本就不会再被消费）。
            metaPromise?.catch(() => undefined);
            const currentModel = await runtime.state.getCurrentModelId();
            // 读取失败（错误通道迁移四期）：旧通道为 IIFE rejection 被上层
            // `.catch(() => undefined)` 静默吞掉——同为静默不更新状态。
            if (!currentModel.ok) {
                return;
            }
            const modelId = currentModel.value;
            // hasModel 联动：指针非空但模型已关闭 / 已删除 → 占位 label 并进「无模型」分支
            // （禁输入）。解析是展示层通道，未知异常按「指针存在」的旧口径放行——不让 meta
            // 链断，执行路径的运行时检查兜底。
            let workspaceModelUsable = modelId != null && modelId !== '';
            if (workspaceModelUsable && modelId) {
                try {
                    const resolved = await ModelDisplayLabel.resolve({providers: runtime.providers, providerModels: runtime.providerModels}, modelId);
                    workspaceModelUsable = resolved.exists;
                } catch {
                    // 保持指针存在语义。
                }
            }
            setHasWorkspaceModel(workspaceModelUsable);
            if (metaPromise == null) {
                // 无项目或无活动会话时无法解析 session 绑定：保持未加载（锁定）态，
                // 不用 source:'none' 占位——那会被消费方当成「已删待重选」。
                // 同样过身份闸：本轮的「无会话」结论不能清掉切换后新会话已落地的 meta。
                if (isCurrentRound()) {
                    setAgentMeta(undefined);
                }
                return;
            }
            try {
                const meta = await metaPromise;
                // 会话身份闸（r4-app-1）：旧会话在途的 meta 落定不得写进新会话——
                // 合并写回与链尾标签刷新整段都要「仍是最新一轮」才执行（标签刷新
                // 一旦放行会把身份闸重新指到旧会话，残留就从 meta 字段漏回来）。
                if (!isCurrentRound()) {
                    return;
                }
                // 非 agent 解析类失败（Result.err，错误通道迁移四期）与未知异常同
                // 终端：保持未加载（锁定）态并提示错误，绝不冒充「已删待重选」。
                if (!meta.ok) {
                    setAgentMeta(undefined);
                    showToastRef.current(ToastMessage.toast(coreT({key: "ui.session.agent_info_load_failed"}), meta.error), {kind: 'error'});
                    return;
                }
                setAgentMeta(prev => ({
                    ...prev,
                    ...meta.value,
                    tokenLabel: prev?.tokenLabel ?? '…',
                }));
                void refreshChatTokenLabel();
            } catch (error) {
                // loadChatAgentMeta 仅归一 agent 解析失败（→none meta）；走到
                // 这里的是未知异常——保持未加载（锁定）态并提示错误。失败清场
                // 同样过闸：旧会话的失败既不该清掉新会话的 meta，也不该弹与新
                // 会话无关的提示。
                if (!isCurrentRound()) {
                    return;
                }
                setAgentMeta(undefined);
                showToastRef.current(ToastMessage.toast(coreT({key: "ui.session.agent_info_load_failed"}), error), {kind: 'error'});
            }
        };
        const promise = loadAndApplyChatMeta();
        refreshChatMetaInflightRef.current = {key, round, promise};
        // 落定后清引用：只清自己这一轮，避免覆盖后继（不同参数）的刷新；
        // 完成后无 inflight，下次调用（如重新聚焦）正常发起新一轮。
        const settleInflight = () => {
            if (refreshChatMetaInflightRef.current?.promise === promise) {
                refreshChatMetaInflightRef.current = null;
            }
        };
        promise.then(settleInflight, settleInflight);
        return promise;
    };
    const metaRefreshDeps = [runtime, projectId, sessionId, refreshChatTokenLabel];
    const refreshChatMeta = useCallback(metaRefreshImpl, metaRefreshDeps);

    // nm-style: keep-local — 回调承载项目列表装载状态链（会话列表经 useSessionList），内联回 useCallback 会让调用参数跨行
    const reloadSessionList = sessionList.reload;
    const reloadLists = useCallback(
        async (): Promise<Result<void, AppError>> => {
            const plist = await runtime.projects.list();
            setProjects(plist);
            const pid = projectId ?? plist[0]?.id;
            // projects.get 与会话列表拉取只依赖 pid、互不依赖，并行发起
            //（projects.list 必须先行：pid 取自 plist[0] 兜底）；会话侧的
            // 失败语义由 useSessionList 带回（Result.err，列表不覆盖）。
            const nextSessionsPromise = reloadSessionList();
            // 先挂兜底 handler：get 慢于本查询失败时，等待窗口内不会出现
            // unhandled rejection；真正的失败语义由下方 return 原样承接。
            nextSessionsPromise.catch(() => undefined);
            if (pid) {
                let projectMeta: ChatProject | undefined;
                const projectResult = await runtime.projects.get(pid);
                if (projectResult.ok) {
                    projectMeta = projectResult.value;
                }
                setCurrentProjectMeta(projectMeta);
            } else {
                setCurrentProjectMeta(undefined);
            }
            return nextSessionsPromise;
        },
        [runtime, projectId, reloadSessionList],
    );

    useEffect(() => {
        reloadLists().catch(() => undefined);
    }, [reloadLists]);

    useEffect(() => {
        refreshChatMeta().catch(() => undefined);
    }, [refreshChatMeta]);

    const currentSession = sessionList.sessions.find(s => s.id === sessionId);

    const backFromConversation = useCallback(() => setSubview('sessions'), []);

    const projectsService = useMemo(
        () => createProjectsService({projects: runtime.projects, sessions: runtime.sessions, forgetSession: id => runtime.sessionStreamUnitManager.forgetSession(id)}),
        [runtime],
    );

    const handleCreateProject = useCallback(
        async (name: string): Promise<boolean> => {
            const created = await projectsService.create(name);
            if (!created.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.create_failed"}), created.error), {kind: 'error'});
                return false;
            }
            await setCurrentProject(created.value.id);
            await refreshScope();
            const lr = await reloadLists();
            if (!lr.ok) {
                // 动作本身已成功，这里只是重拉列表失败：不报「创建失败」。
                showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), lr.error), {kind: 'error'});
            }
            return true;
        },
        [projectsService, setCurrentProject, refreshScope, reloadLists, showToast],
    );

    const handleRenameProject = useCallback(
        async (targetProjectId: string, name: string): Promise<boolean> => {
            const renamed = await projectsService.rename(targetProjectId, name);
            if (!renamed.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.rename_failed"}), renamed.error), {kind: 'error'});
                return false;
            }
            const lr = await reloadLists();
            if (!lr.ok) {
                // 动作本身已成功，这里只是重拉列表失败：不报「改名失败」。
                showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), lr.error), {kind: 'error'});
            }
            return true;
        },
        [projectsService, reloadLists, showToast],
    );

    // 复制不切换当前项目：副本只进列表，用户留在原项目。
    const handleCopyProject = useCallback(
        async (targetProjectId: string): Promise<boolean> => {
            const copied = await projectsService.copy(targetProjectId);
            if (!copied.ok) {
                showToast(ToastMessage.toast(coreT({key: "ui.common.copy_failed"}), copied.error), {kind: 'error'});
                return false;
            }
            const lr = await reloadLists();
            if (!lr.ok) {
                // 动作本身已成功，这里只是重拉列表失败：不报「复制失败」。
                showToast(ToastMessage.toast(coreT({key: "ui.common.op_failed"}), lr.error), {kind: 'error'});
            }
            return true;
        },
        [projectsService, reloadLists, showToast],
    );

    // 标记、清内存、图标文件与后台清理都在 ProjectsService 里；这里只负责失败提示与成功后的刷新。
    const handleDeleteProjects = useCallback(async (ids: string[]): Promise<boolean> => {
        const verdict = await projectsService.deleteMany(ids);
        if (verdict.kind === 'busy') {
            showToast(coreT({key: 'ui.project.delete_busy'}));
            return false;
        }
        if (verdict.kind === 'failed') {
            showToast(ToastMessage.toast(coreT({key: 'ui.common.delete_failed'}), verdict.error), {kind: 'error'});
            return false;
        }
        if (verdict.kind === 'ignored') {
            return false;
        }
        await refreshScope();
        await reloadLists();
        return true;
    }, [projectsService, refreshScope, reloadLists, showToast]);

    const bumpWorktreeUiToken = useCallback(() => setVfsKey(k => k + 1), []);

    // FileEditor 的会话身份由路由参数携带；project 域文件（项目工作区）不带。
    const openFileEditor = useCallback(
        (path: string, kind: 'project' | 'session') => {
            if (projectId == null) {
                return;
            }
            if (kind === 'session') {
                if (sessionId == null) {
                    return;
                }
                // 「保存成功后刷新工作区列表」的回调必须在 navigate **之前**写入：
                // 回调不可序列化，不能进路由 params（见 file-editor-saved-callback）。
                fileEditorOnSessionVfsSavedSlot.set(bumpWorktreeUiToken);
                navigation.navigate('FileEditor', {path, sessionId});
            } else {
                navigation.navigate('FileEditor', {path});
            }
        },
        [navigation, projectId, sessionId, bumpWorktreeUiToken],
    );

    const openSessionFilePreview = useCallback(
        (path: string) => {
            setConvPanel('workspace');
            openFileEditor(path, 'session');
        },
        [openFileEditor],
    );

    // 点击 task 工具卡片跳转到子会话只读浏览页。子会话与当前主会话同属一个项目，
    // 故 projectId 取当前会话的项目，sessionId 用入参（子会话 id）。
    // 文件只有一个共享工作区（父会话 session VFS），子 agent 在父工作区干活，
    // 所以把父会话 sessionId 一并传下去，供文件卡片点击时以父 session scope 打开。
    const openSubagentSession = useCallback(
        (childSessionId: string) => {
            if (projectId == null || sessionId == null) {
                return;
            }
            navigation.navigate('SubagentSessionView', {
                projectId,
                sessionId: childSessionId,
                parentSessionId: sessionId,
            });
        },
        [navigation, projectId, sessionId],
    );

    // skill 卡片跳技能详情。write/edit 缺省域解析出的 project 三元组不带
    // projectId（webview / 卡片无会话上下文），这里按当前会话项目补齐。
    const openSkillDetail = useCallback(
        (ref: SkillToolRef) => {
            const isProject = ref.domain === 'project';
            const pid = isProject ? ref.projectId ?? projectId : undefined;
            if (isProject && pid == null) {
                return;
            }
            navigation.navigate('SkillDetail', {
                domain: ref.domain,
                name: ref.name,
                ...(pid != null ? {projectId: pid} : {}),
            });
        },
        [navigation, projectId],
    );

    // 工具结果阅读（search/curl/grep/glob 等兜底卡片）：复用「预览提示词」的
    // PromptTurnDetail 阅读页（纯文本铺开）。正文不走路由参数（可达数百
    // KB），照 useOpenPromptDetail 先例写模块级单例、挂载时读走即清；
    // turnId 作伪 path 稳定 key。title 兜底在 webview 侧（rows-click 的
    // row.name || '工具结果'，数据源就近），宿主不再重复兜底。
    // 带 inputJson（卡片有入参）时阅读页铺「【输入】+【输出】」两段：curl 的
    // body/headers 这类入参只存在于原始入参里，摘要一行给不出，光看输出没法
    // 判断「为什么发了这个请求」。正文用原文 pretty JSON，不做二次格式化。
    const openToolResult = useCallback(
        (payload: {title: string; content: string; inputJson?: string}) => {
            const {title, content, inputJson} = payload;
            const withInput = `${coreT({key: "ui.chat.io_input_label"})}\n${inputJson}\n\n${coreT({key: "ui.chat.io_output_label"})}\n${content}`;
            const body = inputJson != null && inputJson !== '' ? withInput : content;
            promptTurnDetailSlot.set({title, body});
            navigation.navigate('PromptTurnDetail', {
                title,
                turnId: `tool-result-${title}`,
            });
        },
        [navigation],
    );

    // 单树服务（统一路径模型）：会话/项目两域共用同一棵树，链接探测按会话/项目
    // 两个 workplace 候选根依次进行（chat-link-nav 定序不变）。props 链上只流
    // 手机端句柄（片5 上游改道：VfsServiceHandle / WorkplaceHandle，files 服务
    // 同参薄委托，行为不变）。runtime 仅作重建代际依赖（void 引用先例同
    // useChatComposerController 的 annotateEpoch）：句柄工厂经 holder 自取同一
    // 实例，但句柄捕获**创建时**的 core 服务实例，跨重建代际复用会绑到已关闭
    // 的连接上，必须随 runtime 换新。
    const sharedVfs = useMemo(() => {
        void runtime;
        return FilesService.sessionVfs();
    }, [runtime]);
    const sessionWorktree = useMemo(
        () => {
            void runtime;
            return projectId != null && sessionId != null
                ? FilesService.openWorkplace(VfsRoots.sessionWorkplace(projectId, sessionId))
                : null;
        },
        [runtime, projectId, sessionId],
    );
    const projectVfs = sharedVfs;

    // 聊天 markdown 链接点击（webview 上抛 linkClick）：只做意图执行。
    // 识别与探测在 chat-link-nav 纯函数内完成（session 先、project 后，仅文件命中）；
    // http(s) 外跳系统浏览器，外跳失败静默兜底（与原导航守卫语义一致）；
    // session 打开需 projectId+sessionId 齐全，缺参由 openFileEditor 内部降级 no-op。
    const openChatLink = useCallback(
        (href: string) => {
            void ChatLinkNav.resolveChatLinkIntent(href, {
                vfs: sharedVfs,
                sessionRoot: projectId != null && sessionId != null ? VfsRoots.sessionWorkplace(projectId, sessionId) : null,
                projectRoot: projectId != null ? VfsRoots.projectWorkplace(projectId) : null,
            }).then(intent => {
                if (intent.kind === 'external') {
                    void Linking.openURL(intent.url).catch(() => undefined);
                    return;
                }
                if (intent.kind === 'file') {
                    openFileEditor(intent.path, intent.scope);
                    return;
                }
                if (intent.kind === 'not-found') {
                    // 路径型链接双域探测未命中：用户拍板弹提示，不再静默无动作
                    AppToast.show(coreT(ChatLinkResolver.notFoundMessage(intent.path)));
                }
            });
        },
        [sharedVfs, projectId, sessionId, openFileEditor],
    );
    const projectWorktree = useMemo(
        () => {
            void runtime;
            return projectId != null ? FilesService.openWorkplace(VfsRoots.projectWorkplace(projectId)) : null;
        },
        [runtime, projectId],
    );

    return {
        agentMeta,
        hasWorkspaceModel,
        refreshChatMeta,
        refreshChatTokenLabel,
        projects,
        sessions: sessionList.sessions,
        activeIds: sessionList.activeIds,
        interruptedIds: sessionList.interruptedIds,
        currentProject,
        currentSession,
        sessionListPanel: panel,
        setSessionListPanel: setPanel,
        chatSubview,
        setChatSubview: setSubview,
        conversationPanel: convPanel,
        setConversationPanel: setConvPanel,
        projectDrawerOpen,
        setProjectDrawerOpen,
        sessionDrawerOpen,
        setSessionDrawerOpen,
        vfsRefreshKey,
        bumpWorktreeUiToken,
        reloadLists,
        backFromConversation,
        handleCreateProject,
        handleRenameProject,
        handleCopyProject,
        projectsService,
        handleDeleteProjects,
        sessionsService,
        sessionActions,
        openFileEditor,
        openSessionFilePreview,
        openChatLink,
        openSubagentSession,
        openSkillDetail,
        openToolResult,
        // 单树服务：会话/项目两域共用同一实例（统一路径模型，字段名不再按域分）。
        vfs: sharedVfs,
        sessionWorktree,
        projectWorktree,
    };
}
