/**
 * 启动时的后台收尾：扫掉项目图标功能的存量数据（emoji 键 + 图标文件——桌面端
 * 删除项目不经过手机，功能已删后这些数据只剩这里能清，故常驻；重复执行无副作用），
 * 再续做中断的异步复制。已删项目/会话的清理不再在这里触发——core bootstrap 事务
 * 外段的 Maintenance.runAllAtStartup 含 purge-deleted 任务，启动时全跑一遍承接。
 * 任何一步失败只记录，不影响启动。
 */
import {Result} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/common';
import {AppImagePaths} from '@/lib/utils/icons/app-image-paths';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import type {SessionPort} from '@/lib/repository/session/port/session.port';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';

const log = LogFactory.create('projects.startup-cleanup');

/** 项目图标 emoji 键的历史前缀（KKV 模块 nm-mobile-ui，键名拼项目 id）；功能已删，仅扫尾持有。 */
const PROJECT_ICON_EMOJI_KEY_PREFIX = 'projectIconEmoji.';

export const StartupCleanupManager = {
    async run(sessions: Pick<SessionPort, 'resumeCopies'>, appUi: UiPrefStore, fileIo: FileIoPort): Promise<void> {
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

        const resumed = await sessions.resumeCopies().catch((error: unknown) => Result.err(error));
        if (!resumed.ok) {
            log.warn('startup resume copies failed', {error: resumed.error});
        }
    },
} as const;
