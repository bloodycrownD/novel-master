/**
 * 会话模型。
 *
 * @module api/model/session/session
 */

import { Random } from "@/api/common/util/random.js";
import type { SessionAgentConfig } from "@/api/model/chat/session-agent-config.js";

/** 库里的一行。 */
interface SessionRow {
    readonly id: string;
    readonly projectId: string;
    readonly title: string | null;
    readonly parentSessionId: string | null;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    readonly deletedAtMs: number | null;
    readonly agentConfig: SessionAgentConfig | null;
    readonly composerDraftJson?: string | null;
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
    /** 会话的智能体绑定；null 只会出现在没跑过迁移的旧库上。 */
    readonly agentConfig: SessionAgentConfig | null;
    /** `composer_draft_json` 列原始 JSON；未设置时为 null。 */
    readonly composerDraftJson?: string | null;

    /** 新建一行：id 现生成，两个时间都取当前；agentConfig 不给就是没有绑定。 */
    constructor(projectId: string, title: string | null, parentSessionId: string | null, agentConfig?: SessionAgentConfig | null);
    /** 已有的一行。 */
    constructor(row: SessionRow);
    constructor(projectIdOrRow: string | SessionRow, title?: string | null, parentSessionId?: string | null, agentConfig?: SessionAgentConfig | null) {
        if (typeof projectIdOrRow !== "string") {
            this.id = projectIdOrRow.id;
            this.projectId = projectIdOrRow.projectId;
            this.title = projectIdOrRow.title;
            this.parentSessionId = projectIdOrRow.parentSessionId;
            this.createdAtMs = projectIdOrRow.createdAtMs;
            this.updatedAtMs = projectIdOrRow.updatedAtMs;
            this.deletedAtMs = projectIdOrRow.deletedAtMs;
            this.agentConfig = projectIdOrRow.agentConfig;
            this.composerDraftJson = projectIdOrRow.composerDraftJson ?? null;
            return;
        }
        this.id = Random.uuid();
        this.projectId = projectIdOrRow;
        this.title = title ?? null;
        this.parentSessionId = parentSessionId ?? null;
        this.createdAtMs = Date.now();
        this.updatedAtMs = this.createdAtMs;
        this.deletedAtMs = null;
        this.agentConfig = agentConfig ?? null;
        this.composerDraftJson = null;
    }
}
