/**
 * promptUsageRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core PromptUsageService 的全镜像（token 用量读口：会话估算/兜底/取消 +
 * 计数编排，R15 合并单源）。仓储逐成员一行转调。
 * 实现见 `../impl/prompt-usage.repository.ts`。
 */
import type {PromptUsageService} from '@novel-master/core/service/tokenizer';

export type PromptUsageRepositoryPort = PromptUsageService;
