/**
 * agentActivityRepository 仓储的契约（同层依赖整改【服务直接拿核心包】：服务不再经
 * agentActivity 直通行取核心服务，改经本仓储行）。面 = core AgentActivityService
 * 的 isActive 读口（服务侧唯一消费：云同步流程的 Agent 空闲判定）；核心计数是
 * 常驻行（引用计数与订阅者集合跨 install 换代保留），仓储逐成员一行转调，
 * 单例状态由核心行缓存承载。实现见 `../impl/agent-activity.repository.ts`。
 */
import type {AgentActivityService} from '@novel-master/core/service/agent';

export type AgentActivityRepositoryPort = Pick<AgentActivityService, 'isActive'>;
