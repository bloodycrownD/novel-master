/**
 * 会话域服务的端口：会话管理唯一出口的方法面与随迁类型。页面与 hooks 只经
 * 这里取形状，实现住 `../impl/sessions.service.ts`（SessionsService 类，依赖
 * 为类内取值属性）。
 */
import type { Session } from '@novel-master/core/model/session';
import type {AppError, Result} from '@novel-master/core/common';

/** activity() 的一次快照：活跃（生成中）与中断集合，外加变更订阅口。 */
export type SessionsActivity = {
    activeIds: ReadonlySet<string>;
    interruptedIds: ReadonlySet<string>;
    subscribe: (listener: () => void) => () => void;
};

export interface SessionsService {
    list(projectId: string): Promise<Result<Session[], AppError>>;
    /** 新建会话：转发 `autoTitlePrefix`（按当前语言取译文），默认名起名去重编号收进核心（spec §二 R17）。 */
    create(projectId: string): Promise<Result<Session, AppError>>;
    rename(id: string, title: string): Promise<Result<Session, AppError>>;
    /** 批量软删除：会话生成中由 core 删除守卫拒绝，`SESSION_BUSY` 原样透传（带会话 id）。 */
    remove(ids: readonly string[]): Promise<Result<void, AppError>>;
    /** 异步复制：只落占位；来源忙 / 复制中 / 本地重复点击 → `SESSION_COPYING`。 */
    copy(id: string): Promise<Result<Session, AppError>>;
    /** 停止生成：走单元的 abort 语义；run 已收尾时 abort 不中，不算失败。 */
    stop(sessionId: string): Result<void, AppError>;
    /** 运行态快照：列表徽标与禁用态的判活源，变更经 subscribe 通知。 */
    activity(): SessionsActivity;
    /** 某会话是否有进行中的 run（压缩入口只拦本会话，与聊天页同一口径）。 */
    hasActiveRun(sessionId: string): boolean;
    /** 会话清单可能变了（新建、复制占位落库、删除、改名）时通知；返回退订函数。 */
    subscribeChanges(listener: () => void): () => void;
}
