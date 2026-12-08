/**
 * File-backed agent definition repository（变更点 31：`agent_definition` 表退役）。
 *
 * 读侧逐文件解析（坏文件 invalid 降级），写侧经统一写入口落盘。VFS 能力经
 * 构造参数注入（变更点 3：接口类型取自 {@link VfsService}，装配——RevisionAware
 * 包装等编排——由调用方完成，装配点见 agent-service-factory 的调用方）。目录缺失/读取失败收空清单或 null——单点 IO 失败不炸
 * 清单（守卫纪律），坏文件语义由条目级 invalid 承载。缺失重种（general /
 * agent-config）不在此做——repository 无写副作用，执行点在 bootstrap 启动段。
 *
 * @module domain/repo/agent/file-based-agent-definition.repository
 */

import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { SerializationParseText } from "@/api/common/serialization/parse-text.js";
import { assert } from "@/api/common/assert.js";
import { Path } from "@/api/common/path.js";
import { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import type { VfsService } from "@/internal/domain/model/vfs/vfs-service.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentDefinitionEntry, AgentDefinitionLayer, AgentDefinitionRepository } from "../port/agent-definition.port.js";

/** agents 子目录派生：meta 根来自 VfsRoots（受控常量），join 失败属编程错误，走断言通道。 */
const agentsDirOf = (metaRoot: string): string => {
    const joined = Path.join(metaRoot, "agents");
    assert(joined.ok, `[invariant] agents dir join failed under ${metaRoot}`);
    return joined.value;
};

/** 全局层定义目录（general.yaml 的唯一落点，回落链按它定位）。 */
export const AGENTS_GLOBAL_DIR = agentsDirOf(VfsRoots.globalMeta());

/**
 * 项目层定义目录。
 * nm-style: keep-public — 生产只有一个调用点，但两个测试文件直接用它落盘 agent 定义；内联会逼测试复刻目录约定。
 */
export const projectAgentsDir = (projectId: string): string => agentsDirOf(VfsRoots.projectMeta(projectId));

export class FileAgentDefinitionRepository implements AgentDefinitionRepository {
    constructor(private readonly vfs: VfsService) {}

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

    /**
     * nm-style: keep-public — agent-definition.port.ts:39 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
    async existsAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<boolean> {
        return (await this.vfs.read(this.filePath(layer, projectId, agentId))).ok;
    }

    /**
     * nm-style: keep-public — agent-definition.port.ts:41 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
    async getRawWireAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<unknown | null> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        if (!read.ok) return null;
        const parsed = SerializationParseText.parse(read.value.content, "yaml");
        return parsed.ok ? parsed.value : null;
    }

    /**
     * nm-style: keep-public — agent-definition.port.ts:43 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
    async writeGlobal(agentId: string, yaml: string): Promise<Result<void, AppError>> {
        const written = await this.vfs.write(`${AGENTS_GLOBAL_DIR}/${agentId}.yaml`, yaml);
        return written.ok ? Result.ok(undefined) : Result.err(written.error);
    }

    /**
     * nm-style: keep-public — agent-definition.port.ts:45 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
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
