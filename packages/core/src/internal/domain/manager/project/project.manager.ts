/**
 * 项目事务与复制链、单次读写收口（api/service/project/impl/project.service.ts 的事务体与
 * list / get / rename 逐字搬入；原 ProjectLifecycle 静态对象补成类，登记内部行
 * projectManager）。
 *
 * 事务体写在 BaseManager.transactional 的回调里，回调收到的 self 绑在事务范围容器上：仓储和管理器
 * 都经 `self.container` 按行名取（行都在范围名单 CORE_SCOPE_KEYS 里）——事务内实例取到的仓储
 * 绑在事务连接上，所以方法签名里不带事务参数，同一个方法在事务内实例上跑落进事务、在事务外
 * 实例上跑是普通语句。回调返回 Result：域失败写成 err 分支整体回滚，基础设施异常由事务入口沿
 * cause 链解包收成失败并包 INFRA_UNEXPECTED_ERROR。
 *
 * 本管理器只返回事实、不碰事件总线：新建、复制、删除的事件由 api/service/project 的服务在拿到成功结果后发布。
 * 删除只标记，数据留待手动清理。复制防重是本管理器的在途集合，事务结束（成败都算）后解除——
 * copy 只从事务外的实例进入，事务内实例不碰这个集合。
 *
 * @module domain/manager/project/project.manager
 */

import { Project } from "@/api/model/project/project.js";
import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { BaseManager } from "@/internal/domain/manager/common/base.manager.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { NumberedTitle } from "@/internal/domain/component/chat/numbered-title-calculator.js";

export class ProjectManager extends BaseManager {
    protected readonly row = "projectManager";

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
            return this.transactional(async (self) => {
                const inserted = await self.container.get("projectRepository").insert(project);
                if (!inserted.ok) {
                    return Result.err(inserted.error);
                }
                for (const dir of VfsRoots.projectDirs(project.id)) {
                    const ensured = await self.container.get("vfsManager").ensureDir(dir);
                    if (!ensured.ok) {
                        return Result.err(ensured.error);
                    }
                }
                return Result.ok(project);
            });
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
    }

    /** §5.3 编排收口：批量软删编排（去重 + 事务），服务一行转调。成功时返回这些项目下的全部会话 id
     * （含子会话、含已软删行）——服务拿它发事件，消费端据此清内存缓存。
     * 数据不再自动清理：删除只标记，数据留待用户手动点「数据清理」才真删。 */
    async deleteByIds(ids: readonly string[]): Promise<Result<string[], AppError>> {
        const unique = [...new Set(ids)];
        if (unique.length !== 0) {
            return this.transactional(async (self) => {
                const projectRepository = self.container.get("projectRepository");
                const sessionRepository = self.container.get("sessionRepository");
                const sessionRunStateRepository = self.container.get("sessionRunStateRepository");

                const aliveCount = await projectRepository.countAlive(unique);
                if (!aliveCount.ok) {
                    return Result.err(aliveCount.error);
                }
                if (aliveCount.value === unique.length) {
                    const activeCount = await sessionRunStateRepository.countActiveByProjectIds(unique);
                    if (!activeCount.ok) {
                        return Result.err(activeCount.error);
                    }
                    if (activeCount.value === 0) {
                        const marked = await projectRepository.markDeleted(unique, Date.now());
                        if (!marked.ok) {
                            return Result.err(marked.error);
                        }
                        // 留着 starting/running 行会在重启水合时生成幽灵 interrupted 单元。
                        const statesRemoved = await sessionRunStateRepository.deleteByProjectIds(unique);
                        if (!statesRemoved.ok) {
                            return Result.err(statesRemoved.error);
                        }
                        // 一次查出这几个项目下全部会话（含子会话、含已软删行）。
                        const sessions = await sessionRepository.listAllByProject(unique);
                        if (!sessions.ok) {
                            return Result.err(sessions.error);
                        }
                        return Result.ok(sessions.value.map((session) => session.id));
                    }
                    return Result.err(new AppError("PROJECT_BUSY"));
                }
                return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found or already deleted: ${unique.join(",")}`, kind: "project", id: unique.join(",") }));
            });
        }
        return Result.ok([]);
    }

    /** §5.3 编排收口：项目复制编排（存在性校验 + agent config 读取 + 事务复制链 + 在途防重），服务一行转调。 */
    async copy(id: string): Promise<Result<Project, AppError>> {
        if (this.copyingIds.has(id)) {
            return Result.err(new AppError("PROJECT_BUSY_COPYING", { id }));
        }
        this.copyingIds.add(id);
        try {
            const projectRepository = this.container.get("projectRepository");
            const found = await projectRepository.findById(id);
            if (!found.ok) {
                return Result.err(found.error);
            }
            const project = found.value;
            if (project != null) {
                const deleted = await projectRepository.isDeleted(id);
                if (!deleted.ok) {
                    return Result.err(deleted.error);
                }
                if (!deleted.value) {
                    // agent config 在事务外读（绑根连接的仓储不能带进事务）。
                    const agentConfig = await projectRepository.getAgentConfig(id);
                    if (!agentConfig.ok) {
                        return Result.err(agentConfig.error);
                    }
                    const agentConfigJson = agentConfig.value;
                    // 副本行带上源项目的 agent config，建目录行、拷两棵树、拷技能注册表行、播种 live head revision，同一事务。
                    const copied = await this.transactional(async (self) => {
                        const scopedProjectRepository = self.container.get("projectRepository");
                        const existing = await scopedProjectRepository.list();
                        if (!existing.ok) {
                            return Result.err(existing.error);
                        }
                        // 副本名「原名_N」：取第一个未被占用的序号。
                        const copy = new Project(NumberedTitle.next(existing.value.map((p) => p.name), project.name));
                        const inserted = await scopedProjectRepository.insert(copy, agentConfigJson);
                        if (!inserted.ok) {
                            return Result.err(inserted.error);
                        }
                        // 副本同样先落三级同构目录行（空项目复制后文件浏览器也要能看到它），
                        // 再做整树拷贝（copyTree 目录段跳过源根自身，目标根行由本步建出）。
                        let dirsReady: Result<void, AppError> = Result.ok(undefined);
                        for (const dir of VfsRoots.projectDirs(copy.id)) {
                            dirsReady = await self.container.get("vfsManager").ensureDir(dir);
                            if (!dirsReady.ok) {
                                break;
                            }
                        }
                        if (dirsReady.ok) {
                            // 统一路径模型：项目模板 workplace 与 meta 各按绝对前缀整树拷贝
                            //（D1：项目复制携带技能文件）；注册表行不往 VFS，需按 scope_key 显式复制。
                            const workplaceCopied = await self.container.get("vfsTreeManager").copy({ from: VfsRoots.projectWorkplace(project.id), to: VfsRoots.projectWorkplace(copy.id) });
                            if (!workplaceCopied.ok) {
                                return Result.err(workplaceCopied.error);
                            }
                            const metaCopied = await self.container.get("vfsTreeManager").copy({ from: VfsRoots.projectMeta(project.id), to: VfsRoots.projectMeta(copy.id) });
                            if (!metaCopied.ok) {
                                return Result.err(metaCopied.error);
                            }
                            const rulesCopied = await self.container.get("skillRegisterRepository").copyScopeRules(`project:${project.id}`, `project:${copy.id}`);
                            if (!rulesCopied.ok) {
                                return Result.err(rulesCopied.error);
                            }
                            return Result.ok(copy);
                        }
                        return Result.err(dirsReady.error);
                    });
                    return copied;
                }
            }
            return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
        } finally {
            this.copyingIds.delete(id);
        }
    }

    /** §5.3 编排收口：项目清单读口（api/service/project/impl/project.service.ts 的 list 逐字搬入）：单次读，不开事务。 */
    async list(): Promise<Result<Project[], AppError>> {
        return this.container.get("projectRepository").list();
    }

    /** §5.3 编排收口：项目单读 + 已删守卫（api/service/project/impl/project.service.ts 的 get 逐字搬入）：两次单读，不开事务。 */
    async getById(id: string): Promise<Result<Project, AppError>> {
        const projectRepository = this.container.get("projectRepository");
        const found = await projectRepository.findById(id);
        if (!found.ok) {
            return Result.err(found.error);
        }
        const notFound = new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id });
        if (found.value != null) {
            const deleted = await projectRepository.isDeleted(id);
            if (!deleted.ok) {
                return Result.err(deleted.error);
            }
            return deleted.value ? Result.err(notFound) : Result.ok(found.value);
        }
        return Result.err(notFound);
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
                if (!updated.ok) {
                    return Result.err(updated.error);
                }
                if (!updated.value) {
                    return Result.err(new AppError("CHAT_NOT_FOUND", { detail: `project not found: ${id}`, kind: "project", id }));
                }
                return Result.ok(new Project(project.id, trimmed, project.createdAtMs, updatedAtMs));
            }
            return existing;
        }
        return Result.err(new AppError("CHAT_INVALID_ARGUMENT", { detail: "project name must not be empty" }));
    }
}
