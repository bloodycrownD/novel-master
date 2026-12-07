/**
 * 生成结束通知 + 前台保活服务（@notifee/react-native 封装）。
 *
 * 职责边界：本模块只管「怎么发通知 / 怎么起停前台服务」。保活服务的启停
 * 决策权在模块内的常驻开关态 keepAliveState.resident（唯一驱动入口
 * setResidentEnabled，映射「消息通知」总开关）——服务运行 ⇔ 开关
 * 开；run 生命周期只经 start/stop 登记或摘除内容标签，run 收尾不再启停
 * 服务（常驻开时仅把通知内容刷回空闲文案）。
 *
 * 前台/后台口径：app 在前台（AppState active，任意页面）一律不发完成通知，
 * 前台界面自有完成反馈；仅后台时发。
 *
 * @module lib/manager/agent-finished-notification.manager
 */
import notifee, {AndroidImportance, AuthorizationStatus, EventType} from '@notifee/react-native';
import {AppState, Platform} from 'react-native';
import type {navigationContainerRef as NavigationContainerRef} from '@/lib/platform/navigation-container-ref';
import {timingLog} from '@/lib/platform/run-timing';
import {coreT} from '@/i18n/core';

/** 完成通知 channel（IMPORTANCE_DEFAULT：有横幅、不响铃）。 */
const CHANNEL_AGENT_FINISHED = 'agent-finished';
/** 前台保活常驻通知 channel（IMPORTANCE_LOW：静默常驻）。 */
const CHANNEL_AGENT_KEEPALIVE = 'agent-keepalive';
/** 前台保活常驻通知的稳定 id（stopForegroundService 按服务停，id 仅用于覆盖展示）。 */
const KEEPALIVE_NOTIFICATION_ID = 'nm-agent-keepalive';

/** 同会话失败通知的合并窗口（毫秒）——频繁失败只发一条，防噪音。 */
const FAILED_NOTIFY_MERGE_WINDOW_MS = 5 * 60 * 1000;

/** 各会话最近一次失败通知的发出时间戳（ms）。 */
const lastFailedNotifyAt = new Map<string, number>();

/** 通知权限与 channel 装配状态（模块内 holder，对象管理）。 */
const notificationState = {
    /** 权限被拒绝后的降级标记——之后不再重复申请（拒绝时保活照常、仅无通知）。 */
    permissionDenied: false,
    /** notifee channel 是否已创建（进程内一次）。 */
    channelsReady: false,
};

/** 通知点按槽（模块内 holder，对象管理）。 */
const tapSlot = {
    /**
   * 点按处理入口（前台/后台共用）：Manager 构造时替换引用，dispose 后置空。
   * 允许返回 Promise：后台 headless 路径要等 scope 切换落盘后才结束任务。
   */
    handler: undefined as ((sessionId: string) => void | Promise<void>) | undefined,
    /**
   * 后台点按的待导航意图：headless 里导航容器多半未 ready，先记录，
   * 回前台后消费一次（见模块级 AppState 监听）。
   */
    pendingNavigation: false,
};

/**
 * 前台保活运行时状态（模块内 holder，对象管理；跨 Manager 实例共享）。
 *
 * retry 重建 runtime 会换 Manager 实例，但 notifee 的前台服务是进程级的，
 * 状态必须放模块级才能避免「新实例重复起服务」。
 */
const keepAliveState = {
    /** 前台保活常驻服务是否处于运行态。 */
    running: false,
    /** 期望运行态：链上每次 reconcile 都按最新期望值对齐实际状态。 */
    desired: false,
    /**
   * 常驻开关态（消息通知开关的模块内映像）：服务运行 ⇔ resident。
   *
   * 核心不变量：标签操作（start/stop 带 sessionId）永不直接置 true——
   * `desired` 的 true 只能来自 setResidentEnabled(true)，服务启停
   * 决策权完全收归开关态；标签操作只登记/摘除标签并触发内容刷新。
   */
    resident: false,
    /** 标签变更版本：驱动运行中通知的内容刷新（无标签变更时保持旧语义不动）。 */
    labelsVersion: 0,
    /** 运行中通知已展示内容的版本镜像（与 labelsVersion 对齐即免刷新）。 */
    displayedVersion: -1,
    /** 起停串行化链：所有 start/stop 决策排队执行，消除在途竞态。 */
    chain: Promise.resolve() as Promise<void>,
};

/** per-session 保活标签（Step 5 需求：状态栏展示项目/会话名）。 */
const keepAliveLabels = new Map<string, AgentKeepAliveLabel>();

/** 保活通知的内容标签：项目名 + 会话名（取不到时对应字段缺省）。 */
interface AgentKeepAliveLabel {
    readonly projectName?: string;
    readonly sessionTitle?: string;
}

export namespace AgentFinishedNotification {
    /** 仅测试用：复位保活模块级状态（签名不变，调用方零改动）。 */
    export function resetKeepAliveStateForTests(): void {
        keepAliveState.running = false;
        keepAliveState.desired = false;
        keepAliveState.resident = false;
        keepAliveLabels.clear();
        keepAliveState.labelsVersion = 0;
        keepAliveState.displayedVersion = -1;
        keepAliveState.chain = Promise.resolve();
    }

    /**
   * 把一次起/停决策排到链尾，并立即更新期望态。
   *
   * 期望态在入队时写入（而非执行时），所以「stop 在途期间来了 start」
   * 会让链上尚未执行的 stop 直接跳过、或 stop 完成后补一次 start，
   * 两种时序最终都收敛到运行——新 run 不会裸奔。
   */
    function enqueueKeepAliveSync(desired: boolean): Promise<void> {
        keepAliveState.desired = desired;
        const task = keepAliveState.chain.then(() => reconcileKeepAlive());
        // 链本身吞错（否则任一 reject 会卡死后续排队），调用侧自行 catch。
        keepAliveState.chain = task.then(
            () => undefined,
            () => undefined,
        );
        return task;
    }

    /**
   * 常驻开关的唯一驱动入口：写 keepAliveState.resident 并按开关值入队起/停。
   *
   * 平台门禁在入口最前（svc/B-1，模块单点收口）：非 Android 直接早退——
   * notifee 前台服务是 Android-only，iOS 走到 displayNotification 会真实展示
   * 「novel master · 空闲」常驻通知，违背 resident-keepalive「iOS 零影响」
   * 声明。早退时 resident 保持 false、不入队任何起停决策（零 display、
   * 零 stop），与完成通知、标签链路的既有门禁对齐。
   *
   * 开 → 拉起前台服务（空闲文案或既有标签内容）；关 → 立即停服（生成中的
   * run 继续跑，仅失去保活）。start/stop 的标签分支一律透传 keepAliveState.resident，
   * true 永远只经本函数写入——这是「关开关后标签操作不复活服务」的不变量来源。
   */
    export function setResidentEnabled(enabled: boolean): Promise<void> {
        if (Platform.OS !== 'android') {
            return Promise.resolve();
        }
        keepAliveState.resident = enabled;
        return enqueueKeepAliveSync(enabled);
    }

    /**
   * 按最新期望态对齐实际运行态（只在链尾执行，天然串行）。
   *
   * 运行中且标签未变时 no-op（保持既有起停语义）；标签变化（会话加入/收尾）
   * 时同 id 重发通知 = 原位刷新内容（项目 · 会话名随最新 run 更新）。
   */
    async function reconcileKeepAlive(): Promise<void> {
        // 纯防御兜底：标签路径的入参已全部透传 keepAliveState.resident，desired=true 而
        // resident=false 的组合正常不可达；若未来回归把 true 直接写进标签路径，
        // 这里按 no-op 处理（对齐版本后返回），不给「关开关后标签操作复活服务」留门。
        // 正确性由入参本身保证，不依赖本分支。
        if (keepAliveState.desired && !keepAliveState.resident) {
            keepAliveState.displayedVersion = keepAliveState.labelsVersion;
            return;
        }
        if (keepAliveState.desired === keepAliveState.running && keepAliveState.displayedVersion === keepAliveState.labelsVersion) {
            return;
        }
        if (!keepAliveState.desired && !keepAliveState.running) {
            // 从未运行过（如保活开关关着的收尾调用）：对齐版本即可，不必真调 stop。
            keepAliveState.displayedVersion = keepAliveState.labelsVersion;
            return;
        }
        if (keepAliveState.desired) {
            const {title, body} = buildKeepAliveContent();
            await ensureChannels();
            timingLog('keepalive: notifee displayNotification begin (channels ready)');
            await notifee.displayNotification({
                id: KEEPALIVE_NOTIFICATION_ID,
                title,
                body,
                android: {
                    channelId: CHANNEL_AGENT_KEEPALIVE,
                    asForegroundService: true,
                    ongoing: true,
                    smallIcon: 'ic_launcher',
                    // 无 pressAction 时 notifee 不设 contentIntent——Android 点按无任何
                    // 反应（连拉起应用都不会）。带 default pressAction：点按拉起应用
                    // （launcher），PRESS 事件因无 data.sessionId 走既有 no-op 分支，
                    // 不做会话跳转。
                    pressAction: {
                        id: 'default',
                    },
                },
            });
            timingLog('keepalive: notifee displayNotification returned (visible now)');
            keepAliveState.running = true;
            keepAliveState.displayedVersion = keepAliveState.labelsVersion;
            return;
        }
        try {
            await notifee.stopForegroundService();
        } finally {
            // stop 抛错也要复位标记，否则永久卡 true、之后所有 start 都 no-op。
            keepAliveState.running = false;
            keepAliveState.displayedVersion = -1;
        }
    }

    async function ensureChannels(): Promise<void> {
        if (notificationState.channelsReady) {
            return;
        }
        await notifee.createChannel({
            id: CHANNEL_AGENT_FINISHED,
            name: coreT({key: "ui.notification.channel_finished"}),
            importance: AndroidImportance.DEFAULT,
        });
        await notifee.createChannel({
            id: CHANNEL_AGENT_KEEPALIVE,
            name: coreT({key: "ui.notification.channel_running"}),
            importance: AndroidImportance.LOW,
        });
        notificationState.channelsReady = true;
    }

    /**
   * 申请 Android 13+ POST_NOTIFICATIONS 运行时权限。
   *
   * 申请时机由调用方（AgentRunManager）钉死为「首次发起 run 且通知开关为开」。
   * 拒绝后置降级标记、不再重复申请；Android 13 以下与 iOS 直接视为已授权
   * （iOS 本次不承诺通知，实际不走到发送路径）。
   */
    export async function ensurePermission(): Promise<boolean> {
        if (Platform.OS !== 'android' || Platform.Version < 33) {
            return true;
        }
        if (notificationState.permissionDenied) {
            return false;
        }
        const settings = await notifee.requestPermission();
        const granted = settings.authorizationStatus === AuthorizationStatus.AUTHORIZED || settings.authorizationStatus === AuthorizationStatus.PROVISIONAL;
        if (!granted) {
            notificationState.permissionDenied = true;
        }
        return granted;
    }

    /** 是否重置权限降级标记（仅测试用）。 */
    export function resetAgentNotificationPermissionStateForTests(): void {
        notificationState.permissionDenied = false;
    }

    /** 授权态归一：AUTHORIZED / PROVISIONAL 视为 authorized，DENIED 视为 denied。 */
    function isAuthorizationGranted(status: number): boolean {
        return status === AuthorizationStatus.AUTHORIZED || status === AuthorizationStatus.PROVISIONAL;
    }

    /**
   * 查询通知权限状态（设置页「通知权限」行展示用）。
   *
   * Android<33 无运行时权限门禁、非 Android 维持「已授权」口径（iOS 不在
   * 范围），均恒 authorized；Android 13+ 经 notifee.getNotificationSettings()
   * 读取 authorizationStatus 判定。
   */
    export async function getPermissionStatus(): Promise<'authorized' | 'denied'> {
        if (Platform.OS !== 'android' || Platform.Version < 33) {
            return 'authorized';
        }
        const settings = await notifee.getNotificationSettings();
        return isAuthorizationGranted(settings.authorizationStatus) ? 'authorized' : 'denied';
    }

    /**
   * 手动申请通知权限（设置页「通知权限」行点击路径）。
   *
   * 与开关自动申请（ensurePermission）不同：用户主动点击
   * 即明确意图，绕过 notificationState.permissionDenied 降级直接 requestPermission。返回
   * denied 时跳系统应用通知设置总页（openNotificationSettings 不带
   * channelId），由用户手动开启——notifee 9.1.8 无法区分软拒绝/永久拒绝，
   * 采用「手动申请被拒即跳设置页」的行为推断，无需三态区分。
   */
    export async function requestPermissionManually(): Promise<'authorized' | 'denied'> {
        if (Platform.OS !== 'android' || Platform.Version < 33) {
            return 'authorized';
        }
        const settings = await notifee.requestPermission();
        if (isAuthorizationGranted(settings.authorizationStatus)) {
            return 'authorized';
        }
        await notifee.openNotificationSettings();
        return 'denied';
    }

    /** app 是否在前台（active）。 */
    export function isInForeground(): boolean {
        return AppState.currentState === 'active';
    }

    /** 清除失败合并窗口记录（仅测试用）。 */
    export function resetFailedNotifyMergeStateForTests(): void {
        lastFailedNotifyAt.clear();
    }

    /**
   * 发送「生成结束」本地通知。
   *
   * 平台门禁在最前（iOS 本次不承诺通知，且 createChannel / android channel
   * 均为 Android-only）；失败合并窗口的写入在门禁之后，避免 iOS 消耗窗口
   * 状态、期间真实失败被误抑制。
   *
   * 前台（AppState active）不发；失败通知按会话 5 分钟窗口合并抑制。
   * 通知 data 携带 sessionId，点按路径据此直达会话。
   */
    export async function notifyRunFinished(input: {readonly sessionId: string; readonly sessionTitle: string | null | undefined; readonly status: 'finished' | 'failed'}): Promise<void> {
        if (Platform.OS !== 'android') {
            return;
        }
        // 前台一律不发（含停留生成中会话的界面——前台自有完成反馈）。
        if (isInForeground()) {
            return;
        }
        if (input.status === 'failed') {
            const now = Date.now();
            const last = lastFailedNotifyAt.get(input.sessionId) ?? 0;
            if (now - last < FAILED_NOTIFY_MERGE_WINDOW_MS) {
                return;
            }
            lastFailedNotifyAt.set(input.sessionId, now);
        }
        await ensureChannels();
        // 有会话名用带会话名的正文；无名按完成 / 中断给短正文
        let body: string;
        if (input.sessionTitle != null && input.sessionTitle !== '') {
            body = coreT({key: input.status === 'finished' ? "ui.notification.body_finished" : "ui.notification.body_interrupted", params: {session: input.sessionTitle}});
        } else if (input.status === 'finished') {
            body = coreT({key: "ui.notification.body_finished_short"});
        } else {
            body = coreT({key: "ui.notification.body_interrupted_short"});
        }
        await notifee.displayNotification({
            id: `nm-agent-finished-${input.sessionId}`,
            title: input.status === 'finished' ? coreT({key: "ui.notification.finished_title"}) : coreT({key: "ui.notification.failed_title"}),
            body,
            data: {sessionId: input.sessionId},
            android: {
                channelId: CHANNEL_AGENT_FINISHED,
                smallIcon: 'ic_launcher',
                pressAction: {
                    id: 'default',
                },
            },
        });
    }

    /**
   * 登记保活内容标签（run 受理/标签查回后调用）。
   *
   * 常驻模式下只操作标签表并触发内容刷新（标签有变化时 labelsVersion++），
   * 不再直接决定服务启停——入队透传 keepAliveState.resident：常驻开则刷新内容
   * （「正在生成 · 会话名」），常驻关则 no-op（零 display、零 stop）。
   * 无标签 start（受理段）在常驻模式下同样 no-op：受理时该会话无标签，
   * delete 不改版本，reconcile 不刷新。
   */
    export function startKeepAliveService(sessionId?: string, label?: AgentKeepAliveLabel): Promise<void> {
        if (Platform.OS !== 'android') {
            return Promise.resolve();
        }
        if (sessionId != null) {
            const changed = !labelEquals(keepAliveLabels.get(sessionId), label);
            if (label != null) {
                keepAliveLabels.set(sessionId, label);
            } else {
                keepAliveLabels.delete(sessionId);
            }
            if (changed) {
                keepAliveState.labelsVersion += 1;
            }
        }
        return enqueueKeepAliveSync(keepAliveState.resident);
    }

    /**
   * 摘除保活内容标签（单会话 run 收尾调用）。
   *
   * 带 sessionId：只摘标签——入队透传 keepAliveState.resident：常驻开则刷新内容
   * （仍有其它会话时刷剩余会话、清零时刷回空闲文案，服务不停），常驻关则
   * 停服务（异常残留兜底）。启停决策权在开关态，不由标签数量决定。
   * 不带 sessionId（Manager dispose 专用）：清空全部标签并无条件停服务
   * （无论 resident）。
   */
    export function stopKeepAliveService(sessionId?: string): Promise<void> {
        if (Platform.OS !== 'android') {
            return Promise.resolve();
        }
        if (sessionId != null) {
            if (keepAliveLabels.delete(sessionId)) {
                keepAliveState.labelsVersion += 1;
            }
            return enqueueKeepAliveSync(keepAliveState.resident);
        }
        if (keepAliveLabels.size > 0) {
            keepAliveLabels.clear();
            keepAliveState.labelsVersion += 1;
        }
        return enqueueKeepAliveSync(false);
    }

    function labelEquals(a: AgentKeepAliveLabel | undefined, b: AgentKeepAliveLabel | undefined): boolean {
        if (a === b) {
            return true;
        }
        if (a == null || b == null) {
            return false;
        }
        return a.projectName === b.projectName && a.sessionTitle === b.sessionTitle;
    }

    /** 组装保活通知内容：空闲态仅 title；有标签时为最近登记的会话 +（多会话时）总数。 */
    function buildKeepAliveContent(): {
        title: string;
        body?: string;
    } {
        const labels = [...keepAliveLabels.values()];
        if (labels.length === 0) {
            // 空闲：仅 title、不设 body（常驻开关拉起后的默认态）。
            return {title: coreT({key: "ui.notification.idle_title"})};
        }
        const latest = labels[labels.length - 1];
        const scopeText = latest == null ? '' : [latest.projectName, latest.sessionTitle].filter(Boolean).join(' · ');
        const title = latest?.sessionTitle != null ? coreT({key: "ui.notification.running_title", params: {session: latest.sessionTitle}}) : coreT({key: "ui.notification.running_title_plain"});
        const lines: string[] = [];
        if (scopeText !== '') {
            lines.push(scopeText);
        }
        if (labels.length > 1) {
            lines.push(coreT({key: "ui.notification.running_count", params: {count: labels.length}}));
        }
        lines.push(coreT({key: "ui.notification.running_hint"}));
        return {title, body: lines.join('\n')};
    }

    /**
   * 注册通知点按处理：切 scope 到目标会话（经注入的回调）并导航到 Chat tab。
   *
   * 前台事件（onForegroundEvent PRESS）返回退订函数，由调用方（Manager）
   * 在 dispose 时退订；app 被杀后点通知属冷启动场景，PRD 未承诺
   * （杀 app 后 run 已终止）。
   */
    export function registerTapHandling(onTapSession: (sessionId: string) => void | Promise<void>): () => void {
        tapSlot.handler = onTapSession;
        return notifee.onForegroundEvent(({type, detail}) => {
            if (type !== EventType.PRESS) {
                return;
            }
            const sessionId = detail?.notification?.data?.sessionId;
            if (typeof sessionId === 'string') {
                void tapSlot.handler?.(sessionId);
            }
        });
    }

    /** 通知点按后的编程式导航：回根 stack 并落到 Chat tab。 */
    export function navigateToChatTab(): void {
        // 惰性 require：本模块对 navigation-container-ref 的顶层 import 在特定
        // 依赖解析顺序下会构成 metro 运行时 require-cycle 报错（点按导航链），
        // 调用时导航模块早已初始化完毕，按需引入即可打破初始化期环。
        const {navigationContainerRef} = require('@/lib/platform/navigation-container-ref') as {navigationContainerRef: typeof NavigationContainerRef};
        const ref = navigationContainerRef;
        if (!ref.isReady()) {
            return;
        }
        // MainTabs 的参数为 NavigatorScreenParams；无类型参数时用泛型安全的裸 navigate。
        (ref.navigate as (name: string, params?: {screen?: string}) => void)('MainTabs', {screen: 'Chat'});
    }
}

// 前台服务 runner：常驻 promise（既不 resolve 也不 reject），
// 服务由 stopKeepAliveService 的 stopForegroundService 主动结束。
// 必须在任何 asForegroundService 通知展示之前注册。
if (Platform.OS === 'android') {
    notifee.registerForegroundService(() => new Promise(() => undefined));
}

// 后台点按（MF-3）：notifee 9.x 的 onBackgroundEvent 返回 void、没有退订函数，
// 只能模块级注册一次；handler 需要变化时替换上面的 tapSlot.handler 引用
// （与 onForegroundEvent 共用同一入口）。注册放模块级而非 Manager 构造时，
// 避免 app 存活但 runtime 未装配时 headless 事件到达而 handler 未就绪。
// observer 必须返回 Promise<void>（headless 语义：notifee 等 promise 结束才标记任务完成），
// 这里等 scope 切换（tapSlot.handler）落盘后再记录导航意图。
notifee.onBackgroundEvent(async ({type, detail}) => {
    if (type !== EventType.PRESS) {
        return;
    }
    const sessionId = detail?.notification?.data?.sessionId;
    if (typeof sessionId !== 'string') {
        return;
    }
    await tapSlot.handler?.(sessionId);
    // headless 里导航大概率不可达（容器未 ready），记录待导航意图，回前台后消费。
    tapSlot.pendingNavigation = true;
});

// 回前台消费后台点按留下的导航意图（模块级单次注册，与进程同生命周期）。
AppState.addEventListener('change', state => {
    if (state === 'active' && tapSlot.pendingNavigation) {
        tapSlot.pendingNavigation = false;
        AgentFinishedNotification.navigateToChatTab();
    }
});
