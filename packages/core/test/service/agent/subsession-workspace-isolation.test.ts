/**
 * 子会话工作区语义测试（共享父工作区 + 规则快照隔离）。
 *
 * 正确语义（Feature A 修正后）：
 * - 文件只有一个工作区——父 session 的 VFS。子 agent 的 read/write/edit/glob/grep
 *   全部在父 session VFS scope 操作，写入直接出现在父工作区。
 * - 仅规则快照隔离：子会话拼常驻工作区前缀时，rule_snapshot / file_cache 存取走
 *   子 session 自己的 KKV，但规则评估按父工作区（wtScope = 父 session）。
 * - 嵌套时孙 agent 也指向根父会话工作区（不是中间子会话）。
 *
 * 覆盖用例：
 * - T-SS-1：createSubSession 仅 insert session 记录——子 session 的 VFS scope
 *   天然为空、不初始化任何工作区，父 session 工作区不变。
 * - T-SS-2：ChatAgentSession 的 workplaceScopeSessionId 子 session 指向父；
 *   kkvScopeSessionId 恒等自身。
 * - T-SS-3：runChildAgent 装配的 VFS 指向 parentSessionId（mock 入参验证）。
 * - T-SS-4：子 agent 写文件落到父 session scope；子 session scope 仍为空。
 * - T-SS-5：子 agent 写文件后能经父 scope 视图 read 回来。
 * - T-SS-6：子 agent VFS 变更后 vfsMutated 事件仍按会话树语义通知
 *   （payload sessionId = childSessionId，机制不变）。
 * - T-SS-7：子会话首次装配 workplace 后 rule_snapshot / file_cache 写入子 session
 *   自己的 KKV、父 KKV 无这两域，且文件内容来自父 VFS。
 * - T-SS-8：三层嵌套（父→子→孙）工作区归属都指向根父；同一父会话连派的
 *   两个子 agent 写入落同一父工作区（共享语义）。
 *
 * @module test/service/agent/subsession-workspace-isolation.test
 */

import {  outcomeValue  } from "../../helpers/outcome-value.js";
import {  Result  } from "../../../src/api/common/errors/either.js";
import type { AppError } from "../../../src/api/common/errors/app-error.js";
import {  unwrap  } from "../../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import { type AgentDefinition } from "@novel-master/core/model/agent"
import {  freshCore  } from "../../helpers/fresh-core.js";
import type { CoreSet } from "../../../src/api/registry/core-set.port.js";
import {  type AgentTurnDeps  } from "../../../src/api/service/agent/port/agent-turn.port.js";
import {  type LlmChatResult  } from "../../../src/internal/domain/model/llm/llm-protocol-types.js";
import {  ChatAgentSession  } from "../../../src/internal/domain/manager/agent/chat-agent-session.manager.js";
// 构造改道（service-rules §4.2）：abort 登记表与 savedModelRepo / workplace 等收进
// AgentTurnServiceImpl 构造期自建——本文件本就不观测登记表（仅喂夹具），创建行
// 直接撤除；夹具改真库种子（saved model 行 + 父工作区目录规则）。
import {  SqliteSavedModelRepository  } from "../../../src/internal/domain/repo/provider/impl/sqlite-saved-model.repository.js";
import {  BUILTIN_PROVIDER_UUID_ANTHROPIC  } from "../../../src/internal/domain/model/provider/builtin-providers.js";
import type { SavedModel } from "../../../src/api/model/provider/saved-model.js";
import {  WorkplaceManager  } from "../../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  SqliteWorkplaceRepository  } from "../../../src/internal/domain/repo/workplace/impl/sqlite-workplace.repository.js";
import type { DefaultModelRequestService, ModelRequestOptions } from "../../../src/internal/domain/manager/provider/model-request.manager.js";
import type { VfsService } from "@novel-master/core/service/vfs";
import {  SqliteVfsEntryRepository  } from "../../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  RULE_SNAPSHOT_CANON_KEY, SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT  } from "../../../src/api/model/session-kkv/session-kkv-domains.js";
import {  RuleSnapshotCodec  } from "../../../src/internal/domain/component/rule-snapshot-codec/rule-snapshot-codec.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../../helpers/novel-master-fixture.js";

novelMasterTestFixture();

import {  DefaultSessionManager  } from "../../../src/internal/domain/manager/chat/session.manager.js";
import {  SqliteProjectRepository  } from "../../../src/internal/domain/repo/chat/impl/sqlite-project.repository.js";
import {  SqliteSessionRepository  } from "../../../src/internal/domain/repo/chat/impl/sqlite-session.repository.js";
import {  SqliteMessageRepository  } from "../../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";

/** createSubSession 仅管理器有（门面已删）：直构 manager/chat 会话管理器（与 test/chat 同款）。 */
function sessionManagerFor(ctx: ReturnType<typeof getNovelMasterTestContext>): DefaultSessionManager {
    return new DefaultSessionManager({
        conn: ctx.conn,
        projects: new SqliteProjectRepository(ctx.conn),
        sessions: new SqliteSessionRepository(ctx.conn),
        messages: new SqliteMessageRepository(ctx.conn),
        vfs: new SqliteVfsEntryRepository(ctx.conn),
        state: ctx.state,
        agentRegistry: ctx.agentRegistry,
    });
}


const TEST_SAVED_MODEL_ID = "00000000-0000-4000-8000-0000000000a4";
const PROJECT_MODEL_ID = "00000000-0000-4000-8000-0000000000a5";

const childAgentDef: AgentDefinition = {
    name: "child-worker",
    prompts: { persist: [], dynamic: [] },
    model: PROJECT_MODEL_ID,
    mode: "subagent",
};

/** T-SS-7 用：开启常驻工作区的子 agent（触发 workplace 装配 + KKV 快照写入）。 */
const workplaceChildAgentDef: AgentDefinition = {
    ...childAgentDef,
    prompts: { persist: [], dynamic: [], workplace: "i have seen workplace" },
};

function writeToolUseResponse(toolUseId: string, filePath: string, content: string): LlmChatResult {
    return {
        assistantText: "",
        blocks: [
            {
                type: "tool_use",
                id: toolUseId,
                name: "write",
                input: { path: filePath, content },
            },
        ],
        raw: {},
    };
}

function readToolUseResponse(toolUseId: string, filePath: string): LlmChatResult {
    return {
        assistantText: "",
        blocks: [
            {
                type: "tool_use",
                id: toolUseId,
                name: "read",
                input: { path: filePath },
            },
        ],
        raw: {},
    };
}

function taskToolUseResponse(toolUseId: string, prompt: string, subagentName = "child-worker"): LlmChatResult {
    return {
        assistantText: "",
        blocks: [
            {
                type: "tool_use",
                id: toolUseId,
                name: "task",
                input: {
                    description: "子任务",
                    prompt,
                    subagentName,
                },
            },
        ],
        raw: {},
    };
}

function textDoneResponse(text: string): LlmChatResult {
    return {
        assistantText: text,
        blocks: [{ type: "text", text }],
        raw: {},
    };
}

interface ScriptedModelOptions {
    readonly responses: readonly LlmChatResult[];
    readonly onCall?: Record<number, () => void>;
}

function scriptedModel(opts: ScriptedModelOptions): Pick<DefaultModelRequestService, "request"> {
    let calls = 0;
    return {
        request: async (_savedModelId: string, _userContent: string, _options?: ModelRequestOptions): Promise<Result<LlmChatResult, AppError>> => {
            const idx = calls;
            calls += 1;
            opts.onCall?.[idx]?.();
            const r = opts.responses[idx];
            if (r == null) {
                throw new Error(`scriptedModel: 第 ${idx} 次调用无预设响应（responses.length=${opts.responses.length}）`);
            }
            return Result.ok(r);
        },
    };
}

/** 拦截 vfs 工厂调用，记录每次返回的实例（统一路径模型下无 per-session 装配，观测树共享）。 */
function makeObservingVfs(real: () => VfsService, log: VfsService[]): AgentTurnDeps["vfs"] {
    let shared: VfsService | null = null;
    return () => {
        shared ??= real();
        log.push(shared);
        return shared;
    };
}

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

/** fixture 的可变形态：用例内对 sessions/eventBus 等字段二次赋值替换的既有写法（AgentTurnDeps 成员全 readonly）。 */
type MutableAgentTurnDeps = { -readonly [K in keyof AgentTurnDeps]: AgentTurnDeps[K] };

async function makeRuntime(
    ctx: ReturnType<typeof getNovelMasterTestContext>,
    args: {
        readonly modelRequests: Pick<DefaultModelRequestService, "request">;
        readonly vfsOverride?: AgentTurnDeps["vfs"];
    }
): Promise<MutableAgentTurnDeps> {
    await seedSavedModelRow(ctx);
    // 统一路径模型（变更点 12）：runtime 端口收敛为单一 vfs() 工厂；主/子装配共享
    // 同一棵树（无 per-session 分派），缓存单实例供「树共享」观测。
    const sharedVfs = ctx.sessionVfs("", "");
    return {
        // §4.2 AgentTurnDeps 重塑：conn 进装配参数，savedModelRepo / providerRepo /
        // sessionKkv / searchConfig / abort 登记表 / agentRegistry / workplace 七项由
        // 服务构造期自建，夹具不再喂——真库种子见 seedSavedModelRow；workplace 走
        // 真实 WorkplaceManager（规则种子用 setDirRule 落真库，T-SS-7）。
        conn: ctx.conn,
        state: ctx.state,
        messages: ctx.messages as unknown as AgentTurnDeps["messages"],
        messageCheckpoint: ctx.messageCheckpoint,
        modelRequests: args.modelRequests,
        eventBus: ctx.sessionKkv as unknown as never,
        compactionConditionEvaluator: undefined as unknown as AgentTurnDeps["compactionConditionEvaluator"],
        vfs: args.vfsOverride ?? (() => sharedVfs),
        sessions: sessionManagerFor(ctx),
    };
}

/**
 * 真库种子（§4.2 存储收回核心后取代旧 savedModelRepo 内存 mock）：按原 mock 行
 * 形状幂等插入 TEST_SAVED_MODEL_ID 的 saved model 行（服务构造期自建的
 * SqliteSavedModelRepository 与 runner 读的都是这一行；provider 走 bootstrap
 * 种好的内置 anthropic 行，模型请求本就被 scriptedModel 拦截）。
 */
async function seedSavedModelRow(ctx: ReturnType<typeof getNovelMasterTestContext>, projectModelEnabled = true): Promise<void> {
    const savedModels = new SqliteSavedModelRepository(ctx.conn);
    const base: Omit<SavedModel, "id" | "enabled"> = {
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
        const found = await savedModels.findById(row.id);
        if (found.ok && found.value != null) {
            if (found.value.enabled !== row.enabled) await savedModels.updateById({ ...found.value, enabled: row.enabled });
            continue;
        }
        await savedModels.insert(row);
    }
}

async function ensureDefaultAgentModel(ctx: ReturnType<typeof getNovelMasterTestContext>): Promise<void> {
    const registry = freshCore(ctx.conn).get("agentRegistry");
    await registry.upsert("test-default-agent", {
        name: "测试默认 Agent",
        prompts: { persist: [], dynamic: [] },
        model: TEST_SAVED_MODEL_ID,
    });
}

async function seedChildAgent(ctx: ReturnType<typeof getNovelMasterTestContext>, def: AgentDefinition = childAgentDef): Promise<void> {
    const registry = freshCore(ctx.conn).get("agentRegistry");
    await registry.upsert(def.name, def);
}

/** 包一层 sessions.createSubSession 捕获每个 childSessionId。 */
function captureChildSessions(runtime: MutableAgentTurnDeps, sink: string[]): void {
    const ctx = getNovelMasterTestContext();
    const sessionsManager = sessionManagerFor(ctx);
    const originalCreateSubSession = sessionsManager.createSubSession.bind(sessionsManager);
    runtime.sessions = new Proxy(sessionsManager, {
        get(target, prop, receiver) {
            if (prop === "createSubSession") {
                // 错误通道迁移二期：createSubSession 返回 Result——解包后再捕获 id。
                return async (parentId: string, projId: string, title?: string) => {
                    const child = await originalCreateSubSession(parentId, projId, title);
                    if (!child.ok) throw child.error;
                    sink.push(child.value.id);
                    return child;
                };
            }
            return Reflect.get(target, prop, receiver);
        },
    }) as unknown as AgentTurnDeps["sessions"];
}

/** 从 session 消息里提取全部 tool_result 文本，供共享工作区读回断言。 */
async function collectToolResultTexts(ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string): Promise<string[]> {
    const messages = outcomeValue(await ctx.messages.listBySession(sessionId));
    const texts: string[] = [];
    for (const m of messages) {
        for (const block of m.content.blocks) {
            if (block.type === "tool_result") {
                texts.push(block.content);
            }
        }
    }
    return texts;
}

// ===========================================================================
// T-SS-1：createSubSession 仅 insert——子 session scope 天然为空，父工作区不变
// ===========================================================================

/** di 测试改道（对象装配方案「测试」节·拍板⑪）：原 turnService(runtime) 的假件逐行登记进
 * 一代新登记表（freshCore 每调一次新建一代，register 只盖同名、不清别的行缓存），再取 agentTurn 行；
 * 服务实现经取值属性从 CoreInternal 取件，假件随行生效。可选件（preferences / mcp /
 * streamRegistry / skills）只在测试给了假件时登记——与「未注入」旧口径同形。 */
function turnService(runtime: AgentTurnDeps) {
    const core = freshCore(runtime.conn);
    core.register("state", runtime.state as unknown as CoreSet["state"]);
    core.register("sessions", runtime.sessions as unknown as CoreSet["sessions"]);
    core.register("messages", runtime.messages as unknown as CoreSet["messages"]);
    core.register("messageCheckpoint", runtime.messageCheckpoint as unknown as CoreSet["messageCheckpoint"]);
    core.register("modelRequests", runtime.modelRequests as unknown as CoreSet["modelRequests"]);
    core.register("eventBus", runtime.eventBus as unknown as CoreSet["eventBus"]);
    if (runtime.preferences != null) core.register("preferences", runtime.preferences as unknown as CoreSet["preferences"]);
    if (runtime.compactionConditionEvaluator != null) core.register("compactionConditions", runtime.compactionConditionEvaluator as unknown as CoreSet["compactionConditions"]);
    if (runtime.mcp != null) core.register("mcp", runtime.mcp as unknown as CoreSet["mcp"]);
    if (runtime.streamRegistry != null) core.register("agentTurnExtras", { streamRegistry: runtime.streamRegistry } as unknown as CoreSet["agentTurnExtras"]);
    if (runtime.skills != null) core.register("skills", runtime.skills() as unknown as CoreSet["skills"]);
    core.register("vfs", runtime.vfs as unknown as CoreSet["vfs"]);
    return core.get("agentTurn");
}

describe("T-SS-1：createSubSession 不初始化任何工作区", () => {
    it("子 session 的 VFS scope 天然为空（无 vfs_entry / 无 KKV），父 session 工作区不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 给项目模板写一些文件，这样主 session create 后会有内容。
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/parent-tpl.md`, "TPL");
        const parent = unwrap(await ctx.sessions.create(project.id, "父会话"));
        // 父 session 工作区此时有 /parent-tpl.md（来自 template 拷贝）。
        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;
        const parentVfs = ctx.sessionVfs(project.id, parent.id);
        const parentBefore = unwrap(await parentVfs.list(parentRoot, { recursive: true }));
        assert.ok(
            parentBefore.some((e) => e.path === `${parentRoot}/parent-tpl.md`),
            "父 session 工作区应含模板文件"
        );

        // 派生子 session。
        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "子"));

        // 子 session 的 VFS scope 天然为空：createSubSession 从不为其写入任何 entry。
        // 统一路径模型：scope_key 已退役，直查子会话子树的 vfs_entry 行（repo 层，含根自身）。
        const childRoot = `/projects/${project.id}/sessions/${child.id}/workplace`;
        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const entryRows = await entryRepo.listEntriesUnderPrefix(childRoot);
        assert.equal(entryRows.length, 0, "子 session scope 的 vfs_entry 表应为空");

        // 子 session 的 KKV 也为空（不预写 rule_snapshot / file_cache）。
        const ruleSnap = unwrap(await ctx.sessionKkv.get(child.id, "rule_snapshot", "any"));
        assert.equal(ruleSnap, null, "子 session rule_snapshot 应为空");
        const fileCache = unwrap(await ctx.sessionKkv.get(child.id, "file_cache", "any"));
        assert.equal(fileCache, null, "子 session file_cache 应为空");

        // 父 session 工作区在 createSubSession 前后不变。
        const parentAfter = unwrap(await parentVfs.list(parentRoot, { recursive: true }));
        assert.deepEqual(
            parentAfter.map((e) => e.path),
            parentBefore.map((e) => e.path),
            "父 session 工作区在 createSubSession 前后应不变"
        );
    });

    it("createSubSession 后子 session 工作区不携带项目模板文件", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        // 项目模板含多个文件 + 子目录。
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/a.md`, "A");
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/sub/b.md`, "B");
        const parent = unwrap(await ctx.sessions.create(project.id, "父"));

        const child = unwrap(await sessionManagerFor(ctx).createSubSession(parent.id, project.id, "子"));

        // 直查子会话子树行（统一路径模型下无 per-scope list，repo 层前缀扫描含根自身）。
        const childRoot = `/projects/${project.id}/sessions/${child.id}/workplace`;
        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        const childRows = await entryRepo.listEntriesUnderPrefix(childRoot);
        const paths = childRows.map((e) => e.path);
        assert.ok(!paths.includes(`${childRoot}/a.md`), "子 session scope 不应含项目模板 /a.md");
        assert.ok(!paths.includes(`${childRoot}/sub/b.md`), "子 session scope 不应含项目模板 /sub/b.md");
        assert.equal(paths.length, 0, "子 session scope 应完全为空");
    });
});

// ===========================================================================
// T-SS-2：workplaceScopeSessionId 子 session 指向父；kkvScopeSessionId 恒等自身
// ===========================================================================

describe("T-SS-2：ChatAgentSession 工作区 / KKV 归属语义", () => {
    it("主 session：workplaceScopeSessionId 与 kkvScopeSessionId 都等于 sessionId（默认值）", () => {
        const messages = {} as unknown as AgentTurnDeps["messages"];
        const session = new ChatAgentSession(messages, "sess-main");
        assert.equal(session.sessionId, "sess-main");
        assert.equal(session.workplaceScopeSessionId, "sess-main");
        assert.equal(session.kkvScopeSessionId, "sess-main");
    });

    it("子 session：workplaceScopeSessionId 指向父，kkvScopeSessionId 恒等自身", () => {
        const messages = {} as unknown as AgentTurnDeps["messages"];
        // runChildAgent 装配形态：new ChatAgentSession(messages, childSessionId, parentSessionId)
        // 第三位 = 工作区归属（父）；第四位 kkvScopeSessionId 走默认值 = 自身。
        const session = new ChatAgentSession(messages, "child-sess", "parent-sess");
        assert.equal(session.sessionId, "child-sess");
        assert.equal(session.workplaceScopeSessionId, "parent-sess", "子 session 的工作区归属应指向父 session");
        assert.equal(session.kkvScopeSessionId, "child-sess", "子 session 的 KKV 归属应恒等自身（快照隔离）");
    });
});

// ===========================================================================
// T-SS-3：runChildAgent 装配的 VFS 指向 parentSessionId（mock 入参验证）
// T-SS-4：子 agent 写文件落到父 session scope
// T-SS-5：子 agent 能经父 scope 视图读回刚写的文件
// ===========================================================================

describe("T-SS-3/4/5：runChildAgent VFS 装配共享单树 + 共享读写", () => {
    it("T-SS-3：runChildAgent 装配经无参 vfs() 工厂共享同一棵树（无 per-session 分派）", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T3"));

        const vfsCalls: VfsService[] = [];
        const childIds: string[] = [];

        const modelRequests = scriptedModel({
            // index 0：主 agent 派生 task；index 1：子 agent 返回完成文本；
            // index 2：主 agent 收到 tool_result 后返回完成文本。
            responses: [taskToolUseResponse("tu-t3", "子任务"), textDoneResponse("子完成"), textDoneResponse("主完成")],
        });

        const runtime = await makeRuntime(ctx, {
            modelRequests,
            vfsOverride: makeObservingVfs(() => ctx.sessionVfs("", ""), vfsCalls),
        });
        captureChildSessions(runtime, childIds);
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "派生子代理", { stream: false, onStream: () => {} }));

        assert.ok(childIds.length === 1, "应只创建 1 个子 session");
        // 统一路径模型（变更点 12）：vfs 工厂无 per-session 入参，主装配 + 子装配
        // 共享同一棵树——子代理的「指向父工作区」由 FilteringVfsService 的
        // allowedPaths 透传表达（行为面由 T-SS-4/5 锁定），装配层只锁树共享。
        assert.ok(vfsCalls.length >= 2, `主/子装配都应经 runtime.vfs() 取树（实际 ${vfsCalls.length} 次）`);
        assert.ok(
            vfsCalls.every((v) => v === vfsCalls[0]),
            "全部装配取到同一棵树实例（无 per-session VFS 分派）",
        );
    });

    it("T-SS-4：子 agent 写文件落到父会话工作区；子 session 子树仍为空", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        await ctx.projectVfs(project.id).write(`/projects/${project.id}/workplace/parent-tpl.md`, "TPL");
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T4"));

        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;
        const parentVfs = ctx.sessionVfs(project.id, parent.id);
        const parentPathsBefore = unwrap(await parentVfs.list(parentRoot, { recursive: true })).map((e) => e.path).sort();

        const childIds: string[] = [];

        const modelRequests = scriptedModel({
            // index 0：主 agent 派生 task；
            // index 1：子 agent 调 write 工具写父工作区 /outline.md；
            // index 2：子 agent 返回完成文本；
            // index 3：主 agent 收到 tool_result 后返回完成文本。
            responses: [taskToolUseResponse("tu-t4", "写 outline"), writeToolUseResponse("tu-t4-write", `${parentRoot}/outline.md`, "# 子代理产出"), textDoneResponse("子完成"), textDoneResponse("主完成")],
        });

        const runtime = await makeRuntime(ctx, { modelRequests });
        captureChildSessions(runtime, childIds);
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "派生子代理写文件", { stream: false, onStream: () => {} }));

        assert.ok(childIds.length === 1, "应创建 1 个子 session");
        const childId = childIds[0]!;

        // 父 session 工作区应含子 agent 写的 /outline.md（共享工作区语义）。
        const parentPathsAfter = unwrap(await parentVfs.list(parentRoot, { recursive: true })).map((e) => e.path).sort();
        assert.ok(parentPathsAfter.includes(`${parentRoot}/outline.md`), "父 session 工作区应含子 agent 写的 /outline.md");
        assert.deepEqual(parentPathsAfter, [...parentPathsBefore, `${parentRoot}/outline.md`].sort(), "父 session 工作区除子 agent 写入外应无其他变化");

        // 子 session 自己的子树仍为空（子 agent 从不在子会话子树写文件）。
        const childRoot = `/projects/${project.id}/sessions/${childId}/workplace`;
        const childRows = await new SqliteVfsEntryRepository(ctx.conn).listEntriesUnderPrefix(childRoot);
        assert.equal(childRows.length, 0, "子 session 自己的 VFS 子树应始终为空");
    });

    it("T-SS-5：子 agent 写文件后能 read 回来（读写都经父工作区视图）", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T5"));
        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;

        const childIds: string[] = [];

        const modelRequests = scriptedModel({
            // index 0：主 agent 派生 task；
            // index 1：子 agent 调 write 写 /note.md；
            // index 2：子 agent 调 read 读 /note.md（经父工作区视图，应能读到）；
            // index 3：子 agent 返回完成文本；
            // index 4：主 agent 返回完成文本。
            responses: [taskToolUseResponse("tu-t5", "写后读"), writeToolUseResponse("tu-t5-w", `${parentRoot}/note.md`, "子代理笔记"), readToolUseResponse("tu-t5-r", `${parentRoot}/note.md`), textDoneResponse("子完成"), textDoneResponse("主完成")],
        });

        const runtime = await makeRuntime(ctx, { modelRequests });
        captureChildSessions(runtime, childIds);
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "派生子代理写后读", { stream: false, onStream: () => {} }));

        // 子 agent read/write 走同一父工作区视图：read 的 tool_result 应含刚写的内容。
        const childId = childIds[0]!;
        const toolResults = await collectToolResultTexts(ctx, childId);
        assert.ok(
            toolResults.some((t) => t.includes("子代理笔记")),
            "子 agent read 应能读到刚写的文件内容（经父工作区视图）"
        );

        // 父 VFS 直接可读（写入落在父工作区）。
        const parentVfs = ctx.sessionVfs(project.id, parent.id);
        const readBack = unwrap(await parentVfs.read(`${parentRoot}/note.md`));
        assert.equal(readBack.content, "子代理笔记");
        // 子 session 自己的子树仍为空。
        const childRoot = `/projects/${project.id}/sessions/${childId}/workplace`;
        const childRows = await new SqliteVfsEntryRepository(ctx.conn).listEntriesUnderPrefix(childRoot);
        assert.equal(childRows.length, 0, "子 session 自己的 VFS 子树应为空");
    });
});

// ===========================================================================
// T-SS-6：子 agent VFS 变更通知（vfsMutated 标志，payload 保持会话树语义）
// ===========================================================================

describe("T-SS-6：子 agent VFS 变更通知（vfsMutated 标志）", () => {
    it("子 agent 写文件后 STEP_COMMITTED / RUN_FINISHED 事件携带 vfsMutated=true（sessionId=子会话）", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T6"));
        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;

        const childIds: string[] = [];
        const stepCommittedPayloads: {
            sessionId: string;
            vfsMutated?: boolean;
        }[] = [];
        const runFinishedPayloads: {
            sessionId: string;
            vfsMutated?: boolean;
        }[] = [];

        const modelRequests = scriptedModel({
            responses: [taskToolUseResponse("tu-t6", "写文件"), writeToolUseResponse("tu-t6-w", `${parentRoot}/out.md`, "产出"), textDoneResponse("子完成"), textDoneResponse("主完成")],
        });

        const runtime = await makeRuntime(ctx, { modelRequests });
        captureChildSessions(runtime, childIds);
        const bus = realEventBus();
        runtime.eventBus = bus;
        bus.subscribe("agent.step.committed", (p) => {
            stepCommittedPayloads.push(p as never);
        });
        bus.subscribe("agent.run.finished", (p) => {
            runFinishedPayloads.push(p as never);
        });

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "派生子代理", { stream: false, onStream: () => {} }));

        const childId = childIds[0]!;

        // 子 agent 的 STEP_COMMITTED（tool_results phase）应带 vfsMutated=true。
        // payload 的 sessionId 保持会话树语义（= childSessionId）：子会话浏览页靠它
        // 匹配刷新 transcript / 生命周期。写入落点（父 scope）由 ToolResultBlock 的
        // vfsScope 元数据表达，不占用生命周期事件的 sessionId。
        const childStepCommitted = stepCommittedPayloads.filter((p) => p.sessionId === childId);
        assert.ok(
            childStepCommitted.some((p) => p.vfsMutated === true),
            "子 agent 写文件后 STEP_COMMITTED 应携带 vfsMutated=true"
        );

        // 子 agent 的 RUN_FINISHED 应带 vfsMutated=true。
        const childRunFinished = runFinishedPayloads.find((p) => p.sessionId === childId);
        assert.ok(childRunFinished?.vfsMutated === true, "子 agent RUN_FINISHED 应携带 vfsMutated=true（本次 run 曾突变 VFS）");
    });
});

// ===========================================================================
// T-SS-7：子会话首次装配 workplace——KKV 写子 session，内容来自父 VFS
// ===========================================================================

describe("T-SS-7：子会话首次装配 workplace 的 KKV 快照隔离", () => {
    it("rule_snapshot / file_cache 写入子 session 自己的 KKV，父 KKV 无这两域，内容来自父 VFS", async () => {
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx, workplaceChildAgentDef);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T7"));
        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;

        const childIds: string[] = [];

        const modelRequests = scriptedModel({
            // index 0：主 agent 派生 task；
            // index 1：子 agent 调 write 写父工作区 /outline.md（成功后 upsert file_cache 到子 KKV）；
            // index 2：子 agent 返回完成文本（该 step 装配 workplace：评估规则按父工作区，
            //          快照与缓存写入子 KKV）；
            // index 3：主 agent 返回完成文本。
            responses: [taskToolUseResponse("tu-t7", "写 outline"), writeToolUseResponse("tu-t7-write", `${parentRoot}/outline.md`, "# 子代理产出"), textDoneResponse("子完成"), textDoneResponse("主完成")],
        });

        // workplace 注入已随 §4.2 内化撤除，等价真库种子：父工作区根目录规则
        // fillPolicy=full——子 agent 写入的 /outline.md 经真实 WorkplaceManager
        // 评估出 full 行（与原 mock「恒返回 /outline.md 的 full 行」同语义；评估
        // 按 wtScope=父工作区走，快照与缓存写子 KKV 的行为面正是本用例所锁）。
        unwrap(await new WorkplaceManager({conn: ctx.conn, rootPath: parentRoot, vfs: new SqliteVfsEntryRepository(ctx.conn), workplace: new SqliteWorkplaceRepository(ctx.conn)}).setDirRule({dirPath: parentRoot, fillPolicy: "full"}));
        const runtime = await makeRuntime(ctx, { modelRequests });
        captureChildSessions(runtime, childIds);
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "派生子代理装配工作区", { stream: false, onStream: () => {} }));

        assert.ok(childIds.length === 1, "应创建 1 个子 session");
        const childId = childIds[0]!;

        // 子 session 自己的 KKV：rule_snapshot 快照含父工作区 /outline.md。
        const childSnapshotRaw = unwrap(await ctx.sessionKkv.get(childId, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, RULE_SNAPSHOT_CANON_KEY));
        assert.ok(childSnapshotRaw != null && childSnapshotRaw.includes(`${parentRoot}/outline.md`), "子 session 的 rule_snapshot 应已写入且含 /outline.md");

        // 子 session 自己的 KKV：file_cache 缓存了来自父 VFS 的文件内容。
        const childCacheRaw = unwrap(await ctx.sessionKkv.get(childId, SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", `${parentRoot}/outline.md`)));
        assert.ok(childCacheRaw != null, "子 session 的 file_cache 应已写入");
        const parsed = RuleSnapshotCodec.parseFileCachePayload(childCacheRaw);
        assert.ok(parsed.ok);
        assert.equal(parsed.value.body, "# 子代理产出", "file_cache 内容应来自父 VFS 中的文件");

        // 父 session 的 KKV：两域均未写入（快照隔离——父的 KKV 不被子会话装配触碰）。
        const parentSnapshot = unwrap(await ctx.sessionKkv.get(parent.id, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, RULE_SNAPSHOT_CANON_KEY));
        assert.equal(parentSnapshot, null, "父 session 的 rule_snapshot 不应被子会话装配写入");
        const parentCache = unwrap(await ctx.sessionKkv.get(parent.id, SESSION_KKV_DOMAIN_FILE_CACHE, RuleSnapshotCodec.fileCacheKey("full", `${parentRoot}/outline.md`)));
        assert.equal(parentCache, null, "父 session 的 file_cache 不应被子会话装配写入");

        // 文件本体在父 VFS（快照指向的内容来自父工作区）。
        const parentRead = unwrap(await ctx.sessionVfs(project.id, parent.id).read(`${parentRoot}/outline.md`));
        assert.equal(parentRead.content, "# 子代理产出");
    });
});

// ===========================================================================
// T-SS-8：三层嵌套工作区归属指向根父；多子 agent 写入落同一父工作区（共享）
// ===========================================================================

describe("T-SS-8：嵌套 / 多子 session 共享父工作区", () => {
    it("装配层：父子孙三层 workplaceScopeSessionId 都指向根父；kkvScopeSessionId 各自等于自身", () => {
        const messages = {} as unknown as AgentTurnDeps["messages"];
        // runChildAgent 装配：主 session 归属自身；子 session 传 parentSessionId（根父）；
        // 递归装配孙 session 时透传同一 parentSessionId（根父），不指向中间子会话。
        const parentSession = new ChatAgentSession(messages, "root", "root");
        const childSession = new ChatAgentSession(messages, "child", "root");
        const grandchildSession = new ChatAgentSession(messages, "grandchild", "root");
        // 三层工作区归属都指向根父。
        assert.equal(parentSession.workplaceScopeSessionId, "root");
        assert.equal(childSession.workplaceScopeSessionId, "root");
        assert.equal(grandchildSession.workplaceScopeSessionId, "root");
        // KKV 归属恒等自身（快照隔离，各层独立）。
        assert.equal(parentSession.kkvScopeSessionId, "root");
        assert.equal(childSession.kkvScopeSessionId, "child");
        assert.equal(grandchildSession.kkvScopeSessionId, "grandchild");
        // 孙层归属不串到中间子会话。
        assert.notEqual(grandchildSession.workplaceScopeSessionId, childSession.sessionId, "孙层归属不应指向中间子会话");
    });

    it("行为层：同一父会话连续派生两个子 agent，两个子写入都落同一父工作区（共享）", async () => {
        // task 工具在 depth>=2 deny 孙 agent（递归上限），但同一父可连派多个子 agent。
        // 本用例验证共享语义：子 B 能看到子 A 写入父工作区的文件。
        const ctx = getNovelMasterTestContext();
        await seedChildAgent(ctx);
        await ensureDefaultAgentModel(ctx);

        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const parent = unwrap(await ctx.sessions.create(project.id, "父-T8-multi"));
        const parentRoot = `/projects/${project.id}/sessions/${parent.id}/workplace`;

        const childIds: string[] = [];

        const modelRequests = scriptedModel({
            // index 0：主 agent 派生子 A（task）；
            // index 1：子 A 写 /a.md；
            // index 2：子 A 返回完成；
            // index 3：主 agent 收到 A 结果后派生子 B（task）；
            // index 4：子 B read /a.md（共享工作区：应能读到子 A 的产出）；
            // index 5：子 B 写 /b.md；
            // index 6：子 B 返回完成；
            // index 7：主 agent 返回完成。
            responses: [taskToolUseResponse("tu-t8a", "子A写文件", "child-worker"), writeToolUseResponse("tu-t8a-w", `${parentRoot}/a.md`, "A 产出"), textDoneResponse("A完成"), taskToolUseResponse("tu-t8b", "子B读写文件", "child-worker"), readToolUseResponse("tu-t8b-r", `${parentRoot}/a.md`), writeToolUseResponse("tu-t8b-w", `${parentRoot}/b.md`, "B 产出"), textDoneResponse("B完成"), textDoneResponse("主完成")],
        });

        const runtime = await makeRuntime(ctx, { modelRequests });
        captureChildSessions(runtime, childIds);
        runtime.eventBus = realEventBus();

        await ctx.state.setCurrentAgentId("test-default-agent");
        await ctx.state.setCurrentModelId(TEST_SAVED_MODEL_ID);

        unwrap(await turnService(runtime).run( { projectId: project.id, sessionId: parent.id }, "连派两个子代理", { stream: false, onStream: () => {} }));

        assert.equal(childIds.length, 2, "应创建 2 个兄弟子 session");
        const [childA, childB] = childIds;

        // 两个子的写入都落同一父工作区。
        const parentVfs = ctx.sessionVfs(project.id, parent.id);
        const parentPaths = unwrap(await parentVfs.list(parentRoot, { recursive: true })).map((e) => e.path);
        assert.ok(parentPaths.includes(`${parentRoot}/a.md`), "父工作区应含子 A 写的 /a.md");
        assert.ok(parentPaths.includes(`${parentRoot}/b.md`), "父工作区应含子 B 写的 /b.md");

        // 子 B 能看到子 A 写入的文件（共享语义，不再是隔离）：read 的 tool_result 含内容。
        const childBToolResults = await collectToolResultTexts(ctx, childB!);
        assert.ok(
            childBToolResults.some((t) => t.includes("A 产出")),
            "子 B 应能 read 到子 A 写入父工作区的 /a.md"
        );

        // 两个子 session 自己的子树仍各自为空。
        const entryRepo = new SqliteVfsEntryRepository(ctx.conn);
        for (const [label, childId] of [
            ["子 A", childA],
            ["子 B", childB],
        ] as const) {
            const childRoot = `/projects/${project.id}/sessions/${childId!}/workplace`;
            const rows = await entryRepo.listEntriesUnderPrefix(childRoot);
            assert.equal(rows.length, 0, `${label} 自己的 VFS 子树应为空`);
        }
    });
});
