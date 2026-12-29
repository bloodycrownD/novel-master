/**
 * 子会话创建：`task` 工具派生子代理时建子 session 行，并发 `EVENT_SUBAGENT_CHILD_SESSION_CREATED`
 * 让界面能刷新子会话列表。会话运行时与事件总线都从登记表取，不收构造参数。
 *
 * @module domain/manager/tool/subagent/subagent-session
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import { EVENT_SUBAGENT_CHILD_SESSION_CREATED } from "@/api/model/events/event-types.js";

export class SubagentSession extends BaseManager {
    protected readonly row = "subagentSession";

    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get sessions(): CoreSet["sessionRuntimeService"] { return this.container.get("sessionRuntimeService"); }
    // nm-style: keep-public — 依赖写成私有取值属性（nm-tmp-rule 3.11）；单点使用也照写，负责人拍板保留。
    private get eventBus(): CoreSet["eventBus"] { return this.container.get("eventBus"); }

    // nm-style: keep-public — 子会话创建是登记表托管的独立行（subagentSession，2026-12-28 负责人拍板：工具与配套服务都托管、服务层不现场造闭包）；内联回 task 工具会把建行 + 发事件的事务边界搬进工具。
    /** 建子会话行并发出子会话创建事件；返回新 sessionId，已知失败沿 Result 回传。 */
    async createChildSession(parentSessionId: string, projectId: string, title: string): Promise<Result<string, AppError>> {
        const child = await this.sessions.createSubSession(parentSessionId, projectId, title);
        if (!child.ok) {
            return Result.err(child.error);
        }
        this.eventBus.publish(EVENT_SUBAGENT_CHILD_SESSION_CREATED, { parentSessionId, projectId, childSessionId: child.value.id, title });
        return Result.ok(child.value.id);
    }
}
