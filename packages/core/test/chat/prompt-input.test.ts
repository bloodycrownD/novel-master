import { completedValue } from "../helpers/in-flight-value.js";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";
import { MCP_GROUP_TOOL_NAME, SKILL_TOOL_NAME, type TurnTool } from "../../src/internal/domain/model/tool/tool.js";
import type { PromptInputManager } from "../../src/internal/domain/manager/chat/prompt-input.manager.js";
import type { Session } from "../../src/api/model/session/session.js";
import type { AgentDefinition } from "../../src/api/model/agent/agent-definition.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

interface Scope {
    readonly projectId: string;
    readonly sessionId: string;
    readonly session: Session;
    readonly manager: PromptInputManager;
    readonly definition: AgentDefinition;
    readonly turnTools: readonly TurnTool[];
    /** agent 的工具名单（含 MCP、已摘掉没有站点的 website）。 */
    readonly toolNames: ReadonlySet<string>;
}

/** 建一个项目 + 会话，按会话解析 agent 定义与工具实体。 */
async function newScope(): Promise<Scope> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const core = freshCore(ctx.conn);
    const manager = core.get("promptInputManager");
    const agentManager = core.get("agentManager");
    const definition = unwrap(await agentManager.queryMergedById(project.id, session.agentId!));
    const resolved = unwrap(await core.get("turnToolManager").queryTurnTools(session, definition));
    const toolNames = new Set(resolved.map((tool) => tool.name));
    return { projectId: project.id, sessionId: session.id, session, manager, definition, turnTools: resolved, toolNames };
}

/** 一步拼装出最终请求：给步序号是运行侧；不给（undefined）就是读口。 */
function buildStep(scope: Scope, agentStepIndex?: number) {
    return completedValue(scope.manager.build(scope.session, agentStepIndex, scope.definition, scope.turnTools));
}

/** 渲染上下文读口（预览不传步序号；这里也拿它观察回合快照里的时间）。 */
function renderStep(scope: Scope, agentStepIndex?: number) {
    return completedValue(scope.manager.render(scope.session, agentStepIndex, scope.definition));
}

describe("PromptInputManager.build（读口：不传步序号）", () => {
    it("渲染上下文里是水合后的可见消息，请求带按「会话 → agent → 工具」解析出的工具定义", TIMEOUT, async () => {
        const scope = await newScope();
        unwrap(await freshCore(getNovelMasterTestContext().conn).get("messageManager").append(scope.sessionId, userMessage("hello engine")));

        const request = unwrap(await buildStep(scope));
        const renderContext = unwrap(await renderStep(scope));

        assert.equal(renderContext.messages.length, 1);
        assert.equal(renderContext.messages[0].role, "user");
        assert.ok(renderContext.workplaceDisplay !== undefined);
        // 技能清单跟着 skill 工具走，提示词里不再有技能索引合成消息。
        assert.equal(request.messages.length, 1);
        assert.ok(request.messages.every((message) => message.id !== "prompt:skills"));
        // 每个工具定义都出自 agent 的工具名单；mcp 占位已摘掉（没有启用的 MCP 工具时不出现）——与运行前奏同一串装配步骤。
        const toolNames = (request.tools ?? []).map((tool) => tool.name);
        assert.ok(toolNames.length > 0);
        assert.ok(toolNames.every((name) => scope.toolNames.has(name)));
        assert.ok(!toolNames.includes(MCP_GROUP_TOOL_NAME));
    });

    it("agent 的工具名单里有 skill 才带 skill 工具定义", TIMEOUT, async () => {
        const scope = await newScope();
        const request = unwrap(await buildStep(scope));

        assert.equal((request.tools ?? []).some((tool) => tool.name === SKILL_TOOL_NAME), scope.toolNames.has(SKILL_TOOL_NAME));
    });

    it("提示词里没有技能索引段", TIMEOUT, async () => {
        const scope = await newScope();
        const request = unwrap(await buildStep(scope));
        const text = request.messages.flatMap((message) => message.content).map((block) => (block.type === "text" ? block.text : "")).join("");

        assert.equal(request.messages.some((message) => message.id === "prompt:skills"), false);
        assert.equal(text.includes("<system-load name=\"skills\">"), false);
    });

    it("读口链：按会话解析定义、解析工具，再不传步序号拼装", TIMEOUT, async () => {
        const scope = await newScope();
        assert.equal(scope.turnTools.length > 0, true);

        const request = unwrap(await buildStep(scope));

        assert.deepEqual((request.tools ?? []).map((tool) => tool.name), scope.turnTools.map((tool) => tool.name));
    });
});

describe("PromptInputManager.build（运行侧：每步给步序号）", () => {
    it("运行侧与读口走同一条路：请求里的工具定义一致，消息就是渲染上下文里的可见消息", TIMEOUT, async () => {
        const scope = await newScope();
        unwrap(await freshCore(getNovelMasterTestContext().conn).get("messageManager").append(scope.sessionId, userMessage("hi run")));

        const built = unwrap(await buildStep(scope, 2));
        const read = unwrap(await buildStep(scope));
        const renderContext = unwrap(await renderStep(scope, 2));

        assert.deepEqual((built.tools ?? []).map((tool) => tool.name), (read.tools ?? []).map((tool) => tool.name));
        assert.deepEqual(built.messages.map((message) => message.id), renderContext.messages.map((message) => message.id));
    });

    it("同一回合后续步复用第 0 步的时间；下一次运行的第 0 步重解析工具并换新时间", TIMEOUT, async () => {
        const scope = await newScope();
        const first = unwrap(await buildStep(scope, 0));
        const firstNow = unwrap(await renderStep(scope, 0)).now;
        const second = unwrap(await buildStep(scope, 1));

        assert.equal(unwrap(await renderStep(scope, 1)).now, firstNow);
        assert.deepEqual(second.tools, first.tools);

        const turnToolManager = freshCore(getNovelMasterTestContext().conn).get("turnToolManager");
        const reResolved = unwrap(await turnToolManager.queryTurnTools(scope.session, scope.definition));
        const nextRun = unwrap(await completedValue(scope.manager.build(scope.session, 0, scope.definition, reResolved)));

        assert.notEqual(unwrap(await renderStep(scope, 1)).now, firstNow);
        // 下一次运行的第 0 步换新回合快照：工具声明重新求一遍描述（不是上一回合那份）
        assert.notEqual(nextRun.tools, first.tools);
    });

    it("读口：每次调用都是新取的时间，且不碰运行中的回合快照", TIMEOUT, async () => {
        const scope = await newScope();
        const first = unwrap(await buildStep(scope, 0));
        const firstNow = unwrap(await renderStep(scope, 0)).now;
        unwrap(await buildStep(scope));
        unwrap(await buildStep(scope));
        const afterReads = unwrap(await buildStep(scope, 1));

        assert.notEqual(unwrap(await renderStep(scope)).now, unwrap(await renderStep(scope)).now);
        assert.equal(unwrap(await renderStep(scope, 1)).now, firstNow);
        assert.deepEqual(afterReads.tools, first.tools);
    });

    it("布局没用到 $filetree 就不带文件树", TIMEOUT, async () => {
        const scope = await newScope();

        assert.equal(unwrap(await renderStep(scope)).filetree, undefined);
    });

    it("交出在途请求：发起后立刻 abort()，结果落「已取消」且不被改写", TIMEOUT, async () => {
        const scope = await newScope();
        const request = scope.manager.build(scope.session, 0, scope.definition, scope.turnTools);
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(await request.result, outcome);
    });

    it("拼装完成后再 abort() 没有效果", TIMEOUT, async () => {
        const scope = await newScope();
        const request = scope.manager.build(scope.session, undefined, scope.definition, scope.turnTools);
        const outcome = await request.result;
        request.abort();

        assert.equal(outcome.kind, "completed");
        assert.equal(unwrap(unwrap(outcome)).messages.some((message) => message.role === "user"), false);
    });
});
