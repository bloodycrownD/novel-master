/**
 * `vfs-unified-path-v1` 的智能体定义文件化（步骤 8）：读 `agent_definition` 全部行
 * → 清洗 tools.allow / tools.deny 中对退役 `"agent"` 工具名的引用 → YAML 编码 →
 * **经 `VfsManager.save` 落盘**（同一事务内写文件并记一个 user 版本，否则步骤 12 的 head 校验即炸）写 `/meta/agents/{agent_id}.yaml` →
 * 同法写 `/meta/agents/general.yaml`（内容 = 出厂定义）→ 删 `agent_definition` 表。
 *
 * tools 清洗的必要性：不清洗则 deny:["agent"] 的定义下次经管理页保存即被
 * `AgentToolPolicyValidator` 以 AGENT_INVALID_TOOL_POLICY 拒绝「改不动」，
 * allow:["agent"] 的定义解析后变零工具。
 *
 * @module bootstrap/schema-migrations/vfs-unified-path-v1/agent-materializer
 */

import type { TdbcConnection, SqlValue } from "@/api/driver/tdbc.js";
import type { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { VfsUnifiedPathMigrationSql } from "@/internal/generated/migration/vfs_unified_path_migration.mapper.generated.js";
import { SerializationDecode } from "@/api/common/serialization/serialization-decode.js";
import { AgentYamlCodec } from "@/api/model/agent/agent-yaml-codec.js";
import { AgentPromptLayoutValidator } from "@/api/model/agent/agent-prompt-layout.validator.js";
import { agentDefinitionSchema } from "@/api/model/agent/agent-definition.schema.js";
import type { AgentDefinition } from "@/api/model/agent/agent-definition.js";
import { CoreContainer } from "@/api/registry/core-container.js";
import type { Pickup } from "@/api/registry/core-container.js";
import { DEFAULT_SUBAGENT_DEFINITION } from "@/api/model/agent/general-agent.js";
import { DROP_AGENT_DEFINITION_TABLE_SQL } from "./migration-ddl.js";
import type { MigrationStats } from "./migration-stats.js";
import { LegacyVfsSave } from "./legacy-vfs-save.js";

export const AgentMaterializer = {
    /** 步骤 8 主流程：落盘 → general → 表退役。 */
    // nm-style: keep-public — spec §6.1 步骤 8 的独立 IO 管线阶段（读表清洗 → YAML → 统一写入口落盘 → 表退役），index.ts 编排层单点调用是架构分层，不是可内联的薄包装。
    async materialize(tx: TdbcConnection, stats: MigrationStats): Promise<Result<void, AppError>> {
        // 统一写入口（vfs 行）只认取件口；迁移体握的是迁移事务的裸连接，
        // 就地包一个只管本连接的取件口视图（行在视图 get 里按需构造）。
        const tdbcTemplate = new TdbcTemplate(tx);
        // 迁移体握的是迁移事务的裸连接：用事务连接现造一个范围取件口，让行名取到的实例绑定该连接。
        const txContainer: Pickup = {
            get: ((name: Parameters<Pickup["get"]>[0]) => CoreContainer.openScoped(name, txContainer, tx) ?? CoreContainer.get(name)) as Pickup["get"],
        };
        const rows = await tdbcTemplate.query<{ agentId: SqlValue; promptsJson: SqlValue }>(VfsUnifiedPathMigrationSql.listAgentRows, {});
        for (const row of rows) {
            const decoded = SerializationDecode.decode(JSON.parse(String(row.promptsJson)) as unknown, agentDefinitionSchema);
            // 布局校验上移（裁决 I）：schema 只做结构 strip/parse，解析成功后在这里显式
            // 校验布局；失败与 decode 失败同通道（毒行跳过并记数），错误 key / detail 不变。
            const layout = decoded.ok ? AgentPromptLayoutValidator.validate(decoded.value.prompts) : null;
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
            if (!yaml.ok) {
                return Result.err(yaml.error);
            }
            const written = await LegacyVfsSave.save(tx, txContainer, `/meta/agents/${String(row.agentId)}.yaml`, yaml.value);
            if (!written.ok) {
                return Result.err(written.error);
            }
            stats.agentFilesWritten += 1;
            if (written.value.changed) {
                stats.agentVersionsAdded += 1;
            }
        }
        // general 落文件（§3.4）：内容 = 出厂定义；agent_id='general' 的表行先写过时由
        // 本次覆盖为出厂内容（真机库无该 id 行，防御口径）。
        const generalYaml = AgentYamlCodec.encode(DEFAULT_SUBAGENT_DEFINITION);
        if (!generalYaml.ok) {
            return Result.err(generalYaml.error);
        }
        const generalWritten = await LegacyVfsSave.save(tx, txContainer, "/meta/agents/general.yaml", generalYaml.value);
        if (!generalWritten.ok) {
            return Result.err(generalWritten.error);
        }
        stats.agentFilesWritten += 1;
        if (generalWritten.value.changed) {
            stats.agentVersionsAdded += 1;
        }
        await tdbcTemplate.execute(DROP_AGENT_DEFINITION_TABLE_SQL, {});
        return Result.ok(undefined);
    },
} as const;
