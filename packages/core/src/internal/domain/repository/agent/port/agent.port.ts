/**
 * Agent 定义仓储端口：按层/项目/身份查询 Agent 实体、按位置整篇替换 YAML 正文。
 *
 * @module domain/repository/agent/port/agent.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { Agent, AgentQueryParams } from "@/api/model/agent/agent.js";

/** 整篇替换 YAML 正文：位置指明层/项目/身份，source 是完整 YAML 文本。 */
export interface AgentUpdateParams {
    readonly layer: AgentQueryParams["layer"];
    readonly projectId?: string;
    readonly id: string;
    readonly source: string;
}

export interface AgentPort {
    /** 按条件查询该层直接子级 `*.yaml`；project 层缺 projectId 收空清单。 */
    queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>>;

    /** 覆盖某个定义文件的正文（内容寻址写 blob + 更新条目指针；版本由管理器随后 record）。 */
    updateByParams(params: AgentUpdateParams): Promise<Result<number, AppError>>;
}
