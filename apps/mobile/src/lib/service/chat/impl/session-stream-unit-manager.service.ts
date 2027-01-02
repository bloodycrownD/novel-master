import type { RunFinishCalibrationProbe as RunFinishCalibrationProbeContract } from '@/lib/model/chat/run-finish-calibration-probe';
import type { SessionViewCache as SessionViewCacheContract } from '@/lib/model/chat/chat-session-view-cache';
/**
 * 会话流式单元编排器（SessionStreamUnitManager，React 树外）。
 *
 * 以 agent-run-manager.service.ts 为模板原样吸收其契约（Step 2；旧文件的
 * 拆除与调用方接线分别在 Step 7 / Step 6 完成）：
 * - per-session 门禁：该会话存在 starting|running 状态的单元，或核心登记表
 *   queryRun(sessionId) 非空（登记表唯一真相：提交即在途）；settled 单元（finished/failed，
 *   含宽限中）不阻塞新 run——旧单元在 startRun 时被替换/吸收（删旧
 *   建新：run_id 更新、状态机回 starting、partial/注入标记与 metrics 随新
 *   单元天然重置），不产生双单元并存；
 * - 全局 refcount 收口：increment 在 startRun 受理路径同步执行，decrement
 *   由全量 FINISHED/FAILED 事件订阅 / finally 早退兜底驱动（不经 UI 面板的
 *   sessionId 过滤）；
 * - promise 链尾 finally 兜底：只要单元仍归本次 startRun 所有（未被事件
 *   路径收尾、未被新 run 替换）即销毁单元 + decrement——事件总线同步分发，
 *   不存在「事件还会再来双减」的组合；
 * - 收尾 runId 所有权校验：runId 不匹配的终态事件（subagent 子 run、旧连接
 *   残留）不收尾、不弹 toast；
 * - 三桥注入：uiBridge（失败 toast）、prefBridge（完成通知/保活开关）、
 *   scopeBridge（通知点按切会话）；桥未注入期间降级，refcount 与单元维护
 *   不依赖桥，始终生效；
 * - 完成通知（AppState 后台口径、失败 5 分钟合并）与保活前台服务起停：
 *   复用 lib/manager/agent-finished-notification.manager 的既有封装，不重写；
 * - dispose 契约：退订事件总线、按「活跃单元」逐个递减模块级 refcount
 *   （settled 单元收尾时已减过，不双减；decrement 对 0 幂等）、停前台服务。
 *
 * 相对模板的新增面（单元化）：units 注册表（LRU 上限
 * SESSION_STREAM_MAX_SETTLED_UNITS，超限淘汰最旧 settled 单元）、settled 宽限
 * 销毁、投影订阅 API subscribe(listener) + snapshot(sessionId)。
 * runtime 装配接线在 Step 6。
 *
 * Step 3 新增：流式事件订阅（TEXT/THINKING_DELTA、STEP_COMMITTED）按
 * sessionId 路由进单元管线（delta 累积/step 边界/缓冲/注入/指标归单元
 * 字段），通知节拍对齐单元 apply（64ms）；child-created 与 pendingChildren
 * 链接语义同批填实。runtime 装配接线在 Step 6。
 *
 * Step 4 新增：消息管线消费面路由——loadSessionTailMessages（tail 加载，
 * 含缓存命中/回源语义）/loadOlderSessionMessages（分页）/requestForceSnapshot
 * （force 快照直发驱动）；messages 以窄口透传进单元（构造处原样传入即可）。
 *
 * 运行状态只在内存：受理/运行/收尾由核心回合管理器内存登记表回答，半截正文
 * 与思考落消息表流式 assistant 行，重启后按普通历史消息显示；端上不再有
 * 重启水合、中断单元与跨重启的「上次生成」/末速读取。会话的消息流首次加载时
 * 从最后一条 assistant 行还原任务卡 pending 映射。
 *
 * Step 6 新增（屏幕订阅接线的消费面与缺口补全）：
 * - 消费型单元：RUN_STARTED 到达时该会话无单元（subagent 子会话 run）即
 *   lazy 建立接收型单元，供子会话屏订阅投影与单一注入实现落点；不占
 *   refcount、不写持久层、收尾不发通知（这些语义只覆盖经 startRun 发起
 *   的 run）；
 * - activeSessionIds()：活跃 run 会话列举（会话列表「停止生成」判活）；
 * - requestStreamReset(sessionId)：广播 reset-stream 控制消息（消息操作后
 *   清流式显示的屏幕驱动入口）。
 *
 * Step 7 新增：收尾校准探针接线（lib/logic/chat/run-finish-calibration-probe，
 * 自旧 use-run-resume-probe 收尾方向迁入的最小版）——低频轮询 + 前台回焦
 * 校准「running 单元 + registry 无注册」的悬挂现场（终态事件丢失兜底），
 * 走 finishRun('failed') 等效收尾；starting 单元不参与（runId 未回填，
 * 判据与 registry 注册时机无关）。
 *
 * Step 7 新增（消息面收口，方案 a）：无单元会话的消息面由本 manager 承担
 * ——loadSessionTailMessages/loadOlderSessionMessages 的 idle 路径（view
 * cache 命中即采纳 / miss 回源 messageStore 窄窗 + hasMore 探针）、
 * readMessagesSnapshot 统一读取口（有单元走投影、空投影回落 idle）、
 * hydrateSessionMessages 同步水合（会话切换防闪）、单元销毁时投影消息面
 * 交接进 idle 视图（宽限销毁/LRU/替换沿不断档）。useChatTabMessages 的
 * 数据管线随之退役，Provider 消息显示单一来源本 manager。
 *
 * @module lib/service/chat/impl/session-stream-unit-manager.service
 */
import {
    EVENT_AGENT_RUN_FAILED,
    EVENT_AGENT_RUN_FINISHED,
    EVENT_AGENT_RUN_STARTED,
    EVENT_AGENT_STEP_COMMITTED,
    EVENT_AGENT_STREAM_TEXT_DELTA,
    EVENT_AGENT_STREAM_THINKING_DELTA,
    EVENT_AGENT_STREAM_TOOL_USE,
    EVENT_AGENT_STREAM_USAGE,
    EVENT_PROJECT_DELETE,
    EVENT_SESSION_DELETE,
    EVENT_SUBAGENT_CHILD_SESSION_CREATED,
} from '@novel-master/core/model/events';
import type {
    AgentRunFailedPayload,
    AgentRunFinishedPayload,
    AgentRunStartedPayload,
    AgentStepCommittedPayload,
    AgentStreamTextDeltaPayload,
    AgentStreamThinkingDeltaPayload,
    AgentStreamToolUsePayload,
    AgentStreamUsagePayload,
    SubagentChildSessionCreatedPayload,
} from '@novel-master/core/model/events';
import type { NovelMasterChatMessage, ToolResultBlock, ToolUseBlock } from '@novel-master/core/model/message';
import {Result, type AppError} from '@novel-master/core/common';
import type {EventSubscription} from '@novel-master/core/common';
import type {UserInput} from '@novel-master/core/model/agent';
import {CoreServices, type CoreRows} from '@novel-master/core/registry';
import type {AgentActivityService} from '@novel-master/core/service/agent';
import {ToolResultViews} from '@novel-master/core/model/chat/presentation/tool-result-view';
import {Container} from '@/lib/container';
import {SessionStreamUnit, SESSION_STREAM_MESSAGES_PAGE_SIZE, STREAM_ROW_IDS_LIMIT} from './session-stream-unit';
import {StreamUnitStatus} from '../../../logic/chat/stream-unit-status';
import type {IncrementalTokenCounter} from '@novel-master/core/model/tokenizer';
import {RunFinishCalibrationProbe} from '../../../logic/chat/run-finish-calibration-probe';
import {SessionViewCache} from '../../../logic/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '../../../logic/chat/chat-transcript-scroll-cache';
import {ScopeKeyCache, type LruMap} from '../../../logic/chat/scope-key-cache';
import {MessagePaging} from '../../../logic/chat/message-paging';
import {LogFactory} from '@novel-master/core/common';
import {AppState} from 'react-native';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {coreT} from '@/lib/utils/i18n/core';

import type {SessionStreamRunSettledStatus} from '@/lib/model/chat/stream-run-settled-status';
import type {IdleMessageView, IdleMessageViewEntry, SessionStreamPrefBridge, SessionStreamScopeBridge, SessionStreamStartOptions, SessionStreamStartResult, SessionStreamTokenEstimatorFactory, SessionStreamUiBridge, SessionStreamUnitTuning, SessionStreamUnitView, SessionStreamWebviewHandle} from '../port/session-stream-unit-manager.port';
import type {SessionStreamUnitManager as SessionStreamUnitManagerPort} from '../port/session-stream-unit-manager.port';

/**
 * reset-stream 的下一拍 force-snapshot 目标（P0-4）：只在该会话仍是同一
 * 单元且未销毁时补发，避免捕获的旧单元把过期快照推给已替换的宿主。
 */
type ForceSnapshotTarget = {
    readonly sessionId: string;
    readonly unit: SessionStreamUnit;
};

/** finishRun 的收尾结果（终态 + 可选失败文案）。 */
type RunOutcome = {
    readonly status: SessionStreamRunSettledStatus;
    readonly errorMessage?: string;
};

/** 编排器日志 scope（detail 只放 id/status/err，正文永不进日志）。 */
const log = LogFactory.create('chat.stream-manager');

/** settled 单元并存的 LRU 上限（含宽限中的与水合常驻的；活跃单元不占槽）。构造参数整改：导出给登记行 streamUnitTuning 的行体作缺省值（nm-style: keep-public — 行表按字符串键消费，按名计数不可见）。 */
export const SESSION_STREAM_MAX_SETTLED_UNITS = 8;

/**
 * 两张「按 sessionId 键、无项目维度」的常驻表（settled 投影 / 无单元消息面）的
 * LRU 上限。与 `chat-session-view-cache` 的 500 同口径（会话视图缓存的既有上限），
 * 不另造数字：这两张表存的是消息全文/投影，长期使用会单调增长，必须有上界。
 *
 * 风险面：超过上限后「很久没打开过的会话」的消息面可能被淘汰，重进时走
 * `loadSessionTailMessages` / `hydrateSessionMessages` 重新填充；活跃/刚结束的
 * run 一定在 `units` 里（有独立的 SESSION_STREAM_MAX_SETTLED_UNITS 保护），
 * 不受此上限影响。
 */
const SESSION_STREAM_MAX_MESSAGE_VIEWS = 500;

/** 空接管映射共享实例（idle 视图缺省值；避免每次新建空 Map 打穿引用比较）。 */
const EMPTY_STREAM_ROW_IDS: ReadonlyMap<string, string> = new Map();
/** 空任务卡 pending 映射共享实例。 */
const EMPTY_PENDING_CHILDREN: ReadonlyMap<string, string> = new Map();

/**
 * idle 上翻的在途态。**不参与 LRU 淘汰**（与 `units` 的
 * `SESSION_STREAM_MAX_SETTLED_UNITS` 同款保护）：条目只在一次
 * `loadOlderSessionMessages` 的 await 窗口内存活，天然受并发上翻数约束。
 */
interface IdleOlderLoadInFlight {
    /** 发起时的视图基线：await 期间本会话条目若被 LRU 淘汰，用它兜底合并。 */
    readonly base: IdleMessageViewEntry;
}

/**
 * 会话流式单元编排器：app 级单会话串行 / 跨会话并行 run 的发起门禁、
 * 事件收尾、通知与保活，以及 per-session 单元注册表（宽限销毁 + LRU）。
 *
 * 生命周期跟随 runtime：Provider retry 重建时须先 {@link dispose} 再销毁连接。
 */
export class SessionStreamUnitManager implements SessionStreamUnitManagerPort {
    // 七个服务依赖全部取值属性（对象装配拍板②）：eventBus/runRepository/sessions/projects/messages/notifications 走手机端登记表（条目与行），agentRunManager 走登记行；agentActivity 走核心行（原 lib/manager 换名转发随对象装配退役）——manager 在 React 树外，属取件口表「手机端非界面代码」可用 CoreServices 的范围。调用时才查登记表，构造期不攥任何实例。
    private get eventBus() {
        return Container.get('eventBus');
    }
    /** core run 服务（在途判定/中止：登记行 runRepository，提交走 agentTurn 行）。 */
    private get runRepository() {
        return Container.get('runRepository');
    }
    /** 会话读口（保活标签的会话名；条目 sessions）。 */
    private get sessions() {
        return Container.get('sessions');
    }
    /** 项目读口（保活标签的项目名；条目 projects）。 */
    private get projects() {
        return Container.get('projects');
    }
    /** 消息读口（Step 4 消息管线：单元消息面与 idle 路径回源；条目 messages）。 */
    private get messages() {
        return Container.get('messages');
    }
    /** 发起一轮运行（登记行 agentTurn，逻辑体是核心的 agentTurnService）。 */
    private get agentTurnService() {
        return Container.get('agentTurn');
    }
    /** 通知与保活模块（登记行 notifications）。 */
    private get notifications() {
        return Container.get('notifications');
    }
    /** 进程级 Agent 运行标记（引用计数；核心行 agentActivity，跨 install 换代保留）。 */
    private get agentActivityCoreService(): AgentActivityService {
        return CoreServices.get('agentActivityService');
    }
    /** core 输入框草稿服务（核心行 composerDraftService）：删除事件清会话草稿的通道。 */
    private get composerDraftCoreService(): CoreRows['composerDraftService'] {
        return CoreServices.get('composerDraftService');
    }
    private readonly units = new Map<string, SessionStreamUnit>();
    /** 发起型 run 的「运行开始」回调，按会话 id 存到开始或单元销毁为止。 */
    private readonly onStarteds = new Map<string, () => void>();
    private subscriptions: EventSubscription[] = [];
    /**
   * 子会话链接反查表：childSessionId → parentSessionId。
   *
   * 登记于 child-created。子会话 run 终态【不】据此摘除父单元的
   * pendingChild——并行 task 批是整批 fork-join（core 侧 runParallel 全部
   * 完成后才 append tool_results，task 结果的 result.value.subagentSessionId
   * 才落库），「第一个子 agent 完成 → 最慢子 agent 完成」的窗口期里先完成的
   * 任务卡两头落空（pending 映射已删、subagentSessionId 未落库）会灰掉不可点；
   * pending 映射须活到父 run 收尾，由单元 settle 内的 clearPendingChildren 统一清空。
   * 本表只用于父收尾/单元出表/forgetSession/dispose 时批量清理相关条目，
   * 防僵尸条目残留。
   */
    private readonly pendingChildParentByChild = new Map<string, string>();
    /**
   * 消费型单元登记（Step 6）：sessionId 集合——由 RUN_STARTED 的 lazy 路径
   * 建立（subagent 子会话 run）。这类单元的收尾不 decrement refcount
   * （increment 归属发起方 run 的 startRun）、不写持久层、不发完成通知。
   */
    private readonly consumptiveSessions = new Set<string>();

    // 构造参数整改（负责人 2026-12-13 口径）：构造函数清空（行 sessionStreamUnitManager
    // 由组装根 register 补登）。tokenEstimatorFactory 与三个调优旋钮（yieldQuantum /
    // settledGraceMs / maxSettledUnits）改经登记行 tokenEstimatorFactory /
    // streamUnitTuning 取值属性，测试经 register 换替身或旋钮，不往构造函数里塞。
    /** 调优旋钮配置（登记行 streamUnitTuning；行体给生产缺省值）。 */
    private get tuning(): SessionStreamUnitTuning {
        return Container.get('streamUnitTuning');
    }
    /** 单元 options 的估算器工厂入参：把登记行对象的 createForSession 适配成 (sessionId) => counter 形态。 */
    private unitTokenEstimatorFactory(): (sessionId: string) => IncrementalTokenCounter {
        return sessionId => Container.get('tokenEstimatorFactory').createForSession(sessionId);
    }

    /** 无单元会话的消息面（Step 7 收口：idle 会话 tail/分页的落点）。挂 500 LRU。 */
    private readonly idleMessageViews: LruMap<IdleMessageViewEntry> = ScopeKeyCache.createLruMap(SESSION_STREAM_MAX_MESSAGE_VIEWS);
    /** 无单元会话首次加载消息流时还原的任务卡 pending 映射（有单元时优先用单元投影）。 */
    private readonly idlePendingChildren = new Map<string, ReadonlyMap<string, string>>();
    /** 已经执行过首次加载任务卡映射还原的会话集合（同会话只还原一次）。 */
    private readonly pendingChildrenRestored = new Set<string>();
    /**
   * idle 上翻的 in-flight 表（**不参与 LRU 淘汰**）：sessionId → 在途态。
   *
   * 为什么不放 LRU 里（CR L1-5）：`loadOlderSessionMessages` 的 idle 分支
   * 「读 LRU → 置 loadingMoreMessages → await 回源 → 读 LRU 合并写回」是
   * 跨 await 的读-改-写。标记若在 LRU 表内，窗口期内别的路径灌进
   * `SESSION_STREAM_MAX_MESSAGE_VIEWS + 1` 个 sessionId 就会把本会话条目
   * 一起淘汰 ⇒ await 落地读到 null ⇒ 本次上翻被静默丢弃、页面再也翻不动。
   * 挪出后：标记不会被淘汰，await 落地时即便条目已被淘汰也用 `base` 兜底
   * 合并并重新 set 回 LRU。
   */
    private readonly idleLoadingMore = new Map<string, IdleOlderLoadInFlight>();

    private uiBridge: SessionStreamUiBridge | undefined;
    private prefBridge: SessionStreamPrefBridge | undefined;
    private scopeBridge: SessionStreamScopeBridge | undefined;
    /** 投影变更监听：单元集合或单元状态每次变更后同步通知。 */
    private readonly listeners = new Set<() => void>();
    /** onForegroundEvent 点按监听的退订函数（dispose 时退订，防 retry 重建累积）。 */
    private offNotificationTap: (() => void) | undefined;
    /** 收尾校准探针（Step 7：事件丢失兜底；dispose 时销毁）。 */
    private calibrationProbe: RunFinishCalibrationProbeContract | undefined;
    /** 前台回焦触发校准的 AppState 订阅（dispose 时退订）。 */
    private calibrationAppStateSub: {remove(): void} | undefined;
    private disposed = false;

    /**
   * tool-use 事件路由（arrow 属性：eventBus 直接持引用，需要稳定 this；
   * 订阅调用因此保持单行）。
   */
    private readonly onToolUse = (payload: AgentStreamToolUsePayload): void => {
        const tool = {id: payload.id, name: payload.name, input: payload.input};
        this.units.get(payload.sessionId)?.ingestToolUse(payload.runId, payload.blockIndex, tool);
    };

    /**
   * reset-stream 的下一拍 force-snapshot（P0-4）：force-snapshot 经适配器
   * 同步调宿主 sendSessionSnapshotNow，它起手读 Provider 的 streamingRows
   * 闭包——必须等 setUnitView 提交后的下一拍再发，否则「清空后的快照」
   * 仍带旧 partial。
   */
    private readonly forceSnapshotSoon = (target: ForceSnapshotTarget): void => {
        const sameUnit = this.units.get(target.sessionId) === target.unit;
        if (sameUnit && !target.unit.isDestroyed()) {
            target.unit.requestForceSnapshot();
        }
    };

    constructor() {
        // 全量订阅 run 生命周期事件（不经 UI 面板过滤）与流式事件（Step 3）：
        // 按 sessionId 路由进对应单元的管线方法——无单元（子会话 run / 旧连接
        // 残留）自然落空。delta 高频不触发投影通知，通知由单元的 apply 节拍
        // （64ms）回调 onProjectionChanged 驱动；运行状态只由核心回合管理器内存
        // 登记表回答，端上只维护内存投影（settled 单元的陈旧 delta 被 ingest 守卫拦截）。
        const bus = this.eventBus;
        this.subscriptions = [
            // RUN_STARTED 只做单元状态迁移与 runId 回填，不碰 refcount。
            bus.subscribe(EVENT_AGENT_RUN_STARTED, (payload: AgentRunStartedPayload) => {
                const {sessionId, projectId} = payload;
                let unit = this.units.get(sessionId);
                if (unit == null) {
                    // Step 6 消费型单元：非本 manager 发起的 run（subagent 子会话 run）。
                    // 子会话屏订阅 manager 取投影/注入，需要子会话 run 有单元落点；
                    // 该类单元不占 refcount（refcount 归属发起方 run 的 startRun）、
                    // 不发完成通知（这些语义只覆盖经 startRun 发起的 run）。
                    unit = this.adoptConsumptiveUnit(sessionId, projectId);
                }
                if (!unit.markRunning(payload.runId)) {
                    // 消费型子会话的 run 复用（同一 childSessionId 连跑两轮）会撞上仍在宽限期内的
                    // settled 旧单元；不替换吸收的话后续 delta / STEP / FINISHED 全被 runId 守卫丢掉，
                    // 子会话屏只能看到首轮的旧内容。发起型 run 的 settled 单元不在此列——那由
                    // startRun 负责替换，这里复活会绕过持久层口径。
                    //
                    // 同一个 runId 的重复 RUN_STARTED（真机轮曾有「回填双发」）不替换：该 runId 的
                    // FINISHED 已被消费，重建出的 running 单元等不到第二次终态 → 屏上停止按钮不消失、
                    // activeSessionIds 误报、单元永不进宽限销毁。
                    if (!this.consumptiveSessions.has(sessionId) || !StreamUnitStatus.isSettled(unit.getStatus()) || unit.getRunId() === payload.runId) {
                        return;
                    }
                    // 句柄迁移 + 消费型标记重建都靠 adoptConsumptiveUnit（removeUnit 会 delete 标记）
                    const inheritedHandles = unit.takeWebviewHandles();
                    const inheritedStreamRowIds = unit.getStreamRowIds();
                    this.removeUnit(sessionId, unit);
                    unit = this.adoptConsumptiveUnit(sessionId, projectId);
                    unit.inheritStreamRowIds(inheritedStreamRowIds);
                    for (const handle of inheritedHandles) {
                        unit.attachWebview(handle);
                    }
                    if (!unit.markRunning(payload.runId)) {
                        return;
                    }
                    // 新单元 messages 为空，屏侧会先落到空数组；立即回源填历史，避免二轮 run 开场空白
                    void this.loadSessionTailMessages(sessionId, {force: true}).catch(error => {
                        log.error('reuse tail reload failed', {sessionId, error});
                    });
                }
                if (!this.consumptiveSessions.has(sessionId)) {
                    // 端上只做「运行开始」回调，消费型单元跳过。
                    this.onStarteds.get(sessionId)?.();
                }
                this.notifyChanged();
            }),
            bus.subscribe(EVENT_AGENT_RUN_FINISHED, (payload: AgentRunFinishedPayload) => {
                this.finishRun(payload.sessionId, payload.runId, {
                    status: 'finished',
                });
            }),
            bus.subscribe(EVENT_AGENT_RUN_FAILED, (payload: AgentRunFailedPayload) => {
                const failure: RunOutcome = {
                    status: 'failed',
                    errorMessage: payload.error,
                };
                this.finishRun(payload.sessionId, payload.runId, failure);
            }),
            bus.subscribe(EVENT_AGENT_STREAM_TEXT_DELTA, (payload: AgentStreamTextDeltaPayload) => {
                const unit = this.units.get(payload.sessionId);
                if (unit != null) {
                    unit.ingestTextDelta(payload.runId, payload.blockIndex, payload.text);
                }
            }),
            bus.subscribe(EVENT_AGENT_STREAM_THINKING_DELTA, (payload: AgentStreamThinkingDeltaPayload) => {
                const unit = this.units.get(payload.sessionId);
                if (unit != null) {
                    unit.ingestThinkingDelta(payload.runId, payload.blockIndex, payload.text);
                }
            }),
            // tool-use（chat-streaming-projection Step 2）：按 blockIndex 落进当前
            // step 的有序块表并立即推 tools-only 的 stream-batch。tool 状态不是
            // 持久字段，不写通（只由单元内的 onProjectionChanged 通知）。
            bus.subscribe(EVENT_AGENT_STREAM_TOOL_USE, this.onToolUse),
            // STEP_COMMITTED：step 边界冲刷 + partial 清零 + 注入标记复位。
            // 单元内含 runId 所有权守卫，生效才触发投影通知；落盘状态由核心回合
            // 管理器在同一事件上更新。
            bus.subscribe(EVENT_AGENT_STEP_COMMITTED, (payload: AgentStepCommittedPayload) => {
                const unit = this.units.get(payload.sessionId);
                const {runId, phase, messageId} = payload;
                if (unit == null || !unit.handleStepCommitted(runId, phase, messageId)) {
                    return;
                }
                this.notifyChanged();
            }),
            // usage 事件（stream-metrics-tokens）：run 级累计 completionTokens 直达
            // unit.ingestUsage 覆盖 heuristic（事件即归账，不经缓冲节拍——与
            // textChars 同口径；风暴面由事件总线 microtask 合批兜住）。
            bus.subscribe(EVENT_AGENT_STREAM_USAGE, (payload: AgentStreamUsagePayload) => {
                const unit = this.units.get(payload.sessionId);
                if (unit != null) {
                    unit.ingestUsage(payload.runId, payload.completionTokens);
                }
            }),
            // child-created：按 parentSessionId 路由进父单元登记（去重在单元内），
            // 同时记反查表供子会话终态摘除。无父单元（父 run 已结束/不在本进程）
            // 自然落空。
            bus.subscribe(EVENT_SUBAGENT_CHILD_SESSION_CREATED, (payload: SubagentChildSessionCreatedPayload) => {
                const unit = this.units.get(payload.parentSessionId);
                if (unit == null) {
                    return;
                }
                const childId = payload.childSessionId;
                const parentId = payload.parentSessionId;
                this.pendingChildParentByChild.set(childId, parentId);
                if (unit.registerPendingChild(payload.childSessionId, payload.title)) {
                    this.notifyChanged();
                }
            }),
        ];
        // PROJECT:DELETE（§6）：核心包标记删除成功后同步发布，端上清内存缓存的
        // 时机从「标记成功后自己再查一遍会话」变成「收到核心包事件时」（事件同步
        // 发，时机一样）——会话现场逐个经 forgetSession 收口，两张按项目前缀键的
        // 缓存逐项目清理。
        this.subscriptions.push(bus.subscribe(EVENT_PROJECT_DELETE, ({projectIds, sessionIds}) => {
            for (const id of sessionIds) {
                this.forgetSession(id);
                // 删除事件即清该会话整份草稿（异步、失败只告警，不阻断事件循环）。
                this.composerDraftCoreService.clear(id)
                    .then(r => {
                        if (!r.ok) log.warn('composer draft clear failed', {sessionId: id, err: r.error});
                    })
                    .catch((err: unknown) => log.warn('composer draft clear threw', {sessionId: id, err}));
                this.notifications.stopKeepAliveService(id);
            }
            for (const id of projectIds) {
                SessionViewCache.clearByProject(id);
                ChatTranscriptScrollCache.clearByProject(id);
            }
        }));

        // SESSION:DELETE：删会话、复制占位被取消都走它。会话的内存现场只在这里收尾——
        // 运行现场、记录界面缓存、没发出去的草稿、保活通知，四样一起清。
        this.subscriptions.push(bus.subscribe(EVENT_SESSION_DELETE, ({sessions}) => {
            for (const {sessionId, projectId} of sessions) {
                this.forgetSession(sessionId);
                SessionViewCache.clear(SessionViewCache.key(projectId, sessionId));
                // 删除事件即清该会话整份草稿（异步、失败只告警，不阻断事件循环）。
                this.composerDraftCoreService.clear(sessionId)
                    .then(r => {
                        if (!r.ok) log.warn('composer draft clear failed', {sessionId, err: r.error});
                    })
                    .catch((err: unknown) => log.warn('composer draft clear threw', {sessionId, err}));
                this.notifications.stopKeepAliveService(sessionId);
            }
        }));

        // 通知点按：切 scope 到目标会话（已在目标会话则跳过切换）+ 导航 Chat tab。
        // onBackgroundEvent 为模块级一次注册（handler 引用替换），不随实例退订；
        // 这里只握 onForegroundEvent 的退订函数，dispose 时退订。
        this.offNotificationTap = this.notifications.registerTapHandling(sessionId => {
            const bridge = this.scopeBridge;
            if (bridge?.getCurrentSessionId() !== sessionId) {
                void bridge?.setCurrentSession(sessionId).catch(() => undefined);
            }
            this.notifications.navigateToChatTab();
        });

        // 收尾校准探针（Step 7 自旧 run 探针的收尾方向迁入）：低频轮询 +
        // 前台回焦校准「running 单元 + registry 无注册」的悬挂现场，防 core
        // 终态事件丢失导致「生成中」永久残留。starting 单元不参与（runId 未
        // 回填；core 的 register 在 runAgentTurn 函数入口执行，受理即在途，
        // 与注册时机无关；该场景由 finally 兜底）。
        this.calibrationProbe = RunFinishCalibrationProbe.create({
            activeSessionIds: () => this.listCalibratableSessionIds(),
            isRunRegistered: sessionId => this.runRepository.queryRun(sessionId) != null,
            // 校准收尾（终态事件丢失的兜底）：走与 FAILED 事件等效的收尾路径——
            // runId 所有权匹配则 settle('failed')，refcount/通知/保活照常
            // 收口。经 startRun 发起的 run 的 runAgentTurn promise 挂死场景同样
            // 被覆盖（finally 永不到达时这里是唯一收尾点）。
            onRunLost: sessionId => {
                const unit = this.units.get(sessionId);
                if (unit == null || !this.isActiveUnit(unit)) {
                    return;
                }
                const runId = unit.getRunId();
                if (runId != null) {
                    const failure: RunOutcome = {
                        status: 'failed',
                        errorMessage: coreT({key: "ui.chat.stream_disconnected"}),
                    };
                    this.finishRun(sessionId, runId, failure);
                }
            },
        });
        this.calibrationAppStateSub = AppState.addEventListener('change', state => {
            if (state === 'active') {
                this.calibrationProbe?.calibrate();
            }
        });

    }

    /**
   * Provider ready 后注入 UI toast 桥。
   *
   * nm-style: keep-public — Provider 装配的跨层注入端口（Manager 在 React 树外）。
   */
    setUiBridge(bridge: SessionStreamUiBridge): void {
        this.uiBridge = bridge;
    }

    /**
   * Provider ready 后注入偏好读取桥。
   *
   * nm-style: keep-public — Provider 装配的跨层注入端口。
   */
    setPrefBridge(bridge: SessionStreamPrefBridge): void {
        this.prefBridge = bridge;
    }

    /**
   * Provider ready 后注入 scope 桥。
   *
   * nm-style: keep-public — Provider 装配的跨层注入端口。
   */
    setScopeBridge(bridge: SessionStreamScopeBridge): void {
        this.scopeBridge = bridge;
    }

    /**
   * 速率读数口（token/秒）：活跃单元给实时滑窗值（暂停期随 nowMs 增长自然
   * 衰减）；终态单元给收尾冻结的末值（不随 nowMs 衰减）；无单元返回 null
   * （重启后指标条为空，新一轮从实时事件重新积累）。
   *
   * 活跃但样本不足时返回 null 而不回落上一轮冻结值——否则新一轮首秒会
   * 显示上一轮的速度。
   */
    rateTokensPerSecond(sessionId: string, nowMs: number): number | null {
        const unit = this.units.get(sessionId);
        if (unit == null) {
            return null;
        }
        return StreamUnitStatus.isSettled(unit.getStatus()) ? unit.getFinalRateTokensPerSecond() : unit.getRateTokensPerSecond(nowMs);
    }

    /**
     * 遗忘会话（Step 6 会话删除链路调用）：销毁该会话单元并清 idle 消息面与还原的任务卡映射。
     *
     * 只清内存：流式消息由 core 会话删除事务联动清理（deleteSessionTree / 项目删除级联），
     * 此处不重复写库。活跃单元被遗忘时同步 decrement（对齐 dispose 的收口，防 refcount 泄漏）。
     */
    forgetSession(sessionId: string): void {
        // 反查表双向清理：该会话作为父（value 侧）的条目由 removeUnit 内的
        // clearPendingChildIndex 摘；作为子（key 侧）的条目在这里摘——会话删除
        // 后 id 不应残留映射（removeUnit 的 value 侧清理覆盖不到 key 侧）。
        for (const [childId, parent] of this.pendingChildParentByChild) {
            if (childId === sessionId || parent === sessionId) {
                this.pendingChildParentByChild.delete(childId);
            }
        }
        const unit = this.units.get(sessionId);
        if (unit != null) {
            if (!StreamUnitStatus.isSettled(unit.getStatus()) && !this.consumptiveSessions.has(sessionId)) {
                this.agentActivityCoreService.decrement();
            }
            this.removeUnit(sessionId, unit);
        }
        this.idlePendingChildren.delete(sessionId);
        this.pendingChildrenRestored.delete(sessionId);
        this.idleMessageViews.delete(sessionId);
        // 在途上翻一并作废：会话已被删除，窗口期落地时不得把它写回（否则
        // forgetSession 之后又凭空长出一条消息面）。
        this.idleLoadingMore.delete(sessionId);
        this.notifyChanged();
    }

    /**
   * 某 session 当前是否有进行中的 run（starting|running 单元）。
   *
   * nm-style: keep-public — spec §7.1.3 点名的测试访问器之一（活跃 run 观测面）。
   */
    hasActiveRun(sessionId: string): boolean {
        const unit = this.units.get(sessionId);
        return unit != null && this.isActiveUnit(unit);
    }

    /**
   * 当前有活跃 run（starting|running 单元，含消费型子会话 run）的
   * sessionId 列表（Step 6 会话列表「停止生成」入口的判活数据源）。
   */
    activeSessionIds(): readonly string[] {
        const ids: string[] = [];
        for (const [sessionId, unit] of this.units) {
            if (this.isActiveUnit(unit)) {
                ids.push(sessionId);
            }
        }
        return ids;
    }

    /**
   * 任务卡 pending 映射读取口：有单元用单元投影（含运行中 child-created 登记），
   * 无单元回落首次加载消息流时从最后一条 assistant 行还原的映射。
   */
    pendingChildrenByTitle(sessionId: string): ReadonlyMap<string, string> {
        const unit = this.units.get(sessionId);
        if (unit != null) {
            return unit.snapshot().pendingChildrenByTitle;
        }
        return this.idlePendingChildren.get(sessionId) ?? EMPTY_PENDING_CHILDREN;
    }

    /**
   * 请求该会话单元清掉流式投影并向全句柄广播 reset-stream（Step 6 屏幕
   * 接线：消息操作 rollback/fork 等场景，对应 webview 的 resetStream；
   * 无单元 no-op）。
   *
   * 顺序（P0-4）：先 `unit.clearStreamProjection()` 拿被清掉的 streamId →
   * 广播 `{streamIds}` → 通知 → 下一拍再 force-snapshot。force-snapshot 经
   * 适配器同步调宿主 `sendSessionSnapshotNow`，它起手读 Provider 的
   * streamingRows 闭包；必须等 `setUnitView` 提交后的下一拍发，否则
   * 「清空后的快照」仍带旧 partial。
   *
   * nm-style: keep-public — useChatTabController 的消息操作（rollback/fork）
   * 唯一驱动入口，承载单元私有投影清理与下一拍 force-snapshot 时序。
   */
    requestStreamReset(sessionId: string): void {
        const unit = this.units.get(sessionId);
        if (unit == null) {
            return;
        }
        // 只清投影可见的行 id（已接管的 DB-backed 行不在列表里，P1-4）；无可见
        // 行时跳过广播，只补一次 force snapshot（少一次 generation 作废）。
        const removed = unit.clearStreamProjection();
        if (removed.length > 0) {
            unit.broadcastControlMessage({type: 'reset-stream', streamIds: removed});
        }
        this.notifyChanged();
        setTimeout(() => this.forceSnapshotSoon({sessionId, unit}), 0);
    }

    /**
   * 某 session 的单元投影：无单元为 null；starting 时 runId 为 null。
   * UI 侧以此为唯一事实源，不自行推衡。事件同步总线保证 UI 侧同名事件
   * 回调执行时投影已更新（Manager 订阅先于 UI 建立）。
   */
    snapshot(sessionId: string): SessionStreamUnitView | null {
        return this.units.get(sessionId)?.snapshot() ?? null;
    }

    /**
   * 订阅投影变更（受理/状态迁移/收尾/宽限销毁/LRU 淘汰/替换/
   * step 边界/child 链接变化，以及运行中单元的 apply 节拍≈64ms 均触发）
   * ——会话运行态视图的响应源。返回退订函数；dispose 后不再通知。
   */
    subscribe(listener: () => void): () => void {
        this.listeners.add(listener);
        return () => {
            this.listeners.delete(listener);
        };
    }

    /**
   * 当前注册表中的单元总数（含活跃与 settled；诊断/测试用）。
   *
   * nm-style: keep-public — spec §7.1.3 点名的测试访问器之一（LRU 淘汰观测面）。
   */
    unitCount(): number {
        return this.units.size;
    }

    /**
   * 把 webview 句柄挂到该会话的单元（Step 6 屏幕接线的消费面；无单元
   * no-op）。单元内会在 attach 时尝试注入本 step 已累积的 partial。
   */
    attachWebview(sessionId: string, handle: SessionStreamWebviewHandle): void {
        this.units.get(sessionId)?.attachWebview(handle);
    }

    /** 摘除该会话单元上的 webview 句柄（无单元/未注册 no-op）。 */
    detachWebview(sessionId: string, handleId: string): void {
        this.units.get(sessionId)?.detachWebview(handleId);
    }

    /**
   * tail 加载（Step 6 屏幕接线的消费面）：路由进该会话单元的消息管线。
   * 非 force = 会话切换水合语义（缓存命中不回源）；force = 无条件回源 DB。
   * 无单元（Step 7 收口）：走 idle 路径——view cache 命中即采纳、miss 回源
   * messageStore 窄窗，不建单元、不碰单元投影；projectId 供 view cache
   * 键用（缺省只回源、不读写缓存）。
   */
    // prettier-ignore
    async loadSessionTailMessages(sessionId: string, options?: {readonly force?: boolean; readonly projectId?: string}): Promise<Result<readonly NovelMasterChatMessage[] | null, AppError>> {
        const force = options?.force;
        const unit = this.units.get(sessionId);
        if (unit != null) {
            const loaded = await unit.loadTailMessages(force != null ? {force} : undefined);
            if (loaded.ok) {
                await this.restorePendingChildrenFromLastAssistant(sessionId);
            }
            return loaded;
        }
        // 无单元（Step 7 收口）：idle 路径——缓存命中采纳（仅面空时窗口化）→
        // 回源单查询（多取一条判定 hasMore）→ 写缓存。Step 2 单查询化：tail 一次
        // 取 `页大小 + 1`，返回超过页大小即 hasMore=true 并裁去多取的最旧一行
        // （queryByParams 降序取回后 reverse 成 seq 升序、最旧在前，多取的一行在数组头部）。
        const forceReload = force ?? false;
        const projectId = options?.projectId;
        let cacheKey: string | null = null;
        if (projectId != null) {
            cacheKey = SessionViewCache.key(projectId, sessionId);
        }
        if (cacheKey != null && !forceReload) {
            const cached = SessionViewCache.get(cacheKey);
            if (cached != null) {
                // 与单元路径同款守卫：只有冷启动水合才裁窗口。idle 视图已有消息面
                // 时（重进 / idle 分页翻出来的浏览史），整面采纳——截回去等于当着
                // 用户的面把转录塌掉。当前唯一调用方 loadSessionTailMessages 在
                // 重进场景确实会带着非空面进来，守卫不是空转。
                const idleCount = this.idleMessageViews.get(sessionId)?.messages.length ?? 0;
                const adopted = idleCount === 0 ? SessionViewCache.hydrateWindowFromCache(cached) : cached;
                this.applyIdleMessages(sessionId, adopted);
                await this.restorePendingChildrenFromLastAssistant(sessionId);
                return Result.ok([...adopted.messages]);
            }
        }
        const limit = SESSION_STREAM_MESSAGES_PAGE_SIZE + 1;
        const fetchedRead = await this.messages.queryByParams({ sessionId, limit, descending: true });
        if (!fetchedRead.ok) {
            return Result.err(fetchedRead.error);
        }
        const fetched = [...fetchedRead.value].reverse();
        const hasMore = fetched.length > SESSION_STREAM_MESSAGES_PAGE_SIZE;
        const list = hasMore ? fetched.slice(1) : fetched;
        if (cacheKey != null) {
            SessionViewCache.set(cacheKey, {messages: list, hasMoreMessages: hasMore});
        }
        this.applyIdleMessages(sessionId, {messages: list, hasMoreMessages: hasMore});
        await this.restorePendingChildrenFromLastAssistant(sessionId);
        return Result.ok([...list]);
    }

    /**
     * 会话的消息流首次加载时，从最后一条 assistant 行的 task 配对结果还原任务卡
     * pendingChildren 映射（原挂在重启水合里的能力迁到这里）：有单元时逐条登记进
     * 单元投影，无单元时存进 idlePendingChildren 供 pendingChildrenByTitle 读取。
     * 同会话只还原一次；读失败只记日志不阻塞消息显示。
     */
    private async restorePendingChildrenFromLastAssistant(sessionId: string): Promise<void> {
        if (this.pendingChildrenRestored.has(sessionId)) {
            return;
        }
        this.pendingChildrenRestored.add(sessionId);
        const assistantRead = await this.messages.queryByParams({
            sessionId,
            role: 'assistant',
            hidden: false,
            descending: true,
            limit: 1,
        });
        if (!assistantRead.ok) {
            log.warn('task pending restore assistant read failed', {sessionId, err: assistantRead.error});
            return;
        }
        const assistantMessage = assistantRead.value[0];
        if (assistantMessage == null) {
            return;
        }
        const taskUses = (assistantMessage.content ?? []).filter(
            (block): block is ToolUseBlock => block.type === 'tool_use' && block.name === 'task',
        );
        if (taskUses.length === 0) {
            return;
        }
        const resultsRead = await this.messages.queryByParams({
            sessionId,
            role: 'user',
            fromSeq: assistantMessage.seq + 1,
            limit: 1,
        });
        if (!resultsRead.ok) {
            log.warn('task pending restore results read failed', {sessionId, err: resultsRead.error});
            return;
        }
        const resultByUseId = new Map<string, ToolResultBlock>();
        for (const message of resultsRead.value) {
            for (const block of message.content ?? []) {
                if (block.type === 'tool_result') {
                    resultByUseId.set(block.toolUseId, block);
                }
            }
        }
        const restored = new Map<string, string>();
        for (const use of taskUses) {
            const result = resultByUseId.get(use.id);
            if (result == null) {
                continue;
            }
            const childSessionId = ToolResultViews.from(result).subagentSessionId?.trim();
            if (childSessionId == null || childSessionId.length === 0) {
                continue;
            }
            const description = typeof use.input.description === 'string' ? use.input.description.trim() : '';
            const prompt = typeof use.input.prompt === 'string' ? use.input.prompt.trim() : '';
            const title = description || prompt.slice(0, 40);
            if (title.length === 0) {
                continue;
            }
            restored.set(title, childSessionId);
            this.pendingChildParentByChild.set(childSessionId, sessionId);
        }
        if (restored.size === 0) {
            return;
        }
        const unit = this.units.get(sessionId);
        if (unit != null) {
            let changed = false;
            for (const [title, childSessionId] of restored) {
                changed = unit.registerPendingChild(childSessionId, title) || changed;
            }
            if (changed) {
                this.notifyChanged();
            }
            return;
        }
        this.idlePendingChildren.set(sessionId, restored);
        this.notifyChanged();
    }

    /**
   * 分页加载更早消息：有单元走单元管线；无单元走 idle 分页（以 idle 视图
   * 首行 seq 为锚向上翻页，结果写 view cache 与 idle 视图）。
   *
   * in-flight 标记与兜底基线都存在 `idleLoadingMore`（不参与 LRU 淘汰），
   * 不写进 LRU 表内：读-改-写跨一个 `await`，标记若在表内，窗口期内的
   * 淘汰会连标记带数据一起抹掉，本次上翻被静默丢弃（CR L1-5）。
   *
   * nm-style: keep-public — ChatTabProvider 的 idle 分页唯一入口，读写
   * manager 私有 idleMessageViews/idleLoadingMore 与视图缓存。
   */
    // prettier-ignore
    async loadOlderSessionMessages(sessionId: string, projectId?: string): Promise<Result<void, AppError>> {
        const unit = this.units.get(sessionId);
        if (unit != null) {
            return unit.loadOlderMessages();
        }
        const idle = this.idleMessageViews.get(sessionId);
        if (idle == null || this.idleLoadingMore.has(sessionId)) {
            return Result.ok(undefined);
        }
        if (idle.messages.length === 0) {
            return Result.ok(undefined);
        }
        const beforeSeq = idle.messages[0]?.seq;
        if (beforeSeq == null) {
            return Result.ok(undefined);
        }
        this.idleLoadingMore.set(sessionId, {base: idle});
        this.notifyChanged();
        try {
            const olderRead = await this.messages.queryByParams({ sessionId, limit: SESSION_STREAM_MESSAGES_PAGE_SIZE, beforeSeq, descending: true });
            if (!olderRead.ok) {
                // 同 loadSessionTailMessages：已知失败沿 Result 接力（p26 门⑦），不再抛。
                return Result.err(olderRead.error);
            }
            const older = [...olderRead.value].reverse();
            const inFlight = this.idleLoadingMore.get(sessionId);
            if (inFlight == null) {
                // 窗口期内会话被遗忘（forgetSession）或 manager 已 dispose：本次结果
                // 不再落地（与 in-flight 标记仍在 LRU 表内的旧行为同语义）。
                return Result.ok(undefined);
            }
            // 窗口期内本会话条目若被 LRU 淘汰（别的路径灌进 CAP+1 个 sessionId），
            // 用发起时的基线兜底合并——本次上翻的数据仍会 set 回 LRU，页面照常翻。
            const current = this.idleMessageViews.get(sessionId) ?? inFlight.base;
            if (older.length === 0) {
                this.idleLoadingMore.delete(sessionId);
                this.idleMessageViews.set(sessionId, {...current, hasMoreMessages: false});
                this.notifyChanged();
                return Result.ok(undefined);
            }
            const hasMore = older.length === SESSION_STREAM_MESSAGES_PAGE_SIZE;
            const next = MessagePaging.prependOlder(current.messages, older);
            if (projectId != null) {
                const cacheKey = SessionViewCache.key(projectId, sessionId);
                SessionViewCache.set(cacheKey, {messages: next, hasMoreMessages: hasMore});
            }
            this.idleLoadingMore.delete(sessionId);
            this.idleMessageViews.set(sessionId, {
                messages: next,
                hasMoreMessages: hasMore,
                streamRowIds: current.streamRowIds,
            });
            this.notifyChanged();
            return Result.ok(undefined);
        } finally {
            // 异常/早退路径的标记复位（成功路径已提前 delete，这里是幂等兜底）。
            if (this.idleLoadingMore.delete(sessionId)) {
                this.notifyChanged();
            }
        }
    }

    /**
   * 消息面统一读取口（Step 7 收口：Provider 消息显示的单一来源）：
   * - 有单元：走投影字段（tail/分页/step reload 均为单元消息面）——
   *   单元消息面为空且 idle 有值时回落 idle（新 run 替换沿 starting 单元
   *   尚未加载，回落防历史消息闪空）；
   * - 无单元：idle 视图（从未加载过为 null，消费方按空处理）。
   *
   * `loadingMoreMessages` 在 idle 分支从 `idleLoadingMore` 合成（不在 LRU
   * 表内，见该字段注释）；有单元分支仍取单元投影自带的同名标记。
   */
    readMessagesSnapshot(sessionId: string): IdleMessageView | null {
        const unit = this.units.get(sessionId);
        if (unit != null) {
            const snap = unit.snapshot();
            if (snap.messages.length > 0) {
                return {
                    messages: snap.messages,
                    hasMoreMessages: snap.hasMoreMessages,
                    loadingMoreMessages: snap.loadingMoreMessages,
                    streamRowIds: snap.streamRowIds,
                };
            }
            const idle = this.idleMessageViews.get(sessionId);
            if (idle != null) {
                return {
                    ...idle,
                    loadingMoreMessages: this.idleLoadingMore.has(sessionId),
                };
            }
            return {
                messages: snap.messages,
                hasMoreMessages: snap.hasMoreMessages,
                loadingMoreMessages: snap.loadingMoreMessages,
                streamRowIds: snap.streamRowIds,
            };
        }
        const idle = this.idleMessageViews.get(sessionId);
        return idle != null ? {...idle, loadingMoreMessages: this.idleLoadingMore.has(sessionId)} : null;
    }

    /**
   * 同步水合（会话切换防闪，原 useChatTabMessages.hydrateFromSessionCache
   * 的等价语义）：view cache 命中即采纳进 idle 视图、miss 清空；有单元
   * （投影接管消息面）no-op。写完通知一次。
   *
   * nm-style: keep-public — 会话切换防闪的唯一水合入口，读写 manager 私有
   * idleMessageViews 与 view cache，调用侧无法 own 这段状态。
   */
    hydrateSessionMessages(sessionId: string, projectId: string): void {
        if (this.units.has(sessionId)) {
            return;
        }
        const cacheKey = SessionViewCache.key(projectId, sessionId);
        const cached = SessionViewCache.get(cacheKey);
        if (cached != null) {
            const windowed = SessionViewCache.hydrateWindowFromCache(cached);
            this.idleMessageViews.set(sessionId, {
                messages: [...windowed.messages],
                hasMoreMessages: windowed.hasMoreMessages,
                streamRowIds: this.idleStreamRowIds(sessionId),
            });
        } else {
            this.idleMessageViews.set(sessionId, {
                messages: [],
                hasMoreMessages: false,
                streamRowIds: this.idleStreamRowIds(sessionId),
            });
        }
        this.notifyChanged();
    }

    /** 采纳 idle 消息面并通知（通知驱动 Provider 的消息快照刷新）。 */
    private applyIdleMessages(sessionId: string, view: SessionViewCacheContract): void {
        this.idleMessageViews.set(sessionId, {
            messages: [...view.messages],
            hasMoreMessages: view.hasMoreMessages,
            streamRowIds: this.idleStreamRowIds(sessionId),
        });
        this.notifyChanged();
    }

    /**
   * idle 视图当前的接管映射（缺省空 Map）。所有 idleMessageViews.set 写入点
   * 都必须经它保留既有映射——单元出表后任意一次 tail/older 刷新丢了 map，
   * 已接管的 assistant 行就会回退 DB id（remount/闪动，P1-3）。
   */
    private idleStreamRowIds(sessionId: string): ReadonlyMap<string, string> {
        return this.idleMessageViews.get(sessionId)?.streamRowIds ?? EMPTY_STREAM_ROW_IDS;
    }

    /**
   * 发起 run：per-session 门禁 + fire-and-forget。
   *
   * 门禁钉死「该会话存在 starting|running 单元或
   * abortRegistry.has(ABORT_KEY.agent(sessionId)) 为真即拒绝，返回明确错误而非静默」——core 的 register 在 runAgentTurn 函数
   * 入口执行（受理即在途），单看 registry 仍会在受理空窗内漏放第二个同会话
   * run。settled 单元不阻塞：finished/failed（含宽限中）
   * 的旧单元被替换吸收——删旧建新（run_id 更新、状态机回 starting、
   * partial/注入标记/metrics 随新单元重置），无双单元并存。
   *
   * 受理路径同步 increment refcount（对齐 desktop agent.ts 的形状），decrement
   * 由事件订阅 / finally 早退兜底负责；startRun 本身同步返回，不 await run。
   * 运行状态只存在核心回合管理器内存登记表，端上不写持久层。
   *
   * nm-style: keep-public — Composer/测试发起 run 的唯一跨层入口，承载
   * units 替换吸收、refcount increment 与受理回调。
   */
    // prettier-ignore
    startRun(sessionId: string, projectId: string, input: UserInput, options?: SessionStreamStartOptions): SessionStreamStartResult {
        if (this.disposed) {
            return {ok: false, error: coreT({key: "ui.chat.runtime_rebuilding"})};
        }
        const existing = this.units.get(sessionId);
        if (
            (existing != null && this.isActiveUnit(existing)) ||
            this.runRepository.queryRun(sessionId) != null
        ) {
            return {ok: false, error: coreT({key: "ui.chat.session_generating_busy"})};
        }

        // settled 旧单元（finished/failed，含宽限中）替换吸收：删旧建新。
        // 句柄迁移：旧单元销毁会清空句柄注册表，而 hasUnit 在旧→新之间连续
        // （不触发屏幕侧 attach effect 重挂）——不迁移的话新 run 的流式推送
        // 全程无句柄（HANDLE-NULL：会话内不渲染、退出重进注入才可见）。
        let inheritedHandles: SessionStreamWebviewHandle[] = [];
        // 出表单元的映射交接给 idle；无单元时从 idle 承接（单元宽限销毁/LRU
        // 出表后新 run 必须继承，否则已接管的 assistant 行回退 DB id → remount，
        // I5/R5）。
        let inheritedIds = this.idleStreamRowIds(sessionId);
        if (existing != null) {
            inheritedHandles = existing.takeWebviewHandles();
            inheritedIds = existing.getStreamRowIds();
            this.removeUnit(sessionId, existing);
        }
        const unit = new SessionStreamUnit({
            sessionId,
            projectId,
            messageStore: this.messages,
            tokenEstimatorFactory: this.unitTokenEstimatorFactory(),
            onSettled: options?.onSettled,
            settledGraceMs: this.tuning.settledGraceMs,
            onGraceExpired: expired => this.handleGraceExpired(sessionId, expired),
            onProjectionChanged: () => this.notifyChanged(),
        });
        if (options?.onStarted != null) {
            this.onStarteds.set(sessionId, options.onStarted);
        }
        unit.begin();
        unit.inheritStreamRowIds(inheritedIds);
        for (const handle of inheritedHandles) {
            unit.attachWebview(handle);
        }
        this.units.set(sessionId, unit);
        // 受理登记与 starting 状态由核心 submitRun 在入口完成（登记表唯一真相）。
        this.notifyChanged();
        this.agentActivityCoreService.increment();
        // 受理后按需刷新保活通知：消息通知总开关开启才操作（开关关时受理不
        // 产生任何通知刷新）。两段式时序（Step 8 忙期优先）——第一段无标签调
        // this.notifications.startKeepAliveService(sessionId) 登记受理意图（常驻模式下该调用
        // 是 no-op；通知启停决策权已收归模块内的常驻开关态）；第二段会话名/
        // 项目名两查询并发，查回后带标签再调同一函数，经既有 labelsVersion →
        // reconcileKeepAlive「同 id 原位刷新」把内容切到「正在生成 · 会话名」；
        // 取不到名字不阻塞、仅内容缺省。
        void this.startKeepAliveQuietly(sessionId, projectId).catch(err => {
            log.error('startKeepAlive failed', {sessionId, err});
        });

        void this.agentTurnService.submitRun(sessionId, input).result.then(outcome => {
            // 已知失败沿 Failed 分支到达：终态事件已由 core 补发，此处走与 catch 同款
            // 的兜底收尾（事件已 settled 时 finishRun 幂等拦截）。
            if (outcome.kind === 'failed') {
                const current = this.units.get(sessionId);
                if (
                    current === unit &&
                    current.getRunId() == null &&
                    !StreamUnitStatus.isSettled(current.getStatus())
                ) {
                    this.uiBridge?.onError(outcome.error instanceof Error ? outcome.error.message : String(outcome.error));
                }
                return;
            }
            // 前奏期停止：core 在检查点命中 abort 时落 Cancelled（stepsExecuted=0、无模型请求）。
            //
            // core 会在返回前补发一条终态事件：检查点命中发 FINISHED(runId:'')——
            // **事件路径优先收口**，所以这段降级为幂等兜底：事件已收口过时单元已
            // settled，finishRun 的 settle 状态机把它挡成 no-op。之所以还留着，
            // 是为了兜住「事件真的丢了」的形态；starting 单元仍按 FINISHED 同款语义
            // 收尾（cancelled 归 finished 家族，流式中途停止同样走 finishRun('finished')）。
            // 运行器中途被停带真实 runId，只走事件路径。
            if (outcome.kind === 'cancelled') {
                const current = this.units.get(sessionId);
                if (current === unit && current.getRunId() == null) {
                    this.finishRun(sessionId, '', {status: 'finished'});
                }
            }
            })
            .catch(err => {
                log.error('run failed', {
                    sessionId,
                    projectId,
                    err:
                        err instanceof Error
                            ? {name: err.name, message: err.message}
                            : String(err),
                });
                // toast 只由「throw 路径独占」的那一种形态弹：事件路径（core 必发
                // EVENT_AGENT_RUN_FAILED——runner 期带真实 runId，r3-run-1 之后前奏
                // 抛错也发 FAILED(runId:'')，事件收口 finishRun 里已经 onError 过
                // 一次）会在这里被 settled 判据拦下。缺了
                // `!StreamUnitStatus.isSettled(...)` 这半个条件，前奏抛错会双弹。
                // 单元非本次（事件已收尾或已被替换）同理不弹。
                const current = this.units.get(sessionId);
                if (
                    current === unit &&
                    current.getRunId() == null &&
                    !StreamUnitStatus.isSettled(current.getStatus())
                ) {
                    const message = err instanceof Error ? err.message : String(err);
                    this.uiBridge?.onError(message);
                }
            })
            .finally(() => {
                const current = this.units.get(sessionId);
                if (
                    current !== unit ||
                    StreamUnitStatus.isSettled(current.getStatus())
                ) {
                    // 已被新一轮 startRun 替换（current !== unit），或事件路径已收尾
                    // （单元已 settled 进宽限期）——不双减、不动宽限中的终态投影。
                    // 与模板的差异：模板收尾即删 entry，所有权比对即可判收尾；单元化
                    // 后 settled 单元仍留在注册表，须加终态判断。
                    return;
                }
                // 安全性依据（对齐模板 MF-2）：事件总线是同步分发的——若事件路径
                // （FINISHED/FAILED）已收尾过，此刻单元必然已 settled（上面的终态
                // 判断拦下）或已被替换；因此走到这里时不可能再有终态事件来双减，
                // 一律收尾。这覆盖了「RUN_STARTED 已达但 core 在主 try 前抛错、
                // 无终态事件」的窗口（否则单元/refcount 永久泄漏）；finishRun 的
                // runId 所有权 + settle 状态守卫是另一道双保险。
                // 此路径不走 settle（非正常终态）：直接销毁单元出表。
                this.removeUnit(sessionId, unit);
                // r3-run-1 步骤 6（E3-A3/A4）：补一个终态出口。走到这里意味着
                // 「事件路径与 .then 兜底**双双失手**」——最窄的一例是
                // r3-run-1 之后 core 前奏抛错：FAILED(runId:'') 事件到达时若
                // getRunId() 因异常时序仍不匹配本单元，finishRun 的所有权校验就把它
                // 当 stale 丢掉了（设计如此，迟到的旧 run 事件不能动新 run 的单元）。
                // 没了这个 invokeOnSettled，草稿区不清理、token chip 不刷新——用户在
                // 界面上看不到任何收尾痕迹。invokeOnSettled 自带 try/catch 且对已
                // destroy 的单元安全，这里无条件调。
                unit.invokeOnSettled('failed');
                this.notifyChanged();
                this.agentActivityCoreService.decrement();
                this.stopKeepAliveQuietly(sessionId);
            });

        return {ok: true};
    }

    /**
   * 停止该会话的当前 run（会话列表「停止生成」入口，Step 6 接线）。
   *
   * R14：中止单源在核心——经 runRepository.queryRun 判在途（未登记为 null）、
   * cancelRun 派发（retain/freeze 时序与 `user-stop` 记账由 core 负责）。
   * 后续 FINISHED 事件照常经事件路径收尾。
   */
    stop(sessionId: string): boolean {
        // nm-style: keep-branch — 没有在途运行就没有可停的东西，提前返回。
        if (this.runRepository.queryRun(sessionId) == null) {
            return false;
        }
        this.runRepository.cancelRun(sessionId);
        return true;
    }

    /**
   * 建消费型单元（Step 6）：接收型落点，仅由 RUN_STARTED 路由在无单元时调用。
   * 状态机直接 idle → starting（begin），随后由调用方 markRunning 回填 runId。
   *
   * 宽限销毁与发起型 run 同口径（cr-fix-spec mobile-metrics/C-1）：不接
   * `onGraceExpired` 的话，宽限到期后单元会永久残留在注册表里（snapshot
   * 仍可读），LRU 也排在 settled 序列里不释放。`handleGraceExpired` 只做
   * removeUnit + notifyChanged，不动 refcount（消费型单元从未 increment，
   * 摘除是安全的）。
   */
    // prettier-ignore
    private adoptConsumptiveUnit(sessionId: string, projectId: string): SessionStreamUnit {
        const unit = new SessionStreamUnit({
            sessionId,
            projectId,
            messageStore: this.messages,
            tokenEstimatorFactory: this.unitTokenEstimatorFactory(),
            settledGraceMs: this.tuning.settledGraceMs,
            onGraceExpired: expired => this.handleGraceExpired(sessionId, expired),
            onProjectionChanged: () => this.notifyChanged(),
        });
        unit.begin();
        // 首次 lazy 建单元（此前无单元、只有 idle 交接）同样承接接管映射：
        // 否则单元空 Map 会遮蔽 idle 的映射，已接管行回退 DB id（P1-3）。
        unit.inheritStreamRowIds(this.idleStreamRowIds(sessionId));
        this.consumptiveSessions.add(sessionId);
        this.units.set(sessionId, unit);
        return unit;
    }

    /** 清掉指向某父会话的全部反查条目（父收尾/单元出表时调用）。 */
    private clearPendingChildIndex(parentSessionId: string): void {
        for (const [childId, parent] of this.pendingChildParentByChild) {
            if (parent === parentSessionId) {
                this.pendingChildParentByChild.delete(childId);
            }
        }
    }

    /** FINISHED/FAILED 收尾：runId 匹配才 settle 单元 + decrement + onSettled/通知。 */
    // prettier-ignore
    private finishRun(sessionId: string, runId: string, outcome: RunOutcome): void {
        const status = outcome.status;
        const errorMessage = outcome.errorMessage;
        // 子会话 run 终态（sessionId 为子会话 id）不摘除父单元的 pending 链接：
        // 并行 task 批的 tool_results 要等最慢子 agent 完成才整批落库
        // （task 结果 result.value.subagentSessionId 才接管任务卡可点性），
        // 窗口期里 pending 映射是任务卡唯一可点数据源。链接由父 run 收尾（settle 内
        // clearPendingChildren + 下方父分支 clearPendingChildIndex）统一清空。
        const unit = this.units.get(sessionId);
        // runId='' 允许匹配「RUN_STARTED 未达」的受理期单元（getRunId()==null）：
        // 前奏期停止（core runAgentTurn 以合成 cancelled 结果收尾、不发事件）由
        // startRun 的 .then 补调 finishRun('', 'finished')，把 starting 单元收成终态。
        const unitRunId = unit?.getRunId() ?? null;
        if (
            unit == null ||
            (unitRunId !== runId && !(runId === '' && unitRunId == null))
        ) {
            return;
        }
        // settle 状态守卫（已销毁/已收尾的单元不再收尾——防同 runId 双事件或
        // 与 finally 兜底竞态的双减；正常运行时不会走到，纯防御）。
        if (!unit.settle(status)) {
            return;
        }
        // 消费型单元（subagent 子会话 run，Step 6）：只收状态机（消息面 reload、
        // pendingChildren 清理、宽限销毁）。refcount/完成通知/保活均不参与——
        // 这些语义只覆盖经 startRun 发起的 run。
        if (this.consumptiveSessions.has(sessionId)) {
            this.clearPendingChildIndex(sessionId);
            this.evictSettledOverflow();
            this.notifyChanged();
            return;
        }
        // 父收尾：settle 内已清空单元的 pendingChildren，这里同步清反查条目。
        this.clearPendingChildIndex(sessionId);
        this.evictSettledOverflow();
        this.notifyChanged();
        this.agentActivityCoreService.decrement();
        this.stopKeepAliveQuietly(sessionId);

        if (status === 'failed') {
            // 失败反馈也收口在所有权校验之后：无主 FAILED 不弹 toast；
            // 桥未注入时用 log.error 兜底，不留无任何痕迹的失败。
            if (this.uiBridge != null) {
                this.uiBridge.onError(errorMessage ?? coreT({key: "ui.notification.failed_title"}));
            } else {
                log.error('run failed (uiBridge not ready)', {
                    sessionId,
                    runId,
                    error: errorMessage,
                });
            }
        }

        unit.invokeOnSettled(status);
        // 完成通知：开关开才发（桥未注入时降级不发）；会话名尽力取、取不到不阻塞。
        void this.notifyRunFinishedQuietly(sessionId, status).catch(() => undefined);
    }

    /**
   * 受理后的保活通知两段式起停：消息通知总开关开启才操作（开关关时受理不产生
   * 任何通知刷新）。第一段无标签登记受理意图，第二段会话名/项目名两查询并发，
   * 查回后带标签原位刷新；取不到名字不阻塞、仅内容缺省。
   */
    private async startKeepAliveQuietly(sessionId: string, projectId: string): Promise<void> {
        const enabled = (await this.prefBridge?.isNotificationEnabled()) ?? false;
        if (!enabled) {
            return;
        }
        await this.notifications.startKeepAliveService(sessionId);
        const titles = Promise.all([
            this.fetchSessionTitleForKeepAlive(sessionId),
            this.fetchProjectNameForKeepAlive(projectId),
        ]);
        const [sessionTitle, projectName] = await titles;
        await this.notifications.startKeepAliveService(sessionId, {projectName, sessionTitle});
    }

    /** 保活标签的会话名（名字取不到不阻塞保活，错误通道迁移四期：Result 失败同款兜底）。 */
    private async fetchSessionTitleForKeepAlive(sessionId: string): Promise<string | undefined> {
        try {
            const session = await this.sessions.queryById(sessionId);
            const title = session.ok ? session.value?.title ?? undefined : undefined;
            return title;
        } catch {
            // 名字取不到不阻塞保活
            return undefined;
        }
    }

    /** 保活标签的项目名（语义同 {@link fetchSessionTitleForKeepAlive}）。 */
    private async fetchProjectNameForKeepAlive(projectId: string): Promise<string | undefined> {
        try {
            const project = await this.projects.getById(projectId);
            const name = project.ok ? project.value?.name ?? undefined : undefined;
            return name;
        } catch {
            // 同上
            return undefined;
        }
    }

    /** 完成通知：开关开才发（桥未注入时降级不发）；会话名尽力取、取不到不阻塞。 */
    private async notifyRunFinishedQuietly(sessionId: string, status: SessionStreamRunSettledStatus): Promise<void> {
        if (this.prefBridge == null) {
            return;
        }
        const enabled = await this.prefBridge.isNotificationEnabled();
        if (!enabled) {
            return;
        }
        let sessionTitle: string | null | undefined;
        try {
            const session = await this.sessions.queryById(sessionId);
            // 会话名取不到不阻塞通知（错误通道迁移四期：Result 失败同款兜底）
            sessionTitle = session.ok ? session.value?.title : undefined;
        } catch {
            // 会话名取不到不阻塞通知
        }
        await this.notifications.notifyRunFinished({sessionId, sessionTitle, status});
    }

    /** 单会话收尾：摘标签（剩余会话由通知模块维持）；吞错但留日志，防 unhandled rejection。 */
    private stopKeepAliveQuietly(sessionId: string): void {
        void this.notifications.stopKeepAliveService(sessionId).catch(err => {
            log.error('stopKeepAlive failed', {sessionId, err});
        });
    }

    /** 宽限到期：单元销毁出注册表（被替换/已销毁的不再处理）。 */
    private handleGraceExpired(sessionId: string, unit: SessionStreamUnit): void {
        if (this.units.get(sessionId) !== unit) {
            return;
        }
        this.removeUnit(sessionId, unit);
        this.notifyChanged();
    }

    /**
   * LRU 收口：settled 单元（含宽限中的与水合常驻的）超过上限时，按
   * settledAt 从旧到新淘汰，直到回到上限内。活跃单元不占槽、不参与淘汰。
   */
    private evictSettledOverflow(): void {
        const settled = [...this.units.values()].filter(unit => StreamUnitStatus.isSettled(unit.getStatus()));
        const maxSettledUnits = this.tuning.maxSettledUnits ?? SESSION_STREAM_MAX_SETTLED_UNITS;
        if (settled.length <= maxSettledUnits) {
            return;
        }
        settled.sort((a, b) => (a.getSettledAtMs() ?? 0) - (b.getSettledAtMs() ?? 0));
        const excess = settled.length - maxSettledUnits;
        for (const unit of settled.slice(0, excess)) {
            this.removeUnit(unit.sessionId, unit);
        }
        this.notifyChanged();
    }

    /**
   * 单元出表统一收口：摘注册表 + 清子会话反查条目 + 销毁单元。
   *
   * 运行状态与半截正文的持久化在核心回合管理器 / 消息表，端上出表只清内存现场。
   */
    private removeUnit(sessionId: string, unit: SessionStreamUnit): void {
        this.onStarteds.delete(sessionId);
        // 消息面交接（Step 7 收口）：销毁前把投影消息面挪进 idle 视图——宽限
        // 销毁/LRU 淘汰/替换沿上，消息显示源从投影切 idle 无缝不断档。单元
        // 消息面为空时保留既有 idle（防 run 前历史消息被闪掉）。接管映射同批
        // 交接（R5）：丢了它，已接管的 assistant 行会回退 DB id → remount。
        const handover = unit.snapshot();
        if (handover.messages.length > 0) {
            const base = this.idleStreamRowIds(sessionId);
            const incoming = handover.streamRowIds;
            let changed = false;
            for (const [messageId, streamId] of incoming) {
                if (base.get(messageId) !== streamId) {
                    changed = true;
                    break;
                }
            }
            let streamRowIds = base;
            if (changed) {
                const merged = new Map(base);
                for (const [messageId, streamId] of incoming) {
                    merged.set(messageId, streamId);
                }
                // 与单元侧同口径有界化：合并两代映射后不能突破 200 条（P1-3）。
                if (merged.size > STREAM_ROW_IDS_LIMIT) {
                    streamRowIds = new Map([...merged].slice(-STREAM_ROW_IDS_LIMIT));
                } else {
                    streamRowIds = merged;
                }
            }
            this.idleMessageViews.set(sessionId, {
                messages: [...handover.messages],
                hasMoreMessages: handover.hasMoreMessages,
                streamRowIds,
            });
        }
        this.units.delete(sessionId);
        this.consumptiveSessions.delete(sessionId);
        this.clearPendingChildIndex(sessionId);
        unit.destroy();
    }

    private isActiveUnit(unit: SessionStreamUnit): boolean {
        const status = unit.getStatus();
        return status === 'starting' || status === 'running';
    }

    /**
   * 校准探针的活跃会话列举：只含 runId 已回填的 running 单元。starting
   * 单元（runId 由 RUN_STARTED 回填）不参与校准——**判据是 runId 非空，与
   * registry 注册时机无关**（core 的 register 在 runAgentTurn 函数入口执行，
   * 受理即在途）；该形态的死单由 startRun 的 promise 链尾 finally 兜底收口。
   */
    private listCalibratableSessionIds(): readonly string[] {
        const ids: string[] = [];
        for (const [sessionId, unit] of this.units) {
            if (this.isActiveUnit(unit) && unit.getRunId() != null) {
                ids.push(sessionId);
            }
        }
        return ids;
    }

    private notifyChanged(): void {
        // 校准轮询随活跃单元启停（空闲零常驻定时器）——notifyChanged 是单元
        // 状态变化的总线，这里同步一次即可覆盖受理/回填/收尾/销毁全部沿。
        const calibratableCount = this.listCalibratableSessionIds().length;
        this.calibrationProbe?.setPollingEnabled(calibratableCount > 0);
        for (const listener of [...this.listeners]) {
            listener();
        }
    }

    /**
   * Provider retry 重建 runtime 前的销毁：退订事件总线、销毁全部单元、
   * 按「活跃单元」逐个递减模块级 refcount（settled 单元收尾时已减过，
   * 不双减；decrement 对 0 幂等）、停止前台服务。
   *
   * 必须在 closeMobileConnection 之前调用（先 detach、后销毁连接）。
   * 不撤销已透传给 core 的回调；dispose 后旧 Manager 不再触发 onSettled，
   * 在途 run 的后续 FINISHED/FAILED 由新 Manager 接管（无单元不 decrement，
   * 防负）。
   */
    dispose(): void {
        this.disposed = true;
        this.offNotificationTap?.();
        this.offNotificationTap = undefined;
        this.calibrationProbe?.dispose();
        this.calibrationProbe = undefined;
        this.calibrationAppStateSub?.remove();
        this.calibrationAppStateSub = undefined;
        for (const sub of this.subscriptions) {
            sub.unsubscribe();
        }
        this.subscriptions.length = 0;
        for (const unit of [...this.units.values()]) {
            // 模块级计数不随 runtime 重建归零，必须由 dispose 显式清零——
            // 但只清活跃 run 的计数（settled 单元在 finishRun 时已 decrement；
            // 消费型单元从未 increment）。
            if (!StreamUnitStatus.isSettled(unit.getStatus()) && !this.consumptiveSessions.has(unit.sessionId)) {
                this.agentActivityCoreService.decrement();
            }
            this.removeUnit(unit.sessionId, unit);
        }
        this.pendingChildParentByChild.clear();
        this.consumptiveSessions.clear();
        this.idlePendingChildren.clear();
        this.pendingChildrenRestored.clear();
        this.idleMessageViews.clear();
        this.idleLoadingMore.clear();
        this.notifyChanged();
        this.listeners.clear();
        void this.notifications.stopKeepAliveService().catch(() => undefined);
    }

    /**
   * test-only 尺寸探针（形态对齐 `chat-session-view-cache` 的 `*CacheSize()` 先例）：
   * 表是 private 且无注入口，LRU 封顶只能靠外部灌数 + 读 size 观测。
   * 生产代码零调用；随这张表的实现一起回滚。
   *
   * nm-style: keep-public — spec §7.1.3 点名的测试访问器之一。
   */
    idleMessageViewsSize(): number {
        return this.idleMessageViews.size;
    }
}

/** 登记行 tokenEstimatorFactory 的行体（行值 = new 本类；对象装配红线「不许工厂函数造对象」）。估算器本体按会话模型解析权重，没拿到时用 gpt 起点权重。 */
export class TokenEstimatorFactory implements SessionStreamTokenEstimatorFactory {
    private get modelCoreService(): CoreRows['modelService'] {
        return CoreServices.get('modelService');
    }

    createForSession(sessionId: string): IncrementalTokenCounter {
        // 权重读口走会话估算落点（chat-prompt-tokens 的读数回填；无读数时 prime 失败静默，本轮按起点权重估）。
        return StreamTokenEstimator.createForSession({models: this.modelCoreService, rates: {rates: savedModelId => StreamTokenEstimator.ratesFromSessionStats(savedModelId)}}, sessionId);
    }
}
