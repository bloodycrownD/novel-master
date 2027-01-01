/**
 * Agent turn 服务端口（layer-exports-plan §4-10 H1；§8.2 C 组改造后形态；
 * service-rules §4.2 AgentTurnDeps 重塑后形态）：实现为 run-agent-turn.service
 * 的 `AgentTurnServiceImpl` 类，登记表 agentTurn 行体直接 `new`（装配工厂随
 * 「不许工厂函数造对象」红线退役），`run` 不再收运行时——依赖在类内经取值
 * 属性取（对象装配拍板②）。
 *
 * 存储与登记表随裁决②收回核心：savedModelRepo / providerRepo / sessionKkv /
 * websiteConfig / agentAbortRegistry / agentManager / workplace 七项从应用装配
 * 参数撤除，实现类内部经取值属性自取仓储、行与管理器；应用只装平台端口条目
 * （连接、mcp seams、事件总线）。R14 扩员：run 生命周期
 * 与 run 态持久化（受理门禁/状态机/写通/水合）经本服务成员出（编排住
 * internal/domain/manager/session-run-state/ 的 run 单元管理器），两端留投影/
 * 缓冲/通知/保活。
 *
 * @module api/service/agent/port/agent-turn
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { Result } from "@/api/common/errors/result.js";
import type {SimpleEventBus} from "@/api/common/events/simple-event-bus.js";;
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { SessionRunState, SessionRunStateSettleInput } from "@/api/model/session-run-state/session-run-state.js";
import type { WebsiteQueryParams } from "@/api/model/website/website-site.js";
import type { WebsiteSiteDto } from "@/api/model/website/website-site.dto.js";
import type { McpEnabledTool } from "@/api/model/mcp/mcp-tool-definition.js";
import type { CompactionConditionEvaluator } from "@/internal/domain/manager/compaction-conditions/compaction-condition-evaluator.manager.js";
import type { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import type { SessionRunHydration } from "@/internal/domain/manager/session-run-state/session-run-unit.manager.js";
import type { StreamFinalRateSnapshot } from "@/api/model/chat/stream-final-rate.js";


/**
 * run 时段会话读口（签名照抄 chat 域 SessionRuntimeService，只收 agent 链用到的三成员）：
 * 为的是不跨域直引 chat 域 port（架构守卫规则①），先例同 manager 层曾经的窄切片写法。
 */
type AgentTurnSessions = {
    queryById(id: string): Promise<Result<Session | null, AppError>>;
    createSubSession(parentSessionId: string, projectId: string, title?: string | null): Promise<Result<Session, AppError>>;
};

/**
 * 偏好读口（签名照抄 persistent-preferences 域 PersistentPreferences，只收 agent 链用到的两成员）：
 * 为的是不跨域直引别域 port（架构守卫规则①），先例同 manager 层曾经的窄切片写法。
 */
type AgentTurnPreferences = {
    getSubagentStreamEnabled(): Promise<Result<boolean, AppError>>;
    getThinkingContextEnabled(): Promise<Result<boolean, AppError>>;
};

/**
 * 网站站点读口（签名照抄 website 域服务接口，只收 website 工具装配与点查消费的
 * 两成员）：为的是不跨域直引别域 port（架构守卫规则①）。
 */
export type AgentTurnWebsiteConfig = {
    /** 读取站点 DTO 列表（含密钥 / OAuth 判定与 runnable）。 */
    queryByParams(params: WebsiteQueryParams): Promise<Result<readonly WebsiteSiteDto[], AppError>>;
    /** 按编号点查站点 DTO；不存在返回 null。 */
    queryById(id: string): Promise<Result<WebsiteSiteDto | null, AppError>>;
};

/**
 * 检查点写口（签名照抄 message-checkpoint 域 MessageCheckpointService，只收 agent 链用到的两成员）：
 * 为的是不跨域直引别域 port（架构守卫规则①）。
 */
type AgentTurnCheckpointOps = {
    capture(sessionId: string, projectId: string, messageId: string): Promise<Result<void, AppError>>;
};

/**
 * Agent turn 服务的依赖切片（原 `AgentTurnRuntimePort` 的工厂化收口形态；
 * service-rules §4.2 重塑后）：对象装配后本类型不再是实现类的构造参数——
 * 登记表 agentTurn 行体直接 `new AgentTurnServiceImpl()`（原
 * `AgentServiceFactory.createTurnService` 随工厂目录退役），依赖在类内经取值
 * 属性自取（拍板②）；类型保留给测试夹具与手机端装配按形状引用，成员一律
 * 端口、核心包接口或 manager 层导出类型（实现类引用清零，裁决 4）。
 *
 * 存储与登记表不进装配参数（裁决②）：savedModelRepo / providerRepo /
 * sessionKkv / agentAbortRegistry / agentManager / workplace 由实现类按
 * `conn` 现取组装（仓储、共享 abort registry + `ABORT_KEY.agent` 命名空间、
 * workplace 管理器）；websiteConfig 经 `get("websiteService")` 行间取（见下方成员注释）。
 */
export interface AgentTurnDeps {    /**
     * 网站站点读口（website 工具的站点列表与点查）：实现类经
     * `CoreContainer.get("websiteService")` 行间取。
     * 可选照 preferences 先例——不强制旧测试 mock 补字段。
     */
    readonly websiteConfig?: AgentTurnWebsiteConfig;
    /**
     * 会话服务（run 时段读口：SessionService 端口面 ∪ agent 链建子会话的
     * `createSubSession`）。
     */
    readonly sessions: AgentTurnSessions;
    readonly messageCheckpointManager: AgentTurnCheckpointOps;
    readonly eventBus: SimpleEventBus;
    /**
     * 压缩条件评估器（对话轨压缩编排用）：评估器构造收在
     * CompactionConditionsService 内部（裁决 F），装配点经其读口喂入。
     */
    readonly compactionConditionEvaluator: CompactionConditionEvaluator;

    /** 单树 VFS（统一路径模型唯一服务）：会话/项目/meta 全部走同一棵树。 */
    vfs(): VfsManager;

    /**
     * 偏好窄切片。三端 runtime 对象均已携带完整偏好字段，结构化兼容无需 app 端改动；
     * 声明为可选是为了不强制旧测试 mock 补字段——thinkingContext 未注入
     * 时等同默认关，subagentStream 未注入时等同默认开。
     */
    readonly preferences?: AgentTurnPreferences;
    /**
     * MCP 管理器切片：装配期经 `listEnabledTools()` 读落库的启用工具（不联网，条目
     * 里的服务器是读取 DTO），在名单筛选后把 `mcp` 占位替换成实际注册的 `mcp__` 复合名
     * 工具；工具 run 经 `registerMcpTools` 里绑定的调用通道执行。可选照 preferences
     * 先例——不强制旧测试 mock 补字段；未注入 = 无 MCP 能力，筛选后只注销占位（回滚
     * 口径：移除装配即回到「无 MCP」状态，core 其余功能零影响）。
     */
    readonly mcp?: { listEnabledTools(): Promise<Result<readonly McpEnabledTool[], AppError>> };
}

/**
 * Agent turn 服务（App 发送编排入口；实现为 run-agent-turn.service 的
 * {@link AgentTurnServiceImpl} 类）。
 *
 * R14 扩员：run 生命周期与 run 态持久化——`isSessionRunActive`/`cancelRun` 吃掉
 * desktop agent.ts 对 agentAbortRegistry 的直打；受理门禁/状态机/写通/水合/
 * 收尾编排住 run 单元管理器（核心收受理/状态机/写通/水合，两端留投影/缓冲/
 * 通知/保活），本服务逐方法转调。
 */
export interface AgentTurnService {
    /**
     * Append 一条 user 消息（可选）并跑 agent loop（经 eventBus 流式）。
     * 结果在检查点或运行器停下时落定：跑完 Completed、按停 Cancelled("user-stop")、已知失败 Failed；
     * 事件副作用顺序（含前奏期 FAILED('') 补发）
     * 与实现本体逐位一致。
     */
    run(sessionId: string, input: UserInput): InFlightRequest<AgentRunResult>;

    /** 该 sessionId 当前是否注册了 in-flight run controller（`ABORT_KEY.agent(sessionId)` 键空间，R14）。 */
    isSessionRunActive(sessionId: string): boolean;

    /** 中断指定 sessionId 的当前 run（控制器按 `"user-stop"` 中断；未注册静默 no-op，R14）。 */
    cancelRun(sessionId: string): Promise<Result<void, AppError>>;

    /** 受理门禁（R14 双判据）：状态机 starting|running 在途或 registry 已注册即拒绝。 */
    canAcceptRun(sessionId: string): boolean;

    /** 受理：状态机登记 starting（starting 行在 run() 读到会话行后落库，runId 空串占位，R14）。 */
    acceptRun(sessionId: string): void;

    /** 状态机登记是否 starting|running（端上单元活跃判据的核心对应）。 */
    isRunStateActive(sessionId: string): boolean;

    /** RUN_STARTED 到达：状态机迁 running、按需挂写通 coalescer。 */
    markRunStarted(sessionId: string): void;

    /** 按需挂写通 coalescer（幂等）。 */
    beginRunWriteThrough(sessionId: string): void;

    /** 一次性覆盖写 `session_run_state` 行（fire-and-forget，失败吞错留日志）。 */
    recordRunState(state: SessionRunState): void;

    /** 把当前行快照 append 进该会话的写通 coalescer（250ms 合并；无 coalescer no-op）。 */
    writeThroughRunState(state: SessionRunState): void;

    /** step 边界立即刷写通（落盘行反映 step 边界状态）。 */
    flushRunState(sessionId: string): void;

    /** 收尾写 settled 行：丢弃在途 pending（不 flush）+ settle 落库 + 状态机登记 settled。 */
    settleRunState(input: SessionRunStateSettleInput): void;

    /** 遗忘会话：在途写通 coalescer 尽力 flush + dispose、状态机出表（会话删除链路）。 */
    forgetRunState(sessionId: string): void;

    /** 重启水合：扫 starting/running 行（中断现场）与 settled 行（「上次生成」+ KKV 冻结末值速率）。 */
    hydrateRunStates(): Promise<Result<SessionRunHydration, AppError>>;

    /**
     * 冻结末值速率落库 / 清残留（stream-metrics-tokens，R14 收口端上收尾段的
     * session KKV 直写）：payload 非空 = serialize 后写 KKV（runId 为本次 run
     * 身份加固字段，空串省略）；payload 空 = 删掉上一轮残留（本轮无速率时必须
     * 清，防水合把旧速率拼到本轮）。展示派生值——写失败只丢速率段（吞错留日志）。
     */
    writeSessionFinalRate(sessionId: string, payload: StreamFinalRateSnapshot | null): void;
}
import type {UserInput} from "@/api/model/agent/user-input.js";
import type { Session } from "@/api/model/session/session.js";
