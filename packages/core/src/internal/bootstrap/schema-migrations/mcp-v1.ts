/**
 * `mcp-v1`：MCP 配置从 KKV（`nm-mcp` 的 `servers` / `disabledTools`）迁到 `mcp_server` 表。
 *
 * 在 bootstrap 单事务内：表里已有行则跳过；否则读两份 KKV JSON → 按数组顺序逐行写入
 * `mcp_server`（`disabledTools[serverId]` 里每个名字写成 `{"status":"disabled"}`）→
 * 删掉这两个 KKV 键。任何一步抛错整体回滚。服务器编号不变，密钥引用不用动。
 * 旧数据的 stdio 条目在新表里没有对应传输类型，跳过并记日志。
 *
 * @module bootstrap/schema-migrations/mcp-v1
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { McpConfigParser } from "@/internal/domain/component/mcp/mcp-server-config-parser.js";
import { KkvSql } from "@/internal/generated/sql/kkv/kkv.mapper.generated.js";
import { McpServerSql } from "@/internal/generated/sql/mcp-server/mcp_server.mapper.generated.js";
import type { SchemaMigration, SchemaMigrationHooks } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.mcp-v1");

const KKV_MODULE = "nm-mcp";
const KEY_SERVERS = "servers";
const KEY_DISABLED_TOOLS = "disabledTools";

export const McpV1: SchemaMigration = {
    id: "mcp-v1",
    async up(tx: TdbcConnection, hooks?: SchemaMigrationHooks): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        const existing = await tdbcTemplate.query(McpServerSql.queryByParams, {});
        if (existing.length !== 0) {
            log.info("自检：mcp_server 已有行 → 跳过搬运");
            return;
        }
        hooks?.onStep?.("1");
        const serverRows = await tdbcTemplate.query<{ value: string }>(KkvSql.getByKey, { module: KKV_MODULE, key: KEY_SERVERS });
        const disabledRows = await tdbcTemplate.query<{ value: string }>(KkvSql.getByKey, { module: KKV_MODULE, key: KEY_DISABLED_TOOLS });
        const configs = McpConfigParser.parse(serverRows[0]?.value);
        const disabledTools = McpConfigParser.parseDisabledTools(disabledRows[0]?.value);
        const now = Date.now();
        let moved = 0;
        for (const config of configs) {
            if (config.transport.type === "stdio") {
                log.warn("跳过旧数据里的 stdio 服务器", { id: config.id });
                continue;
            }
            const tools = Object.fromEntries((disabledTools[config.id] ?? []).map((name) => [name, { status: "disabled" }]));
            await tdbcTemplate.execute(McpServerSql.insert, {
                id: config.id,
                description: config.description,
                enabled: Number(config.enabled),
                transportType: config.transport.type,
                url: config.transport.url,
                authType: config.auth.type,
                secretRef: config.auth.type === "bearer" ? config.auth.secretRef : null,
                configJson: JSON.stringify({ timeoutMs: config.timeoutMs }),
                toolsJson: JSON.stringify(tools),
                createdAtMs: now,
                updatedAtMs: now,
            });
            moved += 1;
        }
        hooks?.onStep?.("2");
        await tdbcTemplate.execute(KkvSql.deleteByKey, { module: KKV_MODULE, key: KEY_SERVERS });
        await tdbcTemplate.execute(KkvSql.deleteByKey, { module: KKV_MODULE, key: KEY_DISABLED_TOOLS });
        log.info(`migration moved ${moved} MCP server(s) into mcp_server`);
    },
};
