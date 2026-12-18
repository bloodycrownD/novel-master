/**
 * Agent abort registry（类型真源 + 命名空间适配工厂）。
 *
 * 按 sessionId 索引每个 in-flight run 的 `AbortController`，给外部
 * （mobile / desktop 停止按钮、IPC 等）一个统一的「按 sessionId 中断」入口。
 *
 * 与 caller signal / parentSignal 级联是两条不重叠的路：
 * - registry 只负责「按 sessionId 找 controller 并 .abort()」；
 * - parentSignal 级联（`addEventListener("abort", ...)`）继续负责
 *   父 → 子 controller 的同步中断。
 *
 * 原 api/model/abort 的类型面随存储收回核心（service-rules §4.1）搬入本文件；
 * 值构造统一走 {@link createAgentAbortRegistry}——core 工厂在装配期传入
 * **共享的泛化 {@link AbortRegistry}** 与 `ABORT_KEY.agent` 命名空间键
 * （键空间不变，红线 R6），两端不再自拼闭包。
 *
 * @module domain/component/abort/agent-run-abort-registry
 */

import type { AbortScope } from "@/api/common/cancel/abort-scope.js";
import type { AbortRegistry } from "./abort-scope-registry.js";

/**
 * Agent run abort registry.
 *
 * 注册 / 反注册 / 中断当前 in-flight run 的 `AbortController`。
 * 所有方法对未注册的 sessionId 静默 no-op。
 */
export interface AgentAbortRegistry {
    /**
   * 注册某个 sessionId 当前 run 的 controller。
   *
   * 同一 sessionId 再次 register 会覆盖前一条记录——这是预期行为，
   * 因为旧 run 应该已经走完 finally 的 unregister 了。覆盖时由
   * {@link unregister} 的所有权比对兜底（误删新 run 的 controller）。
   */
    register(sessionId: string, controller: AbortController): void;

    /**
   * 原子 claim：仅在该 sessionId **尚未注册**时登记 controller 并返回 `true`；
   * 已注册则**不覆盖**既有 controller、直接返回 `false`。
   *
   * 与 {@link register} 是并行的两套语义，不要混用：
   * - `register` = 无条件覆盖（见上），适合「自己就是当前 run 的权威方」；
   * - `tryRegister` = 抢占式占用，适合「多个并发 run 竞争同一 sessionId、
   *   只能有一个赢家」的场景（如 task 工具续用子会话时的并发硬互斥）。
   *
   * 判重与写入在同一个同步段内完成（无 await），因此同 step 内并发的两个
   * claim 一定一成一败；败方不得留下任何副作用（典型：不要在 claim 之前
   * 往子会话 append user 消息）。赢家用 finally 的 {@link unregister}
   * 释放（所有权比对保证不误删他人 controller）。
   */
    tryRegister(sessionId: string, controller: AbortController): boolean;

    /**
   * 中断指定 sessionId 的当前 run。
   *
   * 拿到 controller 调 `.abort()` 后**不删**记录——删除由 finally 的
   * {@link unregister} 完成，避免 abort 与反注册的时序竞态下误判 has()。
   * 未注册的 sessionId 静默 no-op。
   */
    abort(sessionId: string): void;

    /**
   * 反注册：带所有权比对，只有当前 map 里存的 controller 与传入的
   * controller 是**同一引用**时才删除。
   *
   * 这样如果新 run 已经覆盖了旧记录，旧 run 的 finally 不会误删新 run
   * 的 controller——`map.get(sessionId) === controller` 不成立就跳过。
   */
    unregister(sessionId: string, controller: AbortController): void;

    /** 该 sessionId 当前是否注册了 in-flight controller。 */
    has(sessionId: string): boolean;
}

/** controller → 泛化 registry scope 的归一窄口（装配点注入，避免本文件反向依赖 scope 创建件）。 */
type AgentAbortScopeFromController = (controller: AbortController) => AbortScope;

/**
 * {@link createAgentAbortRegistry} 的入参：共享泛化 registry + agent 命名空间。
 *
 * @param deps.registry - 共享的进程内 {@link AbortRegistry}（agent 与其他取消域
 *   同一实例；键空间按 `key` 隔离，互不踩踏）。
 * @param deps.key - agent 命名空间键工厂（生产定值 `ABORT_KEY.agent`：裸 sessionId →
 *   `agent:<sessionId>`；键空间不变，红线 R6）。
 * @param deps.fromController - controller → scope 归一（生产定值
 *   `AbortScopeFactory.fromController`：与 run 根 scope 共用同一 WeakMap
 *   memoize 实例，不另建缓存 Map——`abort(sessionId)` 命中的 scope 就是
 *   run-agent-turn 里的根 scope，`reason` 如实记为 `"user-stop"`）。
 */
export interface CreateAgentAbortRegistryDeps {
    readonly registry: AbortRegistry;
    readonly key: (sessionId: string) => string;
    readonly fromController: AgentAbortScopeFromController;
}

/**
 * 在共享泛化 registry 上装配 agent 命名空间的 {@link AgentAbortRegistry}
 * （scope 薄包装）。
 *
 * 五方法以 sessionId 为键、经 `deps.fromController(controller)` 归一后转调
 * {@link AbortRegistry}（Map 簿记单源在 registry 类）。register/tryRegister/
 * unregister 走的归一实例与 run 根 scope 共用同一 WeakMap memoize 实例
 * （spec §二：**不另建缓存 Map**）——因此 `abort(sessionId)` 命中的 scope 就是
 * run-agent-turn 里的根 scope，`reason` 会如实记为 `"user-stop"`（T-S24）。
 */
// nm-style: keep-public — 唯一生产消费在 core api 装配面（run-agent-turn 构造器），检测器生产口径不含 packages/core/src/api 层（旧 find-fake-exports 口径）故计 0；core 测试锁 register/tryRegister/unregister 语义，不可删。
// nm-style: keep-bare — 裸函数装配落点（core 工厂统一构建的 agent abort registry 出厂，唯一消费 run-agent-turn 构造器直调）。
export function createAgentAbortRegistry(deps: CreateAgentAbortRegistryDeps): AgentAbortRegistry {
    const { registry, key, fromController } = deps;
    return {
        register(sessionId, controller) {
            registry.register(key(sessionId), fromController(controller));
        },
        tryRegister(sessionId, controller) {
            // 判重与写入同同步段完成：已占用则一个字节都不动（不覆盖既有 scope）。
            return registry.tryRegister(key(sessionId), fromController(controller));
        },
        abort(sessionId) {
            // 不删——删除由 finally 的 unregister 完成，避免 abort 与反注册的时序竞态。
            // scope.abort 内部会 controller.abort()，并把 reason 记为 user-stop。
            registry.abort(key(sessionId));
        },
        unregister(sessionId, controller) {
            // 所有权比对：只有同一 controller 对应的 memoize 实例才删，防误删新 run。
            registry.unregister(key(sessionId), fromController(controller));
        },
        has(sessionId) {
            return registry.has(key(sessionId));
        },
    };
}
