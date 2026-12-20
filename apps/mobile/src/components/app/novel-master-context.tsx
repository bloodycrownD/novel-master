/**
 * React context: boot state machine, UI prefs, and workspace scope. 装配本体收在
 * `bootstrap/app-entry` 的 startMobileApp（mobile-boundary 片1：界面壳只 import 这一个
 * bootstrap 文件），本组件只留 React 状态机——boot 状态、重建等待者、失败终屏、
 * ready 后的桥注入与 scope 指针操作。界面壳不持有运行时（service-composition §7.3，
 * 裁决 2）：重挂与 effect 重跑由 AppHandle.generation 代次驱动，服务取件一律走
 * 登记表 `Container.get`。
 *
 * @module components/app/novel-master-context
 */

import React, {createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode} from 'react';
import {Container} from '@/lib/container';
import {RebootWaiter, type RebootWaiterSlot} from '@/lib/logic/app/reboot-waiter';
import {AppLog} from '@/lib/utils/app-log';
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
   * 可等待的重建：resolve 出重建完成后的**新代次**（generation）。
   *
   * 与 {@link retry} 的区别：retry 只是 `setBootToken(t => t + 1)`，真正的
   * 重建发生在随后的 useEffect 里，调用方在 `retry()` 之后**同步拿不到
   * 新代次**。云同步 pull 换库之后必须等重建完成再记账（旧连接已被换库关掉，
   * service 侧依赖经登记表 deps 懒解析在重建后自动读到新代），所以给它这个
   * 可等待形态。
   */
    retryAndWait: () => Promise<number>;
    scope: AppHandle['scope'];
    setCurrentProject: (projectId: string) => Promise<void>;
    setCurrentSession: (sessionId: string) => Promise<void>;
    refreshScope: () => Promise<void>;
}

const NovelMasterContext = createContext<NovelMasterContextValue | undefined>(undefined);

/** boot 等待者的 reject 终端：按代号 settle，代际不一致时安全 no-op。 */
type BootstrapFailUi = {
    setAppUi: React.Dispatch<React.SetStateAction<AppHandle['appUi'] | undefined>>;
    setError: React.Dispatch<React.SetStateAction<string | undefined>>;
    setStatus: React.Dispatch<React.SetStateAction<RuntimeStatus>>;
};

/**
 * bootstrap 失败统一终端（错误通道迁移四期）：装配/读偏好/scope 装载的
 * Result.err 与平台 reject 共用——错误屏 + reject 等待者（按代号 settle，
 * 代际不一致时安全 no-op）。
 */
function failBootstrap(cancelled: boolean, ui: BootstrapFailUi, slot: RebootWaiterSlot<number>, bootToken: number, err: unknown): void {
    if (!cancelled) {
        ui.setAppUi(undefined);
        ui.setError(err instanceof Error ? err.message : String(err));
        ui.setStatus('error');
    }
    RebootWaiter.settle(slot, bootToken, {kind: 'reject', error: err});
}

/**
 * boot 装配主体：装配整段收在 bootstrap/app-entry（mobile-boundary 片1）：建 runtime、
 * 以声明式依赖装会话流单元管理器（接芯 agentRun 行 + notifications 行 + 估算器工厂）、
 * 装载 scope、取 UI 偏好行、旧三件 holder 双轨供血、启动清理；重建前的先 detach 收
 * 旧资源与取消轮询命中时的收尾也在那边。各装配步失败沿 Result.err 上行，走失败终端
 * failBootstrap；成功置 ready、落代次/scope/富文本代数并 settle 等待者（resolve 新代次，
 * 不回传运行时——界面壳不持有 runtime，裁决 2）。
 */
async function runAppBootstrap(bootToken: number, isCancelled: () => boolean, ui: BootstrapFailUi & {setRichRenderEpoch: React.Dispatch<React.SetStateAction<number>>; setScope: React.Dispatch<React.SetStateAction<AppHandle['scope']>>; setGeneration: React.Dispatch<React.SetStateAction<number>>}, rebootWaiterRef: RebootWaiterSlot<number>): Promise<void> {
    const app = await startMobileApp({rebuild: bootToken > 0, isCancelled});
    if (!app.ok) {
        failBootstrap(isCancelled(), ui, rebootWaiterRef, bootToken, app.error);
        return;
    }
    ui.setAppUi(app.value.appUi);
    ui.setRichRenderEpoch(app.value.richRenderEpoch);
    ui.setScope(app.value.scope);
    ui.setGeneration(app.value.generation);
    ui.setStatus('ready');
    RebootWaiter.settle(rebootWaiterRef, bootToken, {kind: 'resolve', generation: app.value.generation});
}

export function NovelMasterProvider({children}: {children: ReactNode}) {
    const [status, setStatus] = useState<RuntimeStatus>('loading');
    const [appUi, setAppUi] = useState<AppHandle['appUi'] | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [scope, setScope] = useState<AppHandle['scope']>({
        projectId: undefined,
        sessionId: undefined,
    });
    const [richRenderEpoch, setRichRenderEpoch] = useState(0);
    // 启动代次（§7.3 第 4 行，裁决 2）：每次装配成功由 boot effect 落 AppHandle.generation
    // （1 起），0 = 尚无成功装配。界面壳不持有 runtime，各 effect 的依赖与守卫都按它走。
    const [generation, setGeneration] = useState(0);
    const [bootToken, setBootToken] = useState(0);
    // bootToken 的同步镜像：retryAndWait 必须在登记 waiter 的同一拍就知道
    // 「下一代」代号是多少（useState 的函数式更新拿不到新值），否则 waiter
    // 登记的代号会停在上一代，等于没有归属判定。
    const bootTokenRef = useRef(0);
    // 当前 scope 的同步镜像——桥闭包（React 外）读最新值用。
    const scopeRef = useRef<AppHandle['scope']>(scope);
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
    // 装配成功（setGeneration）后兑现。cancelled 分支也必须 reject——漏掉会让
    // 调用方永挂在 await 上，外层 busy 令牌永不 release ⇒ 各后台循环全进程停摆。
    //
    // 归属判定（cr1-cloudsync P1-2）：槽内 waiter 带 bootToken 代号，兑现必须
    // 代际一致。原先这里是「单个全局槽 + 无归属」，已被 cleanup 标记 cancelled
    // 的**旧** effect 在 cancelled 收尾处或 .catch 里 reject 时，读到的是
    // **新一代**的 waiter ⇒ 重建明明成功，调用方却收到失败（云同步报「拉取
    // 失败」、lastSyncedRev 不推进）。规则真源见 lib/logic/app/reboot-waiter 纯函数模块。
    // 注意这里直接用 useRef<Waiter | null>(null)：`RefObject` 自身就满足
    // RebootWaiterSlot 的 `{current}` 契约，不必再包一层对象（包一层会多出
    // 一层嵌套，settle 侧读到的就不是 waiter 了）。
    const rebootWaiterRef = useRef<RebootWaiter<number> | null>(null);

    const retryAndWait = useCallback((): Promise<number> => {
        return new Promise<number>((resolve, reject) => {
            const nextGeneration = bootTokenRef.current + 1;
            const outcome = RebootWaiter.arm<number>(rebootWaiterRef, nextGeneration, {resolve, reject});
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
        const slotGeneration = pending.generation;
        const rebootTimer = setTimeout(() => {
            RebootWaiter.settle(rebootWaiterRef, slotGeneration, {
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
        const failUi: BootstrapFailUi = {setAppUi, setError, setStatus};

        const bootstrapPromise = runAppBootstrap(bootToken, () => cancelled, {...failUi, setRichRenderEpoch, setScope, setGeneration}, rebootWaiterRef);
        bootstrapPromise.catch(err => failBootstrap(cancelled, failUi, rebootWaiterRef, bootToken, err));

        return () => {
            cancelled = true;
        };
    }, [bootToken]);

    const refreshScope = useCallback(async () => {
        // 代次守卫（§7.3 第 7 行）：0 = 尚无成功装配，登记表未 install。screens 虽仅
        // ready 后挂载使守卫实际不可达，保留作一致性防线（与同表其余行统一）。
        if (generation === 0) {
            return;
        }
        const loaded = await Container.get('scope').load();
        // 失败保持现有 scope（错误通道迁移四期：旧通道为无 catch 的 rejection，
        // 同为静默不更新）。
        if (!loaded.ok) {
            return;
        }
        setScope(loaded.value);
    }, [generation]);

    // 桥注入（ready 后执行；retry 重建后对新 Manager 重新注入）。
    // 桥未注入期间（bootstrap 早期与 retry 窗口）的降级：失败 toast 与完成通知
    // 不发，refcount 与单元维护不依赖桥，始终生效。
    useEffect(() => {
        if (generation === 0) {
            return;
        }
        // 守卫挡在取件之前：装配完成前取 manager 会在成员解析时抛——get() 构造
        // 懒行不抛，抛点在 streamUnits() 读 deps.sessionStreamUnitManager 那刻。
        const manager = Container.get('chatMessages').streamUnits();
        manager.setUiBridge({onError: message => AppToast.show(message, 'error')});
        // 消息通知总开关：完成通知与常驻保活一体启停。
        manager.setPrefBridge({isNotificationEnabled: Container.get('chatConfig').notifications.read});
        manager.setScopeBridge({
            getCurrentSessionId: () => scopeRef.current.sessionId ?? null,
            setCurrentSession: async sessionId => {
                const projectId = scopeRef.current.projectId;
                if (projectId == null) {
                    return;
                }
                // 通知点按路径的 scope 同步：先校验目标在当前项目在用列表内，不在
                // （已删 / 已被调和掉）就走 refreshScope 调和、不直接写指针（调和失败
                // 静默保持原 scope，用户落到对话页的原当前会话，可接受的退化）。
                // 会话读走登记表 chatSessionsApi 行（deps 懒解析当前代条目），
                // 组件不直触核心包 SessionService（mobile-boundary 红线 2）。
                const alive = await Container.get('chatSessionsApi').listByProject(projectId);
                if (!alive.ok) {
                    await refreshScope();
                    return;
                }
                const target = Container.get('scope').resolveTapTarget(sessionId, new Set(alive.value.map(session => session.id)));
                if (target == null) {
                    await refreshScope();
                    return;
                }
                // 目标有效：持久化 + 直接 setScope 更新 React state
                // （不在 React 外裸调模块级 scope 服务——它只写持久层不更新 React scope）。
                const next = await Container.get('scope').setMobileSession(projectId, target);
                setScope(next);
            },
        });
        // 常驻保活启动挂点：桥装配完成后按开关拉起常驻前台服务通知
        // （fire-and-forget；retry 重建后本 effect 重跑，dispose 全停
        // → 重新拉起的秒级闪断 PRD 已接受）。
        void Container.get('chatConfig').notifications.read().then(async enabled => {
            if (!enabled) {
                return;
            }
            try {
                await Container.get('notifications').setResidentEnabled(true);
            } catch (err) {
                keepaliveLog.error('resident boot failed', {error: err});
            }
        });
    }, [generation, refreshScope]);

    // MCP / 网站站点 OAuth deep link 监听：装配就绪后挂全局
    // url 监听（含冷启动 getInitialURL 兜进程被回收后的浏览器回跳）；retry 重建
    // 后本 effect 重跑，先解绑旧监听再对当前代 mcpService / websiteService 行重挂。
    useEffect(() => {
        if (generation === 0) {
            return;
        }
        // 登记表在 boot effect 里先于 setStatus('ready') install/register，本 effect
        // 随代次落定的那次提交才跑（两行服务按当前代连接处理回调）。
        const stopMcp = Container.get('mcpService').listenOAuthCallback();
        const stopWebsite = Container.get('websiteService').listenOAuthCallback();
        return () => {
            stopMcp();
            stopWebsite();
        };
    }, [generation]);

    // 实时 token 估算的编码提示预热（stream-metrics-native ②）：会话切换时经
    // chatPromptTokens 行的薄委托异步解析该会话的 vendorModelId（供下一个 run 选
    // cl100k/o200k）；失败静默，解析不出就按 cl100k 兜底。提示只影响估算精度，
    // 不影响任何持久化语义。
    useEffect(() => {
        if (generation === 0 || scope.sessionId == null) {
            return;
        }
        Container.get('chatPromptTokens').primeModelHint(scope.sessionId);
    }, [generation, scope.sessionId]);

    const setCurrentProject = useCallback(
        async (projectId: string) => {
            if (generation === 0) {
                return;
            }
            const next = await Container.get('scope').setMobileProject(projectId);
            // 失败保持现有 scope（错误通道迁移四期：旧通道为无 catch 的 rejection，
            // 同为静默不更新）。
            if (!next.ok) {
                return;
            }
            setScope(next.value);
        },
        [generation],
    );

    const setCurrentSession = useCallback(
        async (sessionId: string) => {
            // projectId 判空是业务守卫（无当前项目时无从落会话指针），保留。
            if (generation === 0 || scope.projectId == null) {
                return;
            }
            const next = await Container.get('scope').setMobileSession(scope.projectId, sessionId);
            setScope(next);
        },
        [generation, scope.projectId],
    );

    // 运行时不进 context value（service-composition §7.3，裁决 2）：界面壳不持有
    // runtime，重挂与 effect 重跑由 generation 代次驱动；装配期服务取件走登记表
    // Container.get，上一份 runtime 由 bootstrap 模块级自管。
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
