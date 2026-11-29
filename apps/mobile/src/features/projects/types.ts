import type {AppError} from '@novel-master/core/errors';

/** 复制请求的落点：copied = 已复制；ignored = 该项目正在复制中，本次没有发出请求。 */
export type ProjectCopyOutcome = 'copied' | 'ignored';

/** 删除请求最终怎么收场：成功、忙碌被拒、其他失败。 */
export type ProjectDeleteVerdict =
    | {kind: 'deleted'}
    | {kind: 'ignored'}
    | {kind: 'busy'}
    | {kind: 'failed'; error: AppError};

/** 服务层向 manager 注入的运行时上下文：会话流管理的遗忘口与两个会话级缓存。 */
export type ProjectEvictContext = {
    forgetSession: (sessionId: string) => void;
    clearViewCacheByProject: (projectId: string) => void;
    clearScrollCacheByProject: (projectId: string) => void;
};
