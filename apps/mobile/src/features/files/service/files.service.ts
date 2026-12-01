/**
 * features/files 的唯一出口：供其它功能做程序化文件操作（文件编辑器的会话
 * 保存、技能页的 ZIP 导出与字节拾取）。包 manager 与 repository，返回 Result；
 * 本功能之外不得引 features/files 的其它内部文件。
 */
import {type AppError, Result} from '@novel-master/core/errors';
import type {VfsScope, VfsService} from '@novel-master/core/vfs';
import type {MobileNovelMasterRuntime} from '@/runtime/types';
import {VfsIoRepository} from '@/lib/repository/vfs-io.repository';
import {UserVfsTurnManager} from '@/lib/manager/user-vfs-turn.manager';

export namespace FilesService {
    /** 会话 scope：保存文件经 userVfsTurn（含锚点 diff 与外部漂移检测）。 */
    export async function sessionSaveFile(p: {runtime: MobileNovelMasterRuntime; sessionId: string; vfs: VfsService; path: string; content: string; lastKnownContent?: string | null}): Promise<Result<void, unknown>> {
        return UserVfsTurnManager.sessionSaveFile(p);
    }

    /** 选 zip + 拷入缓存 + 读字节 + 归档检查（技能包导入预检用）；用户取消返回 null。 */
    // nm-style: keep-public — features/files 的功能出口：NewSkillModal（components/skills）按依赖方向只经 service 互引，不直引 lib/repository
    export async function pickBytes(): Promise<Result<Uint8Array | null, AppError>> {
        const picked = await VfsIoRepository.pickImportBytes('zip');
        if (!picked.ok) {
            return Result.err(picked.error);
        }
        return Result.ok(picked.value == null ? null : picked.value.bytes);
    }

    /** 导出 VFS 子树为 ZIP（经系统「另存为」；用户取消返回 'cancelled'）。 */
    export function exportZip(runtime: MobileNovelMasterRuntime, scope: VfsScope, options: {directoryPath?: string; fileName?: string} = {}): Promise<Result<'saved' | 'cancelled', AppError>> {
        return VfsIoRepository.exportBytes({io: runtime.vfsIo, runtime, scope, format: 'zip', path: options.directoryPath ?? '/', ...(options.fileName != null ? {fileName: options.fileName} : {})});
    }
}
