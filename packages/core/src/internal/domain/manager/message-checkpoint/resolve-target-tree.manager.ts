/**
 * Resolves the rollback target checkpoint tree for an anchor message.
 *
 * 目标树来自紧凑记录：锚点 → record_hash → payload 解码为 `Map<workplace 相对路径,
 * version>`，再按锚点会话前缀拼回树内绝对路径（恢复按路径进行，相对路径的基准由
 * 锚点所属会话在运行时推导）。
 *
 * @module domain/manager/message-checkpoint/resolve-target-tree
 */

import { SessionFiles } from "./list-session-files.manager.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { SqliteMessageCheckpointRepository } from "../../repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import type { MessageCheckpointRepository } from "../../repo/message-checkpoint/port/message-checkpoint.port.js";

/**
 * 回滚 target 树解析结果：`Map<树内绝对路径, version>`（reconcile / UI 友好形态）。
 */
type RollbackTargetTreeResolution = {
    readonly tree: Map<string, number>;
};

/** 回滚 target 树解析（原 RollbackTargetTree 对象字面量补成类，登记内部行 rollbackTargetTree——对象装配拍板②）。 */
export class RollbackTargetTree {
    private get repos() {
        return CoreInternal.get("repos");
    }

    /** plan 段只读读口：checkpoint 仓储经 repos 行按类取（事务入口迁移定稿写法）。 */
    private get checkpoints(): MessageCheckpointRepository {
        return this.repos.get(SqliteMessageCheckpointRepository);
    }

    /**
   * Loads the target file tree for rollback.
   *
   * @remarks When the anchor has no checkpoint, uses the nearest prior checkpoint;
   *          when none exist, returns an empty tree (session baseline).
   */
    async resolve(projectId: string, sessionId: string, anchorMessageId: string, anchorSeq: number): Promise<RollbackTargetTreeResolution> {
        const checkpoints = this.checkpoints;
        const direct = await checkpoints.loadRecordTree(sessionId, anchorMessageId);
        if (direct != null) {
            return { tree: this.absoluteTree(projectId, sessionId, direct) };
        }

        const priorMessageId = await checkpoints.findCheckpointMessageIdAtOrBefore(sessionId, anchorSeq);
        if (priorMessageId == null) {
            return { tree: new Map() };
        }

        const prior = await checkpoints.loadRecordTree(sessionId, priorMessageId);
        return { tree: prior == null ? new Map() : this.absoluteTree(projectId, sessionId, prior) };
    }

    /** 记录树（相对路径）→ 目标树（锚点会话 workplace 内绝对路径）。 */
    absoluteTree(projectId: string, sessionId: string, recordTree: ReadonlyMap<string, number>): Map<string, number> {
        const tree = new Map<string, number>();
        for (const [relativePath, version] of recordTree) {
            tree.set(SessionFiles.workplacePath(projectId, sessionId, relativePath), version);
        }
        return tree;
    }
}
