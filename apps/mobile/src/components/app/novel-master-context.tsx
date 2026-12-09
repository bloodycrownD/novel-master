/**
 * React context: boot state machine, UI prefs, and workspace scope. 装配本体收在
 * `bootstrap/app-entry` 的 startMobileApp（mobile-boundary 片1：界面壳只 import 这一个
 * bootstrap 文件），本组件只留 React 状态机——boot 状态、重建等待者、失败终屏、
 * ready 后的桥注入与 scope 指针操作。
 *
 * @module components/app/novel-master-context
 */

import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
// 新登记表取件（scope 行）：别名引——旧 services holder 的空参 Services.get() 还有
// 别的域消费，界面壳批次统一转具名时并回同名（service-composition §3.3）。
import {Services as RegistryServices} from '@/lib/service/registry';
import {RebootWaiter, type RebootWaiterSlot} from '@/lib/logic/app/reboot-waiter';
import {SessionsApi} from '@/lib/service/chat/impl/sessions-api.service';
import {Services} from '@/lib/service/services';
import {AppLog} from '@/lib/utils/app-log';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {AppToast} from '@/lib/app-toast';
import {startMobileApp, type AppHandle} from '../../bootstrap/app-entry';

type RuntimeStatus = 'loading' | 'ready' | 'error';

/**
 * {@link NovelMasterContextValue.retryAndWait} 的悬空兜底超时。
 * 远大于正常重建耗时——只兜「effect 没能兑现 promise」这种异常路径，
 * 目的是让调用方永不永挂（永挂会让云同步 pull 的 busy 令牌永不 release）。
 */
const REBOOT_WAIT_TIMEOUT_MS = 60_000;

/** 常驻保活启动失败的告警出口（应用日志，scope 按功能起）。 */
const keepaliveLog = AppLog.create('app.keepalive');

interface NovelMasterContextValue {
    status: RuntimeStatus;
    appUi: AppHandle['appUi'] | undefined;
    /** Rich-text remount generation; bumps when app package version changes. */
    richRenderEpoch: number;
    error: string | undefined;
    retry: () => void;
    /**
   * 可等待的重建：resolve 出重建完成后的**新 runtime**。
   *
   * 与 {@link retry} 的区别：retry 只是 `setBootToken(t => t + 1)`，真正的
   * runtime 重建发生在随后的 useEffect 里，调用方在 `retry()` 之后**同步拿不到
   * 新 runtime**。云同步 pull 换库之后必须用新 runtime 记账（旧的已关连接），
   * 所以给它这个可等待形态。
   */
    retryAndWait: () => Promise<AppHandle['runtime']>;
    scope: AppHandle['scope'];
    setCurrentProject: (projectId: string) => Promise<void>;
    setCurrentSession: (sessionId: string) => Promise<void>;
    refreshScope: () => Promise<void>;
}

const NovelMasterContext = createContext<NovelMasterContextValue | undefined>(undefined);

/** boot 等待者的 reject 终端：按代号 settle，代际不一致时安全 no-op。 */
type BootstrapFailUi = {
    setRuntime: React.Dispatch<React.SetStateAction<AppHandle['runtime'] | undefined>>;
    setAppUi: React.Dispatch<React.SetStateAction<AppHandle['appUi'] | undefined>>;
    setError: React.Dispatch<React.SetStateAction<string | undefined>>;
    setStatus: React.Dispatch<React.SetStateAction<RuntimeStatus>>;
};

/**
 * bootstrap 失败统一终端（错误通道迁移四期）：装配/读偏好/scope 装载的
 * Result.err 与平台 reject 共用——错误屏 + reject 等待者（按代号 settle，
 * 代际不一致时安全 no-op）。
 */
function failBootstrap(cancelled: boolean, ui: BootstrapFailUi, slot: RebootWaiterSlot<AppHandle['runtime']>, bootToken: number, err: unknown): void {
    if (!cancelled) {
        ui.setRuntime(undefined);
        ui.setAppUi(undefined);
        ui.setError(err instanceof Error ? err.message : String(err));
        ui.setStatus('error');
    }
    RebootWaiter.settle(slot, bootToken, {kind: 'reject', error: err});
}

/**
 * boot 装配主体：装配整段收在 bootstrap/app-entry（mobile-boundary 片1）：建 runtime、装会话流
 * 单元管理器（构造注入 core 的 session_run_state 服务）、装载 scope、建 UI 偏好、
 * 注册仓储/服务/runtime holder、启动清理；重建前的先 detach 收旧资源与取消
 * 轮询命中时的收尾也在那边。各装配步失败沿 Result.err 上行，走失败终端 failBootstrap；
 * 成功置 ready、落 runtime/scope/富文本代数并 settle 等待者。
 */
async function runAppBootstrap(bootToken: number, runtimeRef: {current: AppHandle['runtime'] | undefined}, isCancelled: () => boolean, ui: BootstrapFailUi & {setRichRenderEpoch: React.Dispatch<React.SetStateAction<number>>; setScope: React.Dispatch<React.SetStateAction<AppHandle['scope']>>}, rebootWaiterRef: RebootWaiterSlot<AppHandle['runtime']>): Promise<void> {
    const app = await startMobileApp({rebuild: bootToken > 0, previous: runtimeRef.current, isCancelled});
    if (!app.ok) {
        failBootstrap(isCancelled(), ui, rebootWaiterRef, bootToken, app.error);
        return;
    }
    ui.setRuntime(app.value.runtime);
    ui.setAppUi(app.value.appUi);
    ui.setRichRenderEpoch(app.value.richRenderEpoch);
    ui.setScope(app.value.scope);
    ui.setStatus('ready');
    RebootWaiter.settle(rebootWaiterRef, bootToken, {kind: 'resolve', runtime: app.value.runtime});
}

export function NovelMasterProvider({children}: {children: ReactNode}) {
    const [status, setStatus] = useState<RuntimeStatus>('loading');
    const [runtime, setRuntime] = useState<AppHandle['runtime'] | undefined>();
    const [appUi, setAppUi] = useState<AppHandle['appUi'] | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [scope, setScope] = useState<AppHandle['scope']>({
        projectId: undefined,
        sessionId: undefined,
    });
    const [richRenderEpoch, setRichRenderEpoch] = useState(0);
    const [bootToken, setBootToken] = useState(0);
    // bootToken 的同步镜像：retryAndWait 必须在登记 waiter 的同一拍就知道
    // 「下一代」代号是多少（useState 的函数式更新拿不到新值），否则 waiter
    // 登记的代号会停在上一代，等于没有归属判定。
    const bootTokenRef = useRef(0);
    // 当前 runtime / scope 的同步镜像——桥闭包（React 外）读最新值用。
    const runtimeRef = useRef<AppHandle['runtime'] | undefined>(undefined);
    const scopeRef = useRef<AppHandle['scope']>(scope);
    runtimeRef.current = runtime;
    scopeRef.current = scope;

    const retry = useCallback(() => {
        const nextGeneration = bootTokenRef.current + 1;
        // 无参 retry 只推进代号、不新增等待方。若此时槽里正挂着等待方，必须把
        // 它的归属改绑到新代号——否则新一代 effect 兑现时会因代号不符而 no-op，
        // 等待方只能悬到 60s 超时（这是本修复会新引入的丢事件，务必堵死）。
        RebootWaiter.rebindGeneration(rebootWaiterRef, nextGeneration);
        bootTokenRef.current = nextGeneration;
        setBootToken(nextGeneration);
    }, []);

    // 可等待重建的挂起槽：retryAndWait 把自己挂上来，由下面的 boot effect 在
    // setRuntime 之后兑现。cancelled 分支也必须 reject——漏掉会让调用方永挂在
    // await 上，外层 busy 令牌永不 release ⇒ 各后台循环全进程停摆。
    //
    // 归属判定（cr1-cloudsync P1-2）：槽内 waiter 带 bootToken 代号，兑现必须
    // 代际一致。原先这里是「单个全局槽 + 无归属」，已被 cleanup 标记 cancelled
    // 的**旧** effect 在 cancelled 收尾处或 .catch 里 reject 时，读到的是
    // **新一代**的 waiter ⇒ 重建明明成功，调用方却收到失败（云同步报「拉取
    // 失败」、lastSyncedRev 不推进）。规则真源见 lib/logic/app/reboot-waiter 纯函数模块。
    // 注意这里直接用 useRef<Waiter | null>(null)：`RefObject` 自身就满足
    // RebootWaiterSlot 的 `{current}` 契约，不必再包一层对象（包一层会多出
    // 一层嵌套，settle 侧读到的就不是 waiter 了）。
    const rebootWaiterRef = useRef<RebootWaiter<AppHandle['runtime']> | null>(null);

    const retryAndWait = useCallback((): Promise<AppHandle['runtime']> => {
        return new Promise<AppHandle['runtime']>((resolve, reject) => {
            const nextGeneration = bootTokenRef.current + 1;
            const outcome = RebootWaiter.arm<AppHandle['runtime']>(rebootWaiterRef, nextGeneration, {resolve, reject});
            if (outcome === 'joined') {
                // 槽已被占用：**复用**（挂到既有 waiter 上），绝不覆盖。
                // 覆盖会让先到那个调用方的 promise 彻底失主、只能等超时兜底；
                // 同时也不能推进代号——推进会把在途那一代变成谁也兑现不了的孤儿代，
                // 两个调用方一起悬到 60s 超时。
                return;
            }
            bootTokenRef.current = nextGeneration;
            setBootToken(nextGeneration);
        });
    }, []);

    // 超时兜底：effect 若因为任何原因没兑现（理论上 cancelled 分支已 reject），
    // 调用方不能永挂。留 60s 远大于正常重建耗时，只兜「promise 悬空」。
    // 代号取挂 timer 那一刻槽内的代号——挂 timer 之后槽只可能被同一代兑现
    // （代号推进会重跑本 effect 重挂 timer），所以这里传代号与不传是等价的安全。
    useEffect(() => {
        const pending = rebootWaiterRef.current;
        if (pending == null) {
            return;
        }
        const {generation} = pending;
        const rebootTimer = setTimeout(() => {
            RebootWaiter.settle(rebootWaiterRef, generation, {
                kind: 'reject',
                error: new Error('重建 runtime 超时，请重试'),
            });
        }, REBOOT_WAIT_TIMEOUT_MS);
        return () => {
            clearTimeout(rebootTimer);
        };
    }, [bootToken]);

    useEffect(() => {
        let cancelled = false;
        setStatus('loading');
        setError(undefined);
        const failUi: BootstrapFailUi = {setRuntime, setAppUi, setError, setStatus};

        const bootstrapPromise = runAppBootstrap(bootToken, runtimeRef, () => cancelled, {...failUi, setRichRenderEpoch, setScope}, rebootWaiterRef);
        bootstrapPromise.catch(err => failBootstrap(cancelled, failUi, rebootWaiterRef, bootToken, err));

        return () => {
            cancelled = true;
        };
    }, [bootToken]);

    const refreshScope = useCallback(async () => {
        if (!runtime) {
            return;
        }
        const loaded = await RegistryServices.get('scope').load();
        // 失败保持现有 scope（错误通道迁移四期：旧通道为无 catch 的 rejection，
        // 同为静默不更新）。
        if (!loaded.ok) {
            return;
        }
        setScope(loaded.value);
    }, [runtime]);

    // 桥注入（ready 后执行；retry 换新 runtime 时对新 Manager 重新注入）。
    // 桥未注入期间（bootstrap 早期与 retry 窗口）的降级：失败 toast 与完成通知
    // 不发，refcount 与单元维护不依赖桥，始终生效。
    useEffect(() => {
        if (!runtime) {
            return;
        }
        const manager = runtime.sessionStreamUnitManager;
        manager.setUiBridge({onError: message => AppToast.show(message, 'error')});
        // 消息通知总开关：完成通知与常驻保活一体启停。
        manager.setPrefBridge({isNotificationEnabled: Services.get().chatConfig.notifications.read});
        manager.setScopeBridge({
            getCurrentSessionId: () => scopeRef.current.sessionId ?? null,
            setCurrentSession: async sessionId => {
                const rt = runtimeRef.current;
                const projectId = scopeRef.current.projectId;
                if (!rt || projectId == null) {
                    return;
                }
                // 通知点按路径的 scope 同步：先校验目标在当前项目在用列表内，不在
                // （已删 / 已被调和掉）就走 refreshScope 调和、不直接写指针（调和失败
                // 静默保持原 scope，用户落到对话页的原当前会话，可接受的退化）。
                // 会话读走手机端服务出口（SessionsApi，runtime 由服务内自取），
                // 组件不直触核心包 SessionService（mobile-boundary 红线 2）。
                const alive = await SessionsApi.listByProject(projectId);
                if (!alive.ok) {
                    await refreshScope();
                    return;
                }
                const target = RegistryServices.get('scope').resolveTapTarget(sessionId, new Set(alive.value.map(session => session.id)));
                if (target == null) {
                    await refreshScope();
                    return;
                }
                // 目标有效：持久化 + 直接 setScope 更新 React state
                // （不在 React 外裸调模块级 scope 服务——它只写持久层不更新 React scope）。
                const next = await RegistryServices.get('scope').setMobileSession(projectId, target);
                setScope(next);
            },
        });
        // 常驻保活启动挂点：桥装配完成后按开关拉起常驻前台服务通知
        // （fire-and-forget；retry 重建 runtime 后本 effect 重跑，dispose 全停
        // → 重新拉起的秒级闪断 PRD 已接受）。
        void Services.get().chatConfig.notifications.read().then(async enabled => {
            if (!enabled) {
                return;
            }
            try {
                await Services.get().notifications.setResidentEnabled(true);
            } catch (err) {
                keepaliveLog.error('resident boot failed', {error: err});
            }
        });
    }, [runtime, refreshScope]);

    // MCP OAuth deep link 监听（spec mcp-support Step 13）：runtime 就绪后挂全局
    // url 监听（含冷启动 getInitialURL 兜进程被回收后的浏览器回跳）；retry 换新
    // runtime 时本 effect 重跑，先解绑旧监听再对新 runtime 重挂。
    useEffect(() => {
        if (runtime == null) {
            return;
        }
        // 注册表在 boot effect 里先于 setStatus('ready') provide，本 effect 随 runtime 就绪的那次提交才跑。
        return Services.get().mcp.oauth.listen();
    }, [runtime]);

    // 实时 token 估算的编码提示预热（stream-metrics-native ②）：会话切换时
    // 异步解析该会话的 vendorModelId（供下一个 run 选 cl100k/o200k）；失败静默，
    // 解析不出就按 cl100k 兜底。提示只影响估算精度，不影响任何持久化语义。
    useEffect(() => {
        if (runtime == null || scope.sessionId == null) {
            return;
        }
        StreamTokenEstimator.primeModelHint(runtime, scope.sessionId);
    }, [runtime, scope.sessionId]);

    const setCurrentProject = useCallback(
        async (projectId: string) => {
            if (!runtime) {
                return;
            }
            const next = await RegistryServices.get('scope').setMobileProject(projectId);
            // 失败保持现有 scope（错误通道迁移四期：旧通道为无 catch 的 rejection，
            // 同为静默不更新）。
            if (!next.ok) {
                return;
            }
            setScope(next.value);
        },
        [runtime],
    );

    const setCurrentSession = useCallback(
        async (sessionId: string) => {
            if (!runtime || scope.projectId == null) {
                return;
            }
            const next = await RegistryServices.get('scope').setMobileSession(scope.projectId, sessionId);
            setScope(next);
        },
        [runtime, scope.projectId],
    );

    // runtime 不进 context value（mobile-boundary 片1 收尾）：界面拿不到核心
    // runtime（成员全是核心包服务），lib 层取 runtime 的唯一口是 RuntimeHolder；
    // runtime state 只在本组件内驱动装配与桥注入。
    const value = useMemo<NovelMasterContextValue>(
        () => ({
            status,
            appUi,
            richRenderEpoch,
            error,
            retry,
            retryAndWait,
            scope,
            setCurrentProject,
            setCurrentSession,
            refreshScope,
        }),
        [status, appUi, richRenderEpoch, error, retry, retryAndWait, scope, setCurrentProject, setCurrentSession, refreshScope],
    );

    // 加载屏与失败屏由 shell 层（App.tsx 的 AppContent，在 ThemeProvider 之下）按 status 渲染，
    // 那里能用 useTheme 按用户种子色取色；本组件因此始终挂载 context，children 不再被 fallback 顶掉。
    return <NovelMasterContext.Provider value={value}>{children}</NovelMasterContext.Provider>;
}

export function useNovelMaster(): NovelMasterContextValue {
    const ctx = useContext(NovelMasterContext);
    if (!ctx) {
        // nm-throw: keep — 本项目约定：hook 契约护栏，Provider 外调用属编程错误——渲染期 throw 中止本次渲染暴露装配错误（应用未挂 Error Boundary，dev 红屏兜底）
        throw new Error('useNovelMaster must be used within NovelMasterProvider');
    }
    return ctx;
}
