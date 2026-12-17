/**
 * 启动时的后台收尾：扫掉项目图标功能的存量数据（emoji 键 + 图标文件——桌面端
 * 删除项目不经过手机，功能已删后这些数据只剩这里能清，故常驻；重复执行无副作用），
 * 再续做中断的异步复制。已删项目/会话的清理不在这里触发——删除只做标记，数据
 * 留到用户手动点「数据清理」才真删，启动不再自动清。
 * 任何一步失败只记录，不影响启动。
 */
import {Result} from '@novel-master/core/common';
import {LogFactory} from '@novel-master/core/common';
import {Container} from '@/lib/container';
import {AppImagePaths} from '@/lib/utils/icons/app-image-paths';
import type {FileIoPort} from '@/lib/repository/file-io/port/file-io.port';
import type {SessionService} from '@/api/session/session.service';
import type {UiPrefStore} from '@/lib/repository/ui-pref/port/ui-pref.port';

const log = LogFactory.create('projects.startup-cleanup');

/** 项目图标 emoji 键的历史前缀（KKV 模块 nm-mobile-ui，键名拼项目 id）；功能已删，仅扫尾持有。 */
const PROJECT_ICON_EMOJI_KEY_PREFIX = 'projectIconEmoji.';

/**
 * 启动收尾管理器（登记行 startupCleanupManager，行体 = new 本类；原模块级静态对象
 * 随对象装配拍板②补成类）：sessions / appUi / fileIo 三个依赖改类内取值属性
 * （登记行 sessionService / uiPref / fileIoRepository，调用时才查登记表），run() 只收无参调用。
 */
export class StartupCleanupManager {
    /** 会话服务：中断的复制续做口。 */
    private get sessions(): Pick<SessionService, 'resumeCopies'> {
        return Container.get('sessionService');
    }

    /** UI 偏好仓储（登记行 uiPrefRepository）：项目图标 emoji 键扫尾。 */
    private get appUi(): UiPrefStore {
        return Container.get('uiPrefRepository');
    }

    /** 文件机制（登记行 fileIoRepository）：项目图标目录清空。 */
    private get fileIo(): FileIoPort {
        return Container.get('fileIoRepository');
    }

    async run(): Promise<void> {
        // 图标扫尾（功能已删的存量清理）：emoji 键写空（KKV 口没有 delete，写空串即未设置）
        // + 图标目录清空；目录不存在即无事可做。失败只告警，重复执行无副作用。
        try {
            const keys = await this.appUi.listKeys();
            if (!keys.ok) {
                log.warn('startup icon key sweep failed', {error: keys.error});
            } else {
                for (const key of keys.value) {
                    if (key.startsWith(PROJECT_ICON_EMOJI_KEY_PREFIX)) {
                        const cleared = await this.appUi.set(key, '');
                        if (!cleared.ok) {
                            log.warn('startup icon key clear failed', {key, error: cleared.error});
                        }
                    }
                }
            }
        } catch (error) {
            log.warn('startup icon key sweep failed', {error});
        }
        try {
            const fs = this.fileIo.blobFs();
            const dir = AppImagePaths.projectIconDir(fs.dirs.DocumentDir);
            if (await fs.exists(dir)) {
                for (const file of (await fs.ls(dir)) ?? []) {
                    await fs.unlink(`${dir}/${file}`);
                }
            }
        } catch (error) {
            log.warn('startup icon file sweep failed', {error});
        }

        const resumed = await this.sessions.resumeCopies().catch((error: unknown) => Result.err(error));
        if (!resumed.ok) {
            log.warn('startup resume copies failed', {error: resumed.error});
        }
    }
}
