/** userVfsTurnRepo 仓储的契约：core userVfsTurn 会话通道 + VfsParts 保存基线残余的包装，实现见 ../impl/user-vfs-turn.repository.ts。 */
import type {UserVfsTurnExecuteResult, UserVfsTurnService as CoreUserVfsTurnService} from '@novel-master/core/service/chat';

/** 会话 scope 保存的参数（core UserVfsSaveOpParams 的本地结构化镜像，出口不再转出）。 */
export type UserVfsSaveOpParams = {readonly baseline: string | null; readonly path: string; readonly fileContentAtSave: string; readonly replaceAll?: boolean};
import type {VfsService} from '@novel-master/core/service/vfs';
import type {AppError, Result} from '@novel-master/core/common';

/** userVfsTurnRepo 行的懒解析依赖（成员名 = 登记表条目名）：方法体 deps.X 现取，换代由 install 清行缓存兜底。 */
export interface UserVfsTurnRepositoryDeps {
    /** core userVfsTurn 会话操作端口实例（登记行 userVfsTurn）；isUnifiedToolTurnEnabled 随方案 #16 进核心服务面（核心线交付中，先以本地交叉形状声明）。 */
    readonly userVfsTurn: CoreUserVfsTurnService & {readonly isUnifiedToolTurnEnabled: () => boolean};
    /** 单树 VFS 工厂：readUserVfsSaveBaseline 的基线读取每次现建实例（镜像 runtime.vfs()）。 */
    readonly vfs: () => VfsService;
}

export interface UserVfsTurnRepo {
    /** 会话通道新建文件（core 合一 createFile）。 */
    createFile(sessionId: string, path: string, content?: string): Promise<UserVfsTurnExecuteResult>;
    /** 会话通道新建目录（core 合一 mkdir）。 */
    mkdir(sessionId: string, path: string): Promise<UserVfsTurnExecuteResult>;
    /** 会话通道重命名/移动（core 合一 rename）。 */
    rename(sessionId: string, from: string, to: string): Promise<UserVfsTurnExecuteResult>;
    /** 会话通道保存编辑（core 合一 save；no-op 返回 null）。 */
    save(sessionId: string, p: UserVfsSaveOpParams): Promise<UserVfsTurnExecuteResult | null>;
    /** 会话通道删除（core 合一 delete；递归缺省 true）。 */
    delete(sessionId: string, path: string, recursive?: boolean): Promise<UserVfsTurnExecuteResult>;
    /** R4 会话通道删除补偿编排：删后补 deleteRules，失败沿 Result.err 回传（unknown 形态如实透传 core）。 */
    deleteEntryWithRulesCleanup(params: {sessionId: string; path: string; recursive?: boolean}): Promise<Result<void, unknown>>;
    /** R4/§3.2 会话缓存清场：清会话规则快照 / 文件缓存域；composer 投影留端上。 */
    resetSessionCache(params: {sessionId: string}): Promise<Result<void, AppError>>;
    /** 会话写入通道（unified tool turn）是否启用：core 开关读口（方案 #16）。 */
    isUnifiedToolTurnEnabled(): boolean;
    /** 读用户 VFS 保存基线（VfsParts 残余经仓储；vfs 实例由 deps 现建）。 */
    readUserVfsSaveBaseline(path: string): Promise<Result<string | null, AppError>>;
}
