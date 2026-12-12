/**
 * Agent in-flight 流式 partial registry。
 *
 * 按 sessionId 索引当前正在进行的 run 的流式累积文本（text + thinking）。
 * 与 AgentAbortRegistry 并行——abort registry 管 controller，这里管
 * "到目前为止已经吐出的流式文本"。
 *
 * 存在意义：子会话流式输出期间，用户可能晚于 run 启动才进入子会话页面。
 * eventBus 是 fire-and-forget，mount 前的 delta 事件无法重放。有了这个
 * registry，UI 进入时可以直接查询已累积的全部 partial，不依赖订阅时机。
 *
 * 生命周期：run 开始时 `register`（签发新句柄、建立首步基线），每次 stream
 * delta 时 `append`，单 step 的 assistant commit 后 `reset`（清空累积但保留
 * 句柄，让下一步从空开始），run 结束时 `unregister`（带句柄所有权比对，移除
 * 条目）。与 abortRegistry 的 register/unregister 时机对齐。
 *
 * 原 api/service/agent/port.ts 的 `AgentStreamRegistry` 端口接口随裁定二降级
 * 删除；对外类型是 {@link AgentStreamRegistryImpl} 的别名。对象装配方案拍板
 * （di 方案行表）：原 `createAgentStreamRegistry` 工厂函数补成类
 * `AgentStreamRegistryImpl`（登记表 `agentStreamRegistry` 行体 `new` 本类；
 * 不能叫 AgentStreamRegistry，撞存储名单守卫）。
 *
 * @module domain/manager/agent/agent-stream-registry
 */

/** 单个 sessionId 对应的流式 partial 快照。 */
interface AgentStreamPartial {
    /** 文本 delta 累积。 */
    readonly text: string;
    /** 思考链 delta 累积。 */
    readonly thinking: string;
}

/**
 * {@link AgentStreamRegistryImpl.register} 签发的所有权句柄。
 *
 * 由 `register` 返回，反注册时回传，用于并发 run之间的所有权比对（同
 * AgentAbortRegistry.unregister 的 controller引用比对）。同一 run 内的
 * `reset` 不换句柄，所以 finally 的比对仍能识别 run 所有权。
 */
export type AgentStreamRegistryHandle = string;

/**
 * Agent run stream registry 的结构（文件内私有；导出面是 {@link AgentStreamRegistryImpl}）。
 *
 * 注册 / 追加 / 查询 / 反注册当前 in-flight run 的流式累积文本。
 * 所有方法对未注册的 sessionId 静默 no-op。
 */
interface AgentStreamRegistryShape {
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
   * 与 {@link register} 的区别：register 换句柄（run 边界），reset 不换
   * （step 边界），这样 finally 的 {@link unregister} 句柄比对仍能正确
   * 识别 run 所有权。未注册的 sessionId 静默 no-op。
   */
    reset(sessionId: string): void;

    /**
   * 追加 delta：传 text / thinking 的增量，已存在的值会拼接保留。
   * 传空字符串等价于不修改对应字段。
   * 未注册的 sessionId 静默 no-op。
   */
    append(sessionId: string, delta: Partial<AgentStreamPartial>): void;

    /**
   * 查询某个 sessionId 的当前流式累积文本。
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
   * 也不会误删 B 刚建立的 partial（与 {@link AgentAbortRegistry.unregister}
   * 的 controller 引用比对对称）。handle 省略时不比对直接删，兼容不关心
   * 所有权的调用方。
   */
    unregister(sessionId: string, handle?: AgentStreamRegistryHandle): void;
}

/** `register` 条目的内存形态：text / thinking 各自分段累积，物化时 join 一次。 */
interface Entry {
    /** text delta 分段（按到达序 push；物化 = join 一次）。 */
    textParts: string[];
    /** thinking delta 分段（同上）。 */
    thinkingParts: string[];
    handle: AgentStreamRegistryHandle;
}

/**
 * 进程内的 AgentStreamRegistry（Map 薄封装；原 createAgentStreamRegistry 工厂
 * 函数补成类，方法体逐字搬入）。
 *
 * - `register` 重置 partial 并签发新句柄（run 边界，新 run / 新会话从空开始）；
 * - `reset` 仅清空累积文本、保留句柄（step 边界，下一步从空开始）；
 * - `append` 追加 delta（parts 数组 push，不做字符串重建——per-delta 的
 *   `text + delta` 会随流长增长产生超线性累积与 GC 垃圾）；
 * - `get` 返回只读快照（读频低，物化点收敛到这里：join 一次）；
 * - `unregister` 带句柄所有权比对，防误删新 run 的 partial。
 */
export class AgentStreamRegistryImpl implements AgentStreamRegistryShape {
    private readonly map = new Map<string, Entry>();
    // 单调递增的句柄序号；每次 register 自增并写入 Entry，作为所有权 token。
    private nextSeq = 1;

    register(sessionId: string): AgentStreamRegistryHandle {
        const handle = String(this.nextSeq++);
        this.map.set(sessionId, { textParts: [], thinkingParts: [], handle });
        return handle;
    }

    reset(sessionId: string): void {
        const current = this.map.get(sessionId);
        if (current == null) {
            return;
        }
        // 只清累积分段（复用数组实例，避免每 step 换新数组），handle 保留——
        // 同一 run 内的 step 边界不换所有权。
        current.textParts.length = 0;
        current.thinkingParts.length = 0;
    }

    append(sessionId: string, delta: Partial<AgentStreamPartial>): void {
        const current = this.map.get(sessionId);
        if (current == null) {
            return;
        }
        // 空字符串等价于不修改对应字段（port 契约），跳过 push 防数组虚长。
        if (delta.text != null && delta.text.length > 0) {
            current.textParts.push(delta.text);
        }
        if (delta.thinking != null && delta.thinking.length > 0) {
            current.thinkingParts.push(delta.thinking);
        }
    }

    // 只读快照口：当前为内部/测试用途（无生产调用方），保留以维持
    // register/append/reset/get/has/unregister 的对称读口（core-transport Q3）。
    get(sessionId: string): AgentStreamPartial | undefined {
        const current = this.map.get(sessionId);
        if (current == null) {
            return undefined;
        }
        return {
            text: current.textParts.join(""),
            thinking: current.thinkingParts.join(""),
        };
    }

    has(sessionId: string): boolean {
        return this.map.has(sessionId);
    }

    unregister(sessionId: string, handle?: AgentStreamRegistryHandle): void {
        const current = this.map.get(sessionId);
        if (current == null) {
            return;
        }
        // 所有权比对：handle 一致才删。handle 省略时（兼容路径）直接删。
        if (handle != null && current.handle !== handle) {
            return;
        }
        this.map.delete(sessionId);
    }
}

/** Agent run stream registry 对外类型（{@link AgentStreamRegistryImpl} 的别名；方法对未注册的 sessionId 静默 no-op）。 */
export type AgentStreamRegistry = AgentStreamRegistryImpl;
