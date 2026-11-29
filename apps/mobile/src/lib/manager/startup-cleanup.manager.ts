/**
 * 启动时的后台清理：接着清上次没清完的已删项目，再扫掉不属于任何在用项目的图标文件
 * 与 Material 图标键（桌面端或命令行删除项目不经过手机，图标会残留）。
 * 任何一步失败只记录，不影响启动。
 */
import {Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import {APP_IMAGE_EXT} from '@/lib/app-images/app-image-paths';
import {ProjectIconRepository} from '../repository/project-icon.repository';
import type {ProjectRepository} from '../repository/project.repository';

const log = LogFactory.create('projects.startup-cleanup');

export namespace StartupCleanupManager {
    export async function run(repo: ProjectRepository, appUi: AppUiPreferences | null | undefined): Promise<void> {
        const purged = await Result.attemptAsync(() => repo.purgeDeleted());
        const purgeResult = purged.ok ? purged.value : Result.err(purged.error);
        if (!purgeResult.ok) {
            log.warn('startup purge failed', {error: purgeResult.error});
        }

        const alive = await Result.attemptAsync(() => repo.list());
        // 项目列表读不到时一个文件都不删：宁可留孤儿，不能误删在用项目的图标。
        if (!alive.ok) {
            log.warn('startup icon sweep skipped', {error: alive.error});
            return;
        }
        const aliveIds = new Set(alive.value.map(project => project.id));

        const iconFiles = await ProjectIconRepository.list();
        if (!iconFiles.ok) {
            log.warn('startup icon sweep skipped', {error: iconFiles.error});
        } else {
            for (const file of iconFiles.value) {
                const projectId = file.slice(0, -APP_IMAGE_EXT.length);
                if (!file.endsWith(APP_IMAGE_EXT) || aliveIds.has(projectId)) {
                    continue;
                }
                const removed = await ProjectIconRepository.remove(appUi, projectId);
                if (!removed.ok) {
                    log.warn('startup icon remove failed', {
                        projectId,
                        error: removed.error,
                    });
                }
            }
        }

        // appUi 未就绪时没有 Material 键可扫，跳过（文件扫尾已跑过）。
        if (appUi == null) {
            return;
        }
        const materialIds = await ProjectIconRepository.listMaterialProjectIds(appUi);
        if (!materialIds.ok) {
            log.warn('startup material key sweep skipped', {error: materialIds.error});
            return;
        }
        for (const projectId of materialIds.value) {
            if (aliveIds.has(projectId)) {
                continue;
            }
            const cleared = await ProjectIconRepository.clearMaterial(appUi, projectId);
            if (!cleared.ok) {
                log.warn('startup material key clear failed', {projectId, error: cleared.error});
            }
        }
    }
}
