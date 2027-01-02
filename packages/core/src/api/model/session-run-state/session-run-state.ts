/**
 * Session Run State 数据模型：会话当前运行的状态快照（挂在 `chat_session.run_state` 列）。
 *
 * 半截正文与思考不再在这里重复存——消息表的流式 assistant 行由
 * `AgentStreamRowCoalescer` 负责；这里只留「该会话当前/上一次 run」的
 * 生命周期与指标，供重启水合与「上次生成」读取。
 *
 * @module domain/model/session-run-state/session-run-state
 */

/**
 * run 状态持久层枚举。
 *
 * interrupted/finished/failed 在持久层统一存为 `settled`——持久层只关心
 * 「该会话是否还有活着的 run」，终态子类型由 runtime 内存状态机负责。
 */
export type SessionRunStatus = "starting" | "running" | "settled";

/**
 * 输出 token 计数来源（中立命名，展示层与持久层 alias 同一份声明）：
 * - `usage`：协议事件 / step done 补发事件的真值（run 级累计）已到达，
 *   当前读值以真值**基线 + 后续增量**构成；
 * - `heuristic`：尚无 usage 真值，读值完全由字符折算 / 尾窗估算给出。
 */
export type StreamTokenSource = "usage" | "heuristic";

/** 会话行 `run_state` 列的 JSON 形状。 */
export interface SessionRunState {
    readonly status: SessionRunStatus;
    readonly runId: string;
    readonly startedAtMs: number;
    readonly textChars: number;
    readonly thinkingChars: number;
    /** run 级累计输出 token（usage=基线来自事件真值，读值=基线+增量；heuristic=基线为 0 的纯估算）。 */
    readonly completionTokens: number;
    readonly tokenSource: StreamTokenSource;
    readonly updatedAtMs: number;
    /** run 收尾冻结的末值速率快照（JSON 字符串，`StreamFinalRate` 编解码）；未收尾/已清为 null 或省略。 */
    readonly finalRate?: string | null;
}
