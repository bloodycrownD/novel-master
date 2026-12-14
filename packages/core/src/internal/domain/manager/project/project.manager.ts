/**
 * 项目事务与复制链、单次读写收口（api/service/project/impl/project.service.ts 的事务体与
 * list / get / rename 逐字搬入；原 ProjectLifecycle 静态对象补成类，登记内部行
 * projectManager）。
 *
 * 事务体写在 Transactional.execute 的回调里，回调收到事务范围容器：仓储和管理器都按行名取
 * （`scope.get("projectRepository")`、`scope.get("parentDirs")`，行都在范围名单 CORE_SCOPE_KEYS
 * 里）——事务内实例的取件口是范围容器，它取到的仓储绑在事务连接上，所以方法签名里不带事务
 * 参数，同一个方法在事务内实例上跑落进事务、在事务外实例上跑是普通语句。回调返回 Outcome
 * 分支不抛错——域失败写成 failed 分支整体回滚，基础设施异常由 execute 入口沿 cause 链
 * 解包收成 failed 并包 INFRA_UNEXPECTED_ERROR。整树拷贝与 live head revision 播种暂未进
 * 范围名单，仍按参数收事务范围容器当仓储取件口。
 *
 * 删除提交成功后经 eventBus 发布 EVENT_PROJECT_DELETED（不再安排 purge-deleted，
 * 数据留待手动清理）。复制防重是本管理器的在途集合，事务结束（成败都算）后解除——
 * copy 只从事务外的实例进入，事务内实例不碰这个集合。
 *
 * @module domain/manager/project/project.manager
 */

import { Project } from "@/api/model/project/project.js";
import { EVENT_PROJECT_DELETED } from "@/api/model/events/event-types.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/either.js";
import { Outcome } from "@/api/common/errors/outcome.js";
import { VfsTreeCopyManager } from "@/internal/domain/manager/vfs/vfs-tree-copy.manager.js";
import type { LiveHeadRevisionSeedManager } from "@/internal/domain/manager/vfs/live-head-revision-seed.manager.js";
import { ManagerBase } from "@/internal/domain/manager/common/manager-base.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title.js";
import { Transactional } from "@/internal/infra/tdbc/transactional.js";
import { Completed, Failed } from "@/api/common/errors/outcome.js";

export class ProjectManager extends ManagerBase {

    /** 整树拷贝（内部行 vfsTreeCopyManager，取件口参数化）。 */
    private get vfsTreeCopyManager(): VfsTreeCopyManager { return this.container.get("vfsTreeCopyManager"); }

    /** live head revision 播种（内部行 liveHeadRevisionSeedManager，取件口参数化）。 */
    private get liveHeadRevisionSeedManager(): LiveHeadRevisionSeedManager { return this.container.get("liveHeadRevisionSeedManager"); }

    /** 复制在途的项目 id：同一项目在途时再复制返回 PROJECT_BUSY_COPYING。 */
    private readonly copyingIds = new Set<string>();

    /** §5.3 编排收口：建项目编排（校验 + 构造行 + 事务 + 错误收口），服务一行转调。 */
    async create(name: string): Promise<Result<Project, AppError>> {
        const trimmed = name.trim();
        if (trimmed.length !== 0) {
            const project = new Project(trimmed);
            // 项目行与 VFS 三级同构目录行同一事务：目录行此前要等首个会话的
            // SessionWorkspaceInit（含父链）或首次写文件才建出，只建项目不建会话时
            // 文件浏览器列 /projects 看不到它。
            return Outcome.toResult(await Transactional.execute(async (scope) => {
                await scope.get("projectRepository").insert(project);
                const dirs = await scope.get("parentDirs").ensureDirs(VfsRoots.projectDirs(project.id));
                return dirs.ok ? new Completed(project) : new Failed(dirs.error);
            }));
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
    }

    /** §5.3 编排收口：批量软删编排（去重 + 事务 + 提交后发事件），服务一行转调。
     * 数据不再自动清理：删除只标记，EVENT_PROJECT_DELETED 供消费端清内存缓存，
     * 数据留待用户手动点「数据清理」才真删。 */
    async deleteByIds(ids: readonly string[]): Promise<Result<void, AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length !== 0) {
            const marked = await Transactional.execute(async (scope) => {
                const projectRepository = scope.get("projectRepository");
                const sessionRepository = scope.get("sessionRepository");
                const sessionRunStateRepository = scope.get("sessionRunStateRepository");

                if (await projectRepository.countAlive(unique) === unique.length) {
                    if (await sessionRunStateRepository.countActiveByProjectIds(unique) === 0) {
                        await projectRepository.markDeleted(unique, Date.now());
                        // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
                        await sessionRunStateRepository.deleteByProjectIds(unique);
                        // 一次查出这几个项目下全部会话（含子会话、含已软删行）。
                        const sessionIds = (await sessionRepository.listAllByProject(unique)).map((session) => session.id);
                        return new Completed(sessionIds);
                    }
                    return new Failed(new AppError("PROJECT_BUSY"));
                }
                return new Failed(new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") }));
            });
            if (marked.kind === "completed") {
                this.container.get("eventBus").publish(EVENT_PROJECT_DELETED, { projectIds: unique, sessionIds: marked.value });
                return Result.ok(undefined);
            }
            return Outcome.toResult(marked);
        }
        return Result.ok(undefined);
    }

    /** §5.3 编排收口：项目复制编排（存在性校验 + agent config 读取 + 事务复制链 + 在途防重），服务一行转调。 */
    async copy(id: string): Promise<Result<Project, AppError>> {
        if (!this.copyingIds.has(id)) {
            this.copyingIds.add(id);
            try {
                const projectRepository = this.container.get("projectRepository");
                const project = await projectRepository.findById(id);
                return project != null && !(await projectRepository.isDeleted(id)) ? await this.copyProject(project, await projectRepository.getAgentConfig(id)) : Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
            } finally {
                this.copyingIds.delete(id);
            }
        }
        return Result.err(new AppError("PROJECT_BUSY_COPYING", { id }));
    }

    /** 复制的事务体：建副本行（带上源项目的 agent config）→ 目录行 → workplace 与 meta 两棵树整树拷贝 → 技能注册表行 → live head revision 播种。 */
    private async copyProject(project: Project, agentConfigJson: string | null): Promise<Result<Project, AppError>> {
        return Outcome.toResult(await Transactional.execute(async (scope) => {
            const scopedProjectRepository = scope.get("projectRepository");
            // 副本名「原名_N」：取第一个未被占用的序号。
            const copy = new Project(NumberedTitle.next((await scopedProjectRepository.list()).map((p) => p.name), project.name));
            await scopedProjectRepository.insert(copy, agentConfigJson);
            // 副本同样先落三级同构目录行（空项目复制后文件浏览器也要能看到它），
            // 再做整树拷贝（copyTree 目录段跳过源根自身，目标根行由本步建出）。
            const dirs = await scope.get("parentDirs").ensureDirs(VfsRoots.projectDirs(copy.id));
            if (dirs.ok) {
                // 统一路径模型：项目模板 workplace 与 meta 各按绝对前缀整树拷贝
                //（D1：项目复制携带技能文件）；注册表行不往 VFS，需按 scope_key 显式复制。
                await this.vfsTreeCopyManager.copyTreeInTransaction(scope, { from: { pathPrefix: VfsRoots.projectWorkplace(project.id) }, to: { pathPrefix: VfsRoots.projectWorkplace(copy.id) } });
                await this.vfsTreeCopyManager.copyTreeInTransaction(scope, { from: { pathPrefix: VfsRoots.projectMeta(project.id) }, to: { pathPrefix: VfsRoots.projectMeta(copy.id) } });
                await scope.get("skillRegisterRepository").copyScopeRules(`project:${project.id}`, `project:${copy.id}`);
                await this.liveHeadRevisionSeedManager.seedUnderPrefixInTransaction(scope, { pathPrefix: VfsRoots.projectWorkplace(copy.id), source: "system" });
                await this.liveHeadRevisionSeedManager.seedUnderPrefixInTransaction(scope, { pathPrefix: VfsRoots.projectMeta(copy.id), source: "system" });
                return new Completed(copy);
            }
            return new Failed(dirs.error);
        }));
    }

    /** §5.3 编排收口：项目清单读口（api/service/project/impl/project.service.ts 的 list 逐字搬入）：单次读，不开事务。 */
    async list(): Promise<Project[]> {
        return this.container.get("projectRepository").list();
    }

    /** §5.3 编排收口：项目单读 + 已删守卫（api/service/project/impl/project.service.ts 的 get 逐字搬入）：两次单读，不开事务。 */
    async getById(id: string): Promise<Result<Project, AppError>> {
        const projectRepository = this.container.get("projectRepository");
        const project = await projectRepository.findById(id);
        return project != null && !(await projectRepository.isDeleted(id)) ? Result.ok(project) : Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
    }

    /** §5.3 编排收口：项目改名（api/service/project/impl/project.service.ts 的 rename 逐字搬入；
     * 改名是事务外单语句写，不开事务）。 */
    async rename(id: string, name: string): Promise<Result<Project, AppError>> {
        const trimmed = name.trim();
        if (trimmed.length !== 0) {
            const existing = await this.getById(id);
            if (existing.ok) {
                const project = existing.value;
                const updatedAtMs = Date.now();
                const updated = await this.container.get("projectRepository").update(id, { name: trimmed, updatedAtMs });
                return updated ? Result.ok(new Project(project.id, trimmed, project.createdAtMs, updatedAtMs)) : Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
            }
            return existing;
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
    }
}
