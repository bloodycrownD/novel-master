/**
 * Agent 域服务端口集合。
 *
 * 合并自原 service/agent/port/ 下 4 个 port 文件（agent.port / agent-registry.port /
 * agent-abort-registry.port / agent-stream-registry.port），声明逐条拼接、签名不变。
 *
 * @module api/service/agent/port
 */

import type { AgentDefinition, AgentDefinitionPatch } from "@/internal/domain/model/agent/agent-definition.js";
import type { AgentRunResult } from "@/internal/domain/model/agent/agent-run-result.js";
import type { AbortScope } from "@/internal/domain/component/abort/abort-scope.js";
import type { LlmStreamEvent } from "@/internal/domain/model/llm/llm-protocol-types.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { AgentDefinitionEntry } from "@/internal/domain/repo/agent/port/agent-definition.port.js";
import type { AppError } from "@/internal/errors/app-error.js";
import type { Result } from "@/internal/errors/either.js";

/**
 * Agent runner port.
 *
 * @module service/agent/agent.port
 */

export interface AgentRunOptions {
    readonly definition: AgentDefinition;
    readonly sessionId: string;
    readonly projectId: string;
    /** Resolved saved model UUID (host reads state/flags; Core does not). */
    readonly savedModelId: string;
    /** Workspace current model id. */
    readonly workspaceModelId: string;
    readonly maxSteps?: number;
    readonly stream?: boolean;
    readonly onStream?: (event: LlmStreamEvent) => void;
    /** When false, assistant/tool turns are kept in an ephemeral overlay only
   * ({@link EphemeralOverlayAgentSession}); default true. */
    readonly persistMessages?: boolean;
    /** When false, skip `agent.run.*` / stream bus events; default true. */
    readonly publishRunLifecycle?: boolean;
    /**
   * 取消作用域：调用方 UI / runtime 的中断经它级联进本 run。
   *
   * 缺省（CLI / 测试直接调用）视为不可取消；`run-agent-turn` 总会传入根 scope。
   */
    readonly scope?: AbortScope;
}

/** Drives multi-step model round-trips with tool execution. */
export interface AgentRunner {
    /**
   * 已知失败沿返回值（五期门⑦）：`Result.err(AppError)` 携带失败（FAILED 事件、
   * 失败消息落库等收尾已在 runner 内完成）；取消不是失败——`Outcome.cancelled`
   * 路由进 `handleAbort` 后以 `stopReason:"cancelled"` 正常返回 Ok。非 AppError
   * 的未知异常仍抛，由入口壳（run-agent-turn）catch 收口。
   */
    run(options: AgentRunOptions): Promise<Result<AgentRunResult, AppError>>;
}

/**
 * Agent registry 能力契约（文件形态：全局 ∪ 项目层，项目层按展示名覆盖全局）.
 *
 * 实现由 `service/agent` 提供。
 *
 * @module domain/manager/agent/agent-registry.port
 */

export interface AgentRegistryService {
    /**
   * 合并两层后的身份列表（仅 valid 文件；`general` 固定首位）。
   *
   * `projectId` 是覆盖生效域（会话上下文）：给定 = 全局 ∪ 该项目层（项目层
   * 覆盖全局），缺省 = 仅全局层（管理页等无项目上下文的清单视图）。
   * 空值回落链（AgentRunShared）消费本口：invalid 的 general 不进入候选
   * （回落退到下一个真实 agent），缺失的 general 同理（启动重种兜回）。
   */
    listAgentIds(projectId?: string): Promise<readonly string[]>;
    /**
   * 两层合并清单（`/meta/agents/*.yaml` ∪ `/projects/{pid}/meta/agents/*.yaml`，
   * projectId 语义同 {@link listAgentIds}）。
   *
   * 覆盖规则与技能域同构（§3.4）：项目层条目按展示名覆盖同名全局条目，被
   * 覆盖的全局条目不进清单。坏文件降级 invalid 条目原样保留（管理页
   * 显示损坏标记并允许删除），单文件损坏不影响其余条目。
   * `task` 工具候选与 `callableAgents` 预算只取 `kind === "valid"` 的条目。
   */
    list(projectId?: string): Promise<readonly AgentDefinitionEntry[]>;
    /**
   * 按身份（文件名）解析定义：项目层优先，未命中或 invalid 回落全局层；
   * `projectId` 缺省（undefined）时只解析全局层。
   * id 不存在收 `Result.err(AGENT_NOT_FOUND)`。
   */
    get(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>>;
    /** 全局层 YAML wire（解析不校验 schema，供管理页健康检查）；缺失 → null。 */
    getRawWire(agentId: string): Promise<unknown | null>;
    /**
   * 全局层写入（管理页 / registry 通道；项目层文件只能经文件工具直写）。
   * schema / 校验 / 同层展示名撞名等域校验失败收 `Result.err`。
   */
    upsert(agentId: string, def: AgentDefinition, options?: ValidateAgentDefinitionOptions): Promise<Result<void, AppError>>;
    /**
   * 全局层 patch 更新：读当前定义 → 合并 → 走 upsert 校验落盘。
   *
   * 与 {@link upsert} 的区别是「部分更新」：patch 未提供的键保留现值、`null`
   * 清除字段；返回合并后的定义（`name` 的 trim 由 upsert 内部完成）。
   * 固定作用于全局层（项目层编辑走文件工具）。
   */
    update(agentId: string, patch: AgentDefinitionPatch, options?: ValidateAgentDefinitionOptions): Promise<Result<AgentDefinition, AppError>>;
    /**
   * 删除指定 agent 定义文件；`projectId` 给定删项目层文件，缺省删全局层。
   *
   * 不可删门精确口径（§3.4 拍板）：只拒绝删除**解析成功（valid）的
   * general** 文件（防 registry / 管理页通道误删导致空值回落语义漂移）；
   * 损坏（invalid）的 general 可删（管理页修复路径），由启动重种兜回；
   * `fs rm` 直删不经过本门，缺失重种兜底。id 不存在收 `AGENT_NOT_FOUND`。
   *
   * @remarks 工厂注入 {@link import("@/internal/domain/repo/persistent-state/port/persistent-state.port.js").PersistentState} 且删除 id 为当前 Agent 时，会清空 `currentAgentId`。
   */
    delete(agentId: string, projectId?: string): Promise<Result<void, AppError>>;
}

/**
 * Agent abort registry port.
 *
 * 按 sessionId 索引每个 in-flight run 的 `AbortController`，给外部
 * （mobile / desktop 停止按钮、IPC 等）一个统一的「按 sessionId 中断」入口。
 *
 * 与 caller signal / parentSignal 级联是两条不重叠的路：
 * - registry 只负责「按 sessionId 找 controller 并 .abort()」；
 * - parentSignal 级联（`addEventListener("abort", ...)`）继续负责
 *   父 → 子 controller 的同步中断。
 *
 * @module service/agent/agent-abort-registry.port
 */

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

/**
 * Agent in-flight 流式 partial registry port.
 *
 * 按 sessionId 索引当前正在进行的 run 的流式累积文本（text + thinking）。
 * 与 {@link AgentAbortRegistry} 并行——abort registry 管 controller，这里管
 * "到目前为止已经吐出的流式文本"。
 *
 * 存在意义：子会话流式输出期间，用户可能晚于 run 启动才进入子会话页面。
 * eventBus 是 fire-and-forget，mount 前的 delta 事件无法重放。有了这个
 * registry，UI 进入时可以直接查询已累积的全部 partial，不依赖订阅时机。
 *
 * 生命周期：run 开始时 {@link register}（签发新句柄、建立首步基线），
 * 每次 stream delta 时 {@link append}，单 step 的 assistant commit 后
 * {@link reset}（清空累积但保留句柄，让下一步从空开始），run 结束时
 * {@link unregister}（带句柄所有权比对，移除条目）。与 abortRegistry 的
 * register/unregister 时机对齐。
 *
 * @module service/agent/agent-stream-registry.port
 */

/** 单个 sessionId 对应的流式 partial 快照。 */
interface AgentStreamPartial {
    /** 文本 delta 累积。 */
    readonly text: string;
    /** 思考链 delta 累积。 */
    readonly thinking: string;
}

/**
 * {@link register} 签发的所有权句柄。
 *
 * 由 {@link AgentStreamRegistry.register} 返回，反注册时回传，用于并发 run
 * 之间的所有权比对（同 {@link AgentAbortRegistry.unregister} 的 controller
 * 引用比对）。同一 run 内的 {@link reset} 不换句柄，所以 finally 的比对
 * 仍能识别 run 所有权。
 */
export type AgentStreamRegistryHandle = string;

/**
 * Agent run stream registry.
 *
 * 注册 / 追加 / 查询 / 反注册当前 in-flight run 的流式累积文本。
 * 所有方法对未注册的 sessionId 静默 no-op。
 */
export interface AgentStreamRegistry {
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
