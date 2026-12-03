/**
 * 启动时的后台清理：先清上次没清完的已删项目，再扫掉项目图标功能的存量数据
 * （emoji 键 + 图标文件——桌面端或命令行删除项目不经过手机，功能已删后这些数据
 * 只剩这里能清，故常驻；重复执行无副作用），最后清上次没清完的已删会话、续做
 * 中断的异步复制（与 core purgeDeleted / resumeCopies 的宿主触发点对应）。
 * 任何一步失败只记录，不影响启动。
 */
import {Result} from '@novel-master/core/errors';
import {LogFactory} from '@novel-master/core/log';
import {AppImagePaths} from '@/lib/icons/app-image-paths';
import type {FileIoPort} from '@/lib/repository/port/file-io.port';
import type {ProjectPort} from '@/lib/repository/port/project.port';
import type {SessionPort} from '@/lib/repository/port/session.port';
import type {UiPrefStore} from '@/lib/repository/port/ui-pref.port';

const log = LogFactory.create('projects.startup-cleanup');

/** 项目图标 emoji 键的历史前缀（KKV 模块 nm-mobile-ui，键名拼项目 id）；功能已删，仅扫尾持有。 */
const PROJECT_ICON_EMOJI_KEY_PREFIX = 'projectIconEmoji.';

export namespace StartupCleanupManager {
    export async function run(repo: ProjectPort, sessions: Pick<SessionPort, 'purgeDeleted' | 'resumeCopies'>, appUi: UiPrefStore, fileIo: FileIoPort): Promise<void> {
        const purged = await repo.purgeDeleted().catch((error: unknown) => Result.err(error));
        if (!purged.ok) {
            log.warn('startup purge failed', {error: purged.error});
        }

        // 图标扫尾（功能已删的存量清理）：emoji 键写空（KKV 口没有 delete，写空串即未设置）
        // + 图标目录清空；目录不存在即无事可做。失败只告警，重复执行无副作用。
        try {
            for (const key of await appUi.listKeys()) {
                if (key.startsWith(PROJECT_ICON_EMOJI_KEY_PREFIX)) {
                    await appUi.set(key, '');
                }
            }
        } catch (error) {
            log.warn('startup icon key sweep failed', {error});
        }
        try {
            const fs = fileIo.blobFs();
            const dir = AppImagePaths.projectIconDir(fs.dirs.DocumentDir);
            if (await fs.exists(dir)) {
                for (const file of (await fs.ls(dir)) ?? []) {
                    await fs.unlink(`${dir}/${file}`);
                }
            }
        } catch (error) {
            log.warn('startup icon file sweep failed', {error});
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
