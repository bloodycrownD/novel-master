/**
 * 文件条目写操作编排服务端口：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与祖先拦截、
 * 批末 composer 状态刷新）。直接落盘走手机端文件树服务 `VfsService`，会话通道经
 * userVfsTurnManager 行。调用方只传业务参数，实现不持 runtime（住 `impl/vfs-entry.service.ts`）。
 */
import {type Result} from '@novel-master/core/common';
import type {ExecuteSessionUserVfsOpOptions} from './user-vfs-turn.port';

/** {@link VfsEntryService.deleteEntry} 的入参。 */
export type DeleteEntryParams = {
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道（删后补清规则一体）。 */
    readonly sessionId?: string;
};

/** {@link VfsEntryService.createFile} / {@link VfsEntryService.createDirectory} 的入参。 */
export type CreateEntryParams = {
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
};

/** {@link VfsEntryService.renameEntry} 的参数。 */
export type RenameEntryParams = {
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly oldPath: string;
    readonly newPath: string;
    readonly options?: ExecuteSessionUserVfsOpOptions;
};

/** {@link VfsEntryService.moveBatch} 的参数。 */
export type MoveBatchParams = {
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly paths: readonly string[];
    readonly targetDir: string;
    readonly kindByPath: ReadonlyMap<string, 'dir' | 'file'>;
    readonly dirPathSet: ReadonlySet<string>;
    readonly currentPath: string;
    readonly isProtectedPath?: (path: string) => string | null;
    /** toast 出口：manager 只产出文案，弹 toast 归 hook。 */
    readonly notify: (message: string) => void;
    /** 目录改名波及当前目录时回报重映射（源目录 → 新目录），界面态归 hook。 */
    readonly onDirRemapped?: (from: string, to: string) => void;
};

export interface VfsEntryService {
    /**
     * 删除。规则跟着条目走，删除时一并清掉，失败整个操作失败；会话通道删后补一次状态条投影。
     */
    deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>>;
    createFile(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /** 新建目录；未设规则时按条目默认规则读取，不需要再写默认规则。 */
    createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /**
     * 改名（文件或目录）：规则随条目移动，不再迁移；会话通道经 userVfsTurnManager。
     */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>>;
    /**
     * 批量移动：逐项保护路径校验、自交与祖先拦截并回报当前目录重映射；批量时跳过
     * 每次 op 后的 composer 投影，批次末统一刷一次。单项失败计 skipped 并 toast，
     * 不中断批次；汇总文案归 hook（reload 后统一出）。
     */
    moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}>;
}
