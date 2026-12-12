/**
 * 项目事务与复制链、单次读写收口（api/service/chat/impl/project.service.ts 的事务体与
 * list / get / rename 逐字搬入；原 ProjectLifecycle 静态对象补成类，登记内部行
 * projectManager）。
 *
 * 三个 InTransaction 成员都是「已在事务内」的业务体：抛错回滚契约保持（异常由
 * execute 入口沿 cause 链解包收成 failed），编排方法的成败收口经 Outcome.toResult。
 * 事务回调内必须用回调传入的 tx 取件——事务外取件口（this.repos.get）在事务持有
 * 连接互斥锁期间不可用（tdbc 驱动 mutex 语义），那是死锁不是报错。
 *
 * @module domain/manager/chat/project-manager
 */

import { Random } from "@/api/common/random.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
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
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";

/** 项目层三级同构目录行（prd.md:83-95 / 迁移体 §6.1 步骤 4 的补种集同口径）：项目根 + meta / workplace / sessions 三个子层。 */
async function ensureProjectDirs(vfs: VfsEntryRepository, projectId: string): Promise<void> {
    for (const dir of [VfsRoots.projectRoot(projectId), VfsRoots.projectMeta(projectId), VfsRoots.projectWorkplace(projectId), VfsRoots.projectSessionsDir(projectId)]) {
        const ensured = await ParentDirs.ensureDir(vfs, dir);
        // nm-throw: keep — 事务回调内失败靠抛错回滚（同 delete / copy 的边界形态），方法边界收进 Err。
        if (!ensured.ok) throw ensured.error;
    }
}

export class ProjectManager {
    /** 删除中的项目 id（进程内锁槽的家）：下一轮项目删除整改把手机端的删除中锁接线到这里；本轮无消费方。 */
    readonly deletingIds = new Set<string>();

    private get repos() { return CoreInternal.get("repos"); }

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
        // 成败收口（createInTransaction 的抛错回滚契约保持，异常由 execute 入口沿
        // cause 链解包收成 failed，基础设施失败包 INFRA_UNEXPECTED_ERROR）在 execute 内，
        // Result 契约经 Outcome.toResult 收口。
        return Outcome.toResult(await this.repos.execute(async (tx) => {
            await this.createInTransaction(tx, project);
            return { kind: "completed", value: project };
        }));
    }

    /** §5.3 编排收口：批量软删编排（去重 + 事务 + purge 安排），服务一行转调。 */
    async remove(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        // 事务回调内的域失败走 deleteInTransaction 的抛错回滚契约，异常由 execute
        // 入口沿 cause 链解包收成 failed（过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        const marked = Outcome.toResult(await this.repos.execute(async (tx) => {
            await this.deleteInTransaction(tx, unique);
            return { kind: "completed", value: undefined };
        }));
        // 数据清理由 maintenance 的 purge-deleted 任务后台完成：事务提交成功后安排，
        // 调度器 setImmediate 脱离调用栈（同一任务、同一 after-commit 时机）。
        if (marked.ok) Maintenance.schedule("purge-deleted");
        return marked;
    }

    /** §5.3 编排收口：项目复制编排（存在性校验 + agent config 读取 + 事务复制链），服务一行转调。 */
    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        const project = await this.repos.get(SqliteProjectRepository).findById(id);
        if (project == null || await this.repos.get(SqliteProjectRepository).isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        const sourceAgentConfigJson = await this.repos.get(SqliteProjectRepository).getAgentConfig(id);
        // 项目复制链（事务体）在本类；事务回调内必须用回调给的 tx 取件
        //（事务外取件口在事务持有连接互斥锁期间不可用，那是死锁不是报错）。
        // 成败收口在 execute 内，Result 契约经 Outcome.toResult 收口。
        return Outcome.toResult(await this.repos.execute(async (tx) => {
            const copy = await this.copyInTransaction(tx, { source: project, sourceAgentConfigJson });
            return { kind: "completed", value: copy };
        }));
    }

    /** §5.3 编排收口：项目清单读口（api/service/chat/impl/project.service.ts 的 list 逐字搬入）：单次读，不开事务。 */
    async list(): Promise<ChatProject[]> {
        return this.repos.get(SqliteProjectRepository).list();
    }

    /** §5.3 编排收口：项目单读 + 已删守卫（api/service/chat/impl/project.service.ts 的 get 逐字搬入）：两次单读，不开事务。 */
    async get(id: string): Promise<Result<ChatProject, AppError>> {
        const projects = this.repos.get(SqliteProjectRepository);
        const project = await projects.findById(id);
        if (project == null || await projects.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        return Result.ok(project);
    }

    /** §5.3 编排收口：项目改名（api/service/chat/impl/project.service.ts 的 rename 逐字搬入，
     * ChatEntity.rename 骨架随迁；改名是事务外单语句写，不开事务）。 */
    async rename(id: string, name: string): Promise<Result<ChatProject, AppError>> {
        return ChatEntity.rename({
            id,
            rawName: name,
            field: "name",
            emptyDetail: "project name must not be empty",
            kind: "project",
            notFoundDetail: `project not found: ${id}`,
            getExisting: () => this.get(id),
            update: (sessionId, trimmed, updatedAtMs) => this.repos.get(SqliteProjectRepository).updateName(sessionId, trimmed, updatedAtMs),
        });
    }

    /** 项目行与 VFS 三级同构目录行同一事务：目录行此前要等首个会话的
     * SessionWorkspaceInit（含父链）或首次写文件才建出，只建项目不建会话时
     * 文件浏览器列 /projects 看不到它。失败抛错整体回滚（同 delete 边界形态）。 */
    @Transactional
    async createInTransaction(tx: TxRepositories, project: ChatProject): Promise<void> {
        const projects = tx.get(SqliteProjectRepository);
        await projects.insert(project);
        await ensureProjectDirs(tx.get(SqliteVfsEntryRepository), project.id);
    }

    /** 项目软删守卫 + run_state 清理，同一事务：任一 id 不存在 / 已标记，或任一项目仍有
     * starting/running 会话，抛错整体回滚。 */
    @Transactional
    async deleteInTransaction(tx: TxRepositories, ids: readonly string[]): Promise<void> {
        const projects = tx.get(SqliteProjectRepository);
        const alive = await projects.countAlive(ids);
        if (alive !== ids.length) {
            // nm-throw: keep — deleteInTransaction 的契约是「已在事务内」，项目不存在/已标记即抛错整体回滚；事务回调通道没有 Result 形态可改
            throw new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${ids.join(",")}`, kind: "project", id: ids.join(",") });
        }
        const runStates = tx.get(SqliteSessionRunStateRepository);
        for (const id of ids) {
            if (await runStates.countActiveByProject(id) > 0) {
                // nm-throw: keep — 仍有生成中会话即抛错整体回滚（PROJECT_BUSY 是调用方要透给 UI 的业务态）；事务回调通道没有 Result 形态可改
                throw new AppError("PROJECT_BUSY");
            }
        }
        await projects.markDeleted(ids, Date.now());
        // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
        for (const id of ids) await runStates.deleteByProject(id);
    }

    /**
     * 项目复制链（同事务）：副本名去重 → insert → agent config 克隆 → 三级同构
     * 目录行 → workplace / meta 整树拷贝 → 注册表行按 scope_key 复制（enabled
     * 随行带）→ live-head revision 播种。返回副本行。
     */
    @Transactional
    async copyInTransaction(tx: TxRepositories, params: { readonly source: ChatProject; readonly sourceAgentConfigJson: string | null }): Promise<ChatProject> {
        const { source, sourceAgentConfigJson } = params;
        const projects = tx.get(SqliteProjectRepository);
        const vfs = tx.get(SqliteVfsEntryRepository);
        const revisions = tx.get(SqliteVfsRevisionRepository);
        const now = Date.now();
        // 副本名去重：依次尝试「原名 (copy)」「原名 (copy) 2」…，取第一个未被占用的。
        const taken = new Set((await projects.list()).map((p) => p.name));
        let name = `${source.name} (copy)`;
        for (let n = 2; taken.has(name); n += 1) {
            name = `${source.name} (copy) ${n}`;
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
        await ensureProjectDirs(vfs, copy.id);
        // 统一路径模型：项目模板 workplace 与 meta 各按绝对前缀整树拷贝
        //（D1：项目复制携带技能文件）；注册表行不往 VFS，需按 scope_key 显式复制。
        const contentStore = tx.get(SqliteVfsContentStore);
        await VfsTreeCopy.copyTree({ repo: vfs, from: { pathPrefix: VfsRoots.projectWorkplace(source.id) }, to: { pathPrefix: VfsRoots.projectWorkplace(copy.id) }, contentStore });
        await VfsTreeCopy.copyTree({ repo: vfs, from: { pathPrefix: VfsRoots.projectMeta(source.id) }, to: { pathPrefix: VfsRoots.projectMeta(copy.id) }, contentStore });
        await tx.get(SqliteSkillRegisterRepository).copyScopeRules(`project:${source.id}`, `project:${copy.id}`);
        await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectWorkplace(copy.id), contentStore, source: "system" });
        await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectMeta(copy.id), contentStore, source: "system" });
        return copy;
    }
}
