/** VFS 仓储的契约：只留带加工的四个口，实现见 ../impl/vfs.repository.ts。 */
import type {VfsService} from '@novel-master/core/service/vfs';
import type {WorkplaceService} from '@novel-master/core/service/workplace';
import type {AppError, Result} from '@novel-master/core/common';
import type {SessionKkvService} from '@novel-master/core/service/session-kkv';

/** vfsRepo 行的懒解析依赖（成员名 = 登记表条目名，spec §3.2 vfsRepo 行）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface VfsRepositoryDeps {
    /** 单树 VFS 工厂：deleteEntry / createFile / createDirectory 每次调用现建实例（镜像 runtime.vfs()）。 */
    readonly vfs: () => VfsService;
    /** 会话 KKV：refreshRuleSnapshot 方法体现取当前代连接。 */
    readonly sessionKkv: SessionKkvService;
    /** 工作区服务工厂：refreshRuleSnapshot 按根路径现建（镜像 runtime.workplace）。 */
    readonly workplace: (rootPath: string) => WorkplaceService;
}

export interface VfsPort {
    /** VFS 删除；options.cleanupRules 传入时 workplace 规则清理与删除落在 core 同一事务。 */
    deleteEntry: (path: string, options?: {recursive?: boolean; cleanupRules?: boolean}) => Promise<Result<void, unknown>>;
    /** 新建文件：core 的 VfsParts.createEntryFile 失败靠 throw，这里 catch 收进 Result.err。 */
    createFile: (path: string, content?: string) => Promise<Result<void, unknown>>;
    createDirectory: (path: string) => Promise<Result<void, unknown>>;
    /** 规则保存后：RuleSnapshot.refresh（evaluate→写 canon→clear file_cache）；sessionKkv 与 workplace(rootPath) 经 deps 现取。 */
    refreshRuleSnapshot: (p: {readonly sessionId: string; readonly rootPath: string}) => Promise<Result<void, AppError>>;
}
