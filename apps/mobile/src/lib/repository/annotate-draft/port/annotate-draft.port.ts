/**
 * annotateDraftRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core AnnotateDraftService 的全镜像：批注草稿是核心常驻行（跨 install
 * 换代保留的进程级单例），仓储逐成员一行转调，单例状态与监听器集合由核心行
 * 缓存承载。实现见 `../impl/annotate-draft.repository.ts`。
 */
import type {AnnotateDraftService} from '@novel-master/core/service/chat';

export type AnnotateDraftRepositoryPort = AnnotateDraftService;
