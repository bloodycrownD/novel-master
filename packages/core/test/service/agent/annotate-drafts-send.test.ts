/**
 * annotateDrafts 发送契约（T-AN3/T-AN4/T-AN6 Core 位点）。
 */

import {  Result  } from "../../../src/api/common/errors/result.js";
import {  unwrap, rejectsErr  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import { Agent } from "../../../src/api/model/agent/agent.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  UserMessageFormatter  } from "../../../src/internal/domain/component/chat/prompt/user-message-formatter.js";
import {  AttachmentXmlCodec  } from "../../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import {  AttachmentScanner  } from "../../../src/internal/domain/component/chat/attachment/attachment-scanner.js";
import {  MessageAttachmentSchema, type MessageAttachment  } from "../../../src/api/model/message/message-attachment.schema.js";
import type { NovelMasterChatMessage } from "../../../src/api/model/message/message.js";
import {  UserInput  } from "../../../src/api/model/agent/user-input.js";
import type { AnnotateDraft } from "../../../src/api/model/chat/annotate-draft.schema.js";
// 构造改道（service-rules §4.2）：agentRegistry / sessionKkv / workplace 收进服务构造期
// 自建——definition 经真 registry 种子（upsert 覆盖写），conn/state 用共享内存库夹具。
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

// 模型 pin 必须是模型表里真实存在的行（queryBySession 按 savedModelId 查行，
// 查不到即 AGENT_MODEL_NOT_SET）：统一 pin 夹具种入的模型行 ctx.seededModel。
const sampleDefinition: AgentDefinition = {
    name: "Test",
    prompts: { persist: [], dynamic: [] },
    get model() { return getNovelMasterTestContext().seededModel.id; },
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

type TestRuntime = AgentTurnDeps & {
    readonly conn: ReturnType<typeof getNovelMasterTestContext>["conn"];
    readonly state: ReturnType<typeof getNovelMasterTestContext>["state"];
};

async function makeRuntime(overrides: {
    readonly listBySession?: () => Promise<
        ReadonlyArray<{ id?: string; role: string; content: unknown; raw?: unknown }>
    >;
    readonly append?: (
        sessionId: string,
        message: NovelMasterChatMessage,
    ) => Promise<{ id: string }>;
    readonly delete?: (id: string) => Promise<void>;
    readonly sessionVfs?: () => {
        read: (path: string) => Promise<unknown>;
    };
}): Promise<TestRuntime> {
    const ctx = getNovelMasterTestContext();
    // resolve 链的 agent 指针与定义真源在服务构造期自建的 agentManager / state 里：
    // 指针 "a1"（与旧 mock state 同值）+ 幂等覆盖写（旧 upsert 语义：位置已占转整篇替换）。
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("a1", "global", null, 0, "", Result.ok(sampleDefinition));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "a1" }, agent));
    } else {
        unwrap(seeded);
    }
    await ctx.state.setCurrentAgentId("a1");
    await ctx.state.setCurrentModelId(ctx.seededModel.id);
    // vfs 桩按路径分流：草稿源文本读口走测试假件；agent 定义文件仓的读路径（全在
    // /meta/、/projects/ 根下——registry resolve 链经文件仓储读上面的 upsert 种子）
    // 仍走本代真 vfs 行。纯内存假件会把 resolve 链一起饿死（agentRegistry 读不到
    // 种子定义 → AGENT_REFERENCED_NOT_FOUND），append 永不落库。
    const realVfs = getInternalRow("vfsManager");
    const draftVfs = overrides.sessionVfs ?? (() => ({ read: async () => Result.err(new Error("no vfs in stub")) }));
    return {
        conn: ctx.conn,
        state: ctx.state,
        messages: {
            // 消息读口统一成 queryByParams（旧 listBySession 退役）：带 limit 是尾窗读，
            // 不带 limit 是全量读；override 仍写 listBySession 裸数组，这里统一包 Ok。
            queryByParams: (async (params: { sessionId?: string; limit?: number }) => {
                const listed = await (overrides.listBySession ?? (async () => []))();
                if (params.limit != null) {
                    return Result.ok(listed.slice(-params.limit));
                }
                return Result.ok(listed);
            }) as unknown as AgentTurnDeps["messages"]["queryByParams"],
            // 错误通道迁移二期：append/delete 走 Result 通道——override 仍写裸值，这里统一包 Ok。
            append:
                overrides.append != null
                    ? (async (...args: Parameters<NonNullable<typeof overrides.append>>) => Result.ok(await overrides.append!(...args))) as unknown as AgentTurnDeps["messages"]["append"]
                    : (async () => Result.ok({ id: "m1", role: "user", content: [] })) as unknown as AgentTurnDeps["messages"]["append"],
            delete: (async (...args: Parameters<NonNullable<typeof overrides.delete>>) => {
                await overrides.delete!(...args);
                return Result.ok(undefined);
            }) as unknown as AgentTurnDeps["messages"]["delete"],
        } as unknown as AgentTurnDeps["messages"],
        // capture / release 现在走 Result 通道（协调写的 execute 读 .ok），假件返回 Ok。
        messageCheckpointManager: {
            capture: async () => Result.ok(undefined),
            release: async () => Result.ok(undefined),
        } as unknown as AgentTurnDeps["messageCheckpointManager"],
        modelRequests: {} as unknown as AgentTurnDeps["modelRequests"],
        eventBus: realEventBus(),
        compactionConditionEvaluator:
            undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        // 统一路径模型（变更点 12）：runtime 端口收敛为单一 vfs() 工厂，annotate
        // 行号补算经它 read 草稿 path；默认「读不到」时静默跳过行号补算、
        // 不阻断 append 编排（分流规则见上方 realVfs / draftVfs 注释）。
        vfs: (() => ({
            read: async (path: string) =>
                path.startsWith("/meta/") || path.startsWith("/projects/") ? realVfs.read(path) : draftVfs().read(path),
        })) as unknown as AgentTurnDeps["vfs"],
        sessions: {
            // Session 实体摊平后智能体绑定是 agentId/modelId 字段（agentConfig 读口退役）：
            // resolve 链经 sessionManager.queryById 读会话行的 agentId（与 state 指针/种子同值）。
            queryById: async (id: string) => Result.ok({ id, agentId: "a1" }),
        } as unknown as AgentTurnDeps["sessions"],
    };
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: TestRuntime) {
    const core = freshCore(runtime.conn);
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    // resolve 链（AgentResolveManager）读的是 sessionManager 行而非 sessionRuntimeService：同一份桩登记到这两行，
    // queryById 供 resolveDefinitionForSession / resolveApplicationModelIdForRun 取会话级 agentConfig。
    registerInternalRow("sessionManager", runtime.sessions as unknown as CoreSet["sessionManager"]);
    // 用例统一用假会话 id "s1"（projectId "p1"）：agentTurnManager 运行入口经 sessionRepository.queryById 读会话行。
    registerInternalRow(
        "sessionRepository",
        { queryById: async (id: string) => Result.ok({ id, projectId: "p1", agentId: "a1" }) } as unknown as CoreSet["sessionRepository"],
    );
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpointManager as unknown as CoreSet["messageCheckpointManager"]);
    // modelRequestService 行随 model-request 中间层退役：runner 阶段的模型请求失败
    // 由用例试图吞掉的 catch 兜住（断言只覆盖 append 前编排）。
    registerInternalRow("eventBus", runtime.eventBus);
    if (runtime.compactionConditionEvaluator != null) registerInternalRow("compactionConditionsService", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditionsService"]);
    // 批注行号补算现在从 vfsManager 行读源文本（不再经 AgentTurnDeps.vfs），假件登记到这一行。
    registerInternalRow("vfsManager", runtime.vfs() as unknown as CoreSet["vfsManager"]);
    return core.get("agentTurnService");
}

describe("annotateDrafts send (T-AN3/T-AN4/T-AN6 core)", () => {
    it("T-AN4: 仅 annotateDrafts → hasInput/shouldAppend；禁空续跑删末条", async () => {
        const deleted: string[] = [];
        const appended: Array<{
            attachments?: readonly MessageAttachment[];
        }> = [];
        const trailingId = "u-trailing";
        const runtime = await makeRuntime({
            listBySession: async () => [
                { id: trailingId, role: "user", content: [] },
            ],
            delete: async (id) => {
                deleted.push(id);
            },
            append: async (_s, message) => {
                appended.push({ attachments: message.attachments });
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
                "s1",
                new UserInput("", [
                    {
                        kind: "annotate",
                        id: "a1",
                        path: "/note.md",
                        originalText: "选区",
                        userAnnotation: "说明",
                    },
                ]),
            ));
        } catch {
            // runner 缺依赖可能失败；门闩与 append 语义仍可检
        }

        assert.equal(deleted.length, 0, "有 annotateDrafts 时不得 delete 末条");
        assert.ok(appended.length >= 1, "须新 append");
        const atts = appended[0]!.attachments ?? [];
        assert.ok(atts.some((a) => a.kind === "annotate"));
        // user ops 拆除（E-core）：手改 write 附件不再随发送产生
        assert.equal(atts.some((a) => (a as { action?: string }).action === "write"), false);
    });

    it("T-AN3: append 成功后 attachments 含 AnnotateDraft 本体", async () => {
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u1" };
            },
        });

        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hello", [
                    {
                        kind: "annotate",
                        id: "d1",
                        path: "/c.md",
                        originalText: "原文",
                        userAnnotation: "批",
                    },
                ]),
            ));
        } catch {
            // runner 可能失败
        }

        assert.ok(appendedAtts != null);
        const ann = appendedAtts!.filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 1);
        assert.equal(ann[0]!.kind, "annotate");
        if (ann[0]!.kind === "annotate") {
            assert.equal(ann[0]!.id, "d1");
            assert.equal(ann[0]!.path, "/c.md");
            assert.equal(ann[0]!.originalText, "原文");
            assert.equal(ann[0]!.userAnnotation, "批");
            const xml = AttachmentXmlCodec.encodeAnnotate(ann[0]!);
            assert.match(xml, /name="annotate"/);
            assert.match(xml, /"originalText": "原文"/);
            assert.match(xml, /"userAnnotation": "批"/);
        }
    });

    it("T-AN6: 同 path 两条 annotate concat 进落库；禁 path 去重丢条", async () => {
        const drafts: AnnotateDraft[] = [
            {
                kind: "annotate",
                id: "1",
                path: "/same.md",
                originalText: "a",
                userAnnotation: "一",
            },
            {
                kind: "annotate",
                id: "2",
                path: "/same.md",
                originalText: "b",
                userAnnotation: "二",
            },
        ];
        // 批注不参与 path 去重：dedupeKey 为 null，mergeByPath 原样保留两条
        assert.equal(AttachmentScanner.dedupeKey(drafts[0]!), null);
        const kept = AttachmentScanner.mergeByPath([], drafts);
        assert.equal(kept.length, 2, "批注不参与 path 去重");

        const wrapped = UserMessageFormatter.wrapForLlm("x", drafts.map((d) => AttachmentXmlCodec.encodeAnnotate(d)));
        const matches = wrapped.match(/name="annotate"/g) ?? [];
        assert.equal(matches.length, 2);
        assert.match(wrapped, /"userAnnotation": "一"/);
        assert.match(wrapped, /"userAnnotation": "二"/);

        // 打穿 runAgentTurn append：同 path 两条不得被 path 去重丢掉
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u-an6" };
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hello", drafts),
            ));
        } catch {
            // runner 可能失败；append 语义仍可检
        }
        assert.ok(appendedAtts != null, "须走 append");
        const ann = (appendedAtts ?? []).filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 2, "同 path 两条 annotate 均须进 append attachments");
        assert.equal(ann[0]!.path, "/same.md");
        assert.equal(ann[1]!.path, "/same.md");
        if (ann[0]!.kind === "annotate" && ann[1]!.kind === "annotate") {
            assert.equal(ann[0]!.userAnnotation, "一");
            assert.equal(ann[1]!.userAnnotation, "二");
        }
    });

    it("T-MA6: AnnotateDraft 本体可过 MessageAttachmentSchema.decode；encodeAnnotate 产出 annotate action", () => {
        const draft: AnnotateDraft = {
            kind: "annotate",
            id: "desktop-ok",
            path: "/desktop.md",
            originalText: "x",
            userAnnotation: "y",
        };
        assert.deepEqual(unwrap(MessageAttachmentSchema.decode(draft)), draft);
        const xml = AttachmentXmlCodec.encodeAnnotate(draft);
        assert.match(xml, /^<action name="annotate">/);
        assert.match(xml, /"path": "\/desktop\.md"/);
    });

    it("无输入且无 annotate → 仍返回消息不能为空", async () => {
        const runtime = await makeRuntime({});
        // 发送门是业务失败：沿 Result.err 交回（AGENT_MESSAGE_EMPTY 自带 code + messageKey）。
        await rejectsErr(
            () =>
                turnService(runtime).run(
                    "s1",
                    new UserInput("  "),
                ),
            (err: unknown) =>
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY") && err.messageKey === "error.agent.message_empty"),
        );
    });
});

describe("AttachmentXmlCodec.encodeAnnotate：locationLabel 注入", () => {
    it("有 startLine/endLine → params 含 locationLabel 自然语言", () => {
        const xml = AttachmentXmlCodec.encodeAnnotate({
            kind: "annotate",
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
            startLine: 5,
            endLine: 7,
        });
        assert.match(xml, /"locationLabel": "第 5-7 行"/);
        assert.match(xml, /"startLine": 5/);
        assert.match(xml, /"endLine": 7/);
    });

    it("单行 locationLabel", () => {
        const xml = AttachmentXmlCodec.encodeAnnotate({
            kind: "annotate",
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
            startLine: 3,
            endLine: 3,
        });
        assert.match(xml, /"locationLabel": "第 3 行"/);
    });

    it("无行号 → 不写 locationLabel", () => {
        const xml = AttachmentXmlCodec.encodeAnnotate({
            kind: "annotate",
            id: "x",
            path: "/a.md",
            originalText: "原文",
            userAnnotation: "批",
        });
        assert.doesNotMatch(xml, /locationLabel/);
    });
});

describe("runAgentTurn 批注行号补算（VFS read + originalText 反查）", () => {
    it("草稿缺 startLine、VFS 能读到源文本且 originalText 命中 → 落库附件补行号 + XML 带 locationLabel", async () => {
        // 源文件第 3 行包含 "find-me"
        const source = "L1\nL2\nfind-me\nL4\nL5\n";
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u-lin1" };
            },
            sessionVfs: () => ({
                read: async () => Result.ok({ content: source }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hi", [
                    {
                        kind: "annotate",
                        id: "d1",
                        path: "/note.md",
                        originalText: "find-me",
                        userAnnotation: "就是这",
                    },
                ]),
            ));
        } catch {
            // runner 可能失败；append 已发生即可
        }

        assert.ok(appendedAtts != null);
        const ann = (appendedAtts ?? []).filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 1);
        assert.equal(ann[0]!.kind, "annotate");
        if (ann[0]!.kind === "annotate") {
            // padding=0 精确行号：命中原第 3 行
            assert.equal(ann[0]!.startLine, 3);
            assert.equal(ann[0]!.endLine, 3);
            const xml = AttachmentXmlCodec.encodeAnnotate(ann[0]!);
            assert.match(xml, /"startLine": 3/);
            assert.match(xml, /"locationLabel": "第 3 行"/);
        }
    });

    it("草稿缺 startLine、VFS 拿不到源文本（read 招错） → 静默跳过，不写行号也不报错", async () => {
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u-lin2" };
            },
            sessionVfs: () => ({
                // 错误通道迁移四期：read 失败走 Result.err（不再 throw）
                read: async () => Result.err(new Error("no such file")),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hi", [
                    {
                        kind: "annotate",
                        id: "d1",
                        path: "/missing.md",
                        originalText: "x",
                        userAnnotation: "y",
                    },
                ]),
            ));
        } catch {
            // runner 可能失败
        }

        assert.ok(appendedAtts != null);
        const ann = (appendedAtts ?? []).filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 1);
        // 招错 → 不做行号补算，locationLabel / startLine 均不出现
        if (ann[0]!.kind === "annotate") {
            assert.equal(ann[0]!.startLine, undefined);
            const xml = AttachmentXmlCodec.encodeAnnotate(ann[0]!);
            assert.doesNotMatch(xml, /locationLabel/);
            assert.doesNotMatch(xml, /startLine/);
        }
    });

    it("originalText 在源文本里查不到 → 静默跳过行号补算", async () => {
        const source = "aaa\nbbb\nccc\n";
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u-lin3" };
            },
            sessionVfs: () => ({
                read: async () => Result.ok({ content: source }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hi", [
                    {
                        kind: "annotate",
                        id: "d1",
                        path: "/note.md",
                        originalText: "不存在的选区文本 xyz",
                        userAnnotation: "y",
                    },
                ]),
            ));
        } catch {
            // runner 可能失败
        }

        const ann = (appendedAtts ?? []).filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 1);
        if (ann[0]!.kind === "annotate") {
            assert.equal(ann[0]!.startLine, undefined);
            assert.doesNotMatch(AttachmentXmlCodec.encodeAnnotate(ann[0]!), /locationLabel/);
        }
    });

    it("草稿已带 startLine/endLine → 不覆盖，原样物化", async () => {
        let appendedAtts: readonly MessageAttachment[] | undefined;
        const runtime = await makeRuntime({
            append: async (_s, message) => {
                appendedAtts = message.attachments;
                return { id: "u-lin4" };
            },
            sessionVfs: () => ({
                // 故意返回和草稿行号不同的内容，验证不被覆盖
                read: async () => ({ content: "L1\nL2\ntarget\nL4\n" }),
            }),
        });

        try {
            unwrap(await turnService(runtime).run(
                "s1",
                new UserInput("hi", [
                    {
                        kind: "annotate",
                        id: "d1",
                        path: "/note.md",
                        originalText: "target",
                        userAnnotation: "y",
                        startLine: 99,
                        endLine: 99,
                    },
                ]),
            ));
        } catch {
            // runner 可能失败
        }

        const ann = (appendedAtts ?? []).filter((a) => a.kind === "annotate");
        assert.equal(ann.length, 1);
        // 草稿自带 99/99 不应被 VFS 反查出的 3 覆盖
        if (ann[0]!.kind === "annotate") {
            assert.equal(ann[0]!.startLine, 99);
            assert.equal(ann[0]!.endLine, 99);
            assert.match(AttachmentXmlCodec.encodeAnnotate(ann[0]!), /"locationLabel": "第 99 行"/);
        }
    });
});
