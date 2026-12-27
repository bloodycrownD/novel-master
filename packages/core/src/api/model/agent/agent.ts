/**
 * 智能体实体（定义 YAML 文件经解析后的数据对象）与服务入参类型。
 *
 * @module api/model/agent/agent
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/result.js";
import type { AgentDefinition } from "./agent-definition.js";

/** 定义文件所在层。 */
export type AgentLayer = "global" | "project";

/** 单个 agent 的位置：层 + 项目（project 层必带）+ 身份（文件名）。 */
export interface AgentLocation {
    readonly layer: AgentLayer;
    /** project 层必带；global 层缺省。 */
    readonly projectId?: string;
    readonly id: string;
}

/** 查询用位置：与 AgentLocation 同形，id 可省（省了就列出该层全部直接子级定义）。 */
export interface AgentQueryParams {
    readonly layer: AgentLayer;
    readonly projectId?: string;
    readonly id?: string;
}

/** 智能体实体：定义文件快照 + YAML 解析结果。 */
export class Agent {
    readonly id: string;
    readonly layer: AgentLayer;
    readonly projectId: string | null;
    /** YAML 原文；缺失为 null。 */
    readonly source: string | null;
    /** 文件条目的 head_version（UUID 字符串或存量整数）；缺失为 null。 */
    readonly version: string | null;
    readonly definition: AgentDefinition | null;
    readonly valid: boolean;
    readonly invalidReason?: string;
    /** 同名的 project 副本盖掉了 global 版：只在合并视图里为 true。 */
    readonly overridden: boolean;

    /** 文件缺失或无内容：无效。 */
    constructor(id: string, layer: AgentLayer, projectId: string | null, version: string | null);
    /** 读到 YAML 文件：带原文与解码结果；解码失败带错误文案。 */
    constructor(id: string, layer: AgentLayer, projectId: string | null, version: string | null, source: string, decoded: Result<AgentDefinition, AppError>);
    constructor(id: string, layer: AgentLayer, projectId: string | null, version: string | null, source?: string, decoded?: Result<AgentDefinition, AppError>) {
        this.id = id;
        this.layer = layer;
        this.projectId = projectId;
        this.version = version;
        this.source = source ?? null;
        this.overridden = false;
        if (source == null || decoded == null) {
            this.definition = null;
            this.valid = false;
            this.invalidReason = "agent definition file missing";
            return;
        }
        if (!decoded.ok) {
            this.definition = null;
            this.valid = false;
            this.invalidReason = decoded.error.message;
            return;
        }
        this.definition = decoded.value;
        this.valid = true;
    }

    /** 两层合并用的键：有效条目取 trim 后的展示名，无效条目按「层 + 编号」各占一格、不参与覆盖。 */
    mergeKey(): string {
        return this.valid && this.definition != null ? this.definition.name.trim() : `#${this.layer}:${this.id}`;
    }

    /** 复制并改给定字段，其余不变；改了 layer / projectId / id 即换位置。 */
    with(patch: AgentPatch): Agent {
        return Object.assign(Object.create(Agent.prototype) as Agent, this, patch);
    }
}

export type AgentPatch = Readonly<Partial<Pick<Agent, "id" | "layer" | "projectId" | "source" | "version" | "definition" | "valid" | "invalidReason" | "overridden">>>;
