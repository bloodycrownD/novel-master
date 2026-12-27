/**
 * Agent 定义仓储：自带 SQL mapper 直读/直写 `vfs_entry` 与 `vfs_content_blob`，
 * 不引用 VFS 仓储；根固定为 `/meta/agents` 与 `/projects/{pid}/meta/agents`。
 *
 * @module domain/repository/agent/impl/agent.repository
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { Hash } from "@/api/common/util/hash.js";
import { Agent } from "@/api/model/agent/agent.js";
import { AgentPaths } from "@/api/model/agent/agent-paths.js";
import type { AgentQueryParams } from "@/api/model/agent/agent.js";
import { AgentYamlCodec } from "@/api/model/agent/agent-yaml-codec.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { AgentSql } from "@/internal/generated/sql/agents/agent.mapper.generated.js";
import { VFS_CONTENT_ENCODING_ZLIB, ZlibCodec } from "../../../component/common/zlib-codec.js";
import { BaseRepository } from "../../common/base.repository.js";
import type { AgentPort, AgentUpdateParams } from "../port/agent.port.js";

/** 一条定义文件行：缺正文块时 encoding / bytes 为 null。 */
type AgentRow = { path: string; head_version: string | number | null; encoding: string | null; bytes: Uint8Array | string | null };

export class AgentRepository extends BaseRepository implements AgentPort {
    async queryByParams(params: AgentQueryParams): Promise<Result<Agent[], AppError>> {
        // nm-style: keep-branch — project 层缺 projectId 属空查询防御，直接收空清单，不参与主查询流程。
        if (params.layer === "project" && (params.projectId == null || params.projectId.length === 0)) {
            return Result.ok([]);
        }
        const dir = VfsRoots.agentRoot(params.layer, params.projectId);
        const filePath = params.id != null ? AgentPaths.file(params.layer, params.projectId, params.id) : undefined;
        const rows = await this.tdbcTemplate.query<AgentRow>(AgentSql.queryByParams, {
            id: params.id,
            dirPath: dir,
            fileGlob: `${dir}/*.yaml`,
            filePath,
        });
        const projectId = params.layer === "project" ? params.projectId ?? null : null;
        const agents: Agent[] = [];
        for (const row of rows) {
            const path = String(row.path);
            const id = path.slice(dir.length + 1, -".yaml".length);
            const version = row.head_version == null || String(row.head_version).length === 0 ? null : String(row.head_version);
            if (row.encoding == null || row.bytes == null) {
                agents.push(new Agent(id, params.layer, projectId, version));
                continue;
            }
            const compressed = ZlibCodec.decodeCompressedBytes(String(row.encoding), row.bytes, "vfs_content_blob.bytes");
            if (!compressed.ok) {
                const invalid = new Agent(id, params.layer, projectId, version).with({ invalidReason: compressed.error.message });
                agents.push(invalid);
                continue;
            }
            const plain = ZlibCodec.decompress(compressed.value);
            if (!plain.ok) {
                const invalid = new Agent(id, params.layer, projectId, version).with({ invalidReason: plain.error.message });
                agents.push(invalid);
                continue;
            }
            const source = new TextDecoder().decode(plain.value);
            agents.push(new Agent(id, params.layer, projectId, version, source, AgentYamlCodec.decode(source)));
        }
        return Result.ok(agents);
    }

    async updateByParams(params: AgentUpdateParams): Promise<Result<number, AppError>> {
        const path = AgentPaths.file(params.layer, params.projectId, params.id);
        const contentHash = Hash.sha256Hex(params.source);
        const compressed = ZlibCodec.tightBytes(ZlibCodec.compress(new TextEncoder().encode(params.source)));
        await this.tdbcTemplate.execute(AgentSql.insertContent, { contentHash, encoding: VFS_CONTENT_ENCODING_ZLIB, bytes: compressed, byteLen: compressed.byteLength });
        const updated = await this.tdbcTemplate.execute(AgentSql.updateEntry, { path, contentHash, mtimeMs: Date.now() });
        return Result.ok(Number(updated.changes));
    }
}
