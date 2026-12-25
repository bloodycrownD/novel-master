/**
 * prompt 占用失效挂点回归：凡**移除/改写**「当前可见 prompt / 模型绑定」的
 * 路径，成功后必须把 session KKV 里的 `prompt_tokens` 行清掉（进程内热层由
 * 同一 helper 一起清）。纯**追加**（append）不失效——统计优先口径下由读口
 * 「基线 + anchorSeq 后增量估算」覆盖（2026-09-29 真机复验拍板）。
 *
 * 覆盖挂点：
 * - message.service：delete / updateContent / hideRange /
 *   showRange / truncateAfter（append 不失效，见首条用例）
 * - session.service：setSessionAgentConfig（会话级切 Agent / 切模型）
 * - message-checkpoint：rollbackToMessage（回滚）
 * - message-transcript-effects：setMessageFloorAtMessage（置位）
 * - persistent-state：setCurrentModelId（切模型 / 切 Agent）
 * - vfs：clearSessionPromptCaches（导入后对齐）
 *
 * 压缩（run-compaction）的同类断言在 `compaction-conditions/run-compaction.test.ts`。
 */
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  beforeEach, describe, it  } from "node:test";
import {  TextBlocks  } from "@/api/model/message/text-blocks.js";
import {  PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_PROMPT_TOKENS  } from "@/api/model/session-kkv/session-kkv-domains.js";
const sessionApiPromptTokenCache = getInternalRow("sessionApiPromptTokenCache");
import {  SessionApiPromptTokenEntry  } from "../../../src/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import {  freshCore, getInternalRow  } from "../../helpers/fresh-core.js";
import {  SessionPromptCaches  } from "../../../src/internal/domain/manager/chat/clear-session-prompt-caches.manager.js";
import type { SessionKkvPort } from "../../../src/api/model/session-kkv/session-kkv.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, purgeSoftDeleted, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000aa";

/** 预置一条 KKV 行（模拟上一轮 completed run 的落库值）。 */
async function seedRow(
    sessionKkv: SessionKkvPort,
    sessionId: string
): Promise<void> {
    await sessionKkv.set(
        sessionId,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY,
        SessionApiPromptTokenEntry.serialize({
            promptTokens: 4321,
            atMs: Date.now(),
        })
    );
    sessionApiPromptTokenCache.set(sessionId, {
        promptTokens: 4321,
        updatedAt: Date.now(),
    });
}

/**
 * 断言该会话的 prompt_tokens 行已被清掉（进程内热层同步清 + KKV 行删除）。
 *
 * 失效删除现在被所有 async 调用方 `await`（agent-runner 的 run 收尾两处
 * 除外，它们刻意保持 fire-and-forget），所以 await 返回后行必须已经消失——
 * 直接断言，不再轮询等待。
 */
async function assertRowGone(
    sessionKkv: SessionKkvPort,
    sessionId: string
): Promise<void> {
    const raw = unwrap(await sessionKkv.get(
        sessionId,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY
    ));
    assert.equal(raw, null, "prompt_tokens 行应已被清");
    assert.equal(
        sessionApiPromptTokenCache.get(sessionId),
        undefined,
        "进程内热层应同步清空"
    );
}

async function makeSession() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { ctx, project, session };
}

describe("prompt 占用失效挂点", () => {
    beforeEach(() => {
        sessionApiPromptTokenCache.clearAll();
    });

    it("message.append 后 KKV 行保留（纯追加由增量估算覆盖，统计优先口径）", async () => {
        const { ctx, session } = await makeSession();
        await seedRow(ctx.sessionKkv, session.id);

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("new turn")));
        const raw = unwrap(await ctx.sessionKkv.get(
            session.id,
            SESSION_KKV_DOMAIN_PROMPT_TOKENS,
            PROMPT_TOKENS_LAST_USAGE_KEY
        ));
        assert.notEqual(raw, null, "纯追加不得失效 API 基线（读口用 anchorSeq 增量覆盖）");
        assert.equal(
            sessionApiPromptTokenCache.get(session.id)?.promptTokens,
            4321,
            "热层保留"
        );
    });

    it("message.delete 后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const message = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("hi")
        ));
        await seedRow(ctx.sessionKkv, session.id);

        unwrap(await ctx.messages.delete(message.id));
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("message.updateContent 后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const message = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("before")
        ));
        await seedRow(ctx.sessionKkv, session.id);

        unwrap(await ctx.messages.updateContent(message.id, new TextBlocks("after")));
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("message.hideRange 后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const message = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("hide range")
        ));
        await seedRow(ctx.sessionKkv, session.id);

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, message.seq, message.seq, true));
        assert.equal(count, 1);
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("message.showRange 后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const message = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("show range")
        ));
        unwrap(await ctx.messages.updateHiddenRange(session.id, message.seq, message.seq, true));
        await seedRow(ctx.sessionKkv, session.id);

        const count = unwrap(await ctx.messages.updateHiddenRange(session.id, message.seq, message.seq, false));
        assert.equal(count, 1);
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("message.truncateAfter 后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const first = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("keep")
        ));
        unwrap(await ctx.messages.append(session.id, "assistant", new TextBlocks("tail")));
        await seedRow(ctx.sessionKkv, session.id);

        unwrap(await freshCore(ctx.conn).get("messageRuntimeService").truncateAfter(session.id, first.id));
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("回滚（sessionFs.rollbackFilesToMessage）后 KKV 行被清", async () => {
        const { ctx, project, session } = await makeSession();
        const svfs = ctx.sessionVfs(project.id, session.id);
        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("poem")));
        const assistant1 = unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            new TextBlocks("here")
        ));
        await svfs.write("/rb.md", "anchor-body");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("more")));
        const assistant2 = unwrap(await ctx.messages.append(
            session.id,
            "assistant",
            new TextBlocks("later")
        ));
        await svfs.write("/rb.md", "later-body");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        await seedRow(ctx.sessionKkv, session.id);
        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id
        );
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("置位（setMessageFloorAtMessage）后 KKV 行被清", async () => {
        const { ctx, project, session } = await makeSession();
        const anchor = unwrap(await ctx.messages.append(
            session.id,
            "user",
            new TextBlocks("anchor")
        ));
        unwrap(await ctx.messages.append(session.id, "assistant", new TextBlocks("reply")));
        await seedRow(ctx.sessionKkv, session.id);

        const effects = freshCore(ctx.conn).get("messageTranscriptEffectsService");
        unwrap(await effects.setMessageFloorAtMessage(project.id, session.id, anchor.id));
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("切模型（state.setCurrentModelId）后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        await ctx.state.setCurrentSessionId(session.id);
        await seedRow(ctx.sessionKkv, session.id);

        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("切换 Agent（state.setCurrentAgentId）后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        await ctx.state.setCurrentSessionId(session.id);
        await seedRow(ctx.sessionKkv, session.id);

        await ctx.state.setCurrentAgentId("test-default-agent");
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("切 Agent（sessions.setSessionAgentConfig）后 KKV 行被清", async () => {
        const { ctx, session } = await makeSession();
        const before = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        await seedRow(ctx.sessionKkv, session.id);

        // agentId 变更时 savedModelId 指纹不变，读口没有任何 agent 指纹可作第二道
        // 防线：正确性完全依赖这一个失效挂点，所以它必须被本用例钉住。
        const after = unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: "other-agent",
        }));
        assert.notEqual(after.agentId, before.agentId);
        await assertRowGone(ctx.sessionKkv, session.id);
    });

    it("setSessionAgentConfig 传与当前相同的配置 → KKV 行保留（收窄口径）", async () => {
        const { ctx, session } = await makeSession();
        const current = unwrap(await ctx.sessions.getSessionAgentConfig(session.id));
        await seedRow(ctx.sessionKkv, session.id);

        // overlay 语义下 patch 常常带与当前相同的值（前端表单整体回传 / CLI 重放
        // 同配置）。这类无效写不该清缓存，否则收窄白写、还多一次 KKV 写。
        const after = unwrap(await ctx.sessions.setSessionAgentConfig(session.id, {
            agentId: current.agentId,
            ...(current.modelId != null ? { modelId: current.modelId } : {}),
        }));
        assert.deepEqual(after, current);

        const raw = unwrap(await ctx.sessionKkv.get(
            session.id,
            SESSION_KKV_DOMAIN_PROMPT_TOKENS,
            PROMPT_TOKENS_LAST_USAGE_KEY
        ));
        assert.notEqual(raw, null, "配置未变时不应清掉 prompt_tokens 行");
        assert.equal(
            sessionApiPromptTokenCache.get(session.id)?.promptTokens,
            4321,
            "热层也应保留"
        );
    });

    it("导入对齐（clearSessionPromptCaches）后 KKV 行被清，pending 域保留", async () => {
        const { ctx, session } = await makeSession();
        await seedRow(ctx.sessionKkv, session.id);
        await ctx.sessionKkv.set(session.id, "user_vfs_pending", "queue", "[]");

        await SessionPromptCaches.clear(session.id);
        await assertRowGone(ctx.sessionKkv, session.id);

        assert.equal(
            unwrap(await ctx.sessionKkv.get(session.id, "user_vfs_pending", "queue")),
            "[]",
            "导入对齐只清提示词相关域，pending 域保留"
        );
    });

    it("会话删除（clearSession 整表清）连带清掉 prompt_tokens 行", async () => {
        const { ctx, session } = await makeSession();
        await seedRow(ctx.sessionKkv, session.id);
        // 走 service 层会话删除：delete 只标记软删，session_kkv 整表清发生在显式跑的清理体
        unwrap(await ctx.sessions.deleteByParams({ ids: [session.id] }));
        await purgeSoftDeleted();
        assert.equal(
            unwrap(await ctx.sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_PROMPT_TOKENS,
                PROMPT_TOKENS_LAST_USAGE_KEY
            )),
            null
        );
    });
});
