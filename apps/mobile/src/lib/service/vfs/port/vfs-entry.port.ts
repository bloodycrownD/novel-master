/**
 * 文件条目写操作编排服务端口：删除 / 改名 / 新建 / 批量移动（保护路径校验、自交
 * 与祖先拦截、规则迁移、批次末 composer 状态刷新）与 workplace 规则切换。R4 规则
 * 族经 vfsRepo 仓储行（core WorkplaceRuleOps 编排），会话通道经 userVfsTurnManager
 * 行。调用方只传业务参数（workplace 归属用可空根路径），实现不持 runtime（住
 * `impl/vfs-entry.service.ts`）。
 */
import {type AppError, type Result} from '@novel-master/core/common';
import {type InclusionMode, type SetDirRuleInput} from '@novel-master/core/model/workplace';
import {type DefaultWorkplaceService} from '@novel-master/core/service/workplace';
import type {VfsPort} from '@/lib/repository/vfs/port/vfs.port';
import type {UserVfsTurnRepo} from '@/lib/repository/vfs/port/user-vfs-turn.port';
import type {ExecuteSessionUserVfsOpOptions, UserVfsTurnService} from './user-vfs-turn.port';

/** vfsEntries 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsEntries 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsEntryServiceDeps {
    /** 工作区服务工厂：R4 规则族的 workplace 切片按 workplaceRootPath 现建（镜像 runtime.workplace）。 */
    readonly workplace: (rootPath: string) => DefaultWorkplaceService;
    /** VFS 仓储（登记行 vfsRepo）：非会话通道的删除 / 新建与 R4 规则族编排收口。 */
    readonly vfsRepo: VfsPort;
    /** 会话写入通道编排（登记行 userVfsTurnManager）：会话域 userVfsTurn 分支与批次末投影经它。 */
    readonly userVfsTurnManager: UserVfsTurnService;
    /** userVfsTurn 仓储（登记行 userVfsTurnRepo）：会话通道删除的 R4 补偿编排收口。 */
    readonly userVfsTurnRepo: UserVfsTurnRepo;
}

/** {@link VfsEntryService.deleteEntry} 的参数。 */
export type DeleteEntryParams = {
    readonly path: string;
    readonly recursive?: boolean;
    readonly useUserVfsTurn: boolean;
    /** 传入且 useUserVfsTurn 时走会话 userVfsTurn 删除通道（R4 补偿编排一体完成规则清理）。 */
    readonly sessionId?: string;
    /** 所在浏览器子树的根（规则清理的 workplace 构造形参；缺省退化为 path 自身）。 */
    readonly workplaceRootPath?: string;
    /** toast 出口：保留 hook 现有传参形状（会话通道清理已并入核心补偿编排）。 */
    readonly notify?: (message: string) => void;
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

/** {@link VfsEntryService.createFile} / {@link VfsEntryService.createDirectory} 的参数。 */
export type CreateEntryParams = {
    /** 所在工作区子树根：传入且带 dirRule 时随建默认规则；非工作区宿主不传。 */
    readonly workplaceRootPath?: string;
    readonly sessionId?: string;
    readonly useUserVfsTurn: boolean;
    readonly path: string;
    /** 新建目录时随建默认规则（workplaceRootPath 在场才传；表单映射归 lib/logic/vfs/dir-rule-form）。 */
    readonly dirRule?: SetDirRuleInput;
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
   * 删除。非会话通道把 cleanupRules 传进 core：规则清理与删除落在同一事务，清理
   * 失败整个事务回滚（删除失败 → 调用方既有失败提示，列表不变）。userVfsTurn 写入
   * 通道经核心 deleteEntryWithRulesCleanup 补偿编排（删后补 deleteRules 一体）。
   */
    deleteEntry(p: DeleteEntryParams): Promise<Result<void, unknown>>;
    /**
   * 改名（文件或目录）。R4 migrateRulesForRename 编排：kind 判定 → 通道分派移动
   * （会话通道经 userVfsTurnManager）→ 目录迁移 worktree 规则（批量时由调用方以
   * `options.skipComposerStatusRefresh` 合并批次末投影）。
   */
    renameEntry(p: RenameEntryParams): Promise<Result<void, unknown>>;
    createFile(p: CreateEntryParams): Promise<Result<void, unknown>>;
    /** 新建目录：workplace 在场时随建默认规则（Core merge 语义，表单由调用方映射）。 */
    createDirectory(p: CreateEntryParams): Promise<Result<void, unknown>>;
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
