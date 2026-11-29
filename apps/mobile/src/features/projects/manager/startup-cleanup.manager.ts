/**
 * 启动时的后台清理：接着清上次没清完的已删项目，再扫掉不属于任何在用项目的图标文件
 * （桌面端或命令行删除项目不经过手机，图标会残留）。任何一步失败只记录，不影响启动。
 */
import {Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import {APP_IMAGE_EXT} from '@/lib/app-images/app-image-paths';
import {ProjectIconRepository} from '../repository/project-icon.repository';
import type {ProjectRepository} from '../repository/project.repository';

const log = LogFactory.create('projects.startup-cleanup');

export namespace StartupCleanupManager {
    export async function run(repo: ProjectRepository): Promise<void> {
        const purged = await Result.attemptAsync(() => repo.purgeDeleted());
        const purgeResult = purged.ok ? purged.value : Result.err(purged.error);
        if (!purgeResult.ok) {
            log.warn('startup purge failed', {error: purgeResult.error});
        }

        const iconFiles = await ProjectIconRepository.list();
        if (!iconFiles.ok) {
            log.warn('startup icon sweep skipped', {error: iconFiles.error});
            return;
        }
        const alive = await Result.attemptAsync(() => repo.list());
        // 项目列表读不到时一个文件都不删：宁可留孤儿，不能误删在用项目的图标。
        if (!alive.ok) {
            log.warn('startup icon sweep skipped', {error: alive.error});
            return;
        }
        const aliveIds = new Set(alive.value.map(project => project.id));
        for (const file of iconFiles.value) {
            const projectId = file.slice(0, -APP_IMAGE_EXT.length);
            if (!file.endsWith(APP_IMAGE_EXT) || aliveIds.has(projectId)) {
                continue;
            }
            const removed = await ProjectIconRepository.remove(projectId);
            if (!removed.ok) {
                log.warn('startup icon remove failed', {
                    projectId,
                    error: removed.error,
                });
            }
        }
    }
}
