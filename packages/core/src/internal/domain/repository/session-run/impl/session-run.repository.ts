/**
 * 在途运行登记仓储（进程内）。
 *
 * 「一个会话此刻有没有在跑」的唯一真相：按会话 id 记在途请求句柄。它不是事务状态，
 * 也不落库——进程重启后必然为空，所以本行是常驻行，事务范围容器里取到的也是同一份。
 *
 * @module domain/repo/session-run/session-run.repository
 */

import type { InFlightRequest } from "@/api/common/cancel/in-flight-request.js";
import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";

export class SessionRunRepository {
    private readonly runsById = new Map<string, InFlightRequest<AgentRunResult>>();

    /** 该会话登记着的在途运行，没有就交回 null：「在不在途」由调用方自己判，要等结果的从这里拿 `result`。 */
    queryRunById(sessionId: string): InFlightRequest<AgentRunResult> | null {
        return this.runsById.get(sessionId) ?? null;
    }

    /** 这批会话此刻是否在途，逐个回答（与入参同序）。 */
    queryStatusByIds(sessionIds: readonly string[]): boolean[] {
        return sessionIds.map((sessionId) => this.runsById.has(sessionId));
    }

    /** 登记一个在途运行；受理门禁由调用方先过。 */
    insertRun(sessionId: string, request: InFlightRequest<AgentRunResult>): void {
        this.runsById.set(sessionId, request);
    }

    /** 摘掉该会话的登记；没有登记时什么都不做。 */
    deleteRunById(sessionId: string): void {
        this.runsById.delete(sessionId);
    }
}
