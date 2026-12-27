/**
 * `chat-message-content-blocks-v2`：把存量 `chat_message.content_json` 里的旧块形状
 * 一次性改写成 content blocks v2（spec §七）。
 *
 * 迁移体直接对原始 JSON 做改写，不依赖块模型类型定义：
 * - `tool_result` 补 `result`（按 `ok` 或 `Error:` 前缀判成败）与回查到的 `tool`；
 * - `thinking` / `tool_use` 的 `thinkingSignature` 改名 `signature`；
 * - `redacted_thinking` 去掉 `thinkingSignature`；
 * - 丢弃 `image` 块与全空白 `text` 块；
 * - assistant 行上（`provider` 为三家协议之一时）给文本/思考/工具调用块补 `protocol`；
 *   列已被删掉的库（新库 / 删列后）跳过这一步。
 *
 * 按 `session_id, seq, id` 键集分页读行（每批 500 行），同会话（含本行先扫到的）`tool_use`
 * 攒成 `id → name` 表给 `tool_result` 回查。坏 JSON / 非对象 / `blocks` 非数组的行
 * 原样跳过；改写前后序列化结果相同就不写库（幂等）。
 *
 * @module bootstrap/schema-migrations/chat-message-content-blocks-v2
 */

import type { TdbcConnection } from "@/api/driver/tdbc.js";
import { LogFactory } from "@/api/common/log/log-factory.js";
import { TdbcTemplate } from "@/internal/infra/tdbc/logic/tdbc-template.js";
import { ChatMessageSql } from "@/internal/generated/sql/message/chat_message.mapper.generated.js";
import type { SchemaMigration } from "./schema-migration.js";

const log = LogFactory.create("bootstrap.migration.chat-message-content-blocks-v2");

/** 每批读取行数：上万行的库不把整表装进内存。 */
const BATCH_SIZE = 500;

type ContentBlocksRow = {
    id: string;
    session_id: string;
    seq: number;
    role: string;
    provider?: string | null;
    content_json: string;
};

/** 判定 plain object（排除 null 与数组）。 */
function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

export const ChatMessageContentBlocksV2: SchemaMigration = {
    id: "chat-message-content-blocks-v2",
    async up(tx: TdbcConnection): Promise<void> {
        const tdbcTemplate = new TdbcTemplate(tx);
        // provider 列由 chat-message-drop-legacy-columns-v1 在本迁移之后删除；新库直接没有这列。
        // 列在就投影它（给存量块补 protocol），不在就取同一批行的无 provider 版本。
        const presentColumns = await tdbcTemplate.query<{ name: string }>(ChatMessageSql.listLegacyColumns, {});
        const rowsSql = presentColumns.some((column) => column.name === "provider") ? ChatMessageSql.listContentBlocksRowsPage : ChatMessageSql.listContentBlocksRowsPageWithoutProvider;
        let currentSessionId: string | null = null;
        const toolNames = new Map<string, string>();
        let cursor: { sessionId: string; seq: number; id: string } | null = null;
        let rewrittenRows = 0;
        while (true) {
            let params: { limit: number; afterSessionId?: string; afterSeq?: number; afterId?: string };
            if (cursor == null) {
                params = { limit: BATCH_SIZE };
            } else {
                params = { afterSessionId: cursor.sessionId, afterSeq: cursor.seq, afterId: cursor.id, limit: BATCH_SIZE };
            }
            const rows: ContentBlocksRow[] = await tdbcTemplate.query<ContentBlocksRow>(rowsSql, params);
            if (rows.length === 0) {
                break;
            }
            for (const row of rows) {
                if (row.session_id !== currentSessionId) {
                    currentSessionId = row.session_id;
                    toolNames.clear();
                }
                let protocol: string | null = null;
                const provider = row.provider ?? null;
                if (row.role === "assistant" && (provider === "openai" || provider === "anthropic" || provider === "gemini")) {
                    protocol = provider;
                }
                let parsed: unknown;
                try {
                    parsed = JSON.parse(row.content_json);
                } catch {
                    parsed = null;
                }
                if (!isRecord(parsed) || !Array.isArray(parsed.blocks)) {
                    continue;
                }
                const before = JSON.stringify(parsed);
                // 先登记本行的 tool_use 名字，同行的 tool_result 才能回查到。
                for (const block of parsed.blocks) {
                    if (isRecord(block) && block.type === "tool_use" && typeof block.id === "string" && typeof block.name === "string") {
                        toolNames.set(block.id, block.name);
                    }
                }
                const nextBlocks: unknown[] = [];
                for (const block of parsed.blocks) {
                    if (!isRecord(block)) {
                        nextBlocks.push(block);
                        continue;
                    }
                    const type = block.type;
                    if (type === "image") {
                        continue;
                    }
                    if (type === "text" && typeof block.text === "string" && block.text.trim() === "") {
                        continue;
                    }
                    let next = block;
                    if (type === "tool_result" && !("result" in block)) {
                        const content = typeof block.content === "string" ? block.content : "";
                        const toolUseId = typeof block.toolUseId === "string" ? block.toolUseId : "";
                        const ok = typeof block.ok === "boolean" ? block.ok : !content.trimStart().startsWith("Error:");
                        const body = content.trimStart().replace(/^Error:/, "").trim();
                        let result: unknown;
                        if (ok) {
                            result = { ok: true, value: content };
                        } else if (body === "工具调用已取消") {
                            result = { ok: false, error: { key: "TOOL_CANCELLED", message: body } };
                        } else {
                            result = { ok: false, error: { message: body } };
                        }
                        next = { type: "tool_result", toolUseId, tool: toolNames.get(toolUseId) ?? "", result };
                    } else if ((type === "thinking" || type === "tool_use") && "thinkingSignature" in block) {
                        const { thinkingSignature, ...rest } = block;
                        next = thinkingSignature === undefined ? rest : { ...rest, signature: thinkingSignature };
                    } else if (type === "redacted_thinking" && "thinkingSignature" in block) {
                        const rest: Record<string, unknown> = { ...block };
                        delete rest.thinkingSignature;
                        next = rest;
                    }
                    const acceptsProtocol = type === "text" || type === "thinking" || type === "redacted_thinking" || type === "tool_use";
                    if (protocol != null && acceptsProtocol && !("protocol" in next)) {
                        next = { ...next, protocol };
                    }
                    nextBlocks.push(next);
                }
                parsed.blocks = nextBlocks;
                const after = JSON.stringify(parsed);
                if (after !== before) {
                    await tdbcTemplate.execute(ChatMessageSql.updateByParams, { id: row.id, contentJson: after });
                    rewrittenRows += 1;
                }
            }
            if (rows.length < BATCH_SIZE) {
                break;
            }
            const lastRow: ContentBlocksRow = rows[rows.length - 1]!;
            cursor = { sessionId: lastRow.session_id, seq: Number(lastRow.seq), id: lastRow.id };
        }
        log.info(`migration rewrote ${rewrittenRows} chat_message row(s)`);
    },
};
