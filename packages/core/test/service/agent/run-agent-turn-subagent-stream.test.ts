/**
 * T-S1~T-S5（phase-core-consume / subagent-stream-toggle）：runChildAgent 的
 * stream 传导由 `chat.subagentStream` 偏好决定的集成测试。
 *
 * 走 runAgentTurn 完整路径（真实 in-memory DB + scriptedModel 按调用序回放），
 * 让 task 工具触发 runChildAgent，在 Pick<DefaultModelRequestService, "request">.request 的 options
 * 缝上断言子 run 的 stream：偏好关 → false、偏好开（默认）→ true、runtime
 * 未注入 preferences → true（兼容口径）、偏好键脏值 → 回退 true 且 run 不炸
 * （T-S4 并断言回退标签日志恰好记一次）、偏好读抛非 PreferencesError →
 * 重抛不吞（T-S5，见用例内注释的传导链说明）。
 *
 * @module test/service/agent/run-agent-turn-subagent-stream.test
 */

import {  Result  } from "../../../src/api/common/errors/result.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import { AppErrorOps } from "../../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import { Agent } from "../../../src/api/model/agent/agent.js";
import { BuiltinTools } from "../../../src/internal/domain/manager/tool/core/register-builtin-tools.manager.js";
import type { LlmProtocolManager } from "../../../src/internal/domain/manager/model/llm-protocol.manager.js";
import type { LlmProtocolKind } from "../../../src/api/model/llm/index.js";
import type { LlmChatRequest } from "../../../src/internal/domain/model/llm/llm-chat-request.js";
import { LlmProvider } from "../../../src/api/model/provider/provider.js";
import type { ProviderManager } from "../../../src/internal/domain/manager/provider/provider.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import type { PersistentStateService } from "../../../src/api/service/persistent-state/port/persistent-state.port.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";

/** 测试运行时：假件 + 真库上下文；turnService 把它们逐行登记成服务经 CoreContainer 取的行。 */
type SubagentStreamRuntime = {
    conn: TdbcConnection;
    state: PersistentStateService;
    preferences?: AgentTurnDeps["preferences"];
    messages: AgentTurnDeps["messages"];
    messageCheckpoint: AgentTurnDeps["messageCheckpointManager"];
    modelRequests: AgentTurnDeps["modelRequests"];
    eventBus: AgentTurnDeps["eventBus"];
    sessions: AgentTurnDeps["sessions"];
};
import {  type LlmChatResult  } from "../../../src/api/model/llm/index.js";
import { modelRequest, type ModelRequestStub } from "../../agent/model-request-stub.js";
import {  DefaultPersistentPreferences  } from "../../../src/api/service/persistent-preferences/impl/persistent-preferences.service.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";
import {  SqliteModelRepository  } from "../../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { TdbcTemplate } from "../../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { Model } from "../../../src/api/model/provider/model.js";
// LogFactory 与被测服务同源（src）：dist 桶上的 setDefaultSink 动的是另一个实例，服务侧 sink 收不到。
import { LogFactory } from "../../../src/api/common/log/log-factory.js";
import type { LogRecord } from "../../../src/api/common/log/log-record.js";

novelMasterTestFixture();

import {  SessionManager  } from "../../../src/internal/domain/manager/session/session.manager.js";

/** createSubSession 仅管理器有（门面已删）：取登记表里的 sessionManager 行（零参托管，依赖行内自取）。 */
function sessionManagerFor(_ctx: ReturnType<typeof getNovelMasterTestContext>): SessionManager {
    return getInternalRow("sessionManager");
}


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000a4";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000a5";

/** 子代理 def：被 task 工具派生时用（name 不能用内置名 general）。 */
const childAgentDef: AgentDefinition = {
    name: "child-worker",
    prompts: { persist: [], dynamic: [] },
    model: PROJECT_MODEL_ID,
    mode: "subagent",
};

/** 构造一轮 task tool_use 的 model 响应。 */
function taskToolUseResponse(toolUseId: string): LlmChatResult {
    return {
        blocks: [
            {
                type: "tool_use",
                id: toolUseId,
                name: "task",
                input: {
                    description: "子任务",
                    prompt: "请完成子任务",
                    subagentName: "child-worker",
                },
            },
        ],
        raw: {},
    };
}

/** 构造一轮纯文本完成响应（裸 LlmChatResult；Result 包装由 scriptedModel 统一做）。 */
function textDoneResponse(text: string): LlmChatResult {
    return {
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

/**
 * 按调用序回放的 mock modelRequests：同时记录每次 request 的
 * `options.stream`，作为断言缝（主 run 与子 run 同源传导）。
 */
function scriptedModel(
    responses: readonly LlmChatResult[],
): ModelRequestStub & { readonly streams: boolean[] } {
    const streams: boolean[] = [];
    let calls = 0;
    return {
        streams,
        request: (params: LlmChatRequest) => {
            const idx = calls;
            calls += 1;
            streams.push(params.stream ?? false);
            const r = responses[idx];
            return modelRequest(() => {
                if (r == null) {
                    throw new Error(
                        `scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${responses.length}）`,
                    );
                }
                return Result.ok(r);
            });
        },
    };
}

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    args: {
        readonly modelRequests: ModelRequestStub;
        /** 不传（undefined）即模拟旧测试 mock 未注入 preferences 字段的口径。 */
        readonly preferences?: AgentTurnDeps["preferences"];
        /** 子模型（PROJECT_MODEL_ID）行的启用态；false = 「子代理模型已关闭」用例。 */
        readonly projectModelEnabled?: boolean;
    },
): Promise<SubagentStreamRuntime> {
    await seedModelRow(ctx, args.projectModelEnabled ?? true);
    return {
        conn: ctx.conn,
        state: ctx.state,
        ...(args.preferences != null ? { preferences: args.preferences } : {}),
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint as unknown as AgentTurnDeps["messageCheckpointManager"],
        modelRequests: args.modelRequests,
        eventBus: ctx.sessionKkv as unknown as never, // 占位，下方真 eventBus 用
        sessions: sessionManagerFor(ctx),
    };
}

/** 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行形状幂等插入（provider 走 bootstrap 种好的内置 anthropic 行）。 */
async function seedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>, projectModelEnabled = true): Promise<void> {
    const savedModels = new SqliteModelRepository(new TdbcTemplate(ctx.conn));
    const base: Omit<Model, "id" | "enabled"> = {
        providerId: BUILTIN_PROVIDER_UUID_ANTHROPIC,
        vendorModelId: "claude-test",
        modelName: "test-model",
        createdAtMs: 0,
        updatedAtMs: 0,
        settings: {
            schemaVersion: 2,
            internal: { contextWindowTokens: 100000, tokenCounterMode: "auto" },
            generation: { sampling: { enabled: false }, thinkingLevel: "off" },
        },
    };
    // 主 run 与子 run（def.model=PROJECT_MODEL_ID）各一行；旧行为是 findById(any) 恒回
    // enabled 行，真库等价形态 = 两行都种（projectModelEnabled 供「子模型已关闭」用例翻转）。
    const rows = [
        { ...base, id: TEST_SAVED_MODEL_ID, enabled: true },
        { ...base, id: PROJECT_MODEL_ID, enabled: projectModelEnabled },
    ];
    for (const row of rows) {
        const found = await savedModels.queryById({ id: String(row.id) });
        if (found.ok && found.value != null) {
            if (found.value.enabled !== row.enabled) unwrap(await savedModels.updateByParams({ id: String(row.id), enabled: row.enabled }));
            continue;
        }
        unwrap(await savedModels.insert(row));
    }
}

/** 装配一个 real eventBus（runChildAgent publishRunLifecycle=true 会发事件）。 */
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
            return () => set!.delete(handler);
        },
        unsubscribe: (type: string, handler: (payload: unknown) => void) => {
            handlers.get(type)?.delete(handler);
        },
    } as unknown as AgentTurnDeps["eventBus"];
}

/**
 * 给 test-default-agent 设置 model 字段（resolveApplicationModelIdForRun 不再从
 * getCurrentModelId 回退 savedModelId，必须 agent def 或 session config 带 model）。
 */
async function ensureDefaultAgentModel(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("test-default-agent", "global", null, 0, "", Result.ok({
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
    } as AgentDefinition));
    // 幂等覆盖写：夹具已种同名文件，位置已占转整篇替换。
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "test-default-agent" }, agent));
    } else {
        unwrap(seeded);
    }
}

/** 注册子代理 def 到 agentManager（mode=subagent，确保可被 task 工具调用）。 */
async function seedChildAgent(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
): Promise<void> {
    const core = freshCore(ctx.conn);
    registerInternalRow("persistentStateService", ctx.state);
    const manager = core.get("agentManager");
    const agent = new Agent("child-worker", "global", null, 0, "", Result.ok(childAgentDef));
    const seeded = await manager.insert(agent);
    if (!seeded.ok && AppErrorOps.is(seeded.error, "AGENT_DUPLICATE_NAME")) {
        unwrap(await manager.updateByParams({ layer: "global", id: "child-worker" }, agent));
    } else {
        unwrap(seeded);
    }
}

/**
 * 跑一轮「主 agent 发 task → 子 agent 完成 → 主 agent 收尾」的完整 turn。
 *
 * 回放序：index=0 主 run（task tool_use）→ index=1 子 run（完成文本）→
 * index=2 主 run（收到 tool_result 后收尾）。返回记录到的各次 stream。
 */
async function runTaskTurn(
    preferences: AgentTurnDeps["preferences"],
): Promise<readonly boolean[]> {
    const ctx = getNovelMasterTestContext();
    await seedChildAgent(ctx);
    await ensureDefaultAgentModel(ctx);

    const modelRequests = scriptedModel([
        taskToolUseResponse("tu-s"),
        textDoneResponse("子代理已完成"),
        textDoneResponse("主代理收到结果"),
    ]);

    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, { title: "S-STREAM" }));

    const runtime = await makeRuntime(ctx, { modelRequests, preferences });
    runtime.eventBus = realEventBus();

    unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
    unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

    const result = unwrap(await turnService(runtime).run(
        { projectId: project.id, sessionId: session.id },
        "请派生子代理完成任务",
        // 主会话开关走 options.stream 链路（本测试不动它）：固定 false，
        // 便于把「子 run 的 stream」与「主 run 的 stream」区分开。
        { stream: false, onStream: () => {} },
    ));
    assert.equal(result.stopReason, "completed");

    assert.equal(
        modelRequests.streams.length,
        3,
        `应有 3 次 model 调用（主/子/主），实际=${modelRequests.streams.length}`,
    );
    // 第一次调用是主 run：stream 跟随 runAgentTurn 的 options.stream（false），
    // 证明子 run 的取值不是被主会话链路带过去的。
    assert.equal(modelRequests.streams[0], false, "主 run 应跟随主会话开关 false");
    return modelRequests.streams;
}

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreContainer 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: SubagentStreamRuntime) {
    const core = freshCore(runtime.conn);
    // freshCore 新建一代清空了 toolRegistry 行缓存，内置工具要补注册（runner 经
    // toolRegistry.resolveTools 取定义，空表 = 模型侧 0 工具）。
    BuiltinTools.ensure();
    registerInternalRow("persistentStateService", runtime.state);
    registerInternalRow("sessionRuntimeService", runtime.sessions as unknown as CoreSet["sessionRuntimeService"]);
    registerInternalRow("messageRuntimeService", runtime.messages as unknown as CoreSet["messageRuntimeService"]);
    registerInternalRow("messageCheckpointManager", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpointManager"]);
    // 现行 runner 经 llmProtocolManager 行发请求（modelRequestService 行已随 model-request
    // 中间层退役）；scriptedModel 的 request 经 chat 缝转发。
    registerInternalRow("llmProtocolManager", {
        chat: (_kind: LlmProtocolKind, req: LlmChatRequest) => runtime.modelRequests.request(req),
    } as unknown as LlmProtocolManager);
    // 服务商假件（agent-runner.test 同款）：runner 的 fail-fast 密钥门要求服务商带密钥。
    const stubProvider = new LlmProvider("stub-provider", null, "openai", "https://stub.invalid/v1", "stub", {}, {}, false, 0, 0);
    registerInternalRow("providerManager", {
        queryById: async () => Result.ok(stubProvider),
        queryApiKeyByProvider: async () => Result.ok("stub-api-key"),
    } as unknown as ProviderManager);
    registerInternalRow("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    // runChildAgent 读 chat.subagentStream 偏好走管理器行 persistentPreferencesManager：
    // 注入假件（非真服务）时必须同登这一行才拦得到。真 DefaultPersistentPreferences 不能登：
    // 它的方法自身就经本行转调管理器，登上去是无限递归；且真库口径下 preferences 行与真管理器行读同一份 kkv，无须替身。
    if (runtime.preferences != null && !(runtime.preferences instanceof DefaultPersistentPreferences)) {
        registerInternalRow("persistentPreferencesManager", runtime.preferences as unknown as CoreSet["persistentPreferencesManager"]);
    }
    return core.get("agentTurnService");
}

describe("runChildAgent stream 传导（chat.subagentStream 偏好）", () => {
    it("T-S1：偏好设 false → 子 run 的请求 stream === false", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.preferences.setSubagentStreamEnabled(false));
        try {
            const streams = await runTaskTurn(ctx.preferences);
            assert.equal(streams[1], false, "子 run 的 stream 应跟随偏好 false");
        } finally {
            // reset 已随死方法退役，清理改 set 反值（写回默认 true）。
            unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
        }
    });

    it("T-S2：偏好 true（默认，unset）→ 子 run 的请求 stream === true", async () => {
        const ctx = getNovelMasterTestContext();
        // 先保证键为默认值（同文件共享一条 in-memory DB，防前序用例串扰；reset 已退役改 set 反值）
        unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
        const streams = await runTaskTurn(ctx.preferences);
        assert.equal(streams[1], true, "子 run 的 stream 应为默认 true");
    });

    it("T-S3：runtime 不注入 preferences 字段 → 子 run 的请求 stream === true", async () => {
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
        // 故意不注入 preferences（旧测试 mock 的兼容口径）
        const streams = await runTaskTurn(undefined);
        assert.equal(streams[1], true, "未注入 preferences 时子 run 应回退 true");
    });

    it("T-S4：偏好键直写脏值 → 回退 true 且 run 不抛，并记一次标签回退日志", async () => {
        const ctx = getNovelMasterTestContext();
        const kkv = freshCore(ctx.conn).get("kkvService");
        unwrap(await kkv.set("nm-preferences", "chat.subagentStream", "not-a-bool"));
        // 偏好实例必须与被测服务同源（src）：@novel-master/core/factory 桶经 dist 出，
        // dist AppError 过不了 src 侧 instanceof 判据（AppErrorOps.is），回退分支会误判。
        // 照 MF-3（test/agent/agent-runner.test.ts）先例：捕获 sink 收集日志，
        // finally 恢复默认 console sink，防止污染其它用例的输出。
        const records: LogRecord[] = [];
        LogFactory.setDefaultSink({ write: (record) => records.push(record) });
        try {
            // runTaskTurn 内部已断言 stopReason === completed（run 不抛）；转发件
            // create-persistent-preferences-manager 已随工厂层退役（di 拍板⑥），偏好
            // 管理器直构、kkv 服务取登记表行（同源 src，见上注）。
            const streams = await runTaskTurn(new DefaultPersistentPreferences());
            assert.equal(
                streams[1],
                true,
                "偏好脏值时子 run 应回退默认流式 true",
            );
            // 回退路径必须留痕：恰好一条该 scope + message 的 error 日志（detail.error
            // 为脱敏展开后的 PreferencesError 形状）。
            const tagged = records.filter(
                (record) => record.scope === "agent.turn" && record.message === "subagentStream pref read failed",
            );
            assert.equal(
                tagged.length,
                1,
                `应恰好记录一次回退日志，实际=${tagged.length}（全部=${JSON.stringify(records.map((record) => `${record.scope}:${record.message}`))}）`,
            );
            const detail = tagged[0]!.detail as { error?: { name?: string } };
            assert.equal(
                detail.error?.name,
                "PREFERENCES_INVALID_VALUE",
                "回退日志 detail.error 应为 PreferencesError 的脱敏展开（name 保留错误码）",
            );
        } finally {
            LogFactory.restoreDefaultSink();
            // reset 已随死方法退役，清理改 set 反值。
            unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
        }
    });

    it("T-S5：偏好读取抛非 PreferencesError → 重抛不吞：子 run 不启动，失败 tool_result 回流主 run", async () => {
        const ctx = getNovelMasterTestContext();
        try {
            unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
            await seedChildAgent(ctx);
            await ensureDefaultAgentModel(ctx);

            // 重抛分支（run-agent-turn.ts :869）的真实传导：boom 从 runChildAgent
            // 抛出后，task 工具不吞——经 toolRunner 包成 ToolError（cause 保留 boom）
            // 转为失败 tool_result 回流主 run（toolRunner.runParallel 的设计口径），
            // 主 run 继续收尾。因此断言口径不是「runAgentTurn 整体抛出」，而是三件
            // 可观察事实：① 主 run 正常完成；② 子 run 因重抛发生在子 runner.run
            // 之前而从未发起 model 调用；③ boom 经 ToolError.cause 解包出现在第 2
            // 次主 run 请求的输入里（ToolResultFormatter.error 输出 "Error: boom"）。
            // 若实现删掉 :869 重抛行（catch 吞一切静默回退），boom 被吞、子 run 会
            // 以 stream=true 启动并消费掉第 2 个响应，主 run 第 3 次调用无预设响应
            // 而抛错——①②③ 全部转红。
            const calls: Array<{
                messagesText: string;
            }> = [];
            const modelRequests: Pick<DefaultModelRequestService, "request"> = {
                request: (params: LlmChatRequest) => {
                    const responses = [
                        taskToolUseResponse("tu-s5"),
                        textDoneResponse("主代理收到失败结果"),
                    ];
                    const idx = calls.length;
                    calls.push({
                        // 现行请求契约：对话历史在 history（userContent 是单条快捷缝）。
                        messagesText: JSON.stringify(params.history ?? params.userContent ?? []),
                    });
                    const r = responses[idx];
                    return modelRequest(() => {
                        if (r == null) {
                            throw new Error(
                                `scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${responses.length}）`,
                            );
                        }
                        return Result.ok(r);
                    });
                },
            };

            const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
            const session = unwrap(await ctx.sessions.create(project.id, { title: "S-S5" }));

            // 注入抛普通 Error（非 PreferencesError）的偏好窄切片。
            const runtime = await makeRuntime(ctx, {
                modelRequests,
                preferences: {
                    getThinkingContextEnabled: async () => Result.ok(false),
                    // 注入「读失败」的偏好窄切片（Result 通道：非 PREFERENCES_INVALID_VALUE 的 Err 重抛）
                    getSubagentStreamEnabled: async () => Result.err(new Error("boom")),
                } as unknown as AgentTurnDeps["preferences"],
            });
            runtime.eventBus = realEventBus();

            unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
            unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

            const result = unwrap(await turnService(runtime).run(
                { projectId: project.id, sessionId: session.id },
                "请派生子代理完成任务",
                { stream: false, onStream: () => {} },
            ));

            // ① task 工具失败回流后主 run 继续收尾，run 本身不炸。
            assert.equal(
                result.stopReason,
                "completed",
                "task 失败回流后主 run 应继续完成",
            );
            // ② 重抛发生在子 runner.run 之前：全程只有主 run 的 2 次 model 调用。
            assert.equal(
                calls.length,
                2,
                `子 run 不应发起 model 调用（期望恰好 2 次主 run 调用），实际=${calls.length}`,
            );
            // ③ boom 未被静默吞掉：作为失败 tool_result 的 content 回流给主 run。
            const secondCallInput = calls[1]!.messagesText;
            assert.match(
                secondCallInput,
                /boom/,
                "boom 应以失败 tool_result（Error: boom）回流到主 run 第 2 次请求",
            );
        } finally {
            // turnService 给纯假件同登的 persistentPreferencesManager 替身行留在 CoreServices
            // 全局单例的当代里，会遗留到下一个用例：后续用例开头的 ctx.preferences 写入口
            //（真服务经本行转调管理器）会取到替身而炸。finally 重装一代真条目（install 清行
            // 缓存，替身行回到真管理器）——谁弄脏谁清理，与 T-S4 的 set 反值清理同口径。
            freshCore(ctx.conn);
        }
    });
});

describe("子代理模型运行时检查（模型启用开关）", () => {
    it("子代理 pin 已关闭的模型 → 子 run 前奏 fail-fast，不发请求；主 run 收失败 tool_result 后照常完成", async () => {
        // task 工具链也走 runner 前奏的 enabled 检查：子代理 def.model 关闭时，
        // 子 run 在发任何请求前失败（无回落），错误经失败 tool_result 回流主 run。
        const ctx = getNovelMasterTestContext();
        unwrap(await ctx.preferences.setSubagentStreamEnabled(true));
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const calls: string[] = [];
        const modelRequests: Pick<DefaultModelRequestService, "request"> = {
            request: () => {
                const responses = [
                    taskToolUseResponse("tu-disabled"),
                    textDoneResponse("主代理收到失败结果"),
                ];
                const idx = calls.length;
                calls.push(String(idx));
                const r = responses[idx];
                return modelRequest(() => {
                    if (r == null) {
                        throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应`);
                    }
                    return Result.ok(r);
                });
            },
        };

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id, { title: "S-DISABLED" }));

        // 分流：主 run 的模型启用；子代理 def.model（PROJECT_MODEL_ID）已关闭。
        // savedModelRepo 收进服务内部（§4.2）后，关闭态经真库种子翻转（projectModelEnabled=false）。
        const runtime = await makeRuntime(ctx, { modelRequests, projectModelEnabled: false });
        runtime.eventBus = realEventBus();

        unwrap(await ctx.state.setCurrentAgentId("test-default-agent"));
        unwrap(await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID));

        const result = unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: session.id }, "请派生子代理完成任务", { stream: false, onStream: () => {} }));

        // 主 run 收到子 run 失败的 tool_result 后照常收尾。
        assert.equal(result.stopReason, "completed");
        // 子 run 从未发起 model 调用（前奏 fail-fast），全程只有主 run 的 2 次。
        assert.equal(calls.length, 2, `子 run 不应发起 model 调用，实际=${calls.length}`);
    });
});
