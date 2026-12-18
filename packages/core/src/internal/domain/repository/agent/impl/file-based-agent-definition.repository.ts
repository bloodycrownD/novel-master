/**
 * File-backed agent definition repository。
 *
 * 读侧逐文件解析（坏文件 invalid 降级），写侧经统一写入口落盘。VFS 能力经取值
 * 属性取内部行 vfs（vfs 行现造零参 VfsManager——带版本记录的统一树服务
 * 等编排沉在行装配，构造零参）。目录缺失/读取失败收空清单或 null——单点 IO 失败不炸
 * 清单（守卫纪律），坏文件语义由条目级 invalid 承载。缺失重种（general /
 * agent-config）不在此做——repository 无写副作用，执行点在 bootstrap 启动段。
 *
 * @module domain/repo/agent/file-based-agent-definition.repository
 */

import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { SerializationParseText } from "@/api/common/serialization/serialization-parse-text.js";
import { assert } from "@/api/common/util/assert.js";
import { Path } from "@/api/common/util/path.js";
import { Result } from "@/api/common/errors/result.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import type { AgentDefinitionEntry, AgentDefinitionLayer, AgentDefinitionPort } from "../port/agent-definition.port.js";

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

export class FileAgentDefinitionRepository implements AgentDefinitionPort {
    /** VFS 依赖（内部行 vfsManager）：类不存协作对象实例，经取值属性取行实例。 */
    private get vfs() { return CoreContainer.get("vfsManager"); }

    async listEntries(layer: AgentDefinitionLayer, projectId?: string): Promise<Result<readonly AgentDefinitionEntry[], AppError>> {
        const listed = await this.vfs.ls(this.dirFor(layer, projectId));
        const entries: AgentDefinitionEntry[] = [];
        if (listed.ok) {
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
        }
        return Result.ok(entries);
    }

    async getValid(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<Result<AgentDefinition | null, AppError>> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        if (read.ok) {
            const decoded = AgentYamlCodec.decode(read.value.content);
            return Result.ok(decoded.ok ? decoded.value : null);
        }
        return Result.ok(null);
    }

    /**
     * nm-style: keep-public — agent-definition.port.ts:39 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
    async existsAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<Result<boolean, AppError>> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        return Result.ok(read.ok);
    }

    /**
     * nm-style: keep-public — agent-definition.port.ts:41 声明的端口方法，
     * 消费方 agent-registry.manager 持端口接口引用调用，实现必须与端口逐一对齐，不可内联进调用方。
     */
    async getRawWireAt(layer: AgentDefinitionLayer, projectId: string | undefined, agentId: string): Promise<Result<unknown | null, AppError>> {
        const read = await this.vfs.read(this.filePath(layer, projectId, agentId));
        if (read.ok) {
            const parsed = SerializationParseText.parse(read.value.content, "yaml");
            return Result.ok(parsed.ok ? parsed.value : null);
        }
        return Result.ok(null);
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
        const removed = await this.vfs.rm(this.filePath(layer, projectId, agentId));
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
