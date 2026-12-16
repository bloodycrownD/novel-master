/**
 * 文件条目写操作编排服务端口：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交与祖先拦截、
 * 规则迁移、批末 composer 状态刷新）与 workplace 规则切换。直接落盘走手机端文件树服务 `VfsService`
 * （`./vfs.port.ts`，薄转发）；规则族经 vfsRepository 仓储行（core WorkplaceRuleOps 编排），会话通道经
 * userVfsTurnManager 行。调用方只传业务参数，实现不持 runtime（住 `impl/vfs-entry.service.ts`）。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import type {InclusionMode, SetDirRuleInput} from '@novel-master/core/model/workplace';
import type {ExecuteSessionUserVfsOpOptions} from './user-vfs-turn.port';


/** {@link VfsEntryService.deleteEntry} 的入参。 */
export type DeleteEntryParams = {
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道（删后补清规则一体）。 */
    readonly sessionId?: string;
    /** 所在浏览器子树的根（规则清理的 workplace 构造形参；缺省退化为 path 自身）。 */
    readonly workplaceRootPath?: string;
    /** toast 出口：保留 hook 现有传参形状（会话通道清理已并入核心补偿编排）。 */
    readonly notify?: (message: string) => void;
};

/** {@link VfsEntryService.createFile} / {@link VfsEntryService.createDirectory} 的入参。 */
export type CreateEntryParams = {
    /** 所在工作区子树根：传入且带 dirRule 时随建默认目录规则；非工作区处不传。 */
    readonly workplaceRootPath?: string;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
    /** 新建目录时随建默认目录规则（workplaceRootPath 在场才传；表单映射归 lib/logic/vfs/dir-rule-form）。 */
    readonly dirRule?: SetDirRuleInput;
};

/** {@link VfsEntryService.renameEntry} 的参数。 */
export type RenameEntryParams = {
    /** 所在工作区子树根：传入时目录改名的规则迁移按它现建 workplace；非工作区宿主不传（跳过迁移）。 */
    readonly workplaceRootPath?: string;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly oldPath: string;
    readonly newPath: string;
    readonly isDir: boolean;
    readonly options?: ExecuteSessionUserVfsOpOptions;
    /** toast 出口：保留 hook 现有传参形状（迁移失败沿核心 Result.err 回传）。 */
    readonly notify?: (message: string) => void;
};


/** {@link VfsEntryService.moveBatch} 的参数。 */
export type MoveBatchParams = {
    /** 所在工作区子树根：传入时逐项目录改名的规则迁移按它现建 workplace；非工作区宿主不传。 */
    readonly workplaceRootPath?: string;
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
    /** 新建目录：workplace 在场时随建默认目录规则（表单映射由调用方完成）。 */
    createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /**
   * 改名（文件或目录）。R4 migrateRulesForRename 编排：kind 判定 → 通道分派移动
   * （会话通道经 userVfsTurnManager）→ 目录迁移 worktree 规则（批量时由调用方以
   * `options.skipComposerStatusRefresh` 合并批次末投影）。
   */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>>;
    /** Cycle file inclusion auto → show → hide；规则写失败沿 Result 上行，由调用方提示。 */
    cycleFileInclusion(workplaceRootPath: string, path: string, currentMode: InclusionMode): Promise<Result<InclusionMode, AppError>>;
    /** Toggle directory rule on/off; root directory cannot be disabled（根目录锁定守卫沿 Result.err 上行）. */
    toggleDirRuleEnabled(workplaceRootPath: string, dirPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>>;
    /**
   * 批量移动：逐项保护路径校验、自交与祖先拦截、目录改名迁移规则并回报当前目录
   * 重映射；批量时跳过每次 op 后的 composer 投影，批次末统一刷一次。单项失败计
   * skipped 并 toast，不中断批次；汇总文案归 hook（reload 后统一出）。
   */
    moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}>;
}
