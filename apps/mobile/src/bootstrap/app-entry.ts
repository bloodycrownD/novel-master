/**
 * 应用装配的唯一入口：startMobileApp 把「建 runtime → 登记表 install → 装会话流单元
 * 管理器并 register → 自管上一份 runtime → 装载 scope → 取 UI 偏好行 → 旧三件 holder →
 * 启动清理 → 递增代次」整段装配收进 bootstrap。界面装配壳（novel-master-context）只
 * import 这一个 bootstrap 文件，自己只留 React 状态机（状态 set、重建等待者、失败终屏）。
 *
 * 运行时保管与代次（service-composition §4.2，裁决 2）：上一份 runtime 由 bootstrap
 * 模块级自管（runtimeSlot），界面壳不持有——重建拆卸从 runtimeSlot 取来源；每次装配
 * 成功 generationSlot 递增并通知订阅表，界面本期重挂走 AppHandle.generation 通道，
 * onGenerationChange 供 React 之外的消费方预留。
 *
 * 行为契约：
 * - 重建前先按「先 detach」收旧资源（dispose 管理器 → 关 MCP 常驻连接 → 关数据库连接）；
 * - 登记表 install/register 在会话装载之前发生（§4.2 步骤 3/5）；旧三件 holder
 *   （Repositories / 旧 Services / RuntimeHolder，C1 双轨保留、C4 退役）只在全部装配步
 *   成功后发生；
 * - 各装配步失败沿 Result.err 上行，调用方走失败终屏并 reject 重建等待者；
 * - 取消轮询（isCancelled）命中时收尾并返回取消错误，调用方 reject 等待者、不动 UI 状态；
 * - 函数体内不抛业务异常，平台级 reject 仍沿 Promise 通道由调用方 catch。
 */
import {Result} from '@novel-master/core/common';
import {createSessionRunStateService} from '@novel-master/core/factory';
import type {MobileScopeSnapshot} from '@/lib/model/scope/mobile-scope-snapshot';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import {RuntimeHolder} from '@/lib/service/runtime-holder';
import {StartupCleanupManager} from '@/lib/manager/startup-cleanup.manager';
import {MobileDb} from '@/lib/infra/db/connection';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';
import {RepositoryFactory} from '@/lib/repository/repository-factory';
import {Repositories} from '@/lib/repository/repositories';
import {SessionStreamUnitManager} from '@/lib/service/chat/impl/session-stream-unit-manager.service';
import {StreamTokenEstimator} from '@/lib/logic/chat/stream-token-estimator';
import {ServiceFactory} from '@/lib/service/service-factory';
import {Services} from '@/lib/service/registry';
// C1 双轨（service-composition §3.3）：旧 Services holder 与新登记表并行供血，C4 随 services.ts 一起删。
import {Services as LegacyServices} from '@/lib/service/services';
import mobilePackage from '../../package.json';
import {MobileRuntimeFactory} from './create-mobile-runtime';

/** startMobileApp 装配完成后的应用句柄：手机端类型，界面壳据此点亮 React 状态。 */
export interface AppHandle {
    readonly appUi: UiPrefStore;
    /** 富文本重挂代际：应用包版本变化时递增。 */
    readonly richRenderEpoch: number;
    readonly scope: MobileScopeSnapshot;
    /** 启动代次：每次装配成功递增（1 起）。界面壳按它重挂，不持有 runtime（§7.3，裁决 2）。 */
    readonly generation: number;
}

/** startMobileApp 的参数：重建场景的取消轮询由界面装配壳注入。 */
export interface StartMobileAppParams {
    /** 重建流程（界面壳的 boot 代号 > 0）：装配前先收上一代 runtime 的资源（来源是 runtimeSlot）。 */
    readonly rebuild: boolean;
    /** 装配间隙的取消轮询（React effect 的 cancelled 标志）。 */
    readonly isCancelled: () => boolean;
}

/** 代次订阅的 listener 形态：参数是递增后的新代次。 */
type GenerationListener = (generation: number) => void;

// 上一份 runtime 由 bootstrap 模块级自管（service-composition 裁决 2）：界面壳不持有，
// 重建拆卸从这里取来源。只在装配成功推进到会话装载前才更新——启动半途失败时保持
// 上一代引用，重启水合的拆卸语义不受半途失败影响。
const runtimeSlot: {current: MobileNovelMasterRuntime | undefined} = {current: undefined};
// 启动代次：每次装配成功递增；界面本期重挂走 AppHandle.generation 通道。
const generationSlot: {value: number} = {value: 0};
// 代次订阅表：重建成功后逐个通知；界面本期不订阅，接口供 React 之外的消费方预留。
const generationListeners = new Set<GenerationListener>();

// nm-style: keep-public — service-composition §7.3 定案的预留口：界面本期重挂走
// AppHandle.generation state 通道，本订阅接口供 React 之外的消费方使用，零生产消费是有意为之。
// nm-style: keep-bare — bootstrap 的模块级订阅口，与 startMobileApp 同级构成装配面契约。
export function onGenerationChange(listener: GenerationListener): () => void {
    generationListeners.add(listener);
    return () => {
        generationListeners.delete(listener);
    };
}

// nm-style: keep-public — 生产唯一调用方是 novel-master-context 的 boot effect；
// 内联即把装配搬回组件，违反红线 4（bootstrap 是组装起点）与本文件的存在意义。
// nm-style: keep-bare — bootstrap 装配唯一入口（mobile-boundary plan §6-1）：
// 启动链调用的装配函数，namespace 壳只会掩盖契约；唯一消费方由守卫规则二钉死。
export async function startMobileApp(p: StartMobileAppParams): Promise<Result<AppHandle, unknown>> {
    if (p.rebuild) {
        // 对齐 desktop main 的先 detach 模式：重建前先销毁上一代 Manager（退订事件总线 +
        // 按记录清零模块级 refcount + 停前台服务 + 在途写通尽力落盘），再销毁旧连接。
        // 模块级 agent-activity 不随 runtime 重建归零，必须 dispose 显式清零。
        // 拆卸来源是模块级自管的 runtimeSlot（裁决 2：上一份 runtime 由 bootstrap 自管，
        // 界面壳不持有，§4.2 步骤 0-1）。
        runtimeSlot.current?.sessionStreamUnitManager.dispose();
        // MCP 常驻连接随旧 runtime 一起收：显式关闭并向服务器发会话结束请求。
        // 移动端没有「应用退出」钩子，进程被系统回收时连接随进程结束。
        await runtimeSlot.current?.mcp.connectionManager.closeAll();
        await MobileDb.closeMobileConnection();
    }
    const rtResult = await MobileRuntimeFactory.create();
    if (!rtResult.ok) {
        return Result.err(rtResult.error);
    }
    const rt = rtResult.value;
    // 登记表条目装配（§4.2 步骤 3）：在会话装载之前——此后任何 Services.get(...) / 行体
    // 的 deps.X 读到的都是本代条目；install 同时清行缓存，上一代构造期绑定的行实例不再复用。
    Services.install(rt);
    // 装配契约（§4.2 步骤 4，裁决 3/5）：runtime 创建完成后以声明式依赖实例化 Manager
    // 并挂到 runtime 上（Manager 生命周期跟随 runtime；UI 桥由界面装配壳在 ready 后注入）。
    // 接芯：发起对话走登记表 agentRun 行的 run（行 deps 懒解析当前代条目）；通知经
    // notifications 行注入（裁决 5，模块单例不再被组装根之外直引）；构造注入 core 的
    // session_run_state 服务——持久化开跑（写通/水合/settled 投影），注入即自动 kick
    // 重启水合。
    const runtime: MobileNovelMasterRuntime = Object.assign(rt, {
        sessionStreamUnitManager: new SessionStreamUnitManager({
            eventBus: rt.eventBus,
            abortRegistry: rt.abortRegistry,
            sessions: rt.sessions,
            projects: rt.projects,
            messages: rt.messages,
            // 生产必传：冻结末值速率的落库/读回（port 注释「缺省即速率不落库」留给测试面）。
            sessionKkv: rt.sessionKkv,
            runAgentTurn: Services.get('agentRun').run,
            runStateService: createSessionRunStateService({conn: rt.conn}),
            notifications: Services.get('notifications'),
            // 实时 token 估算（stream-metrics-native ②）：这里只**装配工厂**，依赖对象按
            // 三个消费成员现拼（裁决 5：估算器签名收声明式依赖对象）；编码表在会话切换时
            // 空闲预热，估算器本体在单元 `begin()`（run 起手）同步兜底建（正文/思考各一条，
            // 编码名按会话模型解析，未就绪按 cl100k 兜底）。
            tokenEstimatorFactory: sessionId => StreamTokenEstimator.createForSession({sessions: rt.sessions, agentRegistry: rt.agentRegistry, providerModels: rt.providerModels}, sessionId),
        }),
    });
    // manager 条目补登（§4.2 步骤 5）：install 只灌底层条目，manager 由组装根 register。
    Services.register('sessionStreamUnitManager', runtime.sessionStreamUnitManager);
    runtimeSlot.current = runtime;
    // scope 取件走登记表（§4.2 步骤 6：install/register 已完成，行 deps 懒解析当前代条目）。
    const loaded = await Services.get('scope').load();
    if (!loaded.ok) {
        return Result.err(loaded.error);
    }
    // UI 偏好走登记表行（§4.2 步骤 7）：每代新 store（行缓存被 install 清空，kkv 为
    // 本代连接）；版本纪元比对在 store 方法上单参完成（uiPref fold 后的目标形态）。
    const ui = Services.get('uiPref');
    const epoch = await ui.syncAppVersionForRichRender(mobilePackage.version);
    if (!epoch.ok) {
        return Result.err(epoch.error);
    }
    if (p.isCancelled()) {
        // svc/B-2：此刻 Manager 已构造（事件订阅、AppState 订阅、通知点按注册均已生效），
        // 直接返回会泄漏——对齐重建分支的先 detach 模式：先 dispose（退订 + 清 refcount +
        // 停前台服务 + 写通尽力落盘），再销毁数据库连接。调用方据此 reject 等待者（文案不变）。
        runtime.sessionStreamUnitManager.dispose();
        await MobileDb.closeMobileConnection();
        return Result.err(new Error('重建 runtime 已取消，请重试'));
    }
    const repositories = RepositoryFactory.create(runtime);
    Repositories.provide(repositories);
    LegacyServices.provide(ServiceFactory.create());
    RuntimeHolder.set(runtime);
    // 启动清理链两件改从登记表取（§4.2 步骤 9，C1 新取件只切这两件；其余取件随各自域批次切换）。
    StartupCleanupManager.run(Services.get('sessionRepo'), ui, Services.get('fileIoRepo')).catch(() => undefined);
    // 代次推进（§4.2 步骤 10）：装配成功才算新一代；订阅表逐个通知（界面本期不订阅，
    // 界面壳重挂走 AppHandle.generation state 通道）。运行时不进句柄（裁决 2）——
    // 上一份 runtime 由本模块 runtimeSlot 自管，界面壳只拿代次与订阅。
    generationSlot.value += 1;
    for (const notify of generationListeners) notify(generationSlot.value);
    return Result.ok({appUi: ui, richRenderEpoch: epoch.value, scope: loaded.value, generation: generationSlot.value});
}
