/**
 * promptRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core PromptService 的全镜像（R6 真实提示词预览 / R7 会话提示词输入组装 /
 * 工具入参格子预览，编排住核心管理器）。仓储逐成员一行转调。
 * 实现见 `../impl/prompt.repository.ts`。
 */
import type {PromptService} from '@novel-master/core/service/prompt';

export type PromptRepositoryPort = PromptService;
