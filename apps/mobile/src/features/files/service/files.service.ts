/**
 * features/files 的唯一出口：供其它功能做程序化文件操作（文件编辑器的会话
 * 保存、技能页的 ZIP 导出与字节拾取）。包 manager 与 repository，返回 Result；
 * 本功能之外不得引 features/files 的其它内部文件。
 */
import {type AppError, Result} from '@novel-master/core/errors';
import type {VfsScope, VfsService} from '@novel-master/core/vfs';
import type {MobileNovelMasterRuntime} from '@/runtime/types';
import {VfsZipService} from '@/lib/repository/vfs-io.repository';
import {UserVfsTurnManager} from '@/lib/manager/user-vfs-turn.manager';

export namespace FilesService {
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    export async function sessionSaveFile(p: {runtime: MobileNovelMasterRuntime; sessionId: string; vfs: VfsService; path: string; content: string; lastKnownContent?: string | null}): Promise<Result<void, unknown>> {
        return UserVfsTurnManager.sessionSaveFile(p);
    }

    /** 选 zip + 拷入缓存 + 读字节（技能包导入预检用）；用户取消返回 null。 */
    export function pickBytes(): Promise<Result<Uint8Array | null, AppError>> {
        return VfsZipService.pickBytes();
    }

    /** 导出 VFS 子树为 ZIP（经系统「另存为」；用户取消返回 'cancelled'）。 */
    export function exportZip(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: {directoryPath?: string; fileName?: string} = {}): Promise<Result<'saved' | 'cancelled', AppError>> {
        return VfsZipService.exportZip(runtime, scope, options);
    }
}
