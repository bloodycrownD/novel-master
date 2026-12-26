/**
 * SessionUsageManager（读取链）：provider 档基线 + 增量、heuristic 档整体
 * 估算、无模型、contextWindow 未设置为 null、传入 prompt 视图的增量过滤、
 * sessionSummary 的可见消息数与工具调用数现算。
 *
 * 消息行走共享内存真库（queryLatestWithUsage 真查询，T-SU1/T-SU3）；
 * 会话行 / 模型行 / build 产物 / 累加器权重用登记行假件——build 全链
 * （workplace / VFS / prepare）不在本文件覆盖面内。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { SessionUsageManager } from "../../src/internal/domain/manager/usage/session-usage.manager.js";
import { MessageRepository } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { NovelMasterChatMessage, type StoredNovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import { ToolUseBlock } from "../../src/api/model/message/content-block.js";
import type { SessionRepository } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import type { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import type { SessionPromptInputManager } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { TokenEstimatorStateManager } from "../../src/internal/domain/manager/usage/token-estimator-state.manager.js";
import type { SessionPromptInputBundle } from "../../src/api/model/chat/session-prompt-input-bundle.js";
import type { TokenEstimateRequestView, TokenEstimateRates } from "../../src/api/common/token-estimate/token-feature-buckets.js";
import { Session } from "../../src/api/model/session/session.js";
import { Model } from "../../src/api/model/provider/model.js";
import { Result } from "../../src/api/common/errors/result.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { freshCore, getInternalRow, registerInternalRow } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

novelMasterTestFixture();
freshCore({} as TdbcConnection);

const PROJECT_ID = randomUUID();
const MODEL_ID = "model-usage-test";
const VENDOR_MODEL = "vendor-session-usage";

/** 全 1 权重：估算值 = 九桶特征计数之和，断言直观。 */
const ONES: TokenEstimateRates = { han: 1, latin: 1, digit: 1, hangul: 1, cyrillic: 1, emoji: 1, other: 1, message: 1, image: 1 };

/** 造一条消息（正文一段文本；可选 tool_use 块、usage、hidden）。 */
function makeMessage(sessionId: string, seq: number, role: string, text: string, options: { readonly provider?: string | null; readonly modelName?: string | null; readonly usagePromptTokens?: number; readonly toolUse?: boolean; readonly hidden?: boolean } = {}): StoredNovelMasterChatMessage {
    const blocks = options.toolUse === true ? [...TextBlocks.fromText(text), new ToolUseBlock(`tool-${seq}`, "grep", { q: "x" })] : TextBlocks.fromText(text);
    const builder = NovelMasterChatMessage.builder().id(randomUUID()).sessionId(sessionId).seq(seq).role(role).content(blocks).provider(options.provider ?? null).modelName(options.modelName ?? null).createdAtMs(1_700_000_000_000 + seq).hidden(options.hidden ?? false);
    if (options.usagePromptTokens != null) {
        builder.usage({ promptTokens: options.usagePromptTokens, completionTokens: 1, totalTokens: options.usagePromptTokens + 1 });
    }
    return builder.build() as StoredNovelMasterChatMessage;
}

function makeModel(contextWindowTokens: number): Model {
    return new Model(MODEL_ID, "provider-x", VENDOR_MODEL, "显示名", { schemaVersion: 2, internal: { contextWindowTokens }, generation: { sampling: { enabled: false }, thinkingLevel: "off" } }, true, 0, 0);
}

function makeBundle(visible: readonly StoredNovelMasterChatMessage[]): SessionPromptInputBundle {
    const definition = { name: "test", prompts: { system: "", persist: [], dynamic: [] }, model: MODEL_ID };
    return { definition, layout: definition.prompts, ctx: { workplaceDisplay: "", messages: visible }, input: { messages: visible } };
}

/** 换装本轮依赖：会话 / 模型 / build 产物 / 权重假件 + 绑测试库的消息仓储。 */
function mount(options: { readonly visible: readonly StoredNovelMasterChatMessage[]; readonly model: Model | null }): void {
    registerInternalRow("messageRepository", new MessageRepository(new TdbcTemplate(getNovelMasterTestContext().conn)));
    registerInternalRow("sessionRepository", { queryById: async () => Result.ok(new Session(PROJECT_ID, null, null, { agentId: "agent-x", modelId: MODEL_ID })) } as unknown as SessionRepository);
    registerInternalRow("modelRepository", { queryById: async () => Result.ok(options.model) } as unknown as SqliteModelRepository);
    registerInternalRow("sessionPromptInputManager", { build: async () => Result.ok(makeBundle(options.visible)) } as unknown as SessionPromptInputManager);
    registerInternalRow("tokenEstimatorStateManager", { rates: async () => ONES } as unknown as TokenEstimatorStateManager);
}

async function insertRow(message: StoredNovelMasterChatMessage): Promise<void> {
    unwrap(await new MessageRepository(new TdbcTemplate(getNovelMasterTestContext().conn)).insert(message));
}

describe("SessionUsageManager.contextUsage", () => {
    it("provider 档：基线归一输入 + 基线序号起可见消息的增量（T-SU1）", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚", { provider: "openai", modelName: VENDOR_MODEL, usagePromptTokens: 50_000 });
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        await insertRow(anchor);
        await insertRow(fresh);
        mount({ visible: [anchor, fresh], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 增量 = 锚点回复（1 han + 1 message）+ user（10 han + 1 message）= 13（全 1 权重）。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_000 + 13);
        assert.equal(usage.contextWindow, 100_000);
    });

    it("provider 档：锚点序号之前的可见消息已含在基线里，不进增量", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 2, "assistant", "锚", { provider: "openai", modelName: VENDOR_MODEL, usagePromptTokens: 50_000 });
        await insertRow(anchor);
        const earlier = makeMessage(sessionId, 0, "user", "前");
        const between = makeMessage(sessionId, 1, "user", "前");
        mount({ visible: [earlier, between, anchor], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 增量只算锚点自身（1 han + 1 message）；seq 0/1 已含在基线 50_000 里。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_002);
    });

    it("provider 档：传入 prompt 视图时增量按 prompt.messages 过滤锚点序号", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚", { provider: "openai", modelName: VENDOR_MODEL, usagePromptTokens: 50_000 });
        await insertRow(anchor);
        mount({ visible: [anchor], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");
        const prompt: TokenEstimateRequestView = { messages: [makeMessage(sessionId, 2, "user", "中".repeat(10))] };

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID, prompt));
        // 增量只算 prompt 里的那条 user（10 han + 1 message）= 11。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_011);
    });

    it("heuristic 档：消息表没有该模型的带 usage 行，对可见上下文整体估算（T-SU2）", async () => {
        const sessionId = randomUUID();
        mount({ visible: [makeMessage(sessionId, 1, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
        assert.equal(usage.contextWindow, 100_000);
    });

    it("provider 档基线按 model_name 匹配：换模型后不沿用（T-SU3）", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚", { provider: "openai", modelName: "别的模型", usagePromptTokens: 99_999 });
        await insertRow(anchor);
        mount({ visible: [makeMessage(sessionId, 2, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
    });

    it("基线 usage 归一失败（占位 0）按不可用处理，落 heuristic 档", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚", { provider: "openai", modelName: VENDOR_MODEL, usagePromptTokens: 0 });
        await insertRow(anchor);
        mount({ visible: [makeMessage(sessionId, 2, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
    });

    it("无模型：heuristic 档、contextWindow null", async () => {
        const sessionId = randomUUID();
        mount({ visible: [makeMessage(sessionId, 1, "user", "中".repeat(10))], model: null });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
        assert.equal(usage.contextWindow, null);
    });

    it("contextWindow 未设置（0）→ null，provider 档读数不受影响", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚", { provider: "anthropic", modelName: VENDOR_MODEL, usagePromptTokens: 50_000 });
        await insertRow(anchor);
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        await insertRow(fresh);
        mount({ visible: [anchor, fresh], model: makeModel(0) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "provider");
        assert.equal(usage.contextWindow, null);
    });
});

describe("SessionUsageManager.sessionSummary", () => {
    it("可见消息数与工具调用数现算，contextUsage 随读数（T-SU4/T-SU5）", async () => {
        const sessionId = randomUUID();
        const user = makeMessage(sessionId, 1, "user", "前");
        const assistant = makeMessage(sessionId, 2, "assistant", "答", { toolUse: true });
        // 压缩隐藏的 assistant 行：工具调用数含 hidden（T-SU4 括号），可见数不含。
        const hidden = makeMessage(sessionId, 3, "assistant", "压缩前的旧回复", { toolUse: true, hidden: true });
        await insertRow(user);
        await insertRow(assistant);
        await insertRow(hidden);
        mount({ visible: [user, assistant], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const summary = unwrap(await manager.sessionSummary(sessionId));
        assert.equal(summary.visibleMessageCount, 2);
        assert.equal(summary.toolUseCount, 2);
        assert.equal(summary.contextUsage.source, "heuristic");
    });

    it("空会话：两计数为 0、contextUsage 为估算档（T-SU5）", async () => {
        const sessionId = randomUUID();
        mount({ visible: [], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const summary = unwrap(await manager.sessionSummary(sessionId));
        assert.equal(summary.visibleMessageCount, 0);
        assert.equal(summary.toolUseCount, 0);
        assert.equal(summary.contextUsage.source, "heuristic");
    });

    it("会话不存在 → CHAT_NOT_FOUND", async () => {
        mount({ visible: [], model: makeModel(100_000) });
        registerInternalRow("sessionRepository", { queryById: async () => Result.ok(null) } as unknown as SessionRepository);
        const manager = getInternalRow("sessionUsageManager");

        const result = await manager.sessionSummary("no-such-session");
        assert.equal(result.ok, false);
    });
});
