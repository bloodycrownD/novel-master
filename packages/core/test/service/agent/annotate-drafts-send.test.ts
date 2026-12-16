/**
 * annotateDrafts 发送契约（T-AN3/T-AN4/T-AN6 Core 位点）。
 */

import {  Result  } from "../../../src/api/common/errors/either.js";
import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  userVfsUnifiedToolTurnFlag  } from "../../../src/internal/infra/config/user-vfs-unified-tool-turn.js";
import {  UserMessageFormatter  } from "../../../src/internal/domain/component/chat/prompt/user-message-formatter.js";
import {  AttachmentXmlCodec  } from "../../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import {  AttachmentScanner  } from "../../../src/internal/domain/component/chat/attachment/attachment-scanner.js";
import {  messageAttachmentSchema, type MessageAttachment  } from "../../../src/api/model/chat/message-attachment.schema.js";
import type { AnnotateDraft } from "../../../src/api/model/chat/annotate-draft.schema.js";
import {  tCore  } from "../../helpers/core-i18n.js";
// 构造改道（service-rules §4.2）：agentRegistry / sessionKkv / workplace 收进服务构造期
// 自建——definition 经真 registry 种子（upsert 覆盖写），conn/state 用共享内存库夹具。
import {  freshCore  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 测试用 savedModelId（schema/state 指针均要求 UUID 形态；本文件用例只到前奏，值不被消费）。 */
const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000c2";

const sampleDefinition: AgentDefinition = {
    name: "Test",
    prompts: { persist: [], dynamic: [] },
    model: TEST_SAVED_MODEL_ID,
};

/** 最小真 eventBus：runner 无条件 publish（bus.publish 直接调订阅方），{} 桩会让 runner 期炸——无订阅者时 publish 即空转。 */
function realEventBus(): AgentTurnDeps["eventBus"] {
    const handlers = new Map<string, Set<(payload: unknown) => void>>();
    return {
        publish: (type: string, payload: unknown) => {
            const set = handlers.get(type);
            if (set != null) for (const h of set) h(payload);
        },
        subscribe: (type: string, handler: (payload: unknown) => void) => {
            let set = handlers.get(type);
            if (set == null) {
                set = new Set();
                handlers.set(type, set);
            }
            set.add(handler);
            return { unsubscribe: () => set!.delete(handler) };
        },
        unsubscribe: (type: string, handler: (payload: unknown) => void) => {
            handlers.get(type)?.delete(handler);
        },
    } as unknown as AgentTurnDeps["eventBus"];
}

async function makeRuntime(overrides: {
    readonly listBySession?: () => Promise<
        ReadonlyArray<{ id?: string; role: string; content: unknown; raw?: unknown }>
    >;
    readonly append?: (
        sessionId: string,
        role: string,
        content: unknown,
        opts?: { attachments?: readonly MessageAttachment[] },
    ) => Promise<{ id: string }>;
    readonly delete?: (id: string) => Promise<void>;
    readonly sessionVfs?: () => {
        read: (path: string) => Promise<unknown>;
    };
}): Promise<AgentTurnDeps> {
    const ctx = getNovelMasterTestContext();
    // resolve 链的 agent 指针与定义真源在服务构造期自建的 registry / state 里：
    // 指针 "a1"（与旧 mock state 同值）+ upsert 覆盖写（同名文件，幂等）。
    const core = freshCore(ctx.conn);
    core.register("state", ctx.state);
    await core.get("agentRegistryManager").upsert("a1", sampleDefinition);
    await ctx.state.setCurrentAgentId("a1");
    await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);
    // vfs 桩按路径分流：草稿源文本读口走测试假件；agent 定义文件仓的读路径（全在
    // /meta/、/projects/ 根下——registry resolve 链经文件仓储读上面的 upsert 种子）
    // 仍走本代真 vfs 行。纯内存假件会把 resolve 链一起饿死（agentRegistry 读不到
    // 种子定义 → AGENT_REFERENCED_NOT_FOUND），append 永不落库。
    const realVfs = core.get("vfs");
    const draftVfs = overrides.sessionVfs ?? (() => ({ read: async () => Result.err(new Error("no vfs in stub")) }));
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: {
            listBySession: overrides.listBySession ?? (async () => []),
            // 错误通道迁移二期：append/delete 走 Result 通道——override 仍写裸值，这里统一包 Ok。
            append:
                overrides.append != null
                    ? (async (...args: Parameters<NonNullable<typeof overrides.append>>) => Result.ok(await overrides.append!(...args))) as unknown as AgentTurnDeps["messages"]["append"]
                    : (async () => Result.ok({ id: "m1", role: "user", content: { blocks: [] } })) as unknown as AgentTurnDeps["messages"]["append"],
            delete: (async (...args: Parameters<NonNullable<typeof overrides.delete>>) => {
                await overrides.delete!(...args);
                return Result.ok(undefined);
            }) as unknown as AgentTurnDeps["messages"]["delete"],
        } as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: {
            capture: async () => undefined,
            release: async () => undefined,
            backfillMissingBaselines: async () => undefined,
        } as unknown as AgentTurnDeps["messageCheckpoint"],
        modelRequests: {} as unknown as AgentTurnDeps["modelRequests"],
        eventBus: realEventBus(),
        compactionConditionEvaluator:
            undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        // 统一路径模型（变更点 12）：runtime 端口收敛为单一 vfs() 工厂，annotate
        // 行号补算经它 read 草稿 path；默认「读不到」时静默跳过行号补算、
        // 不阻断 append 编排（分流规则见上方 realVfs / draftVfs 注释）。
        vfs: (() => ({
            read: async (path: string) =>
                path.startsWith("/meta/") || path.startsWith("/projects/") ? realVfs().read(path) : draftVfs().read(path),
        })) as unknown as AgentTurnDeps["vfs"],
        sessions: {
            // resolve 链已改会话级 agentId（R16）：stub 必须给 agentId（与 state 指针/种子同值）。
            getSessionAgentConfig: async () => Result.ok({ mode: "follow", agentId: "a1" }),
        } as unknown as AgentTurnDeps["sessions"],
    };
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnDeps) {
    const core = freshCore(runtime.conn);
    core.register("state", runtime.state as unknown as CoreSet["persistentStateService"]);
    core.register("sessions", runtime.sessionRuntimeService as unknown as CoreSet["sessionRuntimeService"]);
    core.register("messages", runtime.messageRuntimeService as unknown as CoreSet["messageRuntimeService"]);
    core.register("messageCheckpoint", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    core.register("modelRequests", runtime.modelRequestService as unknown as CoreSet["modelRequestService"]);
    core.register("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.persistentPreferences != null) core.register("preferences", runtime.persistentPreferences as unknown as CoreSet["persistentPreferences"]);
    if (runtime.compactionConditionEvaluator != null) core.register("compactionConditions", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditionsService"]);
    if (runtime.mcpRuntime != null) core.register("mcp", runtime.mcpRuntime as unknown as CoreSet["mcpRuntime"]);
    if (runtime.streamRegistry != null) core.register("agentTurnExtras", { streamRegistry: runtime.streamRegistry } as unknown as CoreSet["agentTurnExtras"]);
    if (runtime.skillsService != null) core.register("skills", runtime.skills() as unknown as CoreSet["skillsService"]);
    core.register("vfs", runtime.vfs as unknown as CoreSet["vfs"]);
    return core.get("agentTurnService");
}

describe("annotateDrafts send (T-AN3/T-AN4/T-AN6 core)", () => {
    it("T-AN4: 仅 annotateDrafts → hasInput/shouldAppend；禁空续跑删末条", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        const deleted: string[] = [];
        const appended: Array<{
            attachments?: readonly MessageAttachment[];
        }> = [];
        const trailingId = "u-trailing";
        const runtime = await makeRuntime({
            listBySession: async () => [
                { id: trailingId, role: "user", content: { blocks: [] } },
            ],
            delete: async (id) => {
                deleted.push(id);
            },
            append: async (_s, _r, _c, opts) => {
                appended.push({ attachments: opts?.attachments });
                return { id: "u-new" };
            },
        });

        // stub runner：避免真实 LLM；runAgentTurn 在 append 后会进 runner
        // 此处只验证 append 前编排（makeRuntime 默认注入 sampleDefinition）
        // 使用 onUserMessageAppended + 在 runner 前抛错的方式不可行。
        // 改为：mock 到 append 后抛错——实际上 runAgentTurn 会继续 runner。
        // 最小：断言空 content + annotate 不抛「消息不能为空」，且 delete 未调用。
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "",
                {
                    allowResumeWithoutInput: true,
                    annotateDrafts: [
                        {
                            id: "a1",
                            path: "/note.md",
                            originalText: "选区",
                            userAnnotation: "说明",
                        },
                    ],
                    stream: false,
                },
            ));
        } catch {
            // runner 缺依赖可能失败；门闩与 append 语义仍可检
        }

        assert.equal(deleted.length, 0, "有 annotateDrafts 时不得 delete 末条");
        assert.ok(appended.length >= 1, "须新 append");
        const atts = appended[0]!.attachments ?? [];
        assert.ok(atts.some((a) => a.action === "annotate"));
        // user ops 拆除（E-core）：手改 write 附件不再随发送产生
        assert.equal(atts.some((a) => a.action === "write"), false);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("T-AN3: append 成功后附件含 annotate action XML；回调可触发", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        let appendedAtts: readonly MessageAttachment[] | undefined;
        let callbackCount = 0;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u1" };
            },
        });

        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hello",
                {
                    annotateDrafts: [
                        {
                            id: "d1",
                            path: "/c.md",
                            originalText: "原文",
                            userAnnotation: "批",
                        },
                    ],
                    stream: false,
                    onUserMessageAppended: () => {
                        callbackCount += 1;
                    },
                },
            ));
        } catch {
            // runner 可能失败
        }

        assert.ok(appendedAtts != null);
        const ann = appendedAtts!.filter((a) => a.action === "annotate");
        assert.equal(ann.length, 1);
        assert.equal(ann[0]!.name, "/c.md");
        assert.equal(ann[0]!.source, "user_ops");
        assert.match(ann[0]!.content ?? "", /name="annotate"/);
        assert.match(ann[0]!.content ?? "", /"originalText"/);
        assert.match(ann[0]!.content ?? "", /"userAnnotation"/);
        assert.equal(callbackCount, 1);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("T-AN6: 同 path 两条 annotate concat 进落库；禁 path 去重丢条", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        const drafts = [
            {
                id: "1",
                path: "/same.md",
                originalText: "a",
                userAnnotation: "一",
            },
            {
                id: "2",
                path: "/same.md",
                originalText: "b",
                userAnnotation: "二",
            },
        ];
        const annotateAtts = drafts.map((draft) => AttachmentXmlCodec.encodeAnnotateAttachment(draft));
        // 若误走 mergeAttachmentsByPath 会丢一条
        const wronglyMerged = AttachmentScanner.mergeByPath([], annotateAtts);
        assert.equal(
            wronglyMerged.length,
            1,
            "对照：path 去重会静默丢条",
        );

        const concat = [...annotateAtts];
        assert.equal(concat.length, 2);
        const wrapped = UserMessageFormatter.wrapForLlm("x", concat);
        const matches = wrapped.match(/name="annotate"/g) ?? [];
        assert.equal(matches.length, 2);
        assert.match(wrapped, /"userAnnotation": "一"/);
        assert.match(wrapped, /"userAnnotation": "二"/);

        // 打穿 runAgentTurn append：同 path 两条不得被 path 去重丢掉
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u-an6" };
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hello",
                {
                    annotateDrafts: drafts,
                    stream: false,
                },
            ));
        } catch {
            // runner 可能失败；append 语义仍可检
        }
        assert.ok(appendedAtts != null, "须走 append");
        const ann = (appendedAtts ?? []).filter((a) => a.action === "annotate");
        assert.equal(ann.length, 2, "同 path 两条 annotate 均须进 append attachments");
        assert.equal(ann[0]!.path, "/same.md");
        assert.equal(ann[1]!.path, "/same.md");
        assert.match(ann[0]!.content ?? "", /"userAnnotation": "一"/);
        assert.match(ann[1]!.content ?? "", /"userAnnotation": "二"/);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("T-MA6: 文件形 AttachmentXmlCodec.encodeAnnotateAttachment(AnnotateDraft) 签名仍可用", () => {
        const fileOnly: AnnotateDraft = {
            id: "desktop-ok",
            path: "/desktop.md",
            originalText: "x",
            userAnnotation: "y",
        };
        const att = AttachmentXmlCodec.encodeAnnotateAttachment(fileOnly);
        assert.equal(att.path, "/desktop.md");
        assert.equal(att.action, "annotate");
        assert.equal(att.name, "/desktop.md");
        assert.equal(messageAttachmentSchema.safeParse(att).success, true);
    });

    it("无输入且无 annotate → 仍返回消息不能为空", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        const runtime = await makeRuntime({});
        // 发送门是业务失败：沿 Result.err 交回（AGENT_MESSAGE_EMPTY 自带 code + messageKey）。
        await rejectsErr(
            () =>
                turnService(runtime).run(
                    { projectId: "p1", sessionId: "s1" },
                    "  ",
                    { stream: false },
                ),
            (err: unknown) =>
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY") && err.messageKey === "error.agent.message_empty"),
        );
        userVfsUnifiedToolTurnFlag.resetForTests();
    });
});

describe("AttachmentXmlCodec.encodeAnnotateAttachment：locationLabel 注入", () => {
    it("有 startLine/endLine → params 含 locationLabel 自然语言", () => {
        const att = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
            startLine: 5,
            endLine: 7,
        });
        assert.match(att.content, /"locationLabel": "第 5-7 行"/);
        assert.match(att.content, /"startLine": 5/);
        assert.match(att.content, /"endLine": 7/);
    });

    it("单行 locationLabel", () => {
        const att = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
            startLine: 3,
            endLine: 3,
        });
        assert.match(att.content, /"locationLabel": "第 3 行"/);
    });

    it("无行号 → 不写 locationLabel（老附件兼容）", () => {
        const att = AttachmentXmlCodec.encodeAnnotateAttachment({
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
        });
        assert.doesNotMatch(att.content, /locationLabel/);
    });
});

describe("runAgentTurn 批注行号补算（VFS read + originalText 反查）", () => {
    it("草稿缺 startLine、VFS 能读到源文本且 originalText 命中 → 落库附件含行号 + locationLabel", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        // 源文件第 3 行包含 "find-me"
        const source = "L1\nL2\nfind-me\nL4\nL5\n";
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u-lin1" };
            },
            sessionVfs: () => ({
                read: async () => Result.ok({ content: source }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hi",
                {
                    annotateDrafts: [
                        {
                            id: "d1",
                            path: "/note.md",
                            originalText: "find-me",
                            userAnnotation: "就是这",
                        },
                    ],
                    stream: false,
                },
            ));
        } catch {
            // runner 可能失败；append 已发生即可
        }

        assert.ok(appendedAtts != null);
        const ann = (appendedAtts ?? []).filter((a) => a.action === "annotate");
        assert.equal(ann.length, 1);
        // padding=0 精确行号：命中原第 3 行
        assert.match(ann[0]!.content ?? "", /"startLine": 3/);
        assert.match(ann[0]!.content ?? "", /"locationLabel": "第 3 行"/);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("草稿缺 startLine、VFS 拿不到源文本（read 招错） → 静默跳过，不写行号也不报错", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u-lin2" };
            },
            sessionVfs: () => ({
                // 错误通道迁移四期：read 失败走 Result.err（不再 throw）
                read: async () => Result.err(new Error("no such file")),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hi",
                {
                    annotateDrafts: [
                        {
                            id: "d1",
                            path: "/missing.md",
                            originalText: "x",
                            userAnnotation: "y",
                        },
                    ],
                    stream: false,
                },
            ));
        } catch {
            // runner 可能失败
        }

        assert.ok(appendedAtts != null);
        const ann = (appendedAtts ?? []).filter((a) => a.action === "annotate");
        assert.equal(ann.length, 1);
        // 招错 → 不行行号补算，locationLabel / startLine 均不出现
        assert.doesNotMatch(ann[0]!.content ?? "", /locationLabel/);
        assert.doesNotMatch(ann[0]!.content ?? "", /startLine/);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("originalText 在源文本里查不到 → 静默跳过行号补算", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        const source = "aaa\nbbb\nccc\n";
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u-lin3" };
            },
            sessionVfs: () => ({
                read: async () => Result.ok({ content: source }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hi",
                {
                    annotateDrafts: [
                        {
                            id: "d1",
                            path: "/note.md",
                            originalText: "不存在的选区文本 xyz",
                            userAnnotation: "y",
                        },
                    ],
                    stream: false,
                },
            ));
        } catch {
            // runner 可能失败
        }

        const ann = (appendedAtts ?? []).filter((a) => a.action === "annotate");
        assert.equal(ann.length, 1);
        assert.doesNotMatch(ann[0]!.content ?? "", /locationLabel/);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });

    it("草稿已带 startLine/endLine → 不覆盖，原样物化", async () => {
        userVfsUnifiedToolTurnFlag.refresh(true);
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, _r, _c, opts) => {
                appendedAtts = opts?.attachments;
                return { id: "u-lin4" };
            },
            sessionVfs: () => ({
                // 故意返回和草稿行号不同的内容，验证不被覆盖
                read: async () => ({ content: "L1\nL2\ntarget\nL4\n" }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p1", sessionId: "s1" },
                "hi",
                {
                    annotateDrafts: [
                        {
                            id: "d1",
                            path: "/note.md",
                            originalText: "target",
                            userAnnotation: "y",
                            startLine: 99,
                            endLine: 99,
                        },
                    ],
                    stream: false,
                },
            ));
        } catch {
            // runner 可能失败
        }

        const ann = (appendedAtts ?? []).filter((a) => a.action === "annotate");
        assert.equal(ann.length, 1);
        // 草稿自带 99/99 不应被 VFS 反查出的 3 覆盖
        assert.match(ann[0]!.content ?? "", /"startLine": 99/);
        assert.match(ann[0]!.content ?? "", /"locationLabel": "第 99 行"/);

        userVfsUnifiedToolTurnFlag.resetForTests();
    });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>};
    return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
    if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
    if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
    return e.message;
}
