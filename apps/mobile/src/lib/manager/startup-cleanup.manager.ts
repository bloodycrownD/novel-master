/**
 * 启动时的后台清理：接着清上次没清完的已删项目，再扫掉不属于任何在用项目的图标文件
 * 与 emoji 图标键（桌面端或命令行删除项目不经过手机，图标会残留），最后清上次没清完的
 * 已删会话、续做中断的异步复制（与 core purgeDeleted / resumeCopies 的宿主触发点对应）。
 * 任何一步失败只记录，不影响启动。
 */
import type {ChatProject} from '@novel-master/core/chat';
import {Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import type {AppUiPreferences} from '@/storage/app-ui-prefs';
import {APP_IMAGE_EXT} from '@/lib/app-images/app-image-paths';
import {ProjectIconRepository} from '../repository/project-icon.repository';
import type {ProjectRepository} from '../repository/project.repository';
import type {SessionRepository} from '../repository/session.repository';

const log = LogFactory.create('projects.startup-cleanup');

export namespace StartupCleanupManager {
    export async function run(repo: ProjectRepository, sessions: Pick<SessionRepository, 'purgeDeleted' | 'resumeCopies'>, appUi: AppUiPreferences | null | undefined): Promise<void> {
        const purged = await Result.attemptAsync(() => repo.purgeDeleted());
        const purgeResult = purged.ok ? purged.value : Result.err(purged.error);
        if (!purgeResult.ok) {
            log.warn('startup purge failed', {error: purgeResult.error});
        }

        const alive = await Result.attemptAsync(() => repo.list());
        // 项目列表读不到时图标一个都不删，但会话清理照跑：两者互不阻断。
        const iconSweep = await sweepIconFiles(alive, appUi);
        if (!iconSweep.ok) {
            log.warn('startup icon sweep skipped', {error: iconSweep.error});
        }

        // 业务失败沿 Result、意外抛错兜成 Result.err（原 attemptAsync 的双通道口径），只记录不阻断。
        const sessionPurged = await sessions.purgeDeleted().catch((error: unknown) => Result.err(error));
        if (!sessionPurged.ok) {
            log.warn('startup session purge failed', {error: sessionPurged.error});
        }
        const resumed = await sessions.resumeCopies().catch((error: unknown) => Result.err(error));
        if (!resumed.ok) {
            log.warn('startup resume copies failed', {error: resumed.error});
        }
    }

    /**
   * 图标文件与 emoji 键扫尾；文件扫尾失败只跳过文件段，emoji 键扫尾照跑。
   * appUi 未就绪时没有 emoji 键可扫，跳过 emoji 段（文件扫尾已跑过）。
   */
    // nm-style: keep-local — 图标文件 + emoji 键两段扫尾的完整流程，内联会淹没启动清理主干
    async function sweepIconFiles(alive: Result<ChatProject[], unknown>, appUi: AppUiPreferences | null | undefined): Promise<Result<void, unknown>> {
        if (!alive.ok) {
            return Result.err(alive.error);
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

        if (appUi == null) {
            return Result.ok(undefined);
        }
        const emojiIds = await ProjectIconRepository.listEmojiProjectIds(appUi);
        if (!emojiIds.ok) {
            log.warn('startup emoji key sweep skipped', {error: emojiIds.error});
            return Result.ok(undefined);
        }
        for (const projectId of emojiIds.value) {
            if (aliveIds.has(projectId)) {
                continue;
            }
            const cleared = await ProjectIconRepository.clearEmoji(appUi, projectId);
            if (!cleared.ok) {
                log.warn('startup emoji key clear failed', {projectId, error: cleared.error});
            }
        }
        return Result.ok(undefined);
    }
}
