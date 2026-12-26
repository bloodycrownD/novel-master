/**
 * MessageRepository.queryByParams：查到存储行后逐行解析成消息，读到坏行整次失败。
 *
 * @module test/chat/message-query.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row } from "../../src/api/driver/tdbc.js";
import { MessageRepository } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import type { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { MessageQuery } from "../../src/internal/domain/repository/message/port/message.port.js";

function makeRow(index: number, overrides: Row = {}): Row {
    return {
        id: `m${index}`,
        session_id: "s1",
        seq: index + 1,
        role: "user",
        content_json: JSON.stringify({ blocks: [{ type: "text", text: `消息 ${index}` }] }),
        provider: null,
        created_at_ms: 1700000000000,
        hidden: 0,
        attachments_json: null,
        prompt_tokens: null,
        completion_tokens: null,
        total_tokens: null,
        cache_read_tokens: null,
        cache_creation_tokens: null,
        first_token_ms: null,
        duration_ms: null,
        extra_json: null,
        ...overrides,
    };
}

function makeRows(count: number): Row[] {
    return Array.from({ length: count }, (_, index) => makeRow(index));
}

/** 真仓储配一个假 SQL 模板：只回应 queryByParams 发出的那一次查询，和真模板一样成功给行、失败抛错。 */
function makeRepository(query: TdbcTemplate["query"]): MessageRepository {
    return new MessageRepository({ query } as unknown as TdbcTemplate);
}

describe("MessageRepository.queryByParams", () => {
    it("T-Q1: 120 行正常完成，结果按序完整", async () => {
        const repository = makeRepository(async () => makeRows(120));
        const outcome = await repository.queryByParams({ sessionId: "s1" });
        assert.ok(outcome.ok);
        if (!outcome.ok) return;
        assert.equal(outcome.value.length, 120);
        assert.equal(outcome.value[0]?.seq, 1);
        assert.equal(outcome.value[119]?.seq, 120);
    });

    it("T-Q5: 仓储读取失败落定为 Failed", async () => {
        const repository = makeRepository(async () => {
            throw new Error("读失败");
        });
        await assert.rejects(repository.queryByParams({ sessionId: "s1" }));
    });

    it("T-Q6: 读到坏行整次失败、不返回半份结果", async () => {
        const rows = makeRows(120);
        rows[60] = makeRow(60, { content_json: "{" });
        const repository = makeRepository(async () => rows);
        const outcome = await repository.queryByParams({ sessionId: "s1" });
        assert.equal(outcome.ok, false);
        if (!outcome.ok) {
            assert.equal(outcome.error.key, "CHAT_MESSAGE_CORRUPT");
        }
    });
});
