/**
 * 会话模型。
 *
 * @module api/model/session/session
 */

import { Random } from "@/api/common/util/random.js";
import type { SessionRunState } from "@/api/model/session-run-state/session-run-state.js";

/** 库里的一行。 */
interface SessionRow {
    readonly id: string;
    readonly projectId: string;
    readonly title: string | null;
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    readonly deletedAtMs: number | null;
    readonly agentId: string | null;
    readonly modelId: string | null;
    readonly runState: SessionRunState | null;
}

/** 项目内的一个会话。 */
export class Session {
    readonly id: string;
    readonly projectId: string;
    readonly title: string | null;
    /**
     * 父会话 id；主会话为 null，子 agent 会话指向派生它的主会话。
     *
     * 见 SPEC agent-subagent：子会话只用于落消息历史，VFS 不独立建 scope。
     */
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    /** 软删除标记；null = 在用（与 chat_project.deleted_at_ms 同义）。 */
    readonly deletedAtMs: number | null;
    /** 会话绑定的智能体编号；null 只会出现在没跑过迁移的旧库上。 */
    readonly agentId: string | null;
    /** 会话记录的兜底模型编号：智能体定义上 pin 的模型优先，这里只在定义没有 pin 时兜底；null 表示没有兜底模型。 */
    readonly modelId: string | null;
    /** 当前/上一次 run 的状态快照（JSON 列 `run_state`）；从未跑过或已清空为 null。 */
    readonly runState: SessionRunState | null;

    /** 新建一行：id 现生成，两个时间都取当前；agentId / modelId 不给就是没有绑定 / 没有兜底模型。 */
    constructor(projectId: string, title: string | null, parentSessionId: string | null, agentId?: string | null, modelId?: string | null);
    /** 已有的一行。 */
    constructor(row: SessionRow);
    constructor(projectIdOrRow: string | SessionRow, title?: string | null, parentSessionId?: string | null, agentId?: string | null, modelId?: string | null) {
        if (typeof projectIdOrRow !== "string") {
            this.id = projectIdOrRow.id;
            this.projectId = projectIdOrRow.projectId;
            this.title = projectIdOrRow.title;
            this.parentSessionId = projectIdOrRow.parentSessionId;
            this.createdAtMs = projectIdOrRow.createdAtMs;
            this.updatedAtMs = projectIdOrRow.updatedAtMs;
            this.deletedAtMs = projectIdOrRow.deletedAtMs;
            this.agentId = projectIdOrRow.agentId;
            this.modelId = projectIdOrRow.modelId;
            this.runState = projectIdOrRow.runState;
            return;
        }
        this.id = Random.uuid();
        this.projectId = projectIdOrRow;
        this.title = title ?? null;
        this.parentSessionId = parentSessionId ?? null;
        this.createdAtMs = Date.now();
        this.updatedAtMs = this.createdAtMs;
        this.deletedAtMs = null;
        this.agentId = agentId ?? null;
        this.modelId = modelId ?? null;
        this.runState = null;
    }
}
