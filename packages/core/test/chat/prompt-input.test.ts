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

/** 一步拼装：给步序号是运行侧；不给（undefined）就是读口。 */
function buildStep(scope: Scope, agentStepIndex?: number) {
    return completedValue(scope.manager.build(scope.session, agentStepIndex, { definition: scope.definition, tools: scope.turnTools }));
}

describe("PromptInputManager.build（读口：不传步序号）", () => {
    it("渲染上下文里是水合后的可见消息，输入带按「会话 → agent → 工具」解析出的工具定义", TIMEOUT, async () => {
        const scope = await newScope();
        unwrap(await freshCore(getNovelMasterTestContext().conn).get("messageManager").append(scope.sessionId, userMessage("hello engine")));

        const bundle = unwrap(await buildStep(scope));

        assert.deepEqual(bundle.layout, scope.definition.prompts);
        assert.equal(bundle.renderContext.messages.length, 1);
        assert.equal(bundle.renderContext.messages[0].role, "user");
        // 技能清单跟着 skill 工具走，提示词里不再有技能索引合成消息。
        assert.equal(bundle.input.messages.length, 1);
        assert.ok(bundle.input.messages.every((message) => message.id !== "prompt:skills"));
        // 每个工具定义都出自 agent 的工具名单；mcp 占位已摘掉（没有启用的 MCP 工具时不出现）——与运行前奏同一串装配步骤。
        const toolNames = (bundle.input.tools ?? []).map((tool) => tool.name);
        assert.ok(toolNames.length > 0);
        assert.ok(toolNames.every((name) => scope.toolNames.has(name)));
        assert.ok(!toolNames.includes(MCP_GROUP_TOOL_NAME));
        assert.deepEqual(bundle.tools.map((tool) => tool.name), toolNames);
        assert.ok(bundle.tools.every((tool) => typeof tool.run === "function"));
        assert.ok(bundle.renderContext.workplaceDisplay !== undefined);
    });

    it("agent 的工具名单里有 skill 才带 skill 工具定义", TIMEOUT, async () => {
        const scope = await newScope();
        const bundle = unwrap(await buildStep(scope));

        assert.equal((bundle.input.tools ?? []).some((tool) => tool.name === SKILL_TOOL_NAME), scope.toolNames.has(SKILL_TOOL_NAME));
    });

    it("提示词里没有技能索引段", TIMEOUT, async () => {
        const scope = await newScope();
        const bundle = unwrap(await buildStep(scope));
        const text = bundle.input.messages.flatMap((message) => message.content).map((block) => (block.type === "text" ? block.text : "")).join("");

        assert.equal(bundle.input.messages.some((message) => message.id === "prompt:skills"), false);
        assert.equal(text.includes("<system-load name=\"skills\">"), false);
    });

    it("读口链：按会话解析定义、解析工具，再不传步序号拼装", TIMEOUT, async () => {
        const scope = await newScope();
        assert.equal(scope.turnTools.length > 0, true);

        const bundle = unwrap(await buildStep(scope));

        assert.deepEqual(bundle.tools, scope.turnTools);
    });
});

describe("PromptInputManager.build（运行侧：每步给步序号）", () => {
    it("运行侧与读口走同一条路：可见消息自己读，输入里的工具定义一致", TIMEOUT, async () => {
        const scope = await newScope();
        unwrap(await freshCore(getNovelMasterTestContext().conn).get("messageManager").append(scope.sessionId, userMessage("hi run")));

        const built = unwrap(await buildStep(scope, 2));
        const read = unwrap(await buildStep(scope));

        assert.equal(built.renderContext.messages.length, 1);
        assert.deepEqual((built.input.tools ?? []).map((tool) => tool.name), (read.input.tools ?? []).map((tool) => tool.name));
        assert.deepEqual(built.input.messages.map((message) => message.id), built.renderContext.messages.map((message) => message.id));
    });

    it("同一回合后续步复用第 0 步的时间；下一次运行的第 0 步重解析工具并换新时间", TIMEOUT, async () => {
        const scope = await newScope();
        const first = unwrap(await buildStep(scope, 0));
        const second = unwrap(await buildStep(scope, 1));
        const turnToolManager = freshCore(getNovelMasterTestContext().conn).get("turnToolManager");
        const reResolved = unwrap(await turnToolManager.queryTurnTools(scope.session, scope.definition));
        const nextRun = unwrap(await completedValue(scope.manager.build(scope.session, 0, { definition: scope.definition, tools: reResolved })));

        assert.equal(second.renderContext.now, first.renderContext.now);
        assert.equal(second.tools, first.tools);
        assert.deepEqual(second.input.tools, first.input.tools);
        assert.notEqual(nextRun.renderContext.now, first.renderContext.now);
        assert.notEqual(nextRun.tools, first.tools);
    });

    it("读口：每次调用都是新取的时间，且不碰运行中的回合快照", TIMEOUT, async () => {
        const scope = await newScope();
        const first = unwrap(await buildStep(scope, 0));
        const readFirst = unwrap(await buildStep(scope));
        const readSecond = unwrap(await buildStep(scope));
        const afterReads = unwrap(await buildStep(scope, 1));

        assert.notEqual(readFirst.renderContext.now, readSecond.renderContext.now);
        assert.notEqual(readFirst.renderContext.now, first.renderContext.now);
        assert.equal(afterReads.renderContext.now, first.renderContext.now);
        assert.equal(afterReads.tools, first.tools);
    });

    it("布局没用到 $filetree 就不带文件树", TIMEOUT, async () => {
        const scope = await newScope();
        const built = unwrap(await buildStep(scope));

        assert.equal(built.renderContext.filetree, undefined);
    });

    it("交出在途请求：发起后立刻 abort()，结果落「已取消」且不被改写", TIMEOUT, async () => {
        const scope = await newScope();
        const request = scope.manager.build(scope.session, 0, { definition: scope.definition, tools: scope.turnTools });
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        assert.equal(await request.result, outcome);
    });

    it("拼装完成后再 abort() 没有效果", TIMEOUT, async () => {
        const scope = await newScope();
        const request = scope.manager.build(scope.session, undefined, { definition: scope.definition, tools: scope.turnTools });
        const outcome = await request.result;
        request.abort();

        assert.equal(outcome.kind, "completed");
        assert.equal(unwrap(unwrap(outcome)).renderContext.messages.length, 0);
    });
});
