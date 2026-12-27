/**
 * T-S1（→ Step 1-3）：chat_message 三列 usage 持久化 round-trip。
 *
 * - 新建库 `chat_message` 有 prompt_tokens / completion_tokens / total_tokens 三列；
 * - INSERT assistant message 带 usage 后 SELECT 能读回；
 * - 不带 usage / 三列全 NULL 的老消息不展开 usage 字段（兼容路径）。
 *
 * T-S3（→ Step 3）：cache 两列 + model_name 读写 round-trip。
 *
 * - assistant 消息带 provider + modelName + cache 字段 → 读回保持；
 * - cache 两列全 NULL → usage 不含 cacheReadTokens/cacheCreationTokens；
 * - 仅 cache 有值（基础三列 NULL）→ usage 只含 cache 字段。
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { Result } from "../../src/api/common/errors/result.js";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Agent } from "../../src/api/model/agent/agent.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import { Model } from "../../src/api/model/provider/model.js";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import { SqliteProviderRepository } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 落一条服务商 + 已保存模型（协议/vendorModelId 供 MessageManager 来源快照解析）。 */
async function seedSavedModel(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    tag: string,
    protocol: "anthropic" | "openai" | "gemini",
    vendorModelId: string,
): Promise<{ readonly modelId: string; readonly protocol: "anthropic" | "openai" | "gemini"; readonly vendorModelId: string }> {
    const template = new TdbcTemplate(ctx.conn);
    const suffix = testIsolationSuffix();
    const provider = new LlmProvider(protocol, "https://api.example.com", `provider-${tag}-${suffix}`, {}, {});
    unwrap(await new SqliteProviderRepository(template).insert(provider));
    const model = new Model(
        randomUUID(),
        provider.id,
        vendorModelId,
        `display-${tag}-${suffix}`,
        {
            schemaVersion: 2,
            internal: { contextWindowTokens: 8192 },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" },
        },
        true,
        0,
        0,
    );
    unwrap(await new SqliteModelRepository(template).insert(model));
    return { modelId: model.id, protocol, vendorModelId };
}

/** 给会话绑一个全局 agent（可钉模型）并写会话级 modelId，供来源快照解析。
 * 旧 agentConfig 嵌套形状已摊平成会话行上的 agentId / modelId 两字段。 */
async function configureSessionModelSnapshot(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    sessionId: string,
    options: { readonly modelPin?: string; readonly sessionModelId?: string },
): Promise<void> {
    const suffix = testIsolationSuffix();
    const agentId = `snapshot-agent-${suffix}`;
    const definition: AgentDefinition = {
        name: `snapshot-agent-${suffix}`,
        prompts: { persist: [], dynamic: [] },
        ...(options.modelPin != null ? { model: options.modelPin } : {}),
    };
    unwrap(await ctx.agentService.insert(new Agent(agentId, "global", null, 0, "", Result.ok(definition))));
    // 旧 agentConfig 嵌套形状已摊平成会话行上的 agentId / modelId 两字段。
    unwrap(await ctx.sessions.updateByParams({
        id: sessionId,
        agentId,
        ...(options.sessionModelId != null ? { modelId: options.sessionModelId } : {}),
    }));
}

describe("message usage round-trip (T-S1)", () => {
    it("新建库 chat_message 含三个 usage 列", async () => {
        const ctx = getNovelMasterTestContext();
        const columns = await ctx.conn.query<{ name: string }>(
            `SELECT name FROM pragma_table_info('chat_message')`,
        );
        const names = columns.map((c) => c.name);
        assert.equal(names.includes("prompt_tokens"), true);
        assert.equal(names.includes("completion_tokens"), true);
        assert.equal(names.includes("total_tokens"), true);
    });

    it("新建库 chat_message 含 cache 两列与 model_name 列（T-S3）", async () => {
        const ctx = getNovelMasterTestContext();
        const columns = await ctx.conn.query<{ name: string }>(
            `SELECT name FROM pragma_table_info('chat_message')`,
        );
        const names = columns.map((c) => c.name);
        assert.equal(names.includes("cache_read_tokens"), true);
        assert.equal(names.includes("cache_creation_tokens"), true);
        assert.equal(names.includes("model_name"), true);
    });

    it("INSERT assistant message 带 usage → SELECT 读回三个字段", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "usage-round-trip"}));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("hello")).merge({
                usage: {
                    promptTokens: 12,
                    completionTokens: 34,
                    totalTokens: 46,
                },
            }).build()));
        assert.deepEqual({...appended.usage}, {
            promptTokens: 12,
            completionTokens: 34,
            totalTokens: 46,
        });

        // listBySession 读回
        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === appended.id);
        assert.ok(reloaded);
        assert.deepEqual({...reloaded!.usage}, {
            promptTokens: 12,
            completionTokens: 34,
            totalTokens: 46,
        });

        // get 单条读回
        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.deepEqual({...byId.usage}, {
            promptTokens: 12,
            completionTokens: 34,
            totalTokens: 46,
        });
    });

    it("INSERT message 不带 usage → SELECT usage 为 undefined", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "usage-undefined"}));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        assert.equal(appended.usage, undefined);

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === appended.id);
        assert.ok(reloaded);
        assert.equal(reloaded!.usage, undefined);
    });

    it("repo 直接 insert 三列全 NULL 的老消息 → usage 为 undefined（不展开空对象）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "legacy-null-usage"}));

        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        // 模拟老消息：构造一个不带 usage 的 NovelMasterChatMessage（三列会绑成 NULL）
        const legacy: NovelMasterChatMessage = {
            id: randomUUID(),
            sessionId: session.id,
            seq: 1,
            role: "assistant",
            content: TextBlocks.fromText("legacy"),
            provider: null,
            raw: null,
            createdAtMs: Date.now(),
            hidden: false,
        };
        await repo.insert(legacy);

        const read = unwrap(await repo.queryById(legacy.id));
        assert.ok(read);
        // 关键：三列全 NULL → 不展开成空对象，usage 字段根本不在
        assert.equal(read!.usage, undefined);
        assert.equal("usage" in read!, false);
    });

    it("usage 部分字段缺失时仍读回已有字段", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "usage-partial"}));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("partial")).merge({
                usage: { promptTokens: 99 },
            }).build()));
        assert.deepEqual({...appended.usage}, { promptTokens: 99 });

        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.deepEqual({...byId.usage}, { promptTokens: 99 });
    });
});

describe("message timing fields round-trip (T-MU1)", () => {
    it("新字段随 usage 往返保真（token + 耗时齐全）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "timing-round-trip"}));

        const usage = {
            promptTokens: 100,
            completionTokens: 40,
            totalTokens: 140,
            firstTokenMs: 320,
            durationMs: 2100,
        };
        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("timed")).merge({ usage }).build()));
        assert.deepEqual({...appended.usage}, usage);

        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.deepEqual({...byId.usage}, usage);
    });

    it("仅 token 无耗时 → usage 不含 firstTokenMs/durationMs（老数据形态）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "token-only"}));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("token-only")).merge({
                usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            }).build()));
        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.deepEqual({...byId.usage}, {
            promptTokens: 10,
            completionTokens: 5,
            totalTokens: 15,
        });
        assert.equal("firstTokenMs" in byId.usage!, false);
        assert.equal("durationMs" in byId.usage!, false);
    });

    it("仅耗时无 token → usage 只含耗时字段（token 统计不受影响）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "timing-only"}));

        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        const message: NovelMasterChatMessage = {
            id: randomUUID(),
            sessionId: session.id,
            seq: 1,
            role: "assistant",
            content: TextBlocks.fromText("timing-only"),
            provider: "openai",
            modelName: "gpt-5.2",
            raw: null,
            createdAtMs: Date.now(),
            hidden: false,
            usage: { firstTokenMs: 500, durationMs: 500 },
        };
        await repo.insert(message);

        const read = unwrap(await repo.queryById(message.id));
        assert.ok(read);
        assert.deepEqual({...read!.usage}, { firstTokenMs: 500, durationMs: 500 });
    });

    it("新建库 chat_message 含 first_token_ms / duration_ms 两列", async () => {
        const ctx = getNovelMasterTestContext();
        const columns = await ctx.conn.query<{ name: string }>(
            `SELECT name FROM pragma_table_info('chat_message')`,
        );
        const names = columns.map((c) => c.name);
        assert.equal(names.includes("first_token_ms"), true);
        assert.equal(names.includes("duration_ms"), true);
    });
});

describe("message cache/model_name round-trip (T-S3)", () => {
    it("assistant 落库按会话模型快照写 modelName，cache 字段读回保持", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "cache-round-trip"}));
        const seeded = await seedSavedModel(ctx, "cache", "anthropic", "claude-sonnet-4-5");
        await configureSessionModelSnapshot(ctx, session.id, { sessionModelId: seeded.modelId });

        const usage = {
            promptTokens: 100,
            completionTokens: 40,
            totalTokens: 140,
            cacheReadTokens: 2048,
            cacheCreationTokens: 512,
        };
        // provider 协议快照已随 chat_message.provider 列删除退出消息行（协议归属
        // usage_record 账本行，由 runner 记账时随 source 落库），消息行只留 vendorModelId。
        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("cached")).usage(usage).build()));
        assert.equal(appended.modelName, seeded.vendorModelId);
        assert.deepEqual({...appended.usage}, usage);

        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.equal(byId.modelName, seeded.vendorModelId);
        assert.deepEqual({...byId.usage}, usage);

        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        const reloaded = listed.find((m) => m.id === appended.id);
        assert.ok(reloaded);
        assert.equal(reloaded!.modelName, seeded.vendorModelId);
        assert.deepEqual({...reloaded!.usage}, usage);
    });

    it("会话解析不出模型 → assistant append 报 AGENT_MODEL_NOT_SET 且不落库", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "model-name-null"}));
        // 显式绑一个无 pin 模型、无会话兜底模型的智能体（夹具默认 agent 已 pin 模型，
        // 不能靠环境缺省）。行为变更：append 的 assistant 分支要求解析得出模型——
        // 旧「modelName 落 NULL 照常落库」契约已收紧为 fail-fast（101015）。
        await configureSessionModelSnapshot(ctx, session.id, {});

        const appended = await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("no-model")).build());
        assert.equal(appended.ok, false, "解析不出模型时 assistant append 返回 err");
        if (!appended.ok) {
            assert.ok(AppErrorOps.is(appended.error, "AGENT_MODEL_NOT_SET"));
        }
        const listed = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(listed.length, 0, "失败的消息不落库");
    });

    it("cache 两列全 NULL → usage 不含 cache 字段（老消息兼容）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "cache-null"}));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("no-cache")).merge({
                usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15 },
            }).build()));
        const byId = unwrap(await ctx.messages.queryById(appended.id));
        assert.deepEqual({...byId.usage}, {
            promptTokens: 10,
            completionTokens: 5,
            totalTokens: 15,
        });
        assert.equal("cacheReadTokens" in byId.usage!, false);
        assert.equal("cacheCreationTokens" in byId.usage!, false);
    });

    // 「G-1 不变量 / G-1 现状快照」两条已删：chat_message.provider 列已随消息行
    // 瘦身删除（协议快照移到 usage_record 账本行，由 runner 记账时写入），
    // 「cache 非 NULL ⟹ provider 非 NULL」不变量在消息行上已无载体可守；cache
    // 列本身的落库/读回由本文件其余用例守着。
    it("仅 cache 有值（基础三列 NULL）→ usage 只含 cache 字段", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "cache-only"}));

        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        const message: NovelMasterChatMessage = {
            id: randomUUID(),
            sessionId: session.id,
            seq: 1,
            role: "assistant",
            content: TextBlocks.fromText("cache-only"),
            modelName: "gpt-5.2",
            createdAtMs: Date.now(),
            hidden: false,
            usage: { cacheReadTokens: 33 },
        };
        await repo.insert(message);

        const read = unwrap(await repo.queryById(message.id));
        assert.ok(read);
        assert.deepEqual({...read!.usage}, { cacheReadTokens: 33 });
        assert.equal(read!.modelName, "gpt-5.2");
    });

    it("repo 直接 insert 五列全 NULL 的老消息 → usage 为 undefined（不展开空对象）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, {title: "legacy-null-cache"}));

        const repo = new MessageRepository(new TdbcTemplate(ctx.conn));
        const legacy: NovelMasterChatMessage = {
            id: randomUUID(),
            sessionId: session.id,
            seq: 1,
            role: "assistant",
            content: TextBlocks.fromText("legacy"),
            provider: null,
            raw: null,
            createdAtMs: Date.now(),
            hidden: false,
        };
        await repo.insert(legacy);

        const read = unwrap(await repo.queryById(legacy.id));
        assert.ok(read);
        assert.equal(read!.usage, undefined);
        assert.equal("usage" in read!, false);
        assert.equal(read!.modelName, undefined, "modelName NULL 不展键（构造器 != null 跳过）");
    });
});

describe("消息落库来源快照与字段补齐（NovelMasterChatMessage 可选字段）", () => {
    it("调用方只给 role/content → 管理器补齐 id / seq / createdAtMs / hidden / sessionId", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "minimal-fields" }));

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("minimal")).build()));
        assert.equal(typeof appended.id, "string");
        assert.ok(appended.id.length > 0, "id 由管理器补齐");
        assert.equal(appended.sessionId, session.id);
        assert.equal(appended.seq, 1);
        assert.ok(typeof appended.createdAtMs === "number" && appended.createdAtMs > 0, "时间由管理器补齐");
        assert.equal(appended.hidden, false);

        const read = unwrap(await ctx.messages.queryById(appended.id));
        assert.ok(read);
        assert.equal(read!.sessionId, session.id);
        assert.equal(read!.seq, 1);
        assert.ok(read!.createdAtMs > 0);
        assert.equal(read!.hidden, false);
    });

    it("助手消息按会话 modelId 解析快照：modelName=vendorModelId", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "session-model" }));
        const seeded = await seedSavedModel(ctx, "session-model", "openai", "gpt-5.2");
        await configureSessionModelSnapshot(ctx, session.id, { sessionModelId: seeded.modelId });

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("hi")).build()));
        assert.equal(appended.modelName, "gpt-5.2");
    });

    it("智能体定义钉了模型时优先于会话 modelId", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "agent-pin-model" }));
        const sessionModel = await seedSavedModel(ctx, "session-override", "openai", "gpt-session");
        const pinnedModel = await seedSavedModel(ctx, "agent-pin", "anthropic", "claude-pin");
        await configureSessionModelSnapshot(ctx, session.id, {
            modelPin: pinnedModel.modelId,
            sessionModelId: sessionModel.modelId,
        });

        const appended = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("hi")).build()));
        assert.equal(appended.modelName, "claude-pin", "钉住的模型 vendorModelId 优先");
    });

    it("会话模型快照在 append 落库时解析；后续改写正文不重解析", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "begin-complete" }));
        // 先绑一个无 pin 模型的智能体：解析不出模型 → modelName 不落快照。
        await configureSessionModelSnapshot(ctx, session.id, {});

        // 旧 begin（流式插行）/ complete（收口）读口已并入 append / updateByParams：
        // 插行同样走 append，收口只改正文。解析不出模型时插行 fail-fast（见上一用例），
        // 这里先让会话可用，再验证「改写正文不重解析模型快照」。
        unwrap(await ctx.sessions.updateByParams({ id: session.id, modelId: (await seedSavedModel(ctx, "begin-complete", "anthropic", "claude-first")).modelId }));

        const before = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("stream")).build()));
        assert.equal(before.modelName, "claude-first");

        // 会话换绑另一个模型后再改写正文：快照不重解析，行上仍是落库时的 vendorModelId。
        unwrap(await ctx.sessions.updateByParams({ id: session.id, modelId: (await seedSavedModel(ctx, "begin-complete-2", "gemini", "gemini-2.0-flash")).modelId }));
        unwrap(await ctx.messages.updateByParams(session.id, before.id, { content: TextBlocks.fromText("done") }));
        const completed = unwrap(await ctx.messages.queryById(before.id));
        assert.ok(completed);
        assert.equal(completed!.modelName, "claude-first", "改写正文不重解析模型快照");
        assert.deepEqual(completed!.content, [{ type: "text", text: "done" }]);

        // 新 append 的行才带新快照。
        const after = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("stream-2")).build()));
        assert.equal(after.modelName, "gemini-2.0-flash");
    });

    it("用户消息与工具结果消息不写 provider / modelName（即使会话配了模型）", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "non-assistant" }));
        const seeded = await seedSavedModel(ctx, "non-assistant", "anthropic", "claude-x");
        await configureSessionModelSnapshot(ctx, session.id, { sessionModelId: seeded.modelId });

        const user = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("hi")).build()));
        assert.equal(user.modelName, undefined);

        const toolResult = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content([
            { type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("ok") },
        ]).build()));
        assert.equal(toolResult.modelName, undefined);
    });

    it("调用方传入的 id / sessionId / seq / modelName / createdAtMs / hidden 被管理器无条件覆盖", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "override-fields" }));
        const seeded = await seedSavedModel(ctx, "override-fields", "openai", "gpt-override");
        await configureSessionModelSnapshot(ctx, session.id, { sessionModelId: seeded.modelId });

        const forged = NovelMasterChatMessage.builder()
            .id("forged-id")
            .sessionId("forged-session")
            .seq(999)
            .role("assistant")
            .content(TextBlocks.fromText("forged"))
            .modelName("forged-model")
            .createdAtMs(123)
            .hidden(true)
            .build();
        const appended = unwrap(await ctx.messages.append(session.id, forged));
        assert.notEqual(appended.id, "forged-id");
        assert.equal(appended.sessionId, session.id);
        assert.equal(appended.seq, 1);
        assert.equal(appended.modelName, "gpt-override", "模型快照由管理器按会话解析，调用方传的 modelName 不采纳");
        assert.notEqual(appended.createdAtMs, 123);
        assert.equal(appended.hidden, false);

        // 旧 begin（流式插行）已并入 append：user 消息不走模型解析分支。
        const forgedBegin = NovelMasterChatMessage.builder()
            .id("forged-id-2")
            .sessionId("forged-session-2")
            .seq(888)
            .role("user")
            .content(TextBlocks.fromText("forged-2"))
            .modelName("forged-model-2")
            .createdAtMs(456)
            .hidden(true)
            .build();
        const begun = unwrap(await ctx.messages.append(session.id, forgedBegin));
        assert.notEqual(begun.id, "forged-id-2");
        assert.equal(begun.sessionId, session.id);
        assert.equal(begun.seq, 2);
        assert.equal(begun.modelName, undefined, "user 消息不写模型快照");
        assert.notEqual(begun.createdAtMs, 456);
        assert.equal(begun.hidden, false);
    });
});
