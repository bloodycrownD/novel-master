/**
 * File-backed agent definition repository（变更点 31：`agent_definition` 表退役）。
 *
 * 读侧逐文件解析（坏文件 invalid 降级），写侧经统一写入口落盘
 * （RevisionAwareVfsService：content_store.put + 全局发号 + revision 行，
 * source='user'）。目录缺失/读取失败收空清单或 null——单点 IO 失败不炸
 * 清单（守卫纪律），坏文件语义由条目级 invalid 承载。缺失重种（general /
 * agent-config）不在此做——repository 无写副作用，执行点在 bootstrap 启动段。
 *
 * @module domain/agent/repositories/impl/file-based-agent-definition.repository
 */

import type { TdbcConnection } from "@/infra/tdbc/ports/connection.port.js";
import { AgentYamlCodec } from "@/domain/agent/logic/agent-yaml-codec.js";
import { SerializationParseText } from "@/common/serialization/parse-text.js";
import { SqliteVfsEntryRepository } from "@/domain/vfs/repositories/impl/sqlite-vfs-entry.repository.js";
import { DefaultVfsService } from "@/service/vfs/impl/vfs.service.js";
import { RevisionAwareVfsService } from "@/service/vfs/impl/revision-aware-vfs.service.js";
import { Result } from "@/errors/either.js";
import type { AppError } from "@/errors/app-error.js";
import type { AgentDefinition } from "../../model/agent-definition.js";
import type { AgentDefinitionEntry, AgentDefinitionLayer, AgentDefinitionRepository } from "../agent-definition.port.js";

/** 全局层定义目录（general.yaml 的唯一落点，回落链按它定位）。 */
export const AGENTS_GLOBAL_DIR = "/meta/agents";

/** 项目层定义目录。 */
export const projectAgentsDir = (projectId: string): string => `/projects/${projectId}/meta/agents`;

export class FileAgentDefinitionRepository implements AgentDefinitionRepository {
    private readonly vfs: RevisionAwareVfsService;

    constructor(conn: TdbcConnection) {
        this.vfs = new RevisionAwareVfsService(conn, new DefaultVfsService(new SqliteVfsEntryRepository(conn)), { source: "user" });
    }

    async listEntries(layer: AgentDefinitionLayer, projectId?: string): Promise<readonly AgentDefinitionEntry[]> {
        const listed = await this.vfs.list(this.dirFor(layer, projectId));
        if (!listed.ok) return [];
        const entries: AgentDefinitionEntry[] = [];
        for (const item of listed.value) {
            if (item.kind !== "file" || !item.path.endsWith(".yaml")) continue;
            const fileName = item.path.slice(this.dirFor(layer, projectId).length + 1, -".yaml".length);
            const read = await this.vfs.read(item.path);
            if (!read.ok) {
                entries.push({ kind: "invalid", fileName, filePath: item.path, layer, reason: read.error.message });
                continue;
            }
            const decoded = AgentYamlCodec.decode(read.value.content);
            entries.push(decoded.ok
                ? { kind: "valid", fileName, filePath: item.path, layer, def: decoded.value }
                : { kind: "invalid", fileName, filePath: item.path, layer, reason: decoded.error.message });
        }
        return entries;
    }

    async getValid(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<AgentDefinition | null> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        if (!read.ok) return null;
        const decoded = AgentYamlCodec.decode(read.value.content);
        return decoded.ok ? decoded.value : null;
    }

    async existsAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<boolean> {
        return (await this.vfs.read(this.filePath(layer, projectId, agentId))).ok;
    }

    async getRawWireAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<unknown | null> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        if (!read.ok) return null;
        const parsed = SerializationParseText.parse(read.value.content, "yaml");
        return parsed.ok ? parsed.value : null;
    }

    async writeGlobal(agentId: string, yaml: string): Promise<Result<void, AppError>> {
        const written = await this.vfs.write(`${AGENTS_GLOBAL_DIR}/${agentId}.yaml`, yaml);
        return written.ok ? Result.ok(undefined) : Result.err(written.error);
    }

    async deleteAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<Result<void, AppError>> {
        const removed = await this.vfs.delete(this.filePath(layer, projectId, agentId));
        return removed.ok ? Result.ok(undefined) : Result.err(removed.error);
    }

    /** 某层定义目录。 */
    private dirFor(layer: AgentDefinitionLayer, projectId?: string): string {
        return layer === "global" ? AGENTS_GLOBAL_DIR : projectAgentsDir(projectId ?? "");
    }

    /**
     * 单个定义文件的绝对路径。agentId 是路径段（文件名），含 `/` 的值不是
     * 合法身份——映射到必不存在的路径（防存量脏 id / IPC 入参的路径逃逸）。
     */
    private filePath(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): string {
        if (agentId.length === 0 || agentId.includes("/")) return `${this.dirFor(layer, projectId)}/<invalid>/${agentId}.yaml`;
        return `${this.dirFor(layer, projectId)}/${agentId}.yaml`;
    }
}
