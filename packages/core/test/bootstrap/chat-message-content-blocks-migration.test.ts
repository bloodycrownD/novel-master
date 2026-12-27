/**
 * `chat-message-content-blocks-v2` 存量迁移（T-MG1 / T-MG2 / T-MG3）。
 *
 * 夹具都跑在真实 SQLite（BetterSqlite3 内存库）上：先建出 content-blocks-v2 迁移
 * 时点的老形态 `chat_message` 表（canonical DDL 全列 + drop-legacy-columns-v1 尚未
 * 删的 5 列，含 provider——provider 列在新装库 DDL 里已不存在），种入老形状行后
 * bootstrap，让真实迁移模块经 `SchemaMigrations.runPending` 在 bootstrap 事务内执行。
 *
 * @module test/bootstrap/chat-message-content-blocks-migration
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { ToolResultBlock } from "../../src/api/model/message/content-block.js";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SchemaMigrationsTable } from "../../src/internal/bootstrap/schema-migrations/schema-migrations-table.js";
import { ToolResultFormatter } from "../../src/internal/domain/component/tool/tool-result.formatter.js";

const MIGRATION_ID = "chat-message-content-blocks-v2";
const CREATED_AT_MS = 1_700_000_000_000;

interface LegacyRow {
    readonly id: string;
    readonly sessionId: string;
    readonly seq: number;
    readonly role: "user" | "assistant";
    readonly provider: string | null;
    readonly contentJson: string;
}

async function openMemoryConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    return TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
}

function blocksJson(blocks: readonly unknown[]): string {
    return JSON.stringify({ blocks });
}

async function insertLegacyRow(conn: TdbcConnection, row: LegacyRow): Promise<void> {
    await conn.execute("INSERT INTO chat_message (id, session_id, seq, role, content_json, provider, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)", [row.id, row.sessionId, row.seq, row.role, row.contentJson, row.provider, CREATED_AT_MS]);
}

/**
 * 建出 content-blocks-v2 迁移时点的老形态 chat_message 表：canonical DDL 全列 +
 * chat-message-drop-legacy-columns-v1 尚未删除的 5 列（content_encoding/content_blob/
 * raw_json/provider_id/provider）。真实升级路径上本迁移先于 drop-legacy 执行，行上
 * provider 参与协议投影；新装库 DDL 已没有 provider 列，所以必须先建本表、插行，
 * 再 bootstrap 让迁移看到老形态。
 */
async function execLegacyChatMessageTable(conn: TdbcConnection): Promise<void> {
    await conn.execute(`
    CREATE TABLE IF NOT EXISTS chat_message (
      id TEXT NOT NULL PRIMARY KEY,
      session_id TEXT NOT NULL,
      seq INTEGER NOT NULL CHECK (seq >= 1),
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system', 'tool')),
      content_json TEXT NOT NULL,
      created_at_ms INTEGER NOT NULL,
      hidden INTEGER NOT NULL DEFAULT 0 CHECK (hidden IN (0, 1)),
      attachments_json TEXT NULL,
      prompt_tokens INTEGER,
      completion_tokens INTEGER,
      total_tokens INTEGER,
      cache_read_tokens INTEGER NULL,
      cache_creation_tokens INTEGER NULL,
      model_name TEXT NULL,
      first_token_ms INTEGER NULL,
      duration_ms INTEGER NULL,
      extra_json TEXT NULL,
      snapshot_version TEXT NULL,
      content_encoding TEXT NULL,
      content_blob BLOB NULL,
      raw_json TEXT NULL,
      provider_id TEXT NULL,
      provider TEXT NULL,
      UNIQUE (session_id, seq)
    )
  `);
}

async function readContents(conn: TdbcConnection): Promise<Record<string, string>> {
    const rows = await conn.query<{ id: string; content_json: string }>("SELECT id, content_json FROM chat_message ORDER BY id");
    return Object.fromEntries(rows.map((row) => [row.id, row.content_json]));
}

function blocksOf(contentJson: string): unknown {
    return (JSON.parse(contentJson) as { blocks: unknown }).blocks;
}

describe("chat-message-content-blocks-v2 迁移（T-MG1 / T-MG2 / T-MG3）", () => {
    it("T-MG1：真实 SQLite 上跑真实迁移模块，逐块断言新块形状、工具名回查与 protocol", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            const rows: LegacyRow[] = [
                {
                    id: "m-a-1",
                    sessionId: "session-a",
                    seq: 1,
                    role: "user",
                    provider: "anthropic",
                    contentJson: blocksJson([
                        { type: "text", text: "你好" },
                        { type: "text", text: "   \n\t " },
                        { type: "image", source: { kind: "url", url: "https://example.com/a.png" } },
                        { type: "mystery", payload: { nested: true } },
                    ]),
                },
                {
                    id: "m-a-2",
                    sessionId: "session-a",
                    seq: 2,
                    role: "assistant",
                    provider: "anthropic",
                    contentJson: blocksJson([
                        { type: "thinking", text: "先想一下", thinkingSignature: "sig-thinking" },
                        { type: "redacted_thinking", data: "cipher-data", thinkingSignature: "sig-redacted" },
                        { type: "tool_use", id: "call-1", name: "read", input: { path: "a.txt" }, thinkingSignature: "sig-tool-1" },
                        { type: "tool_use", id: "call-2", name: "edit", input: { path: "b.txt" } },
                        { type: "text", text: "开始执行" },
                        { type: "text", text: "  \t\n" },
                        { type: "mystery", payload: 1 },
                    ]),
                },
                {
                    id: "m-a-3",
                    sessionId: "session-a",
                    seq: 3,
                    role: "user",
                    provider: "openai",
                    contentJson: blocksJson([
                        { type: "tool_result", toolUseId: "call-1", content: "第一行\n第二行\n", ok: true, summary: "读文件", meta: { subagentSessionId: "sub-1", skillRef: { domain: "global", name: "技能" }, failureReason: "x" } },
                        { type: "tool_result", toolUseId: "call-2", content: "  Error:  编辑失败  \n", summary: "失败" },
                        { type: "tool_result", toolUseId: "missing-call", content: "没有对应调用", summary: "无" },
                        { type: "tool_result", toolUseId: "call-1", content: "Error: 但显式 ok 为真", ok: true },
                        { type: "tool_result", toolUseId: "call-2", content: "  显式失败无前缀  ", ok: false },
                        { type: "tool_result", toolUseId: "call-b-1", content: "跨会话同名不应命中", ok: true },
                    ]),
                },
                {
                    id: "m-a-4",
                    sessionId: "session-a",
                    seq: 4,
                    role: "assistant",
                    provider: "custom-provider",
                    contentJson: blocksJson([
                        { type: "tool_use", id: "call-3", name: "grep", input: { pattern: "x" }, thinkingSignature: "sig-tool-3" },
                        { type: "thinking", text: "推理", thinkingSignature: "sig-think-4" },
                        { type: "redacted_thinking", data: "redacted-4", thinkingSignature: "sig-red-4" },
                        { type: "text", text: "纯文本" },
                    ]),
                },
                {
                    id: "m-a-5",
                    sessionId: "session-a",
                    seq: 5,
                    role: "user",
                    provider: null,
                    contentJson: blocksJson([{ type: "tool_result", toolUseId: "call-3", content: "grep 输出", ok: true }]),
                },
                {
                    id: "m-a-6",
                    sessionId: "session-a",
                    seq: 6,
                    role: "assistant",
                    provider: "openai",
                    contentJson: blocksJson([
                        { type: "text", text: "已有协议", protocol: "gemini" },
                        { type: "text", text: "正常文本" },
                        { type: "image", source: { kind: "url", url: "https://example.com/b.png" } },
                        { type: "redacted_thinking", data: "redacted-6" },
                        { type: "mystery", foo: "bar" },
                    ]),
                },
                {
                    id: "m-b-1",
                    sessionId: "session-b",
                    seq: 1,
                    role: "assistant",
                    provider: "gemini",
                    contentJson: blocksJson([
                        { type: "tool_use", id: "call-b-1", name: "write", input: { path: "c.txt" }, thinkingSignature: "sig-b" },
                        { type: "thinking", text: "B 的思考" },
                    ]),
                },
                {
                    id: "m-b-2",
                    sessionId: "session-b",
                    seq: 2,
                    role: "user",
                    provider: "gemini",
                    contentJson: blocksJson([
                        { type: "tool_result", toolUseId: "call-b-1", content: "写入完成", ok: true },
                        { type: "tool_result", toolUseId: "call-1", content: "会话 A 的调用不应命中", ok: true },
                    ]),
                },
            ];
            for (const row of rows) {
                await insertLegacyRow(conn, row);
            }

            await NovelMasterBootstrap.init(conn);

            const applied = await SchemaMigrationsTable.listAppliedIds(conn);
            assert.ok(applied.has(MIGRATION_ID), "迁移在 bootstrap 事务内执行并登记");
            const contents = await readContents(conn);

            assert.deepEqual(blocksOf(contents["m-a-1"]!), [
                { type: "text", text: "你好" },
                { type: "mystery", payload: { nested: true } },
            ], "非 assistant 行不加 protocol；空文本块与 image 块丢弃、未知块保留");
            assert.deepEqual(blocksOf(contents["m-a-2"]!), [
                { type: "thinking", text: "先想一下", signature: "sig-thinking", protocol: "anthropic" },
                { type: "redacted_thinking", data: "cipher-data", protocol: "anthropic" },
                { type: "tool_use", id: "call-1", name: "read", input: { path: "a.txt" }, signature: "sig-tool-1", protocol: "anthropic" },
                { type: "tool_use", id: "call-2", name: "edit", input: { path: "b.txt" }, protocol: "anthropic" },
                { type: "text", text: "开始执行", protocol: "anthropic" },
                { type: "mystery", payload: 1 },
            ], "thinking/tool_use 改名 signature、redacted_thinking 去签名、assistant 行补 protocol、未知块不补");
            assert.deepEqual(blocksOf(contents["m-a-3"]!), [
                { type: "tool_result", toolUseId: "call-1", tool: "read", result: { ok: true, value: "第一行\n第二行\n" } },
                { type: "tool_result", toolUseId: "call-2", tool: "edit", result: { ok: false, error: { message: "编辑失败" } } },
                { type: "tool_result", toolUseId: "missing-call", tool: "", result: { ok: true, value: "没有对应调用" } },
                { type: "tool_result", toolUseId: "call-1", tool: "read", result: { ok: true, value: "Error: 但显式 ok 为真" } },
                { type: "tool_result", toolUseId: "call-2", tool: "edit", result: { ok: false, error: { message: "显式失败无前缀" } } },
                { type: "tool_result", toolUseId: "call-b-1", tool: "", result: { ok: true, value: "跨会话同名不应命中" } },
            ], "tool_result 补 result/tool、summary/meta 丢弃、ok 缺失按 Error: 前缀判、工具名按会话回查");
            assert.deepEqual(blocksOf(contents["m-a-4"]!), [
                { type: "tool_use", id: "call-3", name: "grep", input: { pattern: "x" }, signature: "sig-tool-3" },
                { type: "thinking", text: "推理", signature: "sig-think-4" },
                { type: "redacted_thinking", data: "redacted-4" },
                { type: "text", text: "纯文本" },
            ], "provider 不是协议名时 assistant 行不补 protocol，signature 改写照常");
            assert.deepEqual(blocksOf(contents["m-a-5"]!), [
                { type: "tool_result", toolUseId: "call-3", tool: "grep", result: { ok: true, value: "grep 输出" } },
            ], "provider 非协议名的 assistant 行上的 tool_use 仍可被后续 tool_result 回查");
            assert.deepEqual(blocksOf(contents["m-a-6"]!), [
                { type: "text", text: "已有协议", protocol: "gemini" },
                { type: "text", text: "正常文本", protocol: "openai" },
                { type: "redacted_thinking", data: "redacted-6", protocol: "openai" },
                { type: "mystery", foo: "bar" },
            ], "已有 protocol 字段不覆盖、未知块不补、image 丢弃");
            assert.deepEqual(blocksOf(contents["m-b-1"]!), [
                { type: "tool_use", id: "call-b-1", name: "write", input: { path: "c.txt" }, signature: "sig-b", protocol: "gemini" },
                { type: "thinking", text: "B 的思考", protocol: "gemini" },
            ], "gemini assistant 行补 protocol；无 thinkingSignature 时不凭空造 signature 字段");
            assert.deepEqual(blocksOf(contents["m-b-2"]!), [
                { type: "tool_result", toolUseId: "call-b-1", tool: "write", result: { ok: true, value: "写入完成" } },
                { type: "tool_result", toolUseId: "call-1", tool: "", result: { ok: true, value: "会话 A 的调用不应命中" } },
            ], "工具名回查按会话隔离；非 assistant 行不补 protocol");
        } finally {
            await conn.close();
        }
    });

    it("旧取消结果迁移后带 TOOL_CANCELLED 标识：forLlm 无 Error: 前缀、无界面短话", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            await insertLegacyRow(conn, {
                id: "cancel-1",
                sessionId: "session-cancel",
                seq: 1,
                role: "user",
                provider: null,
                contentJson: blocksJson([{ type: "tool_result", toolUseId: "call-cancel", content: "工具调用已取消", ok: false }]),
            });

            await NovelMasterBootstrap.init(conn);

            const contents = await readContents(conn);
            const migrated = JSON.parse(contents["cancel-1"]!) as { blocks: ToolResultBlock[] };
            const expected = [{ type: "tool_result", toolUseId: "call-cancel", tool: "", result: { ok: false, error: { key: "TOOL_CANCELLED", message: "工具调用已取消" } } }];
            assert.deepEqual(migrated.blocks, expected, "旧取消结果的 error 带 TOOL_CANCELLED 标识");
            const block = migrated.blocks[0]!;
            assert.equal(ToolResultFormatter.forLlm(block), "工具调用已取消");
            assert.equal(ToolResultFormatter.summarize(block), undefined);
        } finally {
            await conn.close();
        }
    });

    it("老库还没对齐 extra_json 列：迁移投影不引用对齐后的列，升级不抛错且列被补回", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            await insertLegacyRow(conn, {
                id: "old-db-1",
                sessionId: "session-old",
                seq: 1,
                role: "assistant",
                provider: "anthropic",
                contentJson: blocksJson([{ type: "thinking", text: "旧库思考", thinkingSignature: "sig-old" }]),
            });
            // 老形态库未跑过任何迁移（schema_migrations 尚不存在）：直接删对齐目标列后
            // 首次 bootstrap，迁移与列对齐在同一事务里先后执行。
            await conn.execute("ALTER TABLE chat_message DROP COLUMN extra_json");

            await NovelMasterBootstrap.init(conn);

            const contents = await readContents(conn);
            const expected = [{ type: "thinking", text: "旧库思考", signature: "sig-old", protocol: "anthropic" }];
            assert.deepEqual(blocksOf(contents["old-db-1"]!), expected, "旧行已迁移成新形状");
            const columns = await conn.query<{ name: string }>("SELECT name FROM pragma_table_info('chat_message')");
            assert.ok(columns.some((column) => column.name === "extra_json"), "列对齐把 extra_json 补回来了");
        } finally {
            await conn.close();
        }
    });

    it("同一行里 tool_use 与 tool_result 并存时能回查到工具名", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            await insertLegacyRow(conn, {
                id: "same-row-1",
                sessionId: "session-same-row",
                seq: 1,
                role: "assistant",
                provider: "anthropic",
                contentJson: blocksJson([
                    { type: "tool_result", toolUseId: "call-same", content: "同一行的输出", ok: true },
                    { type: "tool_use", id: "call-same", name: "read", input: { path: "x.txt" } },
                ]),
            });

            await NovelMasterBootstrap.init(conn);

            const contents = await readContents(conn);
            const expected = [
                { type: "tool_result", toolUseId: "call-same", tool: "read", result: { ok: true, value: "同一行的输出" } },
                { type: "tool_use", id: "call-same", name: "read", input: { path: "x.txt" }, protocol: "anthropic" },
            ];
            assert.deepEqual(blocksOf(contents["same-row-1"]!), expected, "同一行的 tool_result 回查到本行 tool_use 名字（先登记再处理块）");
        } finally {
            await conn.close();
        }
    });

    it("T-MG2：对已迁移的库再跑一遍，每行 content_json 字节不变（幂等）", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            const rows: LegacyRow[] = [
                {
                    id: "idem-1",
                    sessionId: "session-idem",
                    seq: 1,
                    role: "assistant",
                    provider: "openai",
                    contentJson: blocksJson([
                        { type: "thinking", text: "思考", thinkingSignature: "sig-1" },
                        { type: "tool_use", id: "call-idem", name: "read", input: { path: "x" }, thinkingSignature: "sig-2" },
                        { type: "text", text: "  " },
                        { type: "image", source: { kind: "url", url: "https://example.com/c.png" } },
                    ]),
                },
                {
                    id: "idem-2",
                    sessionId: "session-idem",
                    seq: 2,
                    role: "user",
                    provider: "openai",
                    contentJson: blocksJson([
                        { type: "tool_result", toolUseId: "call-idem", content: "成功输出", ok: true },
                        { type: "tool_result", toolUseId: "call-missing", content: "Error: 失败输出" },
                    ]),
                },
            ];
            for (const row of rows) {
                await insertLegacyRow(conn, row);
            }

            await NovelMasterBootstrap.init(conn);
            const before = await readContents(conn);
            assert.ok(before["idem-1"]!.includes("\"signature\":\"sig-1\""), "首轮迁移已把 thinkingSignature 改名");
            assert.ok(!before["idem-1"]!.includes("thinkingSignature"), "首轮迁移已去掉旧字段名");
            assert.ok(before["idem-2"]!.includes("\"result\""), "首轮迁移已补 result");

            await NovelMasterBootstrap.init(conn);
            const after = await readContents(conn);
            assert.deepEqual(after, before, "重跑迁移后每行 content_json 逐字节不变");
        } finally {
            await conn.close();
        }
    });

    it("超过单批 500 行：键集分页接续，同会话前批 tool_use 的名字在下一批仍可回查", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            const inserts: unknown[][] = [];
            for (let seq = 1; seq <= 501; seq += 1) {
                let role: "user" | "assistant" = "user";
                let provider: string | null = null;
                let contentJson: string;
                if (seq === 1) {
                    role = "assistant";
                    provider = "openai";
                    contentJson = blocksJson([{ type: "tool_use", id: "call-batch", name: "read", input: {} }]);
                } else if (seq === 501) {
                    contentJson = blocksJson([{ type: "tool_result", toolUseId: "call-batch", content: "跨批输出", ok: true }]);
                } else {
                    contentJson = blocksJson([{ type: "text", text: `第 ${seq} 行` }]);
                }
                inserts.push([`batch-${seq}`, "session-batch", seq, role, contentJson, provider, CREATED_AT_MS]);
            }
            await conn.batch("INSERT INTO chat_message (id, session_id, seq, role, content_json, provider, created_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?)", inserts);

            await NovelMasterBootstrap.init(conn);

            const rows = await conn.query<{ id: string; content_json: string }>("SELECT id, content_json FROM chat_message WHERE id IN ('batch-1', 'batch-500', 'batch-501') ORDER BY id");
            assert.deepEqual(rows.map((row) => row.id), ["batch-1", "batch-500", "batch-501"]);
            assert.deepEqual(blocksOf(rows[0]!.content_json), [{ type: "tool_use", id: "call-batch", name: "read", input: {}, protocol: "openai" }], "第一批首行的 assistant 块已补 protocol");
            assert.deepEqual(blocksOf(rows[1]!.content_json), [{ type: "text", text: "第 500 行" }], "第一批末行原样");
            assert.deepEqual(blocksOf(rows[2]!.content_json), [{ type: "tool_result", toolUseId: "call-batch", tool: "read", result: { ok: true, value: "跨批输出" } }], "第二批行回查到第一批的 tool_use 名字");
        } finally {
            await conn.close();
        }
    });

    it("坏 JSON / 非对象 / blocks 非数组的行原样保留，迁移不报错且其余行正常改写", async () => {
        const conn = await openMemoryConn();
        try {
            await execLegacyChatMessageTable(conn);
            const badRows: LegacyRow[] = [
                { id: "bad-invalid", sessionId: "session-bad", seq: 1, role: "assistant", provider: "openai", contentJson: "{not valid json" },
                { id: "bad-array", sessionId: "session-bad", seq: 2, role: "assistant", provider: "openai", contentJson: "[1,2,3]" },
                { id: "bad-string", sessionId: "session-bad", seq: 3, role: "assistant", provider: "openai", contentJson: "\"just text\"" },
                { id: "bad-null", sessionId: "session-bad", seq: 4, role: "assistant", provider: "openai", contentJson: "null" },
                { id: "bad-blocks", sessionId: "session-bad", seq: 5, role: "assistant", provider: "openai", contentJson: "{\"blocks\":\"not-an-array\"}" },
                { id: "good-row", sessionId: "session-bad", seq: 6, role: "assistant", provider: "openai", contentJson: blocksJson([{ type: "text", text: "正常" }]) },
            ];
            for (const row of badRows) {
                await insertLegacyRow(conn, row);
            }

            await NovelMasterBootstrap.init(conn);

            const applied = await SchemaMigrationsTable.listAppliedIds(conn);
            assert.ok(applied.has(MIGRATION_ID), "坏行不阻断迁移登记");
            const contents = await readContents(conn);
            for (const row of badRows.slice(0, 5)) {
                assert.equal(contents[row.id], row.contentJson, `坏行 ${row.id} 原样不变`);
            }
            assert.deepEqual(blocksOf(contents["good-row"]!), [{ type: "text", text: "正常", protocol: "openai" }], "同一批的正常行照常迁移");
        } finally {
            await conn.close();
        }
    });
});
