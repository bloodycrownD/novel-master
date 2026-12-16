/**
 * `vfs-unified-path-v1` 的智能体定义文件化（步骤 8）：读 `agent_definition` 全部行
 * → 清洗 tools.allow / tools.deny 中对退役 `"agent"` 工具名的引用 → YAML 编码 →
 * **经统一写入口落盘**（与 `VfsManager.write` 同款：content_store.put + 全局发号 +
 * revision 行，否则步骤 12 的 head 校验即炸）写 `/meta/agents/{agent_id}.yaml` →
 * 同法写 `/meta/agents/general.yaml`（内容 = 出厂定义）→ 删 `agent_definition` 表。
 *
 * tools 清洗的必要性：不清洗则 deny:["agent"] 的定义下次经管理页保存即被
 * `AgentToolPolicyValidator` 以 AGENT_INVALID_TOOL_POLICY 拒绝「改不动」，
 * allow:["agent"] 的定义解析后变零工具。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/agent-materializer
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { SerializationDecode } from "@/api/common/serialization/decode.js";
import { AgentYamlCodec } from "@/internal/domain/component/agent/agent-yaml-codec.js";
import { AgentPromptLayoutValidate } from "@/internal/domain/component/agent/validate-agent-prompt-layout.js";
import { agentDefinitionSchema } from "@/internal/domain/model/agent/agent-definition.schema.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { SqliteVfsRevisionRepository } from "@/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup } from "@/api/registry/core-container.js";
import type { CoreSet } from "@/api/registry/core-set.port.js";
import type { TxRepositories } from "@/internal/infra/tdbc/ports/repository-manager.port.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { DROP_AGENT_DEFINITION_TABLE_SQL } from "./migration-ddl.js";
import type { MigrationStats } from "./migration-stats.js";

export const AgentMaterializer = {
    /** 步骤 8 主流程：落盘 → general → 表退役。 */
    // nm-style: keep-public — spec §6.1 步骤 8 的独立 IO 管线阶段（读表清洗 → YAML → 统一写入口落盘 → 表退役），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async materialize(tx: TdbcConnection, stats: MigrationStats): Promise<void> {
        // 统一写入口（vfs 行）只认取件口；迁移体握的是迁移事务的裸连接，
        // 就地包一个只管本连接的取件口视图（仓储在视图 get 里按需构造，contentStore
        // 走 SqliteVfsEntryRepository 的同连接缺省，与原显式传参同一取法）。
        const tdbcTemplate = new TdbcTemplate(tx);
        const txRepos: TxRepositories = {
            get: (ctor, ...rest) => {
                // 条件类型 rest 经 unknown 桥接（repository-manager.scopedTo 同款）。
                return new ctor(tdbcTemplate, ...(rest as unknown as never[])) as never;
            },
        };
        // 迁移体握的是迁移事务的裸连接：用事务连接现造一个范围取件口，让 VFS 管理器行绑定该连接。
        const txContainer: Pickup = {
            get: ((name: keyof CoreSet) => {
                if (name !== "repositoryManager") {
                    const scoped = CoreContainer.openScoped(name, txContainer, tx);
                    return scoped ?? CoreContainer.get(name);
                }
                return txRepos;
            }) as Pickup["get"],
        };
        const vfs = CoreContainer.openScoped("vfsManager", txContainer, tx)!;
        const versionBefore = await txRepos.get(SqliteVfsRevisionRepository).selectMaxVersion();
        const write = async (path: string, content: string): Promise<void> => {
            const written = await vfs.write(path, content);
            // nm-throw: keep — 迁移体跑在 bootstrap 单事务回调内，异常即回滚信号（spec §6.1）；解包成 throw 是回滚契约，返 Result 只是把解包挪到事务回调顶层。
            if (!written.ok) {
                throw written.error;
            }
        };
        const rows = await tdbcTemplate.query<{ agentId: SqlValue; promptsJson: SqlValue }>(VfsUnifiedPathMigrationSql.listAgentRows, {});
        for (const row of rows) {
            const decoded = SerializationDecode.decode(JSON.parse(String(row.promptsJson)) as unknown, agentDefinitionSchema);
            // 布局校验上移（裁决 I）：schema 只做结构 strip/parse，解析成功后在这里显式
            // 校验布局；失败与 decode 失败同通道（毒行跳过并记数），错误 key / detail 不变。
            const layout = decoded.ok ? AgentPromptLayoutValidate.validate(decoded.value.prompts) : null;
            if (!decoded.ok || (layout != null && !layout.ok)) {
                // 毒行跳过并记数（文件化后坏定义本就走 invalid 降级；迁移不为库外脏行整体失败）。
                stats.agentRowsSkippedCorrupt += 1;
                continue;
            }
            // 清洗 tools.allow / tools.deny 中对退役 "agent" 工具名的引用（无清洗保持原对象）。
            // allow 摘后为空 = 全部可用：整个 tools 字段删除、回落全部可用（spec 步骤 8）；deny 摘后可留空数组。
            const policy = decoded.value.tools;
            let cleaned: AgentDefinition = decoded.value;
            if (policy != null) {
                const allowHit = policy.allow?.includes("agent") ?? false;
                const denyHit = policy.deny?.includes("agent") ?? false;
                if (allowHit && policy.allow!.filter((tool) => tool !== "agent").length === 0) {
                    cleaned = { ...decoded.value, tools: undefined };
                } else if (allowHit || denyHit) {
                    cleaned = {
                        ...decoded.value,
                        tools: {
                            allow: policy.allow == null ? undefined : policy.allow.filter((tool) => tool !== "agent"),
                            deny: policy.deny == null ? undefined : policy.deny.filter((tool) => tool !== "agent"),
                        },
                    };
                }
            }
            if (cleaned !== decoded.value) {
                stats.agentToolPolicyCleaned += 1;
            }
            const yaml = AgentYamlCodec.encode(cleaned);
            // nm-throw: keep — 同 write：迁移体异常即事务回滚信号（spec §6.1），编码失败不可解释。
            if (!yaml.ok) {
                throw yaml.error;
            }
            await write(`/meta/agents/${String(row.agentId)}.yaml`, yaml.value);
            stats.agentFilesWritten += 1;
        }
        // general 落文件（§3.4）：内容 = 出厂定义；agent_id='general' 的表行先写过时由
        // 本次覆盖为出厂内容（真机库无该 id 行，防御口径）。
        const generalYaml = AgentYamlCodec.encode(DEFAULT_SUBAGENT_DEFINITION);
        // nm-throw: keep — 同 write：迁移体异常即事务回滚信号（spec §6.1），出厂定义编码失败不可解释。
        if (!generalYaml.ok) {
            throw generalYaml.error;
        }
        await write("/meta/agents/general.yaml", generalYaml.value);
        stats.agentFilesWritten += 1;
        stats.agentVersionsAdded = (await txRepos.get(SqliteVfsRevisionRepository).selectMaxVersion()) - versionBefore;
        await tdbcTemplate.execute(DROP_AGENT_DEFINITION_TABLE_SQL, {});
    },
} as const;
