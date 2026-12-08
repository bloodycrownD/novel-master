/**
 * 启动段补种 `/meta/agents/general.yaml`（变更点 9 / §3.4 拍板）。
 *
 * general 落文件后，空值回落按**文件名**定位 `general.yaml`：文件被用户/智能体
 * 经文件工具或管理页删除（fs rm 不经过 registry 的不可删门）后，回落链断了——
 * 启动时若文件缺失则按 {@link DEFAULT_SUBAGENT_DEFINITION} 经统一写入口重种
 * （content_store.put + 全局发号 + revision 行，source='system'），与
 * seed-builtin-skills 的「agent-config 目录缺失时补种」同型自愈。文件存在时
 * 不校验内容（内容不设防是有意行为，§3.4）——损坏文件走 invalid 降级，不在这里重写。
 *
 * @module bootstrap/agent/seed-general-agent
 */

import type { TdbcConnection } from "@/internal/infra/tdbc/ports/connection.port.js";
import { LogFactory } from "@/api/common/log/logger.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { VfsManager } from "@/internal/domain/manager/vfs/vfs.manager.js";
import { RevisionAwareVfsService } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { Result } from "@/api/common/errors/either.js";
import type { AppError } from "@/api/common/errors/app-error.js";

const log = LogFactory.create("bootstrap.seed-general-agent");

/** 内置 general 定义文件的唯一落点（文件名即身份，回落链按它定位）。 */
export const GENERAL_AGENT_FILE_PATH = "/meta/agents/general.yaml";

export const BuiltinGeneralAgent = {
    /** nm-style: keep-public — 唯一生产调用点在 novel-master-bootstrap.ts 启动段，测试直接引用种子行为。 */
    async seed(conn: TdbcConnection): Promise<Result<void, AppError>> {
        const entryRepo = new SqliteVfsEntryRepository(conn);
        const found = await entryRepo.findByPath(GENERAL_AGENT_FILE_PATH);
        // entry 行存在即不种（含解析失败的坏文件——内容不设防，重种只兜「文件没了」
        // 这一种断裂，坏文件走 registry 的 invalid 降级）。
        if (found.ok && found.value != null) {
            return Result.ok(undefined);
        }
        const vfs = new RevisionAwareVfsService(conn, new VfsManager(entryRepo), { source: "system" });
        const yaml = AgentYamlCodec.encode(DEFAULT_SUBAGENT_DEFINITION);
        if (!yaml.ok) return Result.err(yaml.error);
        const written = await vfs.write(GENERAL_AGENT_FILE_PATH, yaml.value);
        if (!written.ok) return Result.err(written.error);
        log.info("缺失的 general.yaml 已按出厂定义补种");
        return Result.ok(undefined);
    },
} as const;
