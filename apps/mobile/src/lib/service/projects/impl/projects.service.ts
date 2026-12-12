/**
 * 项目域服务实现：侧边栏的唯一出口——页面与 hooks 只调这里。端口面见
 * `../port/projects.port.ts`。
 */
import {Result, type AppError} from '@novel-master/core/common';
import {Services} from '@/lib/service/registry';
import {SessionViewCache} from '@/lib/logic/chat/chat-session-view-cache';
import {ChatTranscriptScrollCache} from '@/lib/logic/chat/chat-transcript-scroll-cache';
import type {ProjectCopyOutcome, ProjectEvictContext} from '@/lib/model/projects/project-ops';
import type {ProjectsService as ProjectsPort} from '../port/projects.port';

/** 正在复制中的项目 id（进程级单例槽，跨实例共享）；复制是同步事务，未完成前重复触发直接忽略。 */
const copyLocks = {copyingIds: new Set<string>()};

// nm-style: keep-public — spec：service 是页面的唯一出口；内联会把
// repo / evictCtx 的装配搬进宿主 hook，破坏「页面 → service → manager → repository」分层。
/** 侧边栏的唯一出口：页面与 hooks 只调这里。 */
export class ProjectsService implements ProjectsPort {
    // 依赖全部取值属性：项目仓储走登记行 projectRepo，core 项目服务走条目 projects，项目删除流程走管理器行 projectLifecycleManager（对象装配拍板②：原静态对象改类，repo 依赖收进类内取值属性），调用时才查登记表。
    private get projectRepo() {
        return Services.get('projectRepo');
    }
    private get projects() {
        return Services.get('projects');
    }
    private get projectLifecycleManager() {
        return Services.get('projectLifecycleManager');
    }

    // 清内存上下文（本服务的私有装配）：闭包调用时才查登记表（runtime 重建后读到的是新代 manager），构造期不攥任何实例。
    private readonly evictCtx: ProjectEvictContext = {
        forgetSession: sessionId => this.sessionStreamUnitManager.forgetSession(sessionId),
        clearViewCacheByProject: projectId =>
            SessionViewCache.clearByProject(projectId),
        clearScrollCacheByProject: projectId =>
            ChatTranscriptScrollCache.clearByProject(projectId),
    };

    private get sessionStreamUnitManager() {
        return Services.get('sessionStreamUnitManager');
    }

    list() { return this.projectRepo.list(); }
    get(id: string) { return this.projects.get(id); }
    create(name: string) { return this.projectRepo.create(name); }
    rename(id: string, name: string) { return this.projectRepo.rename(id, name); }

    // nm-style: keep-public — evictCtx 是本服务的私有装配：内联进宿主回调等于
    // 让 hook 直接触发 manager 并自建清缓存上下文，绕过 service 分层。
    deleteMany(ids: readonly string[]) {
        return this.projectLifecycleManager.deleteFlow(this.evictCtx, ids);
    }

    async copy(id: string): Promise<Result<ProjectCopyOutcome, AppError>> {
        if (copyLocks.copyingIds.has(id)) {
            return Result.ok('ignored');
        }
        copyLocks.copyingIds.add(id);
        try {
            const copied = await this.projectRepo.copy(id);
            if (!copied.ok) {
                return Result.err(copied.error);
            }
            return Result.ok('copied');
        } finally {
            copyLocks.copyingIds.delete(id);
        }
    }

    copyingProjectIds() { return copyLocks.copyingIds; }
}
