/** VFS 仓储的契约：带加工口 + core 规则快照刷新（conn 形态）+ R4 规则族包装，实现见 ../impl/vfs.repository.ts。 */
import type {VfsService} from '@novel-master/core/service/vfs';
import type {DefaultWorkplaceService} from '@novel-master/core/service/workplace';
import type {AppError, Result} from '@novel-master/core/common';
import type {TdbcConnection} from '@novel-master/core/driver/tdbc';
import type {InclusionMode, SetDirRuleInput} from '@novel-master/core/model/workplace';

/** workplace 规则族成员消费的切片（core WorkplaceRuleOpsSlice 的本地形状；runtime.workplace 现建实例满足，切片成员全在 core 门面 DefaultWorkplaceService 上）。 */
export type WorkplaceRuleOpsSlice = Pick<DefaultWorkplaceService, 'rootPath' | 'setDirRule' | 'setFileRule' | 'renameRules'>;

/** 会话通道 rename 适配器（core SessionRenameChannel 的本地形状）。 */
export type SessionRenameChannel = (p: {readonly sessionId: string; readonly oldPath: string; readonly newPath: string; readonly skipComposerStatusRefresh?: boolean}) => Promise<Result<void, AppError>>;

/** {@link VfsPort.migrateRulesForRename} 的参数（core MigrateRulesForRenameParams 去掉 vfs 形参——仓储 deps 现建）。 */
export type MigrateRulesForRenameParams = {
    readonly workplace: WorkplaceRuleOpsSlice | null;
    readonly oldPath: string;
    readonly newPath: string;
    readonly isDir?: boolean;
    readonly session?: SessionRenameChannel;
};

/** 批量移动的单项失败（结构化：文案映射留端上）。 */
export type BatchMoveFailure =
    | {readonly path: string; readonly reason: 'self'}
    | {readonly path: string; readonly reason: 'protected'; readonly message: string}
    | {readonly path: string; readonly reason: 'exists'; readonly error: AppError}
    | {readonly path: string; readonly reason: 'error'; readonly error: unknown};

/** {@link VfsPort.moveEntriesBatch} 的参数（core MoveEntriesBatchParams 去掉 vfs 形参——仓储 deps 现建）。 */
export type MoveEntriesBatchParams = {
    readonly workplace: WorkplaceRuleOpsSlice | null;
    readonly paths: readonly string[];
    readonly targetDir: string;
    readonly kindByPath?: ReadonlyMap<string, 'dir' | 'file'>;
    readonly dirPathSet?: ReadonlySet<string>;
    readonly currentPath?: string;
    readonly isProtectedPath?: (path: string) => string | null;
    readonly onDirRemapped?: (oldPath: string, newPath: string) => void;
    readonly session?: SessionRenameChannel;
};

/** 批量移动汇总：moved / skipped 计数 + 结构化失败清单（文案映射留端上）。 */
export type MoveEntriesBatchReport = {
    readonly moved: number;
    readonly skipped: number;
    readonly failures: readonly BatchMoveFailure[];
};

/** vfsRepo 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsRepo 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsRepositoryDeps {
    /** 单树 VFS 工厂：deleteEntry / createFile / createDirectory 与 R4 编排每次调用现建实例（镜像 runtime.vfs()）。 */
    readonly vfs: () => VfsService;
    /** 数据库连接：refreshRuleSnapshot 的 core 形态（R4 定案——端上不再为这次调用持 sessionKkv）。 */
    readonly conn: TdbcConnection;
    /** 工作区服务工厂：refreshRuleSnapshot 与 R4 规则族按根路径现建（镜像 runtime.workplace）。 */
    readonly workplace: (rootPath: string) => DefaultWorkplaceService;
}

export interface VfsPort {
    /** VFS 删除；options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一事务。 */
    deleteEntry: (path: string, options?: {recursive?: boolean; cleanupRules?: boolean}) => Promise<Result<void, unknown>>;
    /** 新建文件：core 的 VfsParts.createEntryFile 失败靠 throw，这里 catch 收进 Result.err。 */
    createFile: (path: string, content?: string) => Promise<Result<void, unknown>>;
    createDirectory: (path: string) => Promise<Result<void, unknown>>;
    /** 规则保存后：RuleSnapshot.refresh（evaluate→写 canon→clear file_cache）；conn 与 workplace(rootPath) 经 deps 现取。 */
    refreshRuleSnapshot: (p: {readonly sessionId: string; readonly rootPath: string}) => Promise<Result<void, AppError>>;
    /** 下一纳入态（auto→show→hide 循环；菜单「下一步」文案与写规则同一来源）。 */
    nextInclusionMode: (current: InclusionMode) => InclusionMode;
    /** 循环文件纳入态并写规则（R4）；编排住 core WorkplaceRuleOps。 */
    cycleFileInclusion: (p: {readonly workplace: WorkplaceRuleOpsSlice; readonly path: string; readonly currentMode: InclusionMode}) => Promise<Result<InclusionMode, AppError>>;
    /** 切换目录规则启用，根目录规则不可关闭（R4；根锁 WORKPLACE_ROOT_RULE_LOCKED）。 */
    toggleDirRuleEnabled: (p: {readonly workplace: WorkplaceRuleOpsSlice; readonly dirPath: string; readonly currentlyEnabled: boolean}) => Promise<Result<boolean, AppError>>;
    /** 改名编排：kind 判定 → 通道分派移动 → 目录迁移规则（R4；迁移失败沿 err 回传不推翻改名）。 */
    migrateRulesForRename: (p: MigrateRulesForRenameParams) => Promise<Result<void, AppError>>;
    /** 新建目录随建默认规则（R4；Core merge 语义，表单由端上映射）。 */
    setDefaultDirRule: (p: {readonly workplace: WorkplaceRuleOpsSlice; readonly dirRule: SetDirRuleInput}) => Promise<Result<void, AppError>>;
    /** 批量移动：自交/祖先拦截、保护路径校验、单项失败计 skipped（R4；结构化 failures 文案映射留端上）。 */
    moveEntriesBatch: (p: MoveEntriesBatchParams) => Promise<MoveEntriesBatchReport>;
}
