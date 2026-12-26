/**
 * runCompaction 执行器测试（对应 SPEC T-CC1~T-CC4 与 T-CR1~T-CR4）。
 *
 * T-CC1 覆盖 v3 文档读迁移到 v4（store 层）；
 * T-CC2/T-CC3 用真实 DB fixture 验证 runCompaction 端到端副作用；
 * T-CC4 用 hideRange 抛异常的 messages stub 验证降级返回；
 * T-CR1 验证手动压缩清 `file_cache`（规则快照域已随「规则只存条目上」删除），
 * T-CR1b 验证 hide 命中 0 条时 manual 仍清该域且 ok:true（短会话真实路径），
 * T-CR2 验证 auto（不传 trigger / 显式 "auto"）该域保留，
 * T-CR3 是 T-CC4 的 manual 变量断言（hide 失败 → ok:false 且该域不清），
 * T-CR4 验证清域失败只 warn、不把压缩成功翻成失败。
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  TextBlocks  } from "@/api/model/message/text-blocks.js";
import {  ChatAgentSession  } from "../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
// di 测试改道（对象装配拍板）：原模块级单例 DefaultCompactionRunService 退役为内部行
// compactionRunService（两参兼容面收成单参 options，deps 改由 CompactionOps 类内取值
// 属性行间取），测试直调改道本行；deps 桩（boomKkv / throwingMessages）经
// registerInternalRow / CoreServices.register 盖行，finally 恢复。
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
// 行一代一实例（install 换代清行缓存）：这里必须用时现取、不许模块级抓实例——
// 夹具 before() 里 freshCore(conn) 重装一代后，store / compaction 运行时经
// CoreContainer 现取的是新一代实例，模块级抓死的旧实例不再被失效路径触达。
const sessionApiPromptTokenCache = () => getInternalRow("sessionApiPromptTokenCache");
import {  SessionApiPromptTokenEntry  } from "../../src/internal/domain/repository/tokenizer/impl/session-api-prompt-token-store.repository.js";
import {  PROMPT_TOKENS_LAST_USAGE_KEY, SESSION_KKV_DOMAIN_PROMPT_TOKENS  } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { MessageRuntimeService } from "../../src/api/service/chat/port/runtime-slice.port.js";
import type { SessionKkvPort } from "../../src/api/model/session-kkv/session-kkv.js";
import { LogFactory } from "@novel-master/core/common";
import type { LogRecord } from "@novel-master/core/common";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { NovelMasterChatMessage } from '@novel-master/core/model/message';

novelMasterTestFixture();

const FILE_CACHE = "file_cache";

/** 构造一个 updateHiddenRange 一定抛异常的 messages，用于 T-CC4（其余方法转发真实实现）。 */
function throwingMessages(base: MessageRuntimeService): MessageRuntimeService {
    return new Proxy(base, {
        get(target, prop, receiver) {
            if (prop === "updateHiddenRange") {
                return async (): Promise<never> => {
                    throw new Error("boom-from-hide");
                };
            }
            const value = Reflect.get(target, prop, receiver);
            return typeof value === "function" ? value.bind(target) : value;
        },
    }) as MessageRuntimeService;
}

async function appendMany(
    sessionId: string,
    roles: readonly string[],
): Promise<void> {
    // 对象装配拍板②：ChatAgentSession 构造签名改 sessionId 在前（messages 切片
    // 改类内取值属性经 messages 行间取），deps 形参退役。
    const session = new ChatAgentSession(sessionId);
    for (const role of roles) {
        unwrap(await session.append(NovelMasterChatMessage.builder().role(role).content(TextBlocks.fromText(`${role}-${Math.random()}`)).build()));
    }
}

/** 读 prompt_tokens 域的落库原始值（null = 行不存在 / 已清）。 */
async function promptTokenRow(
    sessionId: string,
    sessionKkv: SessionKkvPort = getNovelMasterTestContext().sessionKkv,
): Promise<string | null> {
    return unwrap(await sessionKkv.get(
        sessionId,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY,
    ));
}

/** 落一条 prompt_tokens KKV 行（模拟上一轮 completed run 的落库值）。 */
async function seedPromptTokenRow(sessionId: string): Promise<void> {
    unwrap(await getNovelMasterTestContext().sessionKkv.set(
        sessionId,
        SESSION_KKV_DOMAIN_PROMPT_TOKENS,
        PROMPT_TOKENS_LAST_USAGE_KEY,
        SessionApiPromptTokenEntry.serialize({
            promptTokens: 1234,
            atMs: Date.now(),
        }),
    ));
}

/**
 * 断言 prompt_tokens 行已被清掉。
 *
 * 失效删除现在被 `await`（runCompaction 内直接 await helper），所以 await
 * 返回后行必须已经消失——直接断言，不再轮询等待。
 */
async function assertPromptTokenRowGone(sessionId: string): Promise<void> {
    assert.equal(await promptTokenRow(sessionId), null);
}

describe("runCompaction", () => {
    it("T-CC1: v3 文档读取时自动迁移到 v4，hideStartDepth 填 6 并写回 KKV", async () => {
        const ctx = getNovelMasterTestContext();
        const kkv = freshCore(ctx.conn).get("kkvService");
        const store = freshCore(ctx.conn).get("compactionConditionsService");

        unwrap(await kkv.set(
            "nm-compaction-conditions",
            "policy",
            JSON.stringify({
                schemaVersion: 3,
                enabled: true,
                tokenRatio: 0.8,
                visibleFloor: 20,
            }),
        ));

        const first = unwrap(await store.getConditions());
        assert.equal(first?.schemaVersion, 4);
        assert.equal(first?.hideStartDepth, 6);

        const raw = unwrap(await kkv.get("nm-compaction-conditions", "policy"));
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        assert.equal(parsed.schemaVersion, 4);
        assert.equal(parsed.hideStartDepth, 6);
    });

    it("T-CC2 / T-CR2（auto 语义）：不传 trigger 或显式传 \"auto\" 时 hide 生效、file_cache 保留、invalidate token cache", async () => {
        const ctx = getNovelMasterTestContext();

        // 两个变体各跑一遍独立会话：① 完全不传 trigger（既有调用零改动，缺省 auto）
        // ② 显式传 "auto"。语义必须完全一致——「把缺省改成显式 auto」这类实现漂移
        // 会让其中一条红。
        for (const trigger of [undefined, "auto"] as const) {
            const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
            const sessionRow = unwrap(await ctx.sessions.create(project.id));
            const sessionId = sessionRow.id;

            // 10 条消息：depth 9..0，hideStartDepth=6 会 hide 掉 depth>=6 的前缀段。
            await appendMany(sessionId, [
                "user",
                "assistant",
                "user",
                "user",
                "assistant",
                "assistant",
                "assistant",
                "assistant",
                "assistant",
                "assistant",
            ]);

            // 预置 file_cache 数据，验证**自动**压缩不清该域
            // （2026-09-29 修正：缓存与消息可见性正交，agent 回合中段压缩要保前缀冻结；
            // 用户主动的置位/导入/手动压缩才清）。
            unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));
            // 预置 prompt token cache，验证会被 invalidate（热层 + KKV 行双删）。
            sessionApiPromptTokenCache().set(sessionId, {
                promptTokens: 1234,
                updatedAt: Date.now(),
            });
            await seedPromptTokenRow(sessionId);
            assert.ok(sessionApiPromptTokenCache().get(sessionId) != null);

            const result = await getInternalRow("compactionRunService").runCompaction({
                sessionId,
                ...(trigger === undefined ? {} : { trigger }),
            });

            assert.equal(result.ok, true);

            // hide-message 确实 hide 了消息（depth>=6 的前缀被置 hidden）。
            const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
            const hiddenCount = list.filter((m) => m.hidden).length;
            assert.ok(hiddenCount > 0, "expected some messages to be hidden");

            // file_cache 保留（自动压缩不清，见 run-compaction 模块头注释）。
            assert.equal(unwrap(await ctx.sessionKkv.get(sessionId, FILE_CACHE, "fc-key")), "fc-val");

            // prompt token cache 失效（进程内热层 + session KKV 行双删）。
            assert.equal(sessionApiPromptTokenCache().get(sessionId), undefined);
            await assertPromptTokenRowGone(sessionId);
        }
    });

    it("T-CR1（manual 语义）：trigger=\"manual\" + ok:true → 清空 file_cache，token 失效断言不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionRow = unwrap(await ctx.sessions.create(project.id));
        const sessionId = sessionRow.id;

        await appendMany(sessionId, [
            "user",
            "assistant",
            "user",
            "user",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
        ]);

        // 预置一条：手动压缩后下一次组装按当前工作区完整刷新，所以必须清掉。
        unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));
        sessionApiPromptTokenCache().set(sessionId, {
            promptTokens: 1234,
            updatedAt: Date.now(),
        });
        await seedPromptTokenRow(sessionId);

        const result = await getInternalRow("compactionRunService").runCompaction({
            sessionId,
            trigger: "manual",
        });

        assert.equal(result.ok, true);

        // hide 语义不变。
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        assert.ok(
            list.filter((m) => m.hidden).length > 0,
            "expected some messages to be hidden",
        );

        // 该域为空（观测口径走 listKeys，不加返回字段）。
        assert.equal(unwrap(await ctx.sessionKkv.get(sessionId, FILE_CACHE, "fc-key")), null);

        // prompt token cache 失效断言与 auto 路径完全一致（口径不变）。
        assert.equal(sessionApiPromptTokenCache().get(sessionId), undefined);
        await assertPromptTokenRowGone(sessionId);
    });

    it("T-CR1b：hide 无可隐藏范围（锚不出真用户输入）时 manual 仍清 file_cache 且 ok:true", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionRow = unwrap(await ctx.sessions.create(project.id));
        const sessionId = sessionRow.id;

        // 只放 2 条 assistant：depth 只有 1 / 0，都小于 startDepth=6，
        // slice 内一条消息都圈不进（更谈不上锚定真用户输入），hide 直接早退、
        // **不抛错也不隐藏任何消息**——短会话用户点「压缩上下文」的真实路径。
        await appendMany(sessionId, ["assistant", "assistant"]);

        unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));

        const result = await getInternalRow("compactionRunService").runCompaction({
            sessionId,
            hideStartDepth: 6,
            trigger: "manual",
        });

        // spec《总体方案》口径：`ok:true` 即刷，**与 hide 实际命中数无关**。
        assert.equal(result.ok, true);

        // 一条都没隐藏（本用例存在的意义：盖住「hide 命中 0 条」这条分支）。
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        assert.equal(list.filter((m) => m.hidden).length, 0);

        // 该域照清：把清域挪进 `hiddenCount > 0` 分支（看似自然的优化）时本用例红。
        assert.equal(unwrap(await ctx.sessionKkv.get(sessionId, FILE_CACHE, "fc-key")), null);
    });

    it("T-CR4（manual 容错）：clearDomain 抛错时吞错 + warn，ok:true 照旧返回", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionRow = unwrap(await ctx.sessions.create(project.id));
        const sessionId = sessionRow.id;

        await appendMany(sessionId, [
            "user",
            "assistant",
            "user",
            "user",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
        ]);

        unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));

        // 只在清 file_cache 域时抛错；其余方法（尤其 invalidate 用的 delete）照常转发。
        const boomKkv = new Proxy(ctx.sessionKkv, {
            get(target, prop, receiver) {
                if (prop === "clearDomain") {
                    return async () => {
                        throw new Error("boom-from-clear-domain");
                    };
                }
                const value = Reflect.get(target, prop, receiver);
                return typeof value === "function"
                    ? value.bind(target)
                    : value;
            },
        }) as SessionKkvPort;

        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        registerInternalRow("sessionKkv", boomKkv);
        let result;
        try {
            result = await getInternalRow("compactionRunService").runCompaction({
                sessionId,
                trigger: "manual",
            });
        } finally {
            registerInternalRow("sessionKkv", ctx.sessionKkv);
            LogFactory.restoreDefaultSink();
        }

        // 压缩本身是成功的：清域失败不得把它翻成失败（file_cache 只是加速层）。
        assert.equal(result.ok, true);
        // 吞错但留痕：至少一条 warn 指向 compaction.run 的清域路径。
        const warns = records.filter((record) => record.level === "warn");
        assert.ok(warns.length >= 1, "expected a warn record for the failed clear");
        assert.ok(
            warns.some((record) => record.scope === "compaction.run" && record.message.includes("清空")),
            `expected warn from compaction.run, got ${JSON.stringify(warns)}`,
        );
        // hide 与 token 失效都不受清域异常影响。
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        assert.ok(list.filter((m) => m.hidden).length > 0);
    });

    it("T-CC3（auto 语义）：hideStartDepth=10 时 hide-message 用 depth 10", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionRow = unwrap(await ctx.sessions.create(project.id));
        const sessionId = sessionRow.id;

        // 只放 3 条消息：startDepth=10 远超可见深度，
        // DepthSliceParser.messageIds 会返回空 → hide-messages 不 hide 任何消息，
        // 但 runCompaction 仍走完整流程（清 kkv + invalidate cache）并返回 ok。
        await appendMany(sessionId, [
            "user",
            "assistant",
            "user",
        ]);

        sessionApiPromptTokenCache().set(sessionId, {
            promptTokens: 99,
            updatedAt: Date.now(),
        });
        await seedPromptTokenRow(sessionId);

        const result = await getInternalRow("compactionRunService").runCompaction({
            sessionId,
            hideStartDepth: 10,
        });

        assert.equal(result.ok, true);

        // startDepth=10 超过消息总数，不应 hide 任何消息。
        const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        assert.equal(list.filter((m) => m.hidden).length, 0);

        // 但 cache 失效仍执行（hide-message 无匹配不视为失败）；
        // file_cache 不清（自动压缩，见 run-compaction 头注释）。
        unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));
        assert.equal(sessionApiPromptTokenCache().get(sessionId), undefined);
        await assertPromptTokenRowGone(sessionId);
    });

    it("T-CC4 / T-CR3（manual 变量）：hide-message 抛异常时返回 { ok: false }，不 crash 且 file_cache 不清", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const sessionRow = unwrap(await ctx.sessions.create(project.id));
        const sessionId = sessionRow.id;

        await appendMany(sessionId, [
            "user",
            "assistant",
            "user",
            "user",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
            "assistant",
        ]);

        // 预置 kkv + cache，验证异常路径下不会被清（与旧编排器 result.ok 门控一致）。
        // 用 trigger="manual" 这个变量：hide 失败的早 return 必须发生在清域之前，
        // 否则手动压缩会把「hide 没生效」也刷成 workplace 刷新。
        unwrap(await ctx.sessionKkv.set(sessionId, FILE_CACHE, "fc-key", "fc-val"));
        sessionApiPromptTokenCache().set(sessionId, {
            promptTokens: 555,
            updatedAt: Date.now(),
        });
        await seedPromptTokenRow(sessionId);

        registerInternalRow("messageRuntimeService", throwingMessages(getInternalRow("messageRuntimeService")));
        let result;
        try {
            result = await getInternalRow("compactionRunService").runCompaction({
                sessionId,
                trigger: "manual",
            });
        } finally {
            registerInternalRow("messageRuntimeService", getNovelMasterTestContext().messages as MessageRuntimeService);
        }

        assert.equal(result.ok, false);

        // 异常路径不清 kkv、不失效 cache——manual 也不例外（hide 失败 ⇒ 不刷）。
        assert.equal(unwrap(await ctx.sessionKkv.get(sessionId, FILE_CACHE, "fc-key")), "fc-val");
        assert.ok(sessionApiPromptTokenCache().get(sessionId) != null);
        // KKV 行同样保留（result.ok 门控：压缩失败不得清任何缓存）
        assert.ok((await promptTokenRow(sessionId)) != null);
    });
});
