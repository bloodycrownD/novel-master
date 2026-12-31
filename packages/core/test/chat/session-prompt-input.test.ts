import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import { SKILL_TOOL_NAME } from "../../src/internal/domain/model/tool/tool.js";
import type { PromptContext, PromptContextManager } from "../../src/internal/domain/manager/chat/prompt-context.manager.js";
import type { SessionPromptInput, SessionPromptInputManager } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { Session } from "../../src/api/model/session/session.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import type { Skill } from "../../src/api/model/skills/skill.js";
import type { Outcome } from "../../src/api/common/errors/outcome.js";
import type { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

/** 等收集的在途请求落完成分支，再解出里面的上下文。 */
function collectOk(outcome: Outcome<Result<PromptContext, AppError>>): PromptContext {
    assert.equal(outcome.kind, "completed");
    return unwrap(unwrap(outcome));
}

/** 建一个项目 + 会话，返回作用域、上下文收集与拼接引擎。 */
async function newScope(): Promise<{ projectId: string; sessionId: string; session: Session; collector: PromptContextManager; engine: SessionPromptInputManager }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const core = freshCore(ctx.conn);
    return { projectId: project.id, sessionId: session.id, session, collector: core.get("promptContextManager"), engine: core.get("sessionPromptInputManager") };
}

/** 手搓一份上下文：拼接只认这些现成的数据。 */
function handContext(messages: PromptContext["messages"], skills?: readonly Skill[]): PromptContext {
    return { workplace: { workplaceDisplay: "<system-load name=\"workplace\">\n设定集\n</system-load>", files: [], prefixPaths: [], visiblePaths: [], fingerprint: "fp-hand" }, messages, now: new Date(0), ...(skills ? { skills } : {}) };
}

describe("提示词输入引擎（只拼接）", () => {
    it("assemble 把取好的上下文按布局渲染：工作区前缀、消息、指纹原样进渲染上下文", TIMEOUT, async () => {
        const { session, collector, engine } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;
        const context = handContext([userMessage("hi engine")]);

        const assembled = unwrap(await engine.assemble({ layout, context }));

        assert.equal(assembled.layout, layout);
        assert.equal(assembled.renderContext.workplaceDisplay, "<system-load name=\"workplace\">\n设定集\n</system-load>");
        assert.equal(assembled.renderContext.workplaceFingerprint, "fp-hand");
        assert.deepEqual(assembled.renderContext.messages.map((message) => message.id), context.messages.map((message) => message.id));
        assert.equal(assembled.input.messages.length, 1);
    });

    it("技能索引是一张 Markdown 表格：name | description，没有自然语言前缀；描述缺省留空，竖线和换行在单元格里被转义", TIMEOUT, async () => {
        const { session, collector, engine } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;
        const bare = { name: "writing", displayName: "ignored", description: null, domain: "global" } as unknown as Skill;
        const named = { name: "plot", displayName: "ignored", description: "  大纲 ", domain: "project" } as unknown as Skill;
        const tricky = { name: "draft", displayName: "ignored", description: "甲 | 乙\n丙", domain: "project" } as unknown as Skill;

        const assembled = unwrap(await engine.assemble({ layout, context: handContext([], [bare, named, tricky]) }));

        const skillsMessage = assembled.input.messages.find((message) => message.id === "prompt:skills");
        assert.equal(skillsMessage?.role, "user");
        const text = skillsMessage?.content.map((block) => (block.type === "text" ? block.text : block.type)).join("");
        assert.equal(text, ["<system-load name=\"skills\">", "| skill | description |", "| --- | --- |", "| writing |  |", "| plot | 大纲 |", "| draft | 甲 \\| 乙 丙 |", "</system-load>"].join("\n"));
        assert.equal(assembled.renderContext.skills?.length, 3);
    });
});

describe("提示词上下文收集", () => {
    /** 布局的附加信息里用到 `$filetree`，收集才需要取文件树。 */
    function layoutWithFiletree(bundle: { layout: AgentPromptLayout }): AgentPromptLayout {
        return { ...bundle.layout, customAttach: "文件树：\n$filetree" };
    }

    it("build 按会话解析 agent，产出的渲染上下文里是水合后的可见消息", TIMEOUT, async () => {
        const { sessionId, session, collector } = await newScope();
        const core = freshCore(getNovelMasterTestContext().conn);
        unwrap(await core.get("messageManager").append(sessionId, userMessage("hello engine")));

        const bundle = unwrap(await collector.build(session));

        assert.equal(typeof bundle.definition.name, "string");
        assert.equal(bundle.layout, bundle.definition.prompts);
        assert.equal(bundle.renderContext.messages.length, 1);
        assert.equal(bundle.renderContext.messages[0].role, "user");
        // 预置的通用 agent 没有系统提示段落：逻辑输入里是那一条用户消息；
        // 读口带技能索引段（与实际发送同口径）：agent 开着 skill 工具时多一条合成的技能索引消息。
        assert.equal(bundle.input.system, undefined);
        assert.deepEqual(bundle.input.messages.filter((message) => message.id !== "prompt:skills").length, 1);
        assert.equal(bundle.input.messages.length, 1 + (bundle.renderContext.skills?.length ? 1 : 0));
        assert.ok(bundle.renderContext.workplaceDisplay !== undefined);
    });

    it("build 的读口：agent 的工具名单里有 skill 才带生效技能", TIMEOUT, async () => {
        const { session, collector } = await newScope();
        const bundle = unwrap(await collector.build(session));

        const hasSkillTool = freshCore(getNovelMasterTestContext().conn).get("agentTools").resolveNames(bundle.definition).has(SKILL_TOOL_NAME);
        assert.equal(Array.isArray(bundle.renderContext.skills), hasSkillTool);
    });

    it("collect 取到的上下文交给引擎拼接，产物与 build 走同一条链", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector, engine } = await newScope();
        const bundle = unwrap(await collector.build(session));

        // 技能由调用方决定带不带（build 按 agent 的工具名单取）；这里给同一份，比较的才是链路本身。
        const context = collectOk(await collector.collect({ sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout: bundle.definition.prompts, visible: [], skills: bundle.renderContext.skills }).result);
        const assembled = unwrap(await engine.assemble({ layout: bundle.definition.prompts, context }));

        assert.deepEqual(assembled.renderContext.messages, bundle.renderContext.messages);
        assert.equal(assembled.input.system, bundle.input.system);
        assert.deepEqual(assembled.input.messages, bundle.input.messages);
    });

    it("读口每次现取：时间是当次的时间，布局没用到 $filetree 就不带文件树", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;

        const plain = collectOk(await collector.collect({ sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [] }).result);
        const withTree = collectOk(await collector.collect({ sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout: layoutWithFiletree({ layout }), visible: [] }).result);

        assert.ok(plain.now instanceof Date);
        assert.equal(plain.filetree, undefined);
        assert.equal(typeof withTree.filetree, "string");
    });

    it("同一个回合（runId）两次收集复用同一份时间与文件树", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector } = await newScope();
        const layout = layoutWithFiletree(unwrap(await collector.build(session)));
        const params = { sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [], runId: `run-${testIsolationSuffix()}` };

        const first = collectOk(await collector.collect(params).result);
        const second = collectOk(await collector.collect(params).result);

        assert.equal(second.now, first.now);
        assert.equal(typeof first.filetree, "string");
        assert.equal(second.filetree, first.filetree);
    });

    it("releaseRun 之后同一个 runId 再来会重新取时间", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;
        const runId = `run-${testIsolationSuffix()}`;
        const params = { sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [], runId };

        const first = collectOk(await collector.collect(params).result);
        collector.releaseRun(runId);
        const second = collectOk(await collector.collect(params).result);

        assert.notEqual(second.now, first.now);
    });

    it("collect 交出在途请求：abort() 后结果落「已取消」，收集体在自己的本地作用域里停下", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;

        const request = collector.collect({ sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [] });
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        // 已经落定的结果不会被还在跑的收集体改写。
        assert.equal(await request.result, outcome);
    });

    it("收集已经完成后再 abort() 没有效果", TIMEOUT, async () => {
        const { projectId, sessionId, session, collector } = await newScope();
        const layout = unwrap(await collector.build(session)).definition.prompts;

        const request = collector.collect({ sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [] });
        const outcome = await request.result;
        request.abort();

        assert.equal(outcome.kind, "completed");
        assert.deepEqual(collectOk(outcome).messages, []);
        assert.equal(await request.result, outcome);
    });
});
