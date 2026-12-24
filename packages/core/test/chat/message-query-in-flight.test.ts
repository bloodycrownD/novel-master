/**
 * MessageManager.queryByParams 的在途请求语义。
 *
 * - 分片边界被 abort 命中：落定为中断、不返回半份结果，后续不再让步；
 * - 入口已 abort：读仓储后第一个检查点直接中止、零次让步；
 * - 已完成后再 abort 无效果；
 * - 仓储失败 / 坏行沿用整次失败。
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

/** 只装 queryByParams 用到的两个条目：仓储与片间让步。 */
function makeManager(
    repo: { queryByParams(params: MessageQuery): Promise<Result<Row[], AppError>> },
    yieldFn?: () => Promise<void>,
): MessageManager {
    const manager = new MessageManager();
    manager.bindContainer({
        get(name: string) {
            if (name === "messageRepository") return repo;
            if (name === "yieldFn") return yieldFn;
            throw new Error(`意外取件：${name}`);
        },
    } as unknown as Pickup);
    return manager;
}

describe("MessageManager.queryByParams 在途请求", () => {
    it("T-Q1: 120 行正常完成——分片让步两次，结果按序完整", async () => {
        let yieldCalls = 0;
        const manager = makeManager(
            { queryByParams: async () => Result.ok(makeRows(120)) },
            async () => { yieldCalls += 1; },
        );
        const outcome = await manager.queryByParams({ sessionId: "s1" }).result;
        assert.equal(outcome.kind, "completed");
        if (outcome.kind !== "completed") return;
        assert.equal(outcome.value.length, 120);
        assert.equal(outcome.value[0]?.seq, 1);
        assert.equal(outcome.value[119]?.seq, 120);
        assert.equal(yieldCalls, 2);
    });

    it("T-Q2: 分片边界 abort——落定中断、不返回半份结果、后续不再让步", async () => {
        let yieldCalls = 0;
        let request: ReturnType<MessageManager["queryByParams"]> | undefined;
        const manager = makeManager(
            { queryByParams: async () => Result.ok(makeRows(120)) },
            async () => {
                yieldCalls += 1;
                // 第一片后让步期间发起取消：下一片边界检查点命中。
                request?.abort();
            },
        );
        request = manager.queryByParams({ sessionId: "s1" });
        const outcome = await request.result;
        assert.deepEqual({ ...outcome }, { kind: "cancelled", reason: "user-stop" });
        // 中断点先于第二次让步：命中后直接离开，不再让步。
        assert.equal(yieldCalls, 1);
        assert.equal("value" in outcome, false);
    });

    it("T-Q3: 入口 abort——仓储返回后第一个检查点即中断，零次让步", async () => {
        let yieldCalls = 0;
        const manager = makeManager(
            { queryByParams: async () => Result.ok(makeRows(120)) },
            async () => { yieldCalls += 1; },
        );
        const request = manager.queryByParams({ sessionId: "s1" });
        request.abort();
        const outcome = await request.result;
        assert.deepEqual({ ...outcome }, { kind: "cancelled", reason: "user-stop" });
        assert.equal(yieldCalls, 0);
    });

    it("T-Q4: 已完成后再 abort 不改变已落定结果", async () => {
        const manager = makeManager({ queryByParams: async () => Result.ok(makeRows(3)) });
        const request = manager.queryByParams({ sessionId: "s1" });
        const settled = request.result;
        const first = await settled;
        request.abort();
        assert.equal(first.kind, "completed");
        assert.deepEqual(await settled, first);
    });

    it("T-Q5: 仓储读取失败落定为 Failed", async () => {
        const manager = makeManager({
            queryByParams: async () => Result.err(new AppError("INFRA_UNEXPECTED_ERROR", { detail: "读失败" })),
        });
        const outcome = await manager.queryByParams({ sessionId: "s1" }).result;
        assert.equal(outcome.kind, "failed");
    });

    it("T-Q6: 读到坏行沿用整次失败、不返回半份结果", async () => {
        const rows = makeRows(120);
        rows[60] = makeRow(60, { content_json: "{" });
        const manager = makeManager({ queryByParams: async () => Result.ok(rows) });
        const outcome = await manager.queryByParams({ sessionId: "s1" }).result;
        assert.equal(outcome.kind, "failed");
        if (outcome.kind === "failed") {
            assert.equal(outcome.error.key, "CHAT_MESSAGE_CORRUPT");
        }
    });
});
