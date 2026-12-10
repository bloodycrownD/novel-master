/**
 * Agent stream registry 端口（service-rules §4.1 streamRegistry 行）：按
 * sessionId 索引 in-flight run 的流式累积文本，供子会话页首次进入时查询已
 * 生成的 partial（eventBus 无 replay）。
 *
 * 类型真源从 manager 层派生别名（`ReturnType<typeof createAgentStreamRegistry>`，
 * agent-stream-registry.manager.ts:180）上移本端口：新端口类型名
 * `AgentStreamRegistryPort`——**不得沿用 `AgentStreamRegistry`**（它是 manager
 * 派生类型名，同名导出会触 G-E denylist；旧名随 runtime 字段删除自然消亡）。
 * 实现本体仍在 manager 层 `createAgentStreamRegistry`（结构满足本端口，
 * `AgentServiceFactory.createStreamRegistry` 返回标注改指本端口）。
 *
 * @module api/service/agent/port/agent-stream-registry
 */

/** 单个 sessionId 对应的流式 partial 快照。 */
export interface AgentStreamPartial {
    /** 文本 delta 累积。 */
    readonly text: string;
    /** 思考链 delta 累积。 */
    readonly thinking: string;
}

/**
 * {@link AgentStreamRegistryPort.register} 签发的所有权句柄。
 *
 * 由 `register` 返回，反注册时回传，用于并发 run 之间的所有权比对（同
 * AgentAbortRegistry.unregister 的 controller 引用比对）。同一 run 内的
 * `reset` 不换句柄，所以 finally 的比对仍能识别 run 所有权。
 */
export type AgentStreamRegistryHandle = string;

/**
 * Agent run stream registry 端口：注册 / 追加 / 查询 / 反注册当前 in-flight
 * run 的流式累积文本。所有方法对未注册的 sessionId 静默 no-op。
 */
export interface AgentStreamRegistryPort {
    /**
   * 注册某个 sessionId，初始化空 partial 并签发新的所有权句柄。
   *
   * 仅在 run 边界调用（run-agent-turn 入口 / runChildAgent 入口）。
   * 同一 sessionId 再次 register 会覆盖旧记录（旧 run 应已走完 finally），
   * 返回新的句柄——旧句柄随即失效。
   */
    register(sessionId: string): AgentStreamRegistryHandle;

    /**
   * 重置某个 sessionId 的累积文本（清空 text / thinking），但保留当前句柄。
   *
   * 用于单个 run 内每 step 的 assistant commit 之后，让下一步从空累积开始，
   * 避免用户在 step N≥2 重进子会话时拿到 step1+…+stepN 的拼接（前几步已
   * 落库文本被当成大 delta 重复推）。
   *
   * 与 {@link AgentStreamRegistryPort.register} 的区别：register 换句柄
   * （run 边界），reset 不换（step 边界），这样 finally 的
   * {@link AgentStreamRegistryPort.unregister} 句柄比对仍能正确识别 run
   * 所有权。未注册的 sessionId 静默 no-op。
   */
    reset(sessionId: string): void;

    /**
   * 追加 delta：传 text / thinking 的增量，已存在的值会拼接保留。
   * 传空字符串等价于不修改对应字段。
   * 未注册的 sessionId 静默 no-op。
   */
    append(sessionId: string, delta: Partial<AgentStreamPartial>): void;

    /**
   * 查询某个 sessionId 的当前流式累积文本（只读快照）。
   * 未注册返回 undefined。
   */
    get(sessionId: string): AgentStreamPartial | undefined;

    /** 该 sessionId 当前是否注册了 in-flight partial。 */
    has(sessionId: string): boolean;

    /**
   * 反注册：移除某个 sessionId 的 partial（run 结束时调用）。
   *
   * 带所有权比对——传入 handle 与当前 map 里记录的 handle 一致才删。
   * 这样同一 sessionId 并发 run A/B 时，A 的 finally 晚于 B 的 register
   * 也不会误删 B 刚建立的 partial（与 AgentAbortRegistry 的 controller
   * 引用比对对称）。handle 省略时不比对直接删，兼容不关心所有权的调用方。
   */
    unregister(sessionId: string, handle?: AgentStreamRegistryHandle): void;
}
