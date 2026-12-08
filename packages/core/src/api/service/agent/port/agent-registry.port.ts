/**
 * Agent 域服务端口集合。
 *
 * 合并自原 service/agent/port/ 下 4 个 port 文件（agent.port / agent-registry.port /
 * agent-abort-registry.port / agent-stream-registry.port），声明逐条拼接、签名不变。
 *
 * core-api-internal 阶段一降级后本文件只剩 `AgentRegistryService`（registry 服务
 * 仍在服务层）；AgentRunner / AgentAbortRegistry / AgentStreamRegistry / AgentSession
 * 已分别降入 manager/agent 与 infra/abort。
 *
 * @module api/service/agent/port/agent-registry.port
 */

import type { AgentDefinition, AgentDefinitionPatch } from "@/api/model/agent/agent-definition.js";
import type { ValidateAgentDefinitionOptions } from "@/internal/domain/component/agent/validate-agent-definition.js";
import type { AgentDefinitionEntry } from "@/internal/domain/repo/agent/port/agent-definition.port.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";

/**
 * Agent registry 能力契约（文件形态：全局 ∪ 项目层，项目层按展示名覆盖全局）.
 *
 * 实现由 `service/agent` 提供。
 *
 * @module domain/manager/agent/agent-registry.port
 */

export interface AgentRegistryService {
    /**
   * 合并两层后的身份列表（仅 valid 文件；`general` 固定首位）。
   *
   * `projectId` 是覆盖生效域（会话上下文）：给定 = 全局 ∪ 该项目层（项目层
   * 覆盖全局），缺省 = 仅全局层（管理页等无项目上下文的清单视图）。
   * 空值回落链（AgentRunShared）消费本口：invalid 的 general 不进入候选
   * （回落退到下一个真实 agent），缺失的 general 同理（启动重种兜回）。
   */
    listAgentIds(projectId?: string): Promise<readonly string[]>;
    /**
   * 两层合并清单（`/meta/agents/*.yaml` ∪ `/projects/{pid}/meta/agents/*.yaml`，
   * projectId 语义同 {@link listAgentIds}）。
   *
   * 覆盖规则与技能域同构（§3.4）：项目层条目按展示名覆盖同名全局条目，被
   * 覆盖的全局条目不进清单。坏文件降级 invalid 条目原样保留（管理页
   * 显示损坏标记并允许删除），单文件损坏不影响其余条目。
   * `task` 工具候选与 `callableAgents` 预算只取 `kind === "valid"` 的条目。
   */
    list(projectId?: string): Promise<readonly AgentDefinitionEntry[]>;
    /**
   * 按身份（文件名）解析定义：项目层优先，未命中或 invalid 回落全局层；
   * `projectId` 缺省（undefined）时只解析全局层。
   * id 不存在收 `Result.err(AGENT_NOT_FOUND)`。
   */
    get(projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition, AppError>>;
    /** 全局层 YAML wire（解析不校验 schema，供管理页健康检查）；缺失 → null。 */
    getRawWire(agentId: string): Promise<unknown | null>;
    /**
   * 全局层写入（管理页 / registry 通道；项目层文件只能经文件工具直写）。
   * schema / 校验 / 同层展示名撞名等域校验失败收 `Result.err`。
   */
    upsert(agentId: string, def: AgentDefinition, options?: ValidateAgentDefinitionOptions): Promise<Result<void, AppError>>;
    /**
   * 全局层 patch 更新：读当前定义 → 合并 → 走 upsert 校验落盘。
   *
   * 与 {@link upsert} 的区别是「部分更新」：patch 未提供的键保留现值、`null`
   * 清除字段；返回合并后的定义（`name` 的 trim 由 upsert 内部完成）。
   * 固定作用于全局层（项目层编辑走文件工具）。
   */
    update(agentId: string, patch: AgentDefinitionPatch, options?: ValidateAgentDefinitionOptions): Promise<Result<AgentDefinition, AppError>>;
    /**
   * 删除指定 agent 定义文件；`projectId` 给定删项目层文件，缺省删全局层。
   *
   * 不可删门精确口径（§3.4 拍板）：只拒绝删除**解析成功（valid）的
   * general** 文件（防 registry / 管理页通道误删导致空值回落语义漂移）；
   * 损坏（invalid）的 general 可删（管理页修复路径），由启动重种兜回；
   * `fs rm` 直删不经过本门，缺失重种兜底。id 不存在收 `AGENT_NOT_FOUND`。
   *
   * @remarks 工厂注入 {@link import("@/internal/domain/repo/persistent-state/port/persistent-state.port.js").PersistentState} 且删除 id 为当前 Agent 时，会清空 `currentAgentId`。
   */
    delete(agentId: string, projectId?: string): Promise<Result<void, AppError>>;
}
