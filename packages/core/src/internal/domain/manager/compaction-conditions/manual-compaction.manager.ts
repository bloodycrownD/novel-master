/**
 * 手动压缩编排（R21，双端单源）：取消 scope 登记与两道检查点 + 读深度 +
 * `runCompaction(trigger:"manual")` + Outcome 四态收口。
 *
 * mobile `manual-compaction.service.ts` 与 desktop `compaction.ts` 的压缩编排
 * 随本类下沉核心（abort 登记属核心任务，裁决②取消成员配套）：mobile 侧的
 * AbortScope 登记、入口 / hide 前两道检查点、`trigger:'manual'` 硬编码与
 * desktop 侧的 RunScope 包装（timeout / 独占 claim / 冲突错误）、hooks 穿透、
 * 取消映射在本类合并为一份。
 *
 * 取消 scope（键空间不变，红线 R6）：`ABORT_KEY.compaction(sessionId)` 的
 * scope 由本类在成员内部创建与反注册（maintenance-long-tasks 同款机制）；
 * 桌面 handler 差异语义（deadline、独占 claim、冲突错误）经
 * {@link ManualCompactionCancelParams} 数据参数承载，缺省 = 覆盖式登记、
 * 无 deadline（手机端现行为）。`cancelManualCompaction(sessionId)` 与两端
 * 原取消分派逐字等价（registry.abort，默认 user-stop）。
 *
 * 取消承诺不变：`hide → token cache 失效 → KKV 清理` 与批量 `hideRange` 是
 * **不可中断尾段**——中途抛错会留下「消息已隐藏、缓存未清」的半应用态，所以
 * 取消只承诺「真正开始前可取消」（runCompaction 的 hooks 穿透只覆盖到 hide
 * 前的检查点，进入尾段后不再看 checkpoint）。
 *
 * @module domain/manager/compaction-conditions/manual-compaction
 */

import { AppError } from "@/api/common/errors/app-error.js";
import type { Interrupt, Outcome } from "@/api/common/errors/outcome.js";
import { assert } from "@/api/common/assert.js";
import { ABORT_KEY } from "@/api/model/abort/abort-key.js";
import type { LongTaskHooks } from "@/api/model/abort/abort-scope.js";
import { AbortRegistry } from "@/internal/domain/component/abort/abort-registry.js";
import { AbortScopeFactory } from "@/internal/domain/component/abort/create-abort-scope.js";
import type { SessionKkvService } from "@/internal/domain/repo/session-kkv/port/session-kkv.port.js";
import type { Result } from "@/api/common/errors/either.js";
import { createCompactionOps } from "./run-compaction.manager.js";
import type { RunCompactionMessages } from "./run-compaction.manager.js";

/** 桌面 handler 差异语义的数据参数（§二取消定案；缺省 = 覆盖式登记、无 deadline）。 */
export type ManualCompactionCancelParams = {
    /** 任务级 deadline；缺省不设（只提供手动取消，手机端现行为）。 */
    timeoutMs?: number;
    /** true 走 `tryRegister` 独占 claim（同会话并发压缩时第二个请求不得覆盖在途 scope），缺省 `register` 覆盖语义。 */
    exclusive?: boolean;
    /** `exclusive` claim 失败时返回的业务错误；缺省 `PROVIDER_MODELS_IN_FLIGHT`。 */
    conflictError?: AppError;
    /**
     * 外部取消信号（T-S15「入口前已 abort」的注入通道）：scope 创建时已 aborted
     * 的裸 signal 经 buildScope 的 reconcile 通道立即 user-stop 中断——入口检查点
     * （压缩还没动任何状态）当轮命中返回 `cancelled{reason:"user-stop"}`。
     * 生产调用方不传，缺省 undefined。
     */
    signal?: AbortSignal;
};

/** runManualCompaction 的调用参数（签名定死，裁决 G；projectId 供端侧编排取用，核心编排只用 sessionId）。 */
export type ManualCompactionParams = {
    readonly projectId: string;
    readonly sessionId: string;
    readonly cancel?: ManualCompactionCancelParams;
};

/** hide 起始深度读口：`CompactionConditionsService` 的同名成员（内部持 evaluator）。 */
export interface ManualCompactionDepthReader {
    getHideStartDepth(): Promise<Result<number, AppError>>;
}

/** 手动压缩编排的绑定依赖（CompactionFactory 按 conn 组装后构造注入）。 */
export interface ManualCompactionManagerDeps {
    /** 域内自持的取消登记表（压缩键只由本类登记与中断，不跨域共享）。 */
    readonly registry: AbortRegistry;
    /** `getHideStartDepth` 经注入的 conditions 读口进核心（R21）。 */
    readonly conditions: ManualCompactionDepthReader;
    readonly sessionKkv: SessionKkvService;
    readonly messages: RunCompactionMessages;
}

/** 中断 → Outcome 四分支的短路形态（completed / failed 不在这里产生）。 */
function interrupted(hit: Interrupt): Outcome<never> {
    return hit.kind === "cancelled" ? {kind: "cancelled", reason: hit.reason} : {kind: "replaced"};
}

/**
 * 手动压缩编排：登记 → 两道检查点 → 读深度 → manual 压缩 → finally 反注册。
 */
export class ManualCompactionManager {
    // nm-style: keep-local — registry 是编排与取消成员共享的进程级登记表（cancelManualCompaction 中断的必须是 runManualCompaction 登记的那一份），参数化会拆散配对不变量。
    constructor(private readonly deps: ManualCompactionManagerDeps) {}

    /** 取消在途的手动压缩（kind `compaction`）：对未登记 sessionId 静默 no-op。 */
    cancelManualCompaction(sessionId: string): void {
        this.deps.registry.abort(ABORT_KEY.compaction(sessionId));
    }

    /**
     * 手动压缩编排：mobile 缺省调用（不传 cancel）与 desktop 现值调用
     * `{timeoutMs: 180_000, exclusive: true, conflictError: 压缩进行中}` 在本
     * 方法汇成一条路径。Outcome 四态：`completed{ok:true}` 成功、
     * `completed{ok:false}` 压缩本体明确失败、`failed{error}` 抛错 / 读深度
     * 失败 / 独占 claim 冲突、`cancelled{reason}`/`replaced` 取消——两端据此
     * 复现现有分支（mobile hooks 映射、desktop IPC_ABORTED 转码）。
     */
    async runManualCompaction(params: ManualCompactionParams): Promise<Outcome<{ok: boolean}>> {
        const {sessionId} = params;
        const cancel = params.cancel;
        const key = ABORT_KEY.compaction(sessionId);
        // scope 与业务参数 `scope` 撞名沿 mobile 侧注释约定命名为 abortScope。
        const abortScope = AbortScopeFactory.create({
            ...(cancel?.timeoutMs !== undefined ? {timeoutMs: cancel.timeoutMs} : {}),
            ...(cancel?.signal !== undefined ? {signal: cancel.signal} : {}),
        });
        if (cancel?.exclusive === true) {
            if (!this.deps.registry.tryRegister(key, abortScope)) {
                abortScope.dispose();
                return {kind: "failed", error: cancel.conflictError ?? new AppError("PROVIDER_MODELS_IN_FLIGHT", {detail: key})};
            }
        } else {
            this.deps.registry.register(key, abortScope);
        }
        try {
            // 入口检查点：压缩还没动任何状态，取消零代价。
            const entry = abortScope.checkpoint();
            if (entry != null) return interrupted(entry);
            // 读深度失败：与抛错出口同收场（failed，UI 按「压缩链抛错」口径处理）。
            const hiddenDepth = await this.deps.conditions.getHideStartDepth();
            if (!hiddenDepth.ok) return {kind: "failed", error: hiddenDepth.error};
            // hide 前最后一道编排层检查点：hide → invalidate → KKV 清理整段不可
            // 中断（中途抛错会留下「消息已隐藏、缓存未清」的半应用态）。
            const beforeHide = abortScope.checkpoint();
            if (beforeHide != null) return interrupted(beforeHide);
            // hooks 穿透到压缩本体：desktop 现值——runCompaction 内部的入口与
            // 大读之后的 hide 前检查点共用同一 scope（desktop compaction.ts:93）。
            const hooks: LongTaskHooks = {checkpoint: () => abortScope.checkpoint()};
            const ops = createCompactionOps({sessionKkv: this.deps.sessionKkv, messages: this.deps.messages});
            const result = await ops.run({sessionId, hideStartDepth: hiddenDepth.value, trigger: "manual", hooks});
            // hooks 命中时本体返回 cancelled 形态（`ok:false` 分不出取消与真失败）。
            assert(result.cancelled !== true || abortScope.reason != null, "压缩本体报 cancelled 时 scope 必有 reason");
            if (result.cancelled === true) return {kind: "cancelled", reason: abortScope.reason ?? "user-stop"};
            // `result.ok` 是压缩本体自己的「明确返回失败」（不是 failed，保留
            // mobile onFailed(undefined) 的既有语义）。
            return {kind: "completed", value: {ok: result.ok}};
        } catch (error) {
            return {kind: "failed", error: error instanceof AppError ? error : new AppError("INFRA_UNEXPECTED_ERROR", {detail: error instanceof Error ? error.message : String(error)}, {cause: error})};
        } finally {
            this.deps.registry.unregister(key, abortScope);
            abortScope.dispose();
        }
    }
}
