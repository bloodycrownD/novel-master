/**
 * 软删数据清理体（§3.5 任务清单来源 `BackgroundPurge` 骨架连 `SessionDataPurge`
 * 搬入；项目删除/复制整改 §4 起自动触发点全撤——删除只标记、重启不再自动清，
 * 数据留到用户手动点「数据清理」时经内部行 `purgeDeletedSoft` 显式跑）。
 *
 * 骨架纪律原样保留：队列=listQueue() 按 handled 去重，逐项小事务（项目项内是
 * 「每会话一个小事务 + 末事务」），失败不中断整批（记日志继续下一项，失败项保留
 * 软删标记下次清理重试），每批清完重列队列续清。
 *
 * 清理体全貌＝ 删 checkpoint 锚点行 + 按会话/项目路径前缀删
 * vfs_revision 行（范围含根自身、上界按后继公式；整体删除不走保留上限，blob 由
 * 触发器接管回收）+ 按前缀删 vfs_entry 行（messages / kkv / workplace 各步不变）。
 * 末尾双 GC 兜底语义保留（标记与清理之间被杀的项）：队列清空后仍安排
 * blob-gc / file-cache-gc，并同批安排 version-cleanup / checkpoint-record-gc
 * （安排点②含 purge 链，G-2——锚点行没了，孤儿 record 必须有人接手）。
 *
 * @module domain/manager/maintenance/purge-deleted
 */

import { Path } from "@/api/common/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { SqliteMessageRepository } from "@/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/project/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { SqliteSkillRegisterRepository } from "@/internal/domain/repo/skills/impl/sqlite-skill-register.repository.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteMessageCheckpointRepository } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import { SqliteSessionKkvRepository } from "@/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import { SqliteWorkplaceRepository } from "@/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { Completed } from "@/api/common/errors/outcome.js";

const log = LogFactory.create("maintenance.purge-deleted");

/**
 * 会话数据公共五步清（不含 run_state、不含 chat_session 行删除）。必须在事务内调。
 *
 * 行缺失时各项都是按 id 的空操作——项目 purge 连带清「已删未清会话」与异步复制
 * 重做（resumeCopies 步骤 2）都靠它幂等清残留。
 */
// nm-style: keep-public — 变更点 34 搬入的公共清理体：session.service 的复制占位残留清理（cancelPlaceholder）与本任务的会话/项目清理共用，内联会复制三份。
/** 会话数据公共五步清（原对象字面量补成类，对象装配「对象字面量补成类」口径，登记内部行 sessionDataPurge）。 */
export class SessionDataPurge {
    async clear(tx: TxRepositories, projectId: string, sessionId: string): Promise<void> {
        await tx.get(SqliteMessageRepository).deleteBySession(sessionId);
        // 删锚点行 + 按会话路径前缀删 revision 行（收口在 deleteData）。
        await tx.get(SqliteMessageCheckpointRepository).deleteCheckpointsForSession(sessionId);
        const root = VfsRoots.sessionRoot(projectId, sessionId);
        await tx.get(SqliteVfsRevisionRepository).deleteUnderPrefix(root, Path.subtreeRangeEnd(root));
        await tx.get(SqliteSessionKkvRepository).clearSession(sessionId);
        // 统一路径模型：entry 按会话子树绝对前缀删除（版本行已在上一步按前缀删掉）。
        await tx.get(SqliteVfsEntryRepository).deleteRecursiveIfAny(root);
        // workplace 规则行与 VFS 同一绝对路径坐标系，按会话子树前缀清理
        //（含该会话 meta 子树的规则行）。
        await tx.get(SqliteWorkplaceRepository).deleteRulesUnderPrefix(root);
    }
}

/** 软删数据清理体（原 PurgeDeletedTask 退役：自动触发点全删、不再登记进调度器，改登记内部行 purgeDeletedSoft 供手动清理链与测试显式调）。 */
export class PurgeDeletedSoft {
    /** 事务入口（红线「管理器不碰连接」）：取仓储与开事务经内部行 repos。 */
    private get repos() { return CoreContainer.get("repos"); }

    /**
     * 清一遍全部已软删项目与会话，返回删掉的项目数。
     *
     * 失败通道是日志 + 保留标记：单项事务失败记日志继续下一项，失败项保留软删
     * 标记等下次清理（原任务循环的 catch 语义改经 Result 失败分支承接，行为不变）。
     */
    async runAll(): Promise<number> {
        let purged = 0;

        // 先清项目队列：项目 purge 连带清该项目全部会话的数据（含未标记删除的）。
        const handled = new Set<string>();
        let projects = (await this.repos.get(SqliteProjectRepository).listDeleted()).filter((item) => !handled.has(item.id));
        while (projects.length > 0) {
            for (const project of projects) {
                handled.add(project.id);
                const removed = await this.purgeProject(project.id);
                if (!removed.ok) {
                    log.warn("已删项目清理失败（下次清理重试）", { projectId: project.id, error: removed.error });
                    continue;
                }
                purged += removed.value;
            }
            // 清理进行中新标记的项要在这一次里清掉，不等下次启动。
            projects = (await this.repos.get(SqliteProjectRepository).listDeleted()).filter((item) => !handled.has(item.id));
        }

        // 再清会话队列：未被项目 purge 连带删行的会话逐个整树清理。
        const handledSessions = new Set<string>();
        let sessions = (await this.repos.get(SqliteSessionRepository).listDeleted()).filter((item) => !handledSessions.has(item.id));
        while (sessions.length > 0) {
            for (const session of sessions) {
                handledSessions.add(session.id);
                const cleared = Outcome.toResult(await Transactional.execute(async (tx) => {
                    await CoreContainer.get("sessionDataPurge").clear(tx, session.projectId, session.id);
                    // 行可能已被项目 purge 连带硬删：按 id 删除落空是合法空操作。
                    await tx.get(SqliteSessionRepository).delete(session.id);
                    return new Completed(undefined);
                }));
                if (!cleared.ok) log.warn("已删会话清理失败（下次清理重试）", { sessionId: session.id, error: cleared.error });
            }
            sessions = (await this.repos.get(SqliteSessionRepository).listDeleted()).filter((item) => !handledSessions.has(item.id));
        }

        // 队列清空后的兜底安排：双 GC（标记与清理之间被杀的项只剩这里能回收）
        // + version-cleanup / checkpoint-record-gc（锚点行没了，孤儿 record 与
        // 无引用版本必须有人接手，G-2）。
        Maintenance.schedule("blob-gc", "file-cache-gc", "version-cleanup", "checkpoint-record-gc");
        return purged;
    }

    /**
     * 单个已删项目的清理：每会话一个小事务清数据（中途被杀后从剩下的会话继续，
     * 已清的会话重复清是空操作）+ 末事务收尾（忙碌守卫返 0 等下一轮）。
     *
     * @returns 项目行是否删掉（删除计数的 1/0）；失败分支原样交还（失败项保留软删标记等下次清理）。
     */
    // nm-style: keep-local — 单项目清理的独立 IO 管线（逐会话小事务可续跑 + 末事务收尾事务序），内联会把事务边界状态机拆进清理主循环。
    private async purgeProject(projectId: string): Promise<Result<number, AppError>> {
        const purgedSessions = new Set<string>();
        let pending = await this.repos.get(SqliteSessionRepository).listAllByProject([projectId]);
        while (pending.length > 0) {
            for (const session of pending) {
                const cleared = Outcome.toResult(await Transactional.execute(async (tx) => {
                    await CoreContainer.get("sessionDataPurge").clear(tx, projectId, session.id);
                    return new Completed(undefined);
                }));
                if (!cleared.ok) return Result.err(cleared.error);
                purgedSessions.add(session.id);
            }
            // 标记之后仍可能有会话建到该项目下，清完这一批再列一次。
            pending = (await this.repos.get(SqliteSessionRepository).listAllByProject([projectId])).filter((s) => !purgedSessions.has(s.id));
        }

        return Outcome.toResult(await Transactional.execute(async (tx) => {
            // 忙碌检查漏掉「标记之后才写运行状态行」的生成任务时保留标记等下一轮。
            if (await tx.get(SqliteSessionRunStateRepository).countActiveByProjectIds([projectId]) > 0) return new Completed(0);
            // run_state 表带 project_id 列，一条 DELETE 等价于逐会话清理。
            await tx.get(SqliteSessionRunStateRepository).deleteByProjectIds([projectId]);
            await tx.get(SqliteSessionRepository).deleteByProject(projectId);
            // 项目 scope 只剩 meta（会话都有自己的 scope）；技能注册表行一并清理，
            // 避免留下指向已删项目的孤儿行。
            await tx.get(SqliteSkillRegisterRepository).removeScope(`project:${projectId}`);
            // 统一路径模型：项目 workplace 与 meta 的版本行随整体删除按前缀直接删
            // （整体删除不走保留上限，blob 由触发器在删行时接管回收），
            // 再各按绝对前缀删 entry——漏掉 entry 会让已删项目的文件残留树中、head
            // 指向已删 revision 行形成永久孤儿（entry 无任何 GC 机制）。
            const workplaceRoot = VfsRoots.projectWorkplace(projectId);
            await tx.get(SqliteVfsRevisionRepository).deleteUnderPrefix(workplaceRoot, Path.subtreeRangeEnd(workplaceRoot));
            const metaRoot = VfsRoots.projectMeta(projectId);
            await tx.get(SqliteVfsRevisionRepository).deleteUnderPrefix(metaRoot, Path.subtreeRangeEnd(metaRoot));
            // entry 按项目前缀整体删（含 `/projects/{pid}` 根自身与 sessions 层级目录行）——
            // 只删 workplace/meta 两个子前缀会留下孤儿目录行（entry 无任何 GC 机制，永久残留）。
            await tx.get(SqliteVfsEntryRepository).deleteRecursiveIfAny(VfsRoots.projectRoot(projectId));
            // workplace 规则行按项目子树前缀清理（会话级规则已随上面逐会话清掉）。
            await tx.get(SqliteWorkplaceRepository).deleteRulesUnderPrefix(VfsRoots.projectRoot(projectId));
            return new Completed(await tx.get(SqliteProjectRepository).delete(projectId) ? 1 : 0);
        }));
    }
}
