/**
 * MessageManager.queryByParams：仓储出存储行，这里逐行解析成消息。
 *
 * @module test/chat/message-query.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row } from "../../src/api/driver/tdbc.js";
import { AppError } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import type { Pickup } from "../../src/api/registry/core-container.js";
import { MessageManager } from "../../src/internal/domain/manager/message/message.manager.js";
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

/** 只装 queryByParams 用到的条目：仓储。 */
function makeManager(repo: { queryByParams(params: MessageQuery): Promise<Result<Row[], AppError>> }): MessageManager {
    const manager = new MessageManager();
    manager.bindContainer({
        get(name: string) {
            if (name === "messageRepository") return repo;
            throw new Error(`意外取件：${name}`);
        },
    } as unknown as Pickup);
    return manager;
}

describe("MessageManager.queryByParams", () => {
    it("T-Q1: 120 行正常完成，结果按序完整", async () => {
        const manager = makeManager({ queryByParams: async () => Result.ok(makeRows(120)) });
        const outcome = await manager.queryByParams({ sessionId: "s1" });
        assert.equal(outcome.kind, "completed");
        if (outcome.kind !== "completed") return;
        assert.equal(outcome.value.length, 120);
        assert.equal(outcome.value[0]?.seq, 1);
        assert.equal(outcome.value[119]?.seq, 120);
    });

    it("T-Q5: 仓储读取失败落定为 Failed", async () => {
        const manager = makeManager({
            queryByParams: async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "读失败" })),
        });
        const outcome = await manager.queryByParams({ sessionId: "s1" });
        assert.equal(outcome.kind, "failed");
    });

    it("T-Q6: 读到坏行整次失败、不返回半份结果", async () => {
        const rows = makeRows(120);
        rows[60] = makeRow(60, { content_json: "{" });
        const manager = makeManager({ queryByParams: async () => Result.ok(rows) });
        const outcome = await manager.queryByParams({ sessionId: "s1" });
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.equal(outcome.error.key, "CHAT_MESSAGE_CORRUPT");
        }
    });
});
