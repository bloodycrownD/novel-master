/** VFS 仓储的契约：只留带加工的四个口，实现见 ../impl/vfs.repository.ts。 */
import type {VfsScope, VfsService} from '@novel-master/core/vfs';
import type {WorkplaceService} from '@novel-master/core/workplace';
import type {AppError, Result} from '@novel-master/core/errors';
import type {SessionKkvService} from '@novel-master/core/session-kkv';

export interface VfsPort {
    /** VFS 删除；options.ruleScope 传入时 workplace 规则清理与删除落在 core 同一事务。 */
    deleteEntry: (vfs: VfsService, path: string, options?: {recursive?: boolean; ruleScope?: VfsScope}) => Promise<Result<void, unknown>>;
    /** 新建文件：core 的 VfsEntryOps 失败靠 throw，这里 catch 收进 Result.err。 */
    createFile: (vfs: VfsService, path: string, content?: string) => Promise<Result<void, unknown>>;
    createDirectory: (vfs: VfsService, path: string) => Promise<Result<void, unknown>>;
    /** 规则保存后：RuleSnapshot.refresh（evaluate→写 canon→clear file_cache）。 */
    refreshRuleSnapshot: (p: {readonly sessionId: string; readonly sessionKkv: SessionKkvService; readonly workplace: WorkplaceService}) => Promise<Result<void, AppError>>;
}
