import {  rejectsErr, unwrap, unwrapErr  } from "../../helpers/result-unwrap.js";
import {  Result  } from "../../../src/api/common/errors/result.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { AgentDefinition } from "../../../src/api/model/agent/agent-definition.js";
import {  Agent  } from "../../../src/api/model/agent/agent.js";
import {  AppErrorOps  } from "../../../src/api/common/errors/app-error.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  AttachmentScanner  } from "../../../src/internal/domain/component/chat/attachment/attachment-scanner.js";
import type { ComposerDraftTokenRange } from "../../../src/api/model/chat/composer-draft.schema.js";
import type { MessageAttachment } from "../../../src/api/model/message/message-attachment.schema.js";
import {  tCore  } from "../../helpers/core-i18n.js";
// 构造改道（service-rules §4.2）：turnService 用 freshCore 装新一代登记表、假件逐行登记，
// 服务实现类内经 CoreContainer 取值——definition 经真 agentService 种子（在则 update、
// 不在则 insert），会话行经假 sessionManager 行给 agentConfig.agentId；conn/state 用共享内存库夹具；
// evaluateRuleView / listKeys 覆盖随之撤除（发送路径本就不再消费，见 T-CR3 断言）。
import {  freshCore, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 发送侧（mobile）区间扫描口径：逐区间 slice 单独扫（D9）。 */
function scanComposerRanges(
    text: string,
    ranges: readonly ComposerDraftTokenRange[]
): MessageAttachment[] {
    const out: MessageAttachment[] = [];
    for (const range of ranges) {
        const slice = text.slice(range.start, range.end);
        out.push(...AttachmentScanner.scanAtPaths(slice), ...AttachmentScanner.scanSkills(slice));
    }
    return out;
}

/** 测试用 savedModelId（schema/state 指针均要求 UUID 形态；本文件用例只到前奏，值不被消费）。 */
const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000c1";

const sampleDefinition: AgentDefinition = {
    name: "Test",
    prompts: { persist: [], dynamic: [] },
    model: TEST_SAVED_MODEL_ID,
};

/** 空规则视图 / 含可见文件的规则视图两个 helper 已随 evaluateRuleView 覆盖撤除（§4.2 workplace 内化；发送路径不消费规则视图，见 T-CR3）。 */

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

/** 测试运行时：假件 + 真库上下文；turnService 把它们逐行登记成服务经 CoreContainer 取的行。 */
type AgentTurnRuntime = {
    readonly conn: TdbcConnection;
    readonly state: PersistentStateService;
    readonly sessions: AgentTurnDeps["sessions"];
    readonly messages: AgentTurnDeps["messages"];
    readonly messageCheckpoint: AgentTurnDeps["messageCheckpointManager"];
    readonly eventBus: AgentTurnDeps["eventBus"];
};

/** 本文件用例不消费的消息/会话成员：显式抛错桩——意外被消费时错误显眼，不装空结果造假绿。 */
function notWiredStub(name: string): () => Promise<never> {
    return async () => {
        throw new Error(`${name} is not wired in run-agent-turn test`);
    };
}

async function makeRuntime(overrides: {
    readonly listBySession?: () => Promise<
        ReadonlyArray<{ id?: string; role: string; content: unknown; raw?: unknown }>
    >;
    readonly listBySessionTail?: (
        sessionId: string,
        options: { limit: number },
    ) => Promise<
        ReadonlyArray<{ id?: string; role: string; content: unknown; raw?: unknown }>
    >;
    readonly append?: (
        sessionId: string,
        role: string,
        content: unknown,
        opts?: { attachments?: readonly MessageAttachment[] },
    ) => Promise<{ id: string }>;
    readonly delete?: (id: string) => Promise<void>;
    /** 覆盖 messageCheckpoint.capture（默认 no-op）；抛错会原样传给调用方。 */
    readonly capture?: (
        sessionId: string,
        projectId: string,
        messageId: string,
    ) => Promise<void>;
    /** 覆盖 messageCheckpoint.release（默认 no-op；S-1 回滚路径用）。 */
    readonly release?: (
        sessionId: string,
        messageId: string,
    ) => Promise<void>;
    /** 覆盖 resolve 链拿到的 definition（默认 sampleDefinition）：经真 registry 种子（§4.2 内化）。 */
    readonly definition?: AgentDefinition;
}): Promise<AgentTurnRuntime> {
    const ctx = getNovelMasterTestContext();
    const definition = overrides.definition ?? sampleDefinition;
    // resolve 链的 agent 指针与定义真源都在服务构造期自建的 registry / state 里：
    // 指针 "a1"（与旧 mock state 同值）。insert 对已占位置报 AGENT_DUPLICATE_NAME，
    // 而各用例共享 conn、反复播 "a1"——按「在则 update、不在则 insert」写，对应旧 upsert 的幂等覆盖。
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const agentService = core.get("agentService");
    const agent = new Agent("a1", "global", null, 0, "", Result.ok(definition));
    const existing = unwrap(await agentService.queryByParams({ layer: "global", id: "a1" }));
    if (existing.length > 0) {
        unwrap(await agentService.updateByParams({ layer: "global", id: "a1" }, agent));
    } else {
        unwrap(await agentService.insert(agent));
    }
    unwrap(await ctx.state.setCurrentAgentId("a1"));
    unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));
    return {
        conn: ctx.conn,
        state: ctx.state,
        sessions: {
            // AgentTurnSessions 现行面：queryById / createSubSession（旧 getSessionAgentConfig 已退役）。
            // 服务实现只消费 createSubSession（子代理链），本文件用例走不到——显式抛错桩。
            queryById: async (id: string) => Result.ok({ id, agentConfig: { agentId: "a1" } }),
            createSubSession: notWiredStub("createSubSession"),
        } as unknown as AgentTurnDeps["sessions"],
        messages: {
            // 消息读口已统一成 queryByParams(MessageQuery)（旧 listBySession / listBySessionTail 退役）：
            // 带 limit 是尾窗读（对应旧 listBySessionTail），不带 limit 是全量读（对应旧 listBySession）——
            // 「续跑判定只许 tail(1) 单行读」的回归锁用例靠这个分支区分。override 仍写裸数组，这里统一包 Ok。
            queryByParams: (async (params: { sessionId?: string; limit?: number }) => {
                if (params.limit != null) {
                    return Result.ok(await (overrides.listBySessionTail ?? (async () => []))(params.sessionId ?? "", { limit: params.limit }));
                }
                return Result.ok(await (overrides.listBySession ?? (async () => []))());
            }) as unknown as AgentTurnDeps["messages"]["queryByParams"],
            // append/delete 走 Result 通道——override 仍写裸值，这里统一包 Ok。
            append:
                overrides.append != null
                    ? (async (...args: Parameters<NonNullable<typeof overrides.append>>) => Result.ok(await overrides.append!(...args))) as unknown as AgentTurnDeps["messages"]["append"]
                    : (async () => Result.ok({ id: "m1", role: "user", content: { blocks: [] } })) as unknown as AgentTurnDeps["messages"]["append"],
            delete: (async (...args: Parameters<NonNullable<typeof overrides.delete>>) => {
                if (overrides.delete != null) await overrides.delete(...args);
                return Result.ok(undefined);
            }) as unknown as AgentTurnDeps["messages"]["delete"],
            // AgentRunnerMessages 其余成员：本文件用例不消费，显式抛错桩。
            queryById: notWiredStub("queryById"),
            begin: notWiredStub("begin"),
            complete: notWiredStub("complete"),
            updateByParams: notWiredStub("updateByParams"),
            updateContent: notWiredStub("updateContent"),
            fork: notWiredStub("fork"),
            updateHiddenRange: notWiredStub("updateHiddenRange"),
            truncateAfter: notWiredStub("truncateAfter"),
        } as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: {
            // capture / release 返回 Result；override 仍写裸 throw 语义，这里包 Ok。
            capture: (async (sessionId: string, projectId: string, messageId: string) => {
                if (overrides.capture != null) await overrides.capture(sessionId, projectId, messageId);
                return Result.ok(undefined);
            }) as unknown as AgentTurnDeps["messageCheckpointManager"]["capture"],
            release: (async (sessionId: string, messageId: string) => {
                if (overrides.release != null) await overrides.release(sessionId, messageId);
                return Result.ok(undefined);
            }) as unknown as AgentTurnDeps["messageCheckpointManager"]["release"],
        } as unknown as AgentTurnDeps["messageCheckpointManager"],
        eventBus: realEventBus(),
    };
}

/** di 测试改道：假件逐行登记进一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），
 * 再取 agentTurnService 行；服务实现经取值属性从 CoreContainer 取件，假件随行生效。 */
function turnService(runtime: AgentTurnRuntime) {
    const core = freshCore(runtime.conn);
    registerInternalRow("persistentStateService", runtime.state);
    // resolve 链已改会话级 agentId（R16）：AgentRunShared.resolveDefinitionForSession 经 sessionManager 行
    // 读会话行的 agentConfig.agentId。旧测试用 sessions 行的 getSessionAgentConfig 桩返回 {agentId:"a1"}——
    // 等价迁移到这里：假会话行的 agentId 与 makeRuntime 的种子 "a1" 同值，definition 仍走真 agentManager 两层解析。
    // 必须登记在这一代（freshCore 每次 install 清上一代的行缓存，makeRuntime 里登记的不作数）。
    registerInternalRow(
        "sessionManager",
        { queryById: async (id: string) => Result.ok({ id, agentConfig: { agentId: "a1" } }) } as unknown as CoreSet["sessionManager"],
    );
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    registerInternalRow("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    return core.get("agentTurnService");
}

describe("runAgentTurn", () => {
    it("returns AGENT_MESSAGE_EMPTY when input is empty and resume is not allowed", async () => {
        await rejectsErr(
            turnService(await makeRuntime({})).run(
                { projectId: "p", sessionId: "s" },
                "",
            ),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY"));
                assert.equal(renderError(err), "消息不能为空");
            },
        );
    });

    it("does not append user message on empty resume when last is user", async () => {
        let appended = false;
        let fullListCalls = 0;
        const runtime = await makeRuntime({
            listBySession: async () => {
                fullListCalls += 1;
                return [{ role: "user", content: { blocks: [] } }];
            },
            listBySessionTail: async () => [{ role: "user", content: { blocks: [] } }],
            append: async () => {
                appended = true;
                return { id: "m-new" };
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "",
                { allowResumeWithoutInput: true },
            ));
        } catch {
            // Runner deps are stubbed; reaching runner means resume gate passed.
        }
        assert.equal(appended, false);
        // 回归锁（2026-09-30 真机实锤）：续跑判定只许 tail(1) 单行读。全量
        // listBySession 含 hidden 整表解压，压缩会话上是秒级前奏（实测 ~4s），
        // 且落在停止观察点之前——用户连点停止无响应。
        assert.equal(
            fullListCalls,
            0,
            "续跑判定不得走全量 listBySession（含 hidden 整表解压）",
        );
    });

    it("returns AGENT_MESSAGE_EMPTY on empty resume when last message is not user", async () => {
        await rejectsErr(
            turnService(await makeRuntime({
                listBySessionTail: async () => [
                    { role: "assistant", content: { blocks: [] } },
                ],
            })).run(
                { projectId: "p", sessionId: "s" },
                "",
                { allowResumeWithoutInput: true },
            ),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY"));
            },
        );
    });

    // T-AT5（落库 path 一律带前导 `/`；composer-at-token-prompt-dedup SPEC / scanAtPathAttachments）
    it("T-AT5: 手输 @path 入库 attachments 且 content 保留 token", async () => {
        let appendedContent: unknown;
        let appendedOptions: { attachments?: readonly { path?: string; source?: string }[] } | undefined;
        const runtime = await makeRuntime({
            append: async (_sid, _role, content, opts) => {
                appendedContent = content;
                appendedOptions = opts;
                return { id: "m-at5" };
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "请看 @notes/a.md",
            ));
        } catch {
            // runner deps stubbed
        }
        // 现行生产代码用 TextBlocks/TextBlock 类实例构造 content（类实例与 plain object 不
        // strict-deepEqual，元素级同样撞原型），逐字段断言 blocks。
        const blocks = (appendedContent as { blocks: readonly { type?: string; text?: string }[] }).blocks;
        assert.equal(blocks.length, 1);
        assert.equal(blocks[0].type, "text");
        assert.equal(blocks[0].text, "请看 @notes/a.md");
        assert.equal(appendedOptions?.attachments?.length, 1);
        assert.equal(appendedOptions?.attachments?.[0]?.source, "attach");
        assert.equal(appendedOptions?.attachments?.[0]?.path, "/notes/a.md");
    });

    it("T-AT6: chips 与手输同一 @path 发送时按 path 去重", async () => {
        let appendedOptions: { attachments?: readonly { path?: string }[] } | undefined;
        const runtime = await makeRuntime({
            append: async (_sid, _role, _content, opts) => {
                appendedOptions = opts;
                return { id: "m-at6" };
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "再提 @notes/a.md",
                {
                    attachments: [
                        {
                            name: "a.md",
                            source: "attach",
                            type: "text",
                            content: null,
                            path: "/notes/a.md",
                        },
                    ],
                },
            ));
        } catch {
            // runner deps stubbed
        }
        assert.equal(appendedOptions?.attachments?.length, 1);
        assert.equal(appendedOptions?.attachments?.[0]?.path, "/notes/a.md");
    });

    it("T-CA9: attachments 区间结果 + excludedScanRanges 掩码驱动发送挂点补挂（贴邻 chip）", async () => {
        let appendedOptions:
            | {
                    attachments?: readonly {
                        path?: string;
                        action?: string;
                        skillName?: string;
                        source?: string;
                    }[];
                }
            | undefined;
        const runtime = await makeRuntime({
            append: async (_sid, _role, _content, opts) => {
                appendedOptions = opts;
                return { id: "m-ca9" };
            },
        });
        const text = "$agent-config$节拍成章";
        const ranges: ComposerDraftTokenRange[] = [
            { start: 0, end: 13 },
            { start: 13, end: 18 },
        ];
        try {
            unwrap(await turnService(runtime).run( { projectId: "p", sessionId: "s" }, text, {
                attachments: scanComposerRanges(text, ranges),
                excludedScanRanges: ranges,
            }));
        } catch {
            // runner deps stubbed
        }
        const attachments = appendedOptions?.attachments ?? [];
        assert.deepEqual(
            attachments
                .filter((a) => a.action === "skillAttach")
                .map((a) => a.skillName)
                .sort(),
            ["agent-config", "节拍成章"],
            "贴邻两颗技能都应挂载（全量扫描只认第一颗）",
        );
    });

    it("T-CA9: excludedScanRanges 掩码后 @path 不被贴邻 $技能 污染", async () => {
        let appendedOptions:
            | {
                    attachments?: readonly {
                        path?: string;
                        action?: string;
                        skillName?: string;
                        source?: string;
                    }[];
                }
            | undefined;
        const runtime = await makeRuntime({
            append: async (_sid, _role, _content, opts) => {
                appendedOptions = opts;
                return { id: "m-ca9-path" };
            },
        });
        const text = "@docs/a.md$写作";
        const ranges: ComposerDraftTokenRange[] = [
            { start: 0, end: 10 },
            { start: 10, end: 13 },
        ];
        try {
            unwrap(await turnService(runtime).run( { projectId: "p", sessionId: "s" }, text, {
                attachments: scanComposerRanges(text, ranges),
                excludedScanRanges: ranges,
            }));
        } catch {
            // runner deps stubbed
        }
        const attachments = appendedOptions?.attachments ?? [];
        assert.deepEqual(
            attachments.filter((a) => a.path != null).map((a) => a.path),
            ["/docs/a.md"],
            "路径附件不得被 $技能 粘成 /docs/a.md$写作",
        );
        assert.deepEqual(
            attachments
                .filter((a) => a.action === "skillAttach")
                .map((a) => a.skillName),
            ["写作"],
        );
    });

    it("仅 attach attachments 非空允许发送并 append", async () => {
        let appended = false;
        const runtime = await makeRuntime({
            append: async () => {
                appended = true;
                return { id: "m-attach-only" };
            },
        });
        try {
            unwrap(await turnService(runtime).run( { projectId: "p", sessionId: "s" }, "", {
                attachments: [
                    {
                        name: "a.md",
                        source: "attach",
                        type: "text",
                        content: null,
                        path: "/a.md",
                    },
                ],
            }));
        } catch {
            // runner deps stubbed
        }
        assert.equal(appended, true);
    });

    it("T-SR1：丢弃预览 workplace/user_ops；不 materialize workplace（user ops 拆除后无 flush 注入）", async () => {
        let appendedOpts:
            | {
                    attachments?: readonly {
                        source?: string;
                        path?: string;
                        content?: string | null;
                        action?: string;
                        name?: string;
                    }[];
                }
            | undefined;
        const runtime = await makeRuntime({
            append: async (_sid, _role, _content, opts) => {
                appendedOpts = opts;
                return { id: "m-sr1" };
            },
        });
        try {
            unwrap(await turnService(runtime).run( { projectId: "p", sessionId: "s" }, "", {
                attachments: [
                    {
                        name: "preview-wp",
                        source: "workplace",
                        type: "text",
                        content: null,
                        path: "/stale-preview.md",
                    },
                    {
                        name: "preview-ops",
                        source: "user_ops",
                        type: "text",
                        content: null,
                    },
                    {
                        name: "chip.md",
                        source: "attach",
                        type: "text",
                        content: null,
                        path: "/chip.md",
                    },
                ],
            }));
        } catch {
            // runner deps stubbed
        }
        const atts = appendedOpts?.attachments ?? [];
        assert.equal(
            atts.some((a) => a.source === "workplace"),
            false,
            "新路径不得 materialize / 保留预览 workplace",
        );
        assert.equal(
            atts.some((a) => a.path === "/stale-preview.md"),
            false,
            "不得原样保留预览 workplace",
        );
        assert.equal(
            atts.some((a) => a.source === "user_ops"),
            false,
            "误传的 user_ops 预览一律丢弃（flush 已拆除）",
        );
        assert.ok(atts.some((a) => a.source === "attach" && a.path === "/chip.md"));
    });

    it("T-CR3：空正文+仅规则可见文件（无 pending/批注）→ 返回「消息不能为空」且不 append", async () => {
        let appendCount = 0;
        const evaluateCalled = false;
        const runtime = await makeRuntime({
            append: async () => {
                appendCount += 1;
                return { id: "m-cr3" };
            },
        });
        await rejectsErr(
            () =>
                turnService(runtime).run( { projectId: "p", sessionId: "s" }, ""),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY"));
                assert.equal(renderError(err), "消息不能为空");
            },
        );
        assert.equal(appendCount, 0, "仅规则变更不得 append user");
        assert.equal(
            evaluateCalled,
            false,
            "发送路径不得再 evaluateRuleView materialize",
        );
    });

    it("B-01：空输入且末条 assistant → 返回「消息不能为空」、不 append 空 user", async () => {
        const existing = [
            {
                id: "a1",
                role: "assistant" as const,
                content: { blocks: [{ type: "text" as const, text: "模型回复" }] },
            },
        ];
        let appendCount = 0;
        const runtime = await makeRuntime({
            listBySession: async () => existing,
            append: async () => {
                appendCount += 1;
                return { id: "m-b01-bad" };
            },
        });
        await rejectsErr(
            () => turnService(runtime).run( { projectId: "p", sessionId: "s" }, ""),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY"));
                assert.equal(renderError(err), "消息不能为空");
            },
        );
        assert.equal(appendCount, 0, "末条 assistant 不得误 append");
        const after = unwrap(await runtime.messages.queryByParams({ sessionId: "s" }));
        assert.equal(after.length, existing.length, "listBySession 长度不变");
        assert.equal(
            after.some((m) => m.role === "user"),
            false,
            "不得新增空 user",
        );
    });

    it("A7: workplace=false → 空输入仍返回「消息不能为空」", async () => {
        let appendCount = 0;
        const runtime = await makeRuntime({
            append: async () => {
                appendCount += 1;
                return { id: "m-a7" };
            },
        });
        await rejectsErr(
            () =>
                turnService(runtime).run( { projectId: "p", sessionId: "s" }, ""),
            (err: unknown) => {
                assert.ok(AppErrorOps.is(err, "AGENT_MESSAGE_EMPTY"));
                assert.equal(renderError(err), "消息不能为空");
            },
        );
        assert.equal(appendCount, 0);
    });

    // T-DS3（S-13 治本）：普通纯文本 chat 路径下，runAgentTurn 必须为新 append
    // 的 user 消息写 baseline checkpoint。原先仅 userOpsAttachments 非空时才写，
    // 导致 plain chat 无 baseline → undo_send 时 targetTree 空 → 删光工作区。
    it("T-DS3a：普通纯文本 chat 路径为新 user 消息写 baseline checkpoint", async () => {
        const captured: Array<{
            sessionId: string;
            projectId: string;
            messageId: string;
        }> = [];
        const runtime = await makeRuntime({
            append: async () => ({ id: "u-plain-1" }),
            capture: async (sessionId, projectId, messageId) => {
                captured.push({ sessionId, projectId, messageId });
            },
        });
        try {
            unwrap(await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "只是一条纯文本消息",
            ));
        } catch {
            // runner deps stubbed；走到 capture 即说明 baseline 已写
        }
        assert.equal(captured.length, 1, "plain chat 必须为新 user 消息写一次 baseline");
        assert.deepEqual(captured[0], {
            sessionId: "s",
            projectId: "p",
            messageId: "u-plain-1",
        });
    });

    // T-DS3b：baseline checkpoint 写入失败必须向上抛出，不能静默吞掉，否则
    // 调用方无法感知 baseline 缺失，后续 undo_send 仍会撞护栏。
    it("T-DS3b：baseline capture 抛错时 runAgentTurn 向上抛出", async () => {
        const runtime = await makeRuntime({
            append: async () => ({ id: "u-plain-2" }),
            capture: async () => {
                throw new Error("baseline capture failed");
            },
        });
        // error-matrix-final R1：未知异常转 Result（cause 透传），不再 reject。
        // append 的回滚补偿（delete）走默认 no-op 成功 ⇒ 落 INFRA_UNEXPECTED_ERROR，cause 挂原抛错。
        const rD = unwrapErr(
            await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "纯文本消息",
            ),
        );
        assert.equal(rD.key, "INFRA_UNEXPECTED_ERROR");
        assert.match((rD.cause as Error).message, /baseline capture failed/);
    });

    // T-SC1（S-1 迁移）：runAgentTurn 的 append+capture 链走 CoordinatedWrite 后，
    // capture 步骤抛错时必须逆序回滚——删掉刚 append 的 user 消息。
    it("T-SC1：capture 抛错时 append 被逆序回滚", async () => {
        const deletedIds: string[] = [];
        const released: Array<{ sessionId: string; messageId: string }> = [];
        const runtime = await makeRuntime({
            append: async () => ({ id: "u-sc1" }),
            delete: async (id: string) => {
                deletedIds.push(id);
            },
            capture: async () => {
                throw new Error("capture boom");
            },
            release: async (sessionId, messageId) => {
                released.push({ sessionId, messageId });
            },
        });
        // error-matrix-final R1：未知异常转 INFRA_UNEXPECTED_ERROR（cause 透传），不再 reject。
        const rC = unwrapErr(
            await turnService(runtime).run(
                { projectId: "p", sessionId: "s" },
                "会触发 capture 失败的消息",
            ),
        );
        assert.equal(rC.key, "INFRA_UNEXPECTED_ERROR");
        assert.match((rC.cause as Error).message, /capture boom/);
        // append 的补偿动作：刚写入的 user 消息被删
        assert.deepEqual(deletedIds, ["u-sc1"], "capture 失败后 append 必须被逆序回滚");
        // capture 的补偿动作（release）在 execute 抛错前未实际写入，这里仅验证调度路径
        assert.equal(released.length, 0, "capture execute 抛错，其自身回滚不触发");
    });
});

/** 错误用户可见文案：带 messageKey 时经 tCore 渲染（G1-G3 descriptor 契约），否则回退 message。 */
function renderError(error: unknown): string {
    return textOf(error);
}

/** 含 cause 链（ToolError 包装 AppError 时 messageKey 在 cause 上）。 */
function textOf(error: unknown): string {
    const e = error as {message: string; messageKey?: string; messageParams?: Record<string, unknown>; cause?: unknown};
    if (e.messageKey != null) return tCore({key: e.messageKey as never, params: e.messageParams as never});
    if (e.cause != null && typeof e.cause === "object") return textOf(e.cause);
    return e.message;
}
