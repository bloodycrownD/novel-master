/**
 * Agent definition file repository port（变更点 31：定义文件化）。
 *
 * 定义落 `meta/agents/{id}.yaml`（全局 `/meta/agents/`、项目层
 * `/projects/{pid}/meta/agents/`），文件名即身份；本端口只做文件访问与
 * 逐文件解析，两层合并覆盖、general 排序与撞名校验归 service 层
 * （AgentRegistryService）。写入经统一写入口（content_store.put + 全局发号
 * + revision 行），保证 head_version 与 revision 行自洽（§6.1 步骤 12 ③）。
 *
 * @module domain/repo/agent/agent-definition.port
 */

import type { AppError } from "@/api/common/errors/app-error.js";
import type { Result } from "@/api/common/errors/either.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";

/** agent 定义文件所在层。 */
export type AgentDefinitionLayer = "global" | "project";

/**
 * 单个定义文件的解析条目：坏文件降级 invalid 并带原因，不炸整个清单
 * （契约翻转：旧 `list()` 一行毒行使全列表失败的形态退役）。
 */
export type AgentDefinitionEntry =
    | { readonly kind: "valid"; readonly fileName: string; readonly filePath: string; readonly layer: AgentDefinitionLayer; readonly def: AgentDefinition }
    | { readonly kind: "invalid"; readonly fileName: string; readonly filePath: string; readonly layer: AgentDefinitionLayer; readonly reason: string };

/** Persistence for workspace agent definitions（文件形态）. */
export interface AgentDefinitionRepository {
    /**
   * 列某层全部 `*.yaml` 条目（逐文件解析，坏文件 invalid 降级）。
   * 目录缺失（VFS_NOT_FOUND）与其余读取失败一律收空数组——清单读取
   * 不因单点 IO 失败炸整列，坏文件语义由条目级 invalid 承载。
   */
    listEntries(layer: AgentDefinitionLayer, projectId?: string): Promise<readonly AgentDefinitionEntry[]>;
    /** 读某层单个文件并解码：缺失或 invalid → null。 */
    getValid(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<AgentDefinition | null>;
    /** 文件存在性（含 invalid 文件）。 */
    existsAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<boolean>;
    /** YAML wire（解析不校验 schema，供管理页健康检查）；缺失或解析失败 → null。 */
    getRawWireAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<unknown | null>;
    /** 全局层落盘（YAML 文本经统一写入口，source='user'）。 */
    writeGlobal(agentId: string, yaml: string): Promise<Result<void, AppError>>;
    /** 删除某层单个文件（管理页「删除损坏文件」与普通删除共用同一入口）。 */
    deleteAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<Result<void, AppError>>;
}
