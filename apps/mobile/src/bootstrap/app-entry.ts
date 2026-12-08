/**
 * 应用装配的唯一入口：startMobileApp 把「建 runtime → 装会话流单元管理器 →
 * 装载 scope → 建 UI 偏好 → 注册仓储与服务与 runtime holder → 启动清理」整段
 * 装配收进 bootstrap。界面装配壳（novel-master-context）只 import 这一个
 * bootstrap 文件，自己只留 React 状态机（状态 set、重建等待者、失败终屏）。
 *
 * 行为契约（与原 novel-master-context 内联装配逐步对应，不改任何运行行为）：
 * - 重建前先按「先 detach」收旧资源（dispose 管理器 → 关 MCP 常驻连接 → 关数据库连接）；
 * - 各装配步失败沿 Result.err 上行，调用方走失败终屏并 reject 重建等待者；
 * - 取消轮询（isCancelled）命中时收尾并返回取消错误，调用方 reject 等待者、不动 UI 状态；
 * - 注册（Repositories / Services / RuntimeHolder）只在全部装配步成功后发生；
 * - 函数体内不抛业务异常，平台级 reject 仍沿 Promise 通道由调用方 catch。
 */
import {Result} from '@novel-master/core/common';
import {createSessionRunStateService} from '@novel-master/core/factory';
import {MobileScope} from '@/lib/service/scope/impl/scope.service';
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
import {Services} from '@/lib/service/services';
import mobilePackage from '../../package.json';
import {MobileRuntimeFactory} from './create-mobile-runtime';

/** startMobileApp 装配完成后的应用句柄：手机端类型，界面壳据此点亮 React 状态。 */
export interface AppHandle {
    readonly runtime: MobileNovelMasterRuntime;
    readonly appUi: UiPrefStore;
    /** 富文本重挂代际：应用包版本变化时递增。 */
    readonly richRenderEpoch: number;
    readonly scope: MobileScopeSnapshot;
}

/** startMobileApp 的参数：重建场景的旧 runtime 与取消轮询由界面装配壳注入。 */
export interface StartMobileAppParams {
    /** 重建流程（界面壳的 boot 代号 > 0）：装配前先收上一代 runtime 的资源。 */
    readonly rebuild: boolean;
    /** 上一代 runtime（来自界面壳的 ref 镜像；上一代启动失败过时为 undefined）。 */
    readonly previous: MobileNovelMasterRuntime | undefined;
    /** 装配间隙的取消轮询（React effect 的 cancelled 标志）。 */
    readonly isCancelled: () => boolean;
}

// nm-style: keep-public — 生产唯一调用方是 novel-master-context 的 boot effect；
// 内联即把装配搬回组件，违反红线 4（bootstrap 是组装起点）与本文件的存在意义。
// nm-style: keep-bare — bootstrap 装配唯一入口（mobile-boundary plan §6-1）：
// 启动链调用的装配函数，namespace 壳只会掩盖契约；唯一消费方由守卫规则二钉死。
export async function startMobileApp(p: StartMobileAppParams): Promise<Result<AppHandle, unknown>> {
    if (p.rebuild) {
        // 对齐 desktop main 的先 detach 模式：重建前先销毁旧 Manager（退订事件总线 +
        // 按记录清零模块级 refcount + 停前台服务 + 在途写通尽力落盘），再销毁旧连接。
        // 模块级 agent-activity 不随 runtime 重建归零，必须 dispose 显式清零。
        p.previous?.sessionStreamUnitManager.dispose();
        // MCP 常驻连接随旧 runtime 一起收：显式关闭并向服务器发会话结束请求。
        // 移动端没有「应用退出」钩子，进程被系统回收时连接随进程结束。
        await p.previous?.mcp.connectionManager.closeAll();
        await MobileDb.closeMobileConnection();
    }
    const rtResult = await MobileRuntimeFactory.create();
    if (!rtResult.ok) {
        return Result.err(rtResult.error);
    }
    const rt = rtResult.value;
    // 装配契约：runtime 创建完成后实例化 Manager 并挂到 runtime 上（Manager 生命周期
    // 跟随 runtime；UI 桥由界面装配壳在 ready 后注入）。构造注入 core 的 session_run_state
    // 服务——持久化开跑（写通/水合/settled 投影），注入即自动 kick 重启水合。
    const runtime: MobileNovelMasterRuntime = Object.assign(rt, {
        sessionStreamUnitManager: new SessionStreamUnitManager({
            runtime: rt,
            runStateService: createSessionRunStateService(rt.conn),
            // 实时 token 估算（stream-metrics-native ②）：这里只**装配工厂**；编码表
            // 在会话切换时空闲预热，估算器本体在单元 `begin()`（run 起手）同步兜底建
            // （正文/思考各一条，编码名按会话模型解析，未就绪按 cl100k 兜底）。
            tokenEstimatorFactory: sessionId => StreamTokenEstimator.createForSession(rt, sessionId),
        }),
    });
    const loaded = await MobileScope.load(runtime);
    if (!loaded.ok) {
        return Result.err(loaded.error);
    }
    const ui = Repositories.get().uiPref.create(runtime.kkv);
    const epoch = await Repositories.get().uiPref.syncAppVersionForRichRender(ui, mobilePackage.version);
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
    Services.provide(ServiceFactory.create(runtime, ui));
    RuntimeHolder.set(runtime);
    StartupCleanupManager.run(repositories.session, ui, repositories.fileIo).catch(() => undefined);
    return Result.ok({runtime, appUi: ui, richRenderEpoch: epoch.value, scope: loaded.value});
}
