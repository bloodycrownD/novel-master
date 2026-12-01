/**
 * 项目删除流程：标记 → 清内存 → 删图标文件 → 后台清理。
 * 数据清理不在这里做：标记之后项目对界面已经不存在，真正的级联删除由后台的 purgeDeleted 完成。
 */
import {ErrorCodes, Result, type AppError} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import type {ProjectRepository} from '../repository/project.repository';
import {ProjectIconRepository} from '../repository/project-icon.repository';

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

/** 删除流程：标记 → 清内存 → 删图标文件 → 后台清理。 */
export namespace ProjectLifecycleManager {
    /** 删除中的项目 id（进程级锁槽，收在 namespace 内）；标记请求返回前重复触发直接忽略。 */
    const deletingIds = new Set<string>();

    // nm-style: keep-public — spec：删除流程（标记 → 清内存 → 图标 → 后台清理）定在 manager，
    // 唯一调用方是 service.deleteMany；内联等于让 service 持有流程。
    /** 标记后立即返回；清内存与后台清理在后台自己跑。忙碌与失败原样带回，由调用方决定提示与界面状态。 */
    export async function deleteFlow(repo: ProjectRepository, ctx: ProjectEvictContext, appUi: AppUiPreferences | null | undefined, ids: readonly string[]): Promise<ProjectDeleteVerdict> {
        if (ids.some(id => deletingIds.has(id))) {
            return {kind: 'ignored'};
        }
        for (const id of ids) {
            deletingIds.add(id);
        }
        let marked: Result<void, AppError>;
        try {
            marked = await repo.markDeleted(ids);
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
        void (async () => {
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
                const removed = await ProjectIconRepository.remove(appUi, projectId);
                if (!removed.ok) {
                    log.warn('project evict: remove icon failed', {projectId, error: removed.error});
                }
            }
        })()
            .catch(error => {
                log.warn('project evict failed', {error});
            })
            .then(() =>
                // 后台清理（不等待）：业务失败沿 Result、意外抛错兜成 Result.err，都只记录。
                // 清了几个项目无关紧要，core 侧结束时无条件跑 GC。
                repo.purgeDeleted()
                    .catch((error: unknown) => Result.err(error))
                    .then(purged => {
                        if (!purged.ok) {
                            log.warn('project purge failed', {error: purged.error});
                        }
                    }),
            );
        return {kind: 'deleted'};
    }
}
