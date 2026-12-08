/**
 * 文件条目写操作编排服务端口：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交
 * 与祖先拦截、规则迁移、批次末 composer 状态刷新）与 workplace 规则切换。会话域
 * userVfsTurn 分支经 UserVfsTurnManager。core 服务对象由调用方（hook / service）
 * 以参数注入，实现不持 runtime（住 `impl/vfs-entry.service.ts`）。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import {type VfsService} from '@novel-master/core/service/vfs';
import {type InclusionMode, type SetDirRuleInput} from '@novel-master/core/model/workplace';
import {type WorkplaceService} from '@novel-master/core/service/workplace';
import type {MobileNovelMasterRuntime} from '@/lib/manager/runtime.port';
import type {ExecuteSessionUserVfsOpOptions} from './user-vfs-turn.port';

/** {@link VfsEntryManager.deleteEntry} 的参数。 */
export type DeleteEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道；规则清理按它构造 workplace。 */
    readonly sessionId?: string;
    /** 所在浏览器子树的根（规则清理的 workplace 构造形参；缺省退化为 path 自身）。 */
    readonly rootPath?: string;
    /** toast 出口：规则清理失败（删除已成功、不能报删除失败）时提示，弹 toast 归 hook。 */
    readonly notify?: (message: string) => void;
};

/** {@link VfsEntryManager.renameEntry} 的参数。 */
export type RenameEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly oldPath: string;
    readonly newPath: string;
    readonly isDir: boolean;
    readonly options?: ExecuteSessionUserVfsOpOptions;
    /** toast 出口：目录改名本体已成功、规则迁移失败时提示，不推翻改名。 */
    readonly notify?: (message: string) => void;
};

/** {@link VfsEntryManager.createFile} / {@link VfsEntryManager.createDirectory} 的参数。 */
export type CreateEntryParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
    /** 新建目录时随建默认规则（workplace 在场才传；表单映射归 lib/logic/vfs/dir-rule-form）。 */
    readonly dirRule?: SetDirRuleInput;
};

/** {@link VfsEntryManager.moveBatch} 的参数。 */
export type MoveBatchParams = {
    readonly runtime: MobileNovelMasterRuntime;
    readonly vfs: VfsService;
    readonly workplace?: WorkplaceService | null;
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
   * 删除。非会话通道把 cleanupRules 传进 core：规则清理与删除落在同一事务，清理
   * 失败整个事务回滚（删除失败 → 调用方既有失败提示，列表不变）。userVfsTurn 写入
   * 通道不经 VfsService.delete 事务，规则清理仍在删除后执行，改为检查 Result、
   * 失败提示（删除已生效，不能报删除失败）。
   */
    deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>>;
    /**
   * 改名（文件或目录）。目录改名会迁移 worktree 规则（批量时由调用方以
   * `options.skipComposerStatusRefresh` 合并批次末投影）；迁移失败只提示不推翻
   * 改名（改名本体已成功），改名本身的失败沿 Result 接力，文案由调用方统一走
   * formatVfsForUser。
   */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>>;
    createFile(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /** Cycle file inclusion auto → show → hide；规则写失败沿 Result 上行，由调用方提示。 */
    cycleFileInclusion(workplace: WorkplaceService, path: string, currentMode: InclusionMode): Promise<Result<InclusionMode, AppError>>;
    /** Toggle directory rule on/off; root directory cannot be disabled（根目录锁定守卫沿 Result.err 上行）. */
    toggleDirRuleEnabled(workplace: WorkplaceService, dirPath: string, currentlyEnabled: boolean): Promise<Result<boolean, AppError>>;
    /**
   * 批量移动：逐项保护路径校验、自交与祖先拦截、目录改名迁移规则并回报当前目录
   * 重映射；批量时跳过每次 op 后的 composer 投影，批次末统一刷一次。单项失败计
   * skipped 并 toast，不中断批次；汇总文案归 hook（reload 后统一出）。
   */
    moveBatch(p: MoveBatchParams): Promise<{moved: number; skipped: number}>;
}
