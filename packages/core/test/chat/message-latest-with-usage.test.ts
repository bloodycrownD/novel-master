/**
 * MessageRepository.queryLatestWithUsage（T-UR1）：会话里 model_name 相同、带 usage、
 * 未隐藏的最新一条助手消息（seq 最大）；四种情形——有匹配、模型名不同、usage 为空、
 * 会话没有消息；另验 hidden 行不取与 role 过滤。
 *
 * @module test/chat/message-latest-with-usage
 */

import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { MessageRepository } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

const VENDOR_MODEL = "vendor-latest-with-usage";

/** 落一条助手消息；usagePromptTokens 不传即落成 prompt_tokens NULL 的行。 */
async function insertMessage(template: TdbcTemplate, sessionId: string, seq: number, options: { readonly hidden?: boolean; readonly usagePromptTokens?: number; readonly role?: string } = {}): Promise<void> {
    const builder = NovelMasterChatMessage.builder()
        .id(randomUUID())
        .sessionId(sessionId)
        .seq(seq)
        .role(options.role ?? "assistant")
        .content(TextBlocks.fromText(`消息 ${seq}`))
        .provider("openai")
        .modelName(VENDOR_MODEL)
        .createdAtMs(1_700_000_000_000 + seq)
        .hidden(options.hidden ?? false);
    if (options.usagePromptTokens != null) {
        builder.usage({ promptTokens: options.usagePromptTokens, completionTokens: 5, totalTokens: options.usagePromptTokens + 5 });
    }
    unwrap(await new MessageRepository(template).insert(builder.build()));
}

describe("MessageRepository.queryLatestWithUsage (T-UR1)", () => {
    it("有匹配：同模型多条带 usage 时取 seq 最大的一条，user 行不取", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const sessionId = randomUUID();
        await insertMessage(template, sessionId, 1, { usagePromptTokens: 10 });
        await insertMessage(template, sessionId, 2, { usagePromptTokens: 20 });
        // user 行即使 seq 更大也不算基线。
        await insertMessage(template, sessionId, 3, { role: "user", usagePromptTokens: 99 });

        const repo = new MessageRepository(template);
        const latest = unwrap(await repo.queryLatestWithUsage(sessionId, VENDOR_MODEL));
        assert.ok(latest != null);
        assert.equal(latest.seq, 2);
        assert.equal(latest.modelName, VENDOR_MODEL);
        assert.equal(latest.usage?.promptTokens, 20);
    });

    it("模型名不同：会话里有消息但 model_name 对不上，返回 null", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const sessionId = randomUUID();
        await insertMessage(template, sessionId, 1, { usagePromptTokens: 10 });

        const repo = new MessageRepository(template);
        assert.equal(unwrap(await repo.queryLatestWithUsage(sessionId, "vendor-other")), null);
    });

    it("usage 为空：匹配行的 prompt_tokens 全是 NULL，返回 null", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const sessionId = randomUUID();
        await insertMessage(template, sessionId, 1);
        await insertMessage(template, sessionId, 2);

        const repo = new MessageRepository(template);
        assert.equal(unwrap(await repo.queryLatestWithUsage(sessionId, VENDOR_MODEL)), null);
    });

    it("会话没有消息：返回 null", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const repo = new MessageRepository(template);
        assert.equal(unwrap(await repo.queryLatestWithUsage(randomUUID(), VENDOR_MODEL)), null);
    });

    it("hidden 行不取：最新一条已隐藏时回退到更早的可见行", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const sessionId = randomUUID();
        await insertMessage(template, sessionId, 1, { usagePromptTokens: 10 });
        await insertMessage(template, sessionId, 2, { usagePromptTokens: 20, hidden: true });

        const repo = new MessageRepository(template);
        const latest = unwrap(await repo.queryLatestWithUsage(sessionId, VENDOR_MODEL));
        assert.ok(latest != null);
        assert.equal(latest.seq, 1);
    });
});
