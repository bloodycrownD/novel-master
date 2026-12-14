/**
 * runRepository 仓储的契约（同层依赖整改：Repo 行落真仓储类，行名不变）。
 * 面 = core AgentTurnService 的全镜像（R14 run 生命周期与 run 态持久化：受理
 * 门禁/状态机/写通/水合/收尾/中止 + run 本体，编排住核心 run 单元管理器）。
 * 仓储逐成员一行转调。实现见 `../impl/run.repository.ts`。
 */
import type {AgentTurnService} from '@novel-master/core/service/agent';

export type RunRepositoryPort = AgentTurnService;
