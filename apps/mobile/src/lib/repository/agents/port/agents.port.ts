/**
 * agentsRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core AgentRegistryService 的全镜像（两层清单/定义解析/全局写入/删除门/
 * R1 编排/R16 会话 meta 解析，文件形态与校验住核心）。仓储逐成员一行转调。
 * 实现见 `../impl/agents.repository.ts`。
 */
import type {AgentRegistryService} from '@novel-master/core/service/agent';

export type AgentsRepositoryPort = AgentRegistryService;
