/**
 * 项目事务与复制链（project.service 的事务体收口；原 ProjectLifecycle 静态对象补成类，
 * 登记内部行 projectManager）。
 *
 * 三个 InTransaction 成员都是「已在事务内」的业务体：失败靠抛错驱动整体回滚（平台协议例外），
 * 事务边界与错误收口在 service（project.service 的 try/catch → Result）。
 * 事务回调内必须用回调传入的 tx 现造仓储——外层根连接在事务持有连接互斥锁
 * 期间不可用（tdbc 驱动 mutex 语义），那是死锁不是报错。
 *
 * @module domain/manager/chat/project-manager
 */

import { Random } from "@/api/common/random.js";
import type { ChatProject } from "@/api/model/chat/project.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { ErrorGuards } from "@/api/common/errors/guards.js";
import { CoreInternal } from "@/api/registry/core-internal.js";
import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { TdbcTransaction } from "@/internal/infra/tdbc/logic/transaction-helper.js";
import { Maintenance } from "@/internal/infra/task-scheduler/maintenance-registry.js";
import { SqliteProjectRepository } from "@/internal/domain/repo/chat/impl/sqlite-project.repository.js";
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

    private get conn() { return CoreInternal.get("conn"); }

    private get projects() { return new SqliteProjectRepository(this.conn); }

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
        try {
            await this.conn.transaction(async (tx) => {
                await this.createInTransaction(tx, project);
            });
        } catch (cause) {
            const domain = ErrorGuards.unwrapTxDomainError(cause);
            if (domain != null) return Result.err(domain);
            return Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: cause instanceof Error ? cause.message : String(cause) }, { cause }));
        }
        return Result.ok(project);
    }

    /** §5.3 编排收口：批量软删编排（去重 + 事务 + purge 安排），服务一行转调。 */
    async remove(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length === 0) return Result.ok(undefined);
        // 事务回调内的域失败走「抛错回滚」；到 helper 边界收进 Err（过驱动事务边界后 AppError 被包进 TdbcError.cause）。
        const marked = await TdbcTransaction.runForResult(this.conn, (tx) => this.deleteInTransaction(tx, unique));
        // 数据清理由 maintenance 的 purge-deleted 任务后台完成：事务提交成功后安排，
        // 调度器 setImmediate 脱离调用栈（同一任务、同一 after-commit 时机）；必须传
        // 根连接——事务连接在提交后失效，任务拿它跑会在驱动层报错。
        if (marked.ok) Maintenance.schedule(this.conn, "purge-deleted");
        return marked;
    }

    /** §5.3 编排收口：项目复制编排（存在性校验 + agent config 读取 + 事务复制链），服务一行转调。 */
    async copy(id: string): Promise<Result<ChatProject, AppError>> {
        const project = await this.projects.findById(id);
        if (project == null || await this.projects.isDeleted(id)) {
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        }
        const sourceAgentConfigJson = await this.projects.getAgentConfig(id);
        // 项目复制链（事务体）在本类；事务回调内必须用 tx 现造仓储
        //（外层根连接在事务持有连接互斥锁期间不可用，那是死锁不是报错）。
        const copy = await this.conn.transaction(async (tx) => this.copyInTransaction(tx, { source: project, sourceAgentConfigJson }));
        return Result.ok(copy);
    }

    /** 项目行与 VFS 三级同构目录行同一事务：目录行此前要等首个会话的
     * SessionWorkspaceInit（含父链）或首次写文件才建出，只建项目不建会话时
     * 文件浏览器列 /projects 看不到它。失败抛错整体回滚（同 delete 边界形态）。 */
    async createInTransaction(tx: TdbcConnection, project: ChatProject): Promise<void> {
        const projects = new SqliteProjectRepository(tx);
        await projects.insert(project);
        await ensureProjectDirs(new SqliteVfsEntryRepository(tx), project.id);
    }

    /** 项目软删守卫 + run_state 清理，同一事务：任一 id 不存在 / 已标记，或任一项目仍有
     * starting/running 会话，抛错整体回滚。 */
    async deleteInTransaction(tx: TdbcConnection, ids: readonly string[]): Promise<void> {
        const projects = new SqliteProjectRepository(tx);
        const alive = await projects.countAlive(ids);
        if (alive !== ids.length) {
            // nm-throw: keep — deleteInTransaction 的契约是「已在事务内」，项目不存在/已标记即抛错整体回滚；事务回调通道没有 Result 形态可改
            throw new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${ids.join(",")}`, kind: "project", id: ids.join(",") });
        }
        const runStates = new SqliteSessionRunStateRepository(tx);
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
    async copyInTransaction(tx: TdbcConnection, params: { readonly source: ChatProject; readonly sourceAgentConfigJson: string | null }): Promise<ChatProject> {
        const { source, sourceAgentConfigJson } = params;
        const projects = new SqliteProjectRepository(tx);
        const vfs = new SqliteVfsEntryRepository(tx);
        const revisions = new SqliteVfsRevisionRepository(tx);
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
        const contentStore = new SqliteVfsContentStore(tx);
        await VfsTreeCopy.copyTree({ repo: vfs, from: { pathPrefix: VfsRoots.projectWorkplace(source.id) }, to: { pathPrefix: VfsRoots.projectWorkplace(copy.id) }, contentStore });
        await VfsTreeCopy.copyTree({ repo: vfs, from: { pathPrefix: VfsRoots.projectMeta(source.id) }, to: { pathPrefix: VfsRoots.projectMeta(copy.id) }, contentStore });
        await new SqliteSkillRegisterRepository(tx).copyScopeRules(`project:${source.id}`, `project:${copy.id}`);
        await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectWorkplace(copy.id), contentStore, source: "system" });
        await LiveHeadRevisionSeeder.seedUnderPrefix({ entryRepo: vfs, revisionRepo: revisions, pathPrefix: VfsRoots.projectMeta(copy.id), contentStore, source: "system" });
        return copy;
    }
}
