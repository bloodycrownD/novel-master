/**
 * Agent runner 端口（§5.4 工厂只返回服务接口）：`AgentServiceFactory.createRunner`
 * 的返回标注由 manager 层实现类名改为本端口。
 *
 * 实现宿主 {@link import("@/internal/domain/manager/agent/agent-runner.manager.js").DefaultAgentRunner}
 * 按结构满足本端口（agent-registry.manager 同款「结构满足」先例——R4 方向硬规则
 * 禁止 manager 反向 import service 层类型，端口不进 manager 文件）。生产两处
 * 消费（run-agent-turn 的 createRunner 调用）与 core 测试零改动。
 *
 * @module api/service/agent/port/agent-runner.port
 */

import type { AgentRunResult } from "@/api/model/agent/agent-run-result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentRunOptions } from "@/internal/domain/manager/agent/agent-runner.manager.js";

/** Agent runner 能力契约：单轮 run 编排（实现宿主 DefaultAgentRunner）。 */
export interface AgentRunnerPort {
    run(options: AgentRunOptions): Promise<Result<AgentRunResult, AppError>>;
}
