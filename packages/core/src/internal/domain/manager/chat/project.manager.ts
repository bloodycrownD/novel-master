/**
 * 项目事务与复制链、单次读写收口（api/service/chat/impl/project.service.ts 的事务体与
 * list / get / rename 逐字搬入；原 ProjectLifecycle 静态对象补成类，登记内部行
 * projectManager）。
 *
 * 事务体直接写在 repos.execute 的回调里（三个 InTransaction 成员在类外无调用方，
 * 项目删除/复制整改 §3 去掉该层）：回调返回 Outcome 分支不抛错——域失败写成 failed
 * 分支整体回滚，基础设施异常由 execute 入口沿 cause 链解包收成 failed 并包
 * INFRA_UNEXPECTED_ERROR。事务回调内必须用回调传入的 tx 取件——事务外取件口
 *（this.repos.get）在事务持有连接互斥锁期间不可用（tdbc 驱动 mutex 语义），那是
 * 死锁不是报错。
 *
 * 删除提交成功后经 eventBus 发布 EVENT_PROJECT_DELETED（不再安排 purge-deleted，
 * 数据留待手动清理）；复制防重用类内 copyingIds 集合，同一项目在途时返回
 * PROJECT_BUSY_COPYING，事务结束（成败都算）后解除。
 *
 * @module domain/manager/chat/project-manager
 */

import { Random } from "@/api/common/random.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import { EVENT_PROJECT_DELETED } from "@/api/model/events/event-types.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import { SqliteSessionRepository } from "@/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import { ChatEntity } from "@/internal/domain/component/chat/rename-chat-entity.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-revision.repository.js";
import { SqliteVfsContentStore } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-content-store.repository.js";
import { SqliteSessionRunStateRepository } from "@/internal/domain/repo/session-run-state/impl/sqlite-session-run-state.repository.js";
import { SqliteSkillRegisterRepository } from "@/internal/domain/repo/skills/impl/sqlite-skill-register.repository.js";
import { VfsTreeCopy } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import { LiveHeadRevisionSeeder } from "@/internal/domain/manager/vfs/seed-live-head-revisions.manager.js";
import { ParentDirs } from "@/internal/domain/manager/vfs/ensure-parent-dirs.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";

export class ProjectManager {
    private get repos() { return CoreInternal.get("repos"); }

    private get eventBus() { return CoreInternal.get("eventBus"); }

    /** 目录行建树（内部行 parentDirs，取件口参数化）。 */
    private get parentDirs(): ParentDirs { return CoreInternal.get("parentDirs"); }

    /** 树拷贝（内部行 vfsTreeCopy，取件口参数化）。 */
    private get vfsTreeCopy(): VfsTreeCopy { return CoreInternal.get("vfsTreeCopy"); }

    /** 复制中的项目 id（进程内防重锁槽）：同一项目在途再复制返回 PROJECT_BUSY_COPYING，事务结束（成败都算）移出。 */
    private readonly copyingIds = new Set<string>();

    /** 项目层三级同构目录行（prd.md:83-95 / 迁移体 §6.1 步骤 4 的补种集同口径）：项目根 + meta / workplace / sessions 三个子层。建项目与复制共用，失败写成返回分支由调用点收进事务回调的 failed 分支。 */
    @Transactional
    private async ensureProjectDirsInTransaction(tx: TxRepositories, projectId: string): Promise<Result<void, AppError>> {
        for (const dir of [VfsRoots.projectRoot(projectId), VfsRoots.projectMeta(projectId), VfsRoots.projectWorkplace(projectId), VfsRoots.projectSessionsDir(projectId)]) {
            const ensured = await this.parentDirs.ensureDirInTransaction(tx, dir);
            if (!ensured.ok) return Result.err(ensured.error);
        }
        return Result.ok(undefined);
    }

    /** §5.3 编排收口：建项目编排（校验 + 构造行 + 事务 + 错误收口），服务一行转调。 */
    async create(name: string): Promise<Result<ChatProject, AppError>> {
        const trimmed = name.trim();
        if (trimmed.length === 0) {
            return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
        }
        const now = Date.now();
        const project: ChatProject = {
            id: Random.uuid(),
            name: trimmed,
            createdAtMs: now,
            updatedAtMs: now,
        };
        // 项目行与 VFS 三级同构目录行同一事务：目录行此前要等首个会话的
        // SessionWorkspaceInit（含父链）或首次写文件才建出，只建项目不建会话时
        // 文件浏览器列 /projects 看不到它。回调返回分支不抛错，成败经 Outcome.toResult 收口。
        return Outcome.toResult(await this.repos.execute(async (tx) => {
            const projects = tx.get(SqliteProjectRepository);
            await projects.insert(project);
            const dirs = await this.ensureProjectDirsInTransaction(tx, project.id);
            if (!dirs.ok) return { kind: "failed", error: dirs.error };
            return { kind: "completed", value: project };
        }));
    }

    /** §5.3 编排收口：批量软删编排（去重 + 事务 + 提交后发事件），服务一行转调。
     * 数据不再自动清理：删除只标记，EVENT_PROJECT_DELETED 供消费端清内存缓存，
     * 数据留待用户手动点「数据清理」才真删。 */
    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        const marked = await this.repos.execute(async (tx) => {
            const projects = tx.get(SqliteProjectRepository);
            const sessions = tx.get(SqliteSessionRepository);
            const runStates = tx.get(SqliteSessionRunStateRepository);

            if (await projects.countAlive(unique) !== unique.length) {
                return { kind: "failed", error: new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") }) };
            }
            for (const id of unique) {
                if (await runStates.countActiveByProject(id) > 0) return { kind: "failed", error: new AppError("PROJECT_BUSY") };
            }
            await projects.markDeleted(unique, Date.now());

            const sessionIds: string[] = [];
            for (const id of unique) {
                // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
                await runStates.deleteByProject(id);
                // 一次查出该项目下全部会话（含子会话、含已软删行）。
                sessionIds.push(...(await sessions.listAllByProject(id)).map((session) => session.id));
            }
            return { kind: "completed", value: sessionIds };
        });
        if (marked.kind !== "completed") return Outcome.toResult(marked);
        this.eventBus.publish(EVENT_PROJECT_DELETED, { projectIds: unique, sessionIds: marked.value });
        return Result.ok(undefined);
    }

    /** §5.3 编排收口：项目复制编排（存在性校验 + agent config 读取 + 事务复制链 + 类内防重），服务一行转调。 */
    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        if (this.copyingIds.has(id)) return Result.err(new AppError("PROJECT_BUSY_COPYING", { id }));
        this.copyingIds.add(id);
        try {
            const project = await this.repos.get(SqliteProjectRepository).findById(id);
            if (project == null || await this.repos.get(SqliteProjectRepository).isDeleted(id)) {
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
            }
            const sourceAgentConfigJson = await this.repos.get(SqliteProjectRepository).getAgentConfig(id);
            // 事务回调内必须用回调给的 tx 取件（事务外取件口在事务持有连接互斥锁
            // 期间不可用，那是死锁不是报错）；成败收口经 Outcome.toResult。
            return Outcome.toResult(await this.repos.execute(async (tx) => {
                const projects = tx.get(SqliteProjectRepository);
                const vfs = tx.get(SqliteVfsEntryRepository);
                const revisions = tx.get(SqliteVfsRevisionRepository);
                const now = Date.now();
                // 副本名去重：依次尝试「原名 (copy)」「原名 (copy) 2」…，取第一个未被占用的。
                const taken = new Set((await projects.list()).map((p) => p.name));
                let name = `${project.name} (copy)`;
                for (let n = 2; taken.has(name); n += 1) {
                    name = `${project.name} (copy) ${n}`;
                }
                const copy: ChatProject = {
                    id: Random.uuid(),
                    name,
                    createdAtMs: now,
                    updatedAtMs: now,
                };
                await projects.insert(copy);
                if (sourceAgentConfigJson != null) {
                    const clonedJson = JSON.stringify(JSON.parse(sourceAgentConfigJson));
                    await projects.updateAgentConfig(copy.id, clonedJson, now);
                }
                // 副本同样先落三级同构目录行（空项目复制后文件浏览器也要能看到它），
                // 再做整树拷贝（copyTree 目录段跳过源根自身，目标根行由本步建出）。
                const dirs = await this.ensureProjectDirsInTransaction(tx, copy.id);
                if (!dirs.ok) return { kind: "failed", error: dirs.error };
                // 统一路径模型：项目模板 workplace 与 meta 各按绝对前缀整树拷贝
                //（D1：项目复制携带技能文件）；注册表行不往 VFS，需按 scope_key 显式复制。
                const contentStore = tx.get(SqliteVfsContentStore);
                await this.vfsTreeCopy.copyTreeInTransaction(tx, { from: { pathPrefix: VfsRoots.projectWorkplace(project.id) }, to: { pathPrefix: VfsRoots.projectWorkplace(copy.id) } });
                await this.vfsTreeCopy.copyTreeInTransaction(tx, { from: { pathPrefix: VfsRoots.projectMeta(project.id) }, to: { pathPrefix: VfsRoots.projectMeta(copy.id) } });
                await tx.get(SqliteSkillRegisterRepository).copyScopeRules(`project:${project.id}`, `project:${copy.id}`);
                await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectWorkplace(copy.id), contentStore, source: "system" });
                await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectMeta(copy.id), contentStore, source: "system" });
                return { kind: "completed", value: copy };
            }));
        } finally {
            this.copyingIds.delete(id);
        }
    }

    /** §5.3 编排收口：项目清单读口（api/service/chat/impl/project.service.ts 的 list 逐字搬入）：单次读，不开事务。 */
    async list(): Promise<ChatProject[]> {
        return this.repos.get(SqliteProjectRepository).list();
    }

    /** §5.3 编排收口：项目单读 + 已删守卫（api/service/chat/impl/project.service.ts 的 get 逐字搬入）：两次单读，不开事务。 */
    async getById(id: string): Promise<Result<ChatProject, AppError>> {
        const projects = this.repos.get(SqliteProjectRepository);
        const project = await projects.findById(id);
        if (project == null || await projects.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok(project);
    }

    /** §5.3 编排收口：项目改名（api/service/chat/impl/project.service.ts 的 rename 逐字搬入；
     * 改名是事务外单语句写，不开事务，读实体与写改名两步在本类，trim/非空校验与错误载荷纯规则在 ChatEntity）。 */
    async rename(id: string, name: string): Promise<Result<ChatProject, AppError>> {
        const trimmed = ChatEntity.trim(name, "project name must not be empty");
        if (!trimmed.ok) return Result.err(trimmed.error);
        const existing = await this.getById(id);
        if (!existing.ok) return existing;
        const updatedAtMs = Date.now();
        const updated = await this.repos.get(SqliteProjectRepository).updateName(id, trimmed.value, updatedAtMs);
        if (!updated) return Result.err(ChatEntity.notFound("project", id, `project not found: ${id}`));
        return Result.ok({ ...existing.value, name: trimmed.value, updatedAtMs });
    }
}
