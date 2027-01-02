/**
 * 存储行 → 消息模型（NovelMasterChatMessage.fromRow / MessageUsage.fromRow / MessageExtra.fromJson）。
 *
 * @module test/chat/message-from-row
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Row } from "../../src/api/driver/tdbc.js";
import { MessageExtra } from "../../src/api/model/message/message-extra.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { MessageUsage } from "../../src/api/model/message/message-usage.js";

function baseRow(overrides: Row = {}): Row {
    return {
        id: "m1",
        session_id: "s1",
        seq: 3,
        role: "assistant",
        content_json: JSON.stringify({ blocks: [{ type: "text", text: "hi" }] }),
        model_name: "gpt-5.2",
        created_at_ms: 1700000000000,
        hidden: 1,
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

describe("NovelMasterChatMessage.fromRow 的附件", () => {
    it("attachments_json 不是合法 JSON 数组 → CHAT_MESSAGE_CORRUPT", () => {
        const result = NovelMasterChatMessage.fromRow(baseRow({ attachments_json: "{bad" }));
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.error.key, "CHAT_MESSAGE_CORRUPT");
            assert.match(result.error.message, /attachments_json 不是合法 JSON 数组/);
        }
    });

    it("认不出的附件条目逐条丢弃；全部丢光则没有 attachments", () => {
        const dropped = NovelMasterChatMessage.fromRow(baseRow({ attachments_json: JSON.stringify([{ name: 1 }]) }));
        assert.ok(dropped.ok);
        assert.equal(dropped.ok ? dropped.value.attachments : "unexpected", undefined);

        const mixed = NovelMasterChatMessage.fromRow(baseRow({
            attachments_json: JSON.stringify([
                { kind: "file", path: "/keep.md" },
                { name: "ops", source: "user_ops", type: "text", content: '<action name="write">\n{}\n</action>', action: "write" },
                { kind: "video", path: "/bad.mp4" },
            ]),
        }));
        assert.ok(mixed.ok);
        assert.deepEqual(mixed.ok ? mixed.value.attachments : undefined, [{ kind: "file", path: "/keep.md" }]);
    });
});

describe("MessageUsage.fromRow", () => {
    it("七列全空返回 undefined", () => {
        assert.equal(MessageUsage.fromRow(baseRow()), undefined);
    });

    it("只有 duration_ms 时对象上只有 durationMs", () => {
        const usage = MessageUsage.fromRow(baseRow({ duration_ms: 800 }));
        assert.deepEqual({ ...usage }, { durationMs: 800 });
        assert.deepEqual(Object.keys(usage ?? {}), ["durationMs"]);
    });

    it("有值的列读成数字并只带出这些字段", () => {
        const usage = MessageUsage.fromRow(baseRow({ prompt_tokens: "12", completion_tokens: 3, total_tokens: 15, cache_read_tokens: 2, cache_creation_tokens: 1, first_token_ms: 40, duration_ms: 90 }));
        assert.deepEqual({ ...usage }, { promptTokens: 12, completionTokens: 3, totalTokens: 15, cacheReadTokens: 2, cacheCreationTokens: 1, firstTokenMs: 40, durationMs: 90 });
    });
});

describe("MessageExtra.fromJson", () => {
    it("合法 JSON 对象原样读回", () => {
        const raw = JSON.stringify({ stopReason: "tool_use", stopRaw: "tool_calls", reasoningTokens: 7, cacheHitTokens: 3, cacheMissTokens: 9 });
        assert.deepEqual({ ...MessageExtra.fromJson(raw) }, { stopReason: "tool_use", stopRaw: "tool_calls", reasoningTokens: 7, cacheHitTokens: 3, cacheMissTokens: 9 });
    });

    it("空值、非法 JSON、非对象都返回 undefined", () => {
        for (const raw of [null, undefined, "", "[1]", "123", "null", "{broken"]) {
            assert.equal(MessageExtra.fromJson(raw), undefined, String(raw));
        }
    });
});

describe("NovelMasterChatMessage.fromRow", () => {
    it("非合法 JSON 正文 → CHAT_MESSAGE_CORRUPT，detail 带行 id 与原因", () => {
        const result = NovelMasterChatMessage.fromRow(baseRow({ content_json: "{" }));
        assert.equal(result.ok, false);
        if (result.ok) return;
        assert.equal(result.error.key, "CHAT_MESSAGE_CORRUPT");
        assert.match(result.error.message, /chat_message m1 content_json 不是合法 JSON/);
    });

    it("缺少 blocks 数组 → CHAT_MESSAGE_CORRUPT", () => {
        for (const contentJson of ["{}", JSON.stringify({ blocks: "x" })]) {
            const result = NovelMasterChatMessage.fromRow(baseRow({ content_json: contentJson }));
            assert.equal(result.ok, false, contentJson);
            assert.equal(result.ok ? undefined : result.error.key, "CHAT_MESSAGE_CORRUPT", contentJson);
            if (!result.ok) assert.match(result.error.message, /content_json 缺少 blocks 数组/);
        }
    });

    it("空列读成 null / 不含 attachments、usage、extra 键", () => {
        const result = NovelMasterChatMessage.fromRow(baseRow());
        assert.ok(result.ok);
        if (!result.ok) return;
        // chat_message.provider 列已删（协议快照移到 usage_record 账本行），模型行只留 model_name。
        assert.deepEqual({ ...result.value }, {
            id: "m1",
            sessionId: "s1",
            seq: 3,
            role: "assistant",
            content: [{ type: "text", text: "hi" }],
            modelName: "gpt-5.2",
            createdAtMs: 1700000000000,
            hidden: true,
        });
        assert.equal("attachments" in result.value, false);
        assert.equal("usage" in result.value, false);
        assert.equal("extra" in result.value, false);
    });

    it("有值列读成对应字段", () => {
        const attachment = { kind: "file", path: "/a.md" };
        const result = NovelMasterChatMessage.fromRow(baseRow({
            attachments_json: JSON.stringify([attachment]),
            prompt_tokens: 12,
            duration_ms: 800,
            extra_json: JSON.stringify({ stopReason: "max_tokens" }),
            hidden: 0,
        }));
        assert.ok(result.ok);
        if (!result.ok) return;
        assert.deepEqual(result.value.attachments, [attachment]);
        assert.deepEqual({ ...result.value.usage }, { promptTokens: 12, durationMs: 800 });
        assert.deepEqual({ ...result.value.extra }, { stopReason: "max_tokens" });
        assert.equal(result.value.hidden, false);
    });
});
