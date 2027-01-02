/**
 * SessionUsageManager（读取链）：provider 档基线（账本 usage_record）+ 增量、
 * heuristic 档整体估算、无模型、contextWindow 未设置为 null、传入 prompt 视图的
 * 增量过滤、锚点失效（回滚截尾 / 压缩隐藏 / 账本无匹配行 / message_seq 为空）、
 * sessionSummary 的可见消息数与工具调用数现算。
 *
 * 账本走共享内存真库（SqliteUsageRecordRepository 真查询，T-SU1/T-SU3）；
 * 会话行 / 模型行 / build 产物 / 累加器权重用登记行假件——build 全链
 * （workplace / VFS / prepare）不在本文件覆盖面内。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, it } from "node:test";
import { SqliteUsageRecordRepository } from "../../src/internal/domain/repository/usage/impl/sqlite-usage-record.repository.js";
import type { UsageRecordInsert } from "../../src/internal/domain/model/usage/usage-record.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import {TextBlock} from "../../src/api/model/message/content-block.js";
import { ToolUseBlock } from "../../src/api/model/message/content-block.js";
import type { SessionRepository } from "../../src/internal/domain/repository/session/impl/session.repository.js";
import type { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import type { SessionPromptInputManager } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { TokenEstimatorStateManager } from "../../src/internal/domain/manager/usage/token-estimator-state.manager.js";
/** 夹具形状：与历史上提示词拼装产物的外壳同形（这两个用例在更早的接口变更后就已失效，这里只保证 import 存在）。 */
type SessionPromptInputBundle = { readonly definition: Record<string, unknown>; readonly layout: unknown; readonly ctx: { readonly workplaceDisplay: string; readonly messages: readonly NovelMasterChatMessage[] }; readonly input: { readonly messages: readonly NovelMasterChatMessage[] } };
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

/** 造一条消息（正文一段文本；可选 tool_use 块、hidden）。 */
function makeMessage(sessionId: string, seq: number, role: string, text: string, options: { readonly toolUse?: boolean; readonly hidden?: boolean } = {}): NovelMasterChatMessage {
    const blocks = options.toolUse === true ? [...TextBlock.fromText(text), new ToolUseBlock(`tool-${seq}`, "grep", { q: "x" })] : TextBlock.fromText(text);
    return NovelMasterChatMessage.builder().id(randomUUID()).sessionId(sessionId).seq(seq).role(role).content(blocks).createdAtMs(1_700_000_000_000 + seq).hidden(options.hidden ?? false).build() as NovelMasterChatMessage;
}

function makeModel(contextWindowTokens: number): Model {
    return new Model(MODEL_ID, "provider-x", VENDOR_MODEL, "显示名", { schemaVersion: 2, internal: { contextWindowTokens }, generation: { sampling: { enabled: false }, thinkingLevel: "off" } }, true, 0, 0);
}

function makeBundle(visible: readonly NovelMasterChatMessage[]): SessionPromptInputBundle {
    const definition = { name: "test", prompts: { system: "", persist: [], dynamic: [] }, model: MODEL_ID };
    return { definition, layout: definition.prompts, ctx: { workplaceDisplay: "", messages: visible }, input: { messages: visible } };
}

interface LedgerSeed {
    readonly sessionId: string;
    readonly messageSeq?: number | null;
    readonly provider?: string | null;
    readonly modelName?: string | null;
    readonly promptTokens?: number | null;
    readonly completionTokens?: number | null;
    readonly cacheReadTokens?: number | null;
    readonly cacheCreationTokens?: number | null;
    readonly createdAtMs?: number;
}

/** 直接落一条账本行（provider 列存协议名）；字段给才写，缺省 NULL。 */
async function insertLedger(seed: LedgerSeed): Promise<void> {
    const record: UsageRecordInsert = {
        sessionId: seed.sessionId,
        messageSeq: seed.messageSeq ?? null,
        provider: seed.provider ?? null,
        providerId: null,
        modelName: seed.modelName ?? null,
        promptTokens: seed.promptTokens ?? null,
        completionTokens: seed.completionTokens ?? null,
        totalTokens: null,
        cacheReadTokens: seed.cacheReadTokens ?? null,
        cacheCreationTokens: seed.cacheCreationTokens ?? null,
        firstTokenMs: null,
        durationMs: null,
        createdAtMs: seed.createdAtMs ?? 1_700_000_000_000,
    };
    unwrap(await new SqliteUsageRecordRepository(new TdbcTemplate(getNovelMasterTestContext().conn)).insert(record));
}

/** 换装本轮依赖：会话 / 模型 / build 产物 / 权重假件 + 绑测试库的账本仓储。 */
function mount(options: { readonly visible: readonly NovelMasterChatMessage[]; readonly model: Model | null }): void {
    registerInternalRow("usageRecordRepository", new SqliteUsageRecordRepository(new TdbcTemplate(getNovelMasterTestContext().conn)));
    registerInternalRow("sessionRepository", { queryById: async () => Result.ok(new Session(PROJECT_ID, null, null, "agent-x", MODEL_ID)) } as unknown as SessionRepository);
    registerInternalRow("modelRepository", { queryById: async () => Result.ok(options.model) } as unknown as SqliteModelRepository);
    registerInternalRow("sessionPromptInputManager", { build: async () => Result.ok(makeBundle(options.visible)) } as unknown as SessionPromptInputManager);
    registerInternalRow("tokenEstimatorStateManager", { rates: async () => ONES } as unknown as TokenEstimatorStateManager);
}

describe("SessionUsageManager.contextUsage", () => {
    it("provider 档：基线归一输入 + 基线序号起可见消息的增量（T-SU1）", async () => {
        const sessionId = randomUUID();
        const anchor = makeMessage(sessionId, 1, "assistant", "锚");
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        await insertLedger({ sessionId, messageSeq: 1, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        mount({ visible: [anchor, fresh], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 增量 = 锚点回复（1 han + 1 message）+ user（10 han + 1 message）= 13（全 1 权重）。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_013);
        assert.equal(usage.contextWindow, 100_000);
    });

    it("provider 档：取该会话该模型 created_at_ms 最新的账本行，别会话与 message_seq 空的行不参与", async () => {
        const sessionId = randomUUID();
        const otherSessionId = randomUUID();
        const older = makeMessage(sessionId, 1, "assistant", "旧");
        const newer = makeMessage(sessionId, 2, "assistant", "锚");
        await insertLedger({ sessionId, messageSeq: 1, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 10_000, completionTokens: 1, createdAtMs: 1_700_000_000_001 });
        await insertLedger({ sessionId, messageSeq: 2, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1, createdAtMs: 1_700_000_000_002 });
        await insertLedger({ sessionId: otherSessionId, messageSeq: 2, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 99_999, completionTokens: 1, createdAtMs: 1_700_000_000_003 });
        await insertLedger({ sessionId, messageSeq: null, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 88_888, completionTokens: 1, createdAtMs: 1_700_000_000_004 });
        mount({ visible: [older, newer], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 命中最新的 seq2 行（50 000）：增量只算锚点自身（1 han + 1 message）= 2。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_002);
    });

    it("provider 档：锚点序号之前的可见消息已含在基线里，不进增量", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 2, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        const earlier = makeMessage(sessionId, 0, "user", "前");
        const between = makeMessage(sessionId, 1, "user", "前");
        const anchor = makeMessage(sessionId, 2, "assistant", "锚");
        mount({ visible: [earlier, between, anchor], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 增量只算锚点自身（1 han + 1 message）；seq 0/1 已含在基线 50 000 里。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_002);
    });

    it("provider 档：传入 prompt 视图时增量按 prompt.messages 过滤锚点序号", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 1, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        const anchor = makeMessage(sessionId, 1, "assistant", "锚");
        mount({ visible: [anchor], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");
        const prompt: TokenEstimateRequestView = { messages: [makeMessage(sessionId, 0, "user", "前"), anchor, makeMessage(sessionId, 2, "user", "中".repeat(10))] };

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID, prompt));
        // 增量只算锚点（1 han + 1 message）+ prompt 里后续 user（10 han + 1 message）= 13；seq 0 已含在基线里。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_013);
    });

    it("provider 档基线按 model_name 匹配：换模型后不沿用（T-SU3）", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 1, provider: "openai", modelName: "别的模型", promptTokens: 99_999, completionTokens: 1 });
        const anchor = makeMessage(sessionId, 1, "assistant", "锚");
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        mount({ visible: [anchor, fresh], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 账本行模型名不匹配：整段可见上下文重估 = 2 + 11 = 13。
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 13);
    });

    it("基线 usage 归一失败（占位 0）按不可用处理，落 heuristic 档", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 1, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 0, completionTokens: 1 });
        const anchor = makeMessage(sessionId, 1, "assistant", "锚");
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        mount({ visible: [anchor, fresh], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 13);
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

    it("contextWindow 未设置（0）→ null；输入 token 按账本 provider 列协议归一（anthropic 含缓存列）", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 1, provider: "anthropic", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1, cacheReadTokens: 100, cacheCreationTokens: 50 });
        const anchor = makeMessage(sessionId, 1, "assistant", "锚");
        const fresh = makeMessage(sessionId, 2, "user", "中".repeat(10));
        mount({ visible: [anchor, fresh], model: makeModel(0) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // anthropic 加法项：50 000 + 100 + 50 = 50 150；增量 13。
        assert.equal(usage.source, "provider");
        assert.equal(usage.tokenCount, 50_163);
        assert.equal(usage.contextWindow, null);
    });
});

describe("SessionUsageManager.contextUsage 锚点失效（全部落 heuristic 档整体估算）", () => {
    it("回滚截尾后锚点消息已不在可见消息里", async () => {
        const sessionId = randomUUID();
        // 账本里仍留着截尾前那次请求的基线（seq 2）；回滚截尾后可见消息只到 seq 1。
        await insertLedger({ sessionId, messageSeq: 2, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        mount({ visible: [makeMessage(sessionId, 1, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        // 整体估算 = 10 han + 1 message = 11。
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
        assert.equal(usage.contextWindow, 100_000);
    });

    it("压缩把锚点那条响应隐藏后，锚点序号不在可见消息里", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: 2, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        const visible = makeMessage(sessionId, 1, "user", "中".repeat(10));
        const compressedAnchor = makeMessage(sessionId, 2, "assistant", "锚", { hidden: true });
        // 压缩后可见上下文已剔除 hidden 的锚点响应，账本行仍在。
        mount({ visible: [visible, compressedAnchor].filter((message) => !message.hidden), model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
    });

    it("账本里没有匹配的行（T-SU2）", async () => {
        const sessionId = randomUUID();
        mount({ visible: [makeMessage(sessionId, 1, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
        assert.equal(usage.contextWindow, 100_000);
    });

    it("账本匹配行的 message_seq 为空", async () => {
        const sessionId = randomUUID();
        await insertLedger({ sessionId, messageSeq: null, provider: "openai", modelName: VENDOR_MODEL, promptTokens: 50_000, completionTokens: 1 });
        mount({ visible: [makeMessage(sessionId, 1, "user", "中".repeat(10))], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const usage = unwrap(await manager.contextUsage(sessionId, MODEL_ID));
        assert.equal(usage.source, "heuristic");
        assert.equal(usage.tokenCount, 11);
    });
});

describe("SessionUsageManager.sessionSummary", () => {
    it("可见消息数与工具调用数现算，contextUsage 随读数（T-SU4/T-SU5）", async () => {
        const sessionId = randomUUID();
        const user = makeMessage(sessionId, 1, "user", "前");
        const assistant = makeMessage(sessionId, 2, "assistant", "答", { toolUse: true });
        mount({ visible: [user, assistant], model: makeModel(100_000) });
        const manager = getInternalRow("sessionUsageManager");

        const summary = unwrap(await manager.sessionSummary(sessionId));
        assert.equal(summary.visibleMessageCount, 2);
        assert.equal(summary.toolUseCount, 1);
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
