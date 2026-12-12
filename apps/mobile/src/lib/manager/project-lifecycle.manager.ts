/**
 * 项目删除流程：标记 → 清内存 → 删图标文件 → 后台清理。
 * 数据清理不在这里做：标记之后项目对界面已经不存在，真正的级联删除由后台的 purgeDeleted 完成。
 */
import {ErrorCodes, Result, type AppError} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/common';
import {Services} from '@/lib/service/registry';
import type {ProjectPort} from '@/lib/repository/project/port/project.port';

const log = LogFactory.create('projects.lifecycle');

/** 删除请求最终怎么收场：成功、忙碌被拒、其他失败。 */
export type ProjectDeleteVerdict =
    | {kind: 'deleted'}
    | {kind: 'ignored'}
    | {kind: 'busy'}
    | {kind: 'failed'; error: AppError};

/** 服务层向 manager 注入的运行时上下文：会话流管理的遗忘口与两个会话级缓存。 */
export type ProjectEvictContext = {
    forgetSession: (sessionId: string) => void;
    clearViewCacheByProject: (projectId: string) => void;
    clearScrollCacheByProject: (projectId: string) => void;
};

/** 删除中的项目 id（进程级锁槽，收在本模块内）；标记请求返回前重复触发直接忽略。 */
const deletingIds = new Set<string>();

/** 清空已删除项目在内存里的缓存：遗忘其全部会话（含逐层子会话）+ 清 per-project 视图与滚动缓存；失败只告警。 */
async function evictProjectCaches(repo: ProjectPort, ctx: ProjectEvictContext, ids: readonly string[]): Promise<void> {
    for (const projectId of ids) {
        // 顶层会话 + 逐层子会话（已标记删除的项目仍列得出来：仓储 findById 不过滤）。
        const sessionIds: string[] = [];
        const top = await repo.listSessions(projectId);
        if (top.ok) {
            const queue = top.value.map(session => session.id);
            while (queue.length > 0) {
                const id = queue.shift() as string;
                sessionIds.push(id);
                const children = await repo.listChildSessions(id);
                if (children.ok) {
                    queue.push(...children.value.map(session => session.id));
                }
            }
        } else {
            log.warn('project evict: list sessions failed', {projectId, error: top.error});
        }
        for (const sessionId of sessionIds) {
            ctx.forgetSession(sessionId);
        }
        ctx.clearViewCacheByProject(projectId);
        ctx.clearScrollCacheByProject(projectId);
    }
}

/**
 * 项目删除流程管理器（登记行 projectLifecycleManager，行体 = new 本类；原模块级
 * 静态对象随对象装配拍板②补成类）：repo 依赖改类内取值属性（登记行 projectRepo，
 * 调用时才查登记表）；进程级锁 deletingIds 住模块 holder——与原进程级单例一致，
 * 跨 install 换代保留。
 */
export class ProjectLifecycleManager {
    /** 项目仓储（登记行 projectRepo）：调用时才查登记表，不攥本代实例。 */
    private get repo(): ProjectPort {
        return Services.get('projectRepo');
    }

    // nm-style: keep-public — spec：删除流程（标记 → 清内存 → 图标 → 后台清理）定在 manager，
    // 唯一调用方是 service.deleteMany；内联等于让 service 持有流程。
    /** 标记后立即返回；清内存与后台清理在后台自己跑（purge-deleted 任务由 core 删除事务提交后自行安排）。忙碌与失败原样带回，由调用方决定提示与界面状态。 */
    async deleteFlow(ctx: ProjectEvictContext, ids: readonly string[]): Promise<ProjectDeleteVerdict> {
        if (ids.some(id => deletingIds.has(id))) {
            return {kind: 'ignored'};
        }
        for (const id of ids) {
            deletingIds.add(id);
        }
        let marked: Result<void, AppError>;
        try {
            marked = await this.repo.markDeleted(ids);
        } finally {
            // 标记请求已经返回（无论成败），锁的使命完成；重复触发由 service 的语义兜住。
            for (const id of ids) {
                deletingIds.delete(id);
            }
        }
        if (!marked.ok) {
            // PROJECT_BUSY：项目下有会话正在生成，什么都不改，由调用方提示且界面状态不变。
            const busy = marked.error.key === 'PROJECT_BUSY' && marked.error.code === ErrorCodes.PROJECT_BUSY.code;
            return busy ? {kind: 'busy'} : {kind: 'failed', error: marked.error};
        }
        // 标记一提交项目对界面就不存在了：清内存与后台清理都不等，调用方立刻去刷新界面。
        void evictProjectCaches(this.repo, ctx, ids).catch(error => {
            log.warn('project evict failed', {error});
        });
        return {kind: 'deleted'};
    }
}
