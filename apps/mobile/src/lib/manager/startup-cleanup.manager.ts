/**
 * 启动时的后台清理：先清上次没清完的已删项目，再清上次没清完的已删会话、续做中断的异步复制（与 core purgeDeleted / resumeCopies 的宿主触发点对应）。
 * 任何一步失败只记录，不影响启动。
 */
import type {ChatProject} from '@novel-master/core/chat';
import {Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import type {ProjectRepository} from '@/lib/repository/impl/project.repository';
import type {SessionRepository} from '@/lib/repository/impl/session.repository';

const log = LogFactory.create('projects.startup-cleanup');

export namespace StartupCleanupManager {
    export async function run(repo: ProjectRepository, sessions: Pick<SessionRepository, 'purgeDeleted' | 'resumeCopies'>, ): Promise<void> {
        const purged = await repo.purgeDeleted().catch((error: unknown) => Result.err(error));
        if (!purged.ok) {
            log.warn('startup purge failed', {error: purged.error});
        }

        const sessionPurged = await sessions.purgeDeleted().catch((error: unknown) => Result.err(error));
        if (!sessionPurged.ok) {
            log.warn('startup session purge failed', {error: sessionPurged.error});
        }
        const resumed = await sessions.resumeCopies().catch((error: unknown) => Result.err(error));
        if (!resumed.ok) {
            log.warn('startup resume copies failed', {error: resumed.error});
        }
    }
}
