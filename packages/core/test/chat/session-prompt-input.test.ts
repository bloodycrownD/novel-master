import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import type { SessionPromptInputManager } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { Session } from "../../src/api/model/session/session.js";
import type { AgentPromptLayout } from "../../src/api/model/prompt/agent-prompt-layout.js";
import type { SessionPromptInput } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";
import type { Outcome } from "../../src/api/common/errors/outcome.js";
import type { Result } from "../../src/api/common/errors/result.js";
import type { AppError } from "../../src/api/common/errors/app-error.js";

novelMasterTestFixture();

/** 等在途请求落完成分支，再解出里面的 Result。 */
function assembleOk(outcome: Outcome<Result<SessionPromptInput, AppError>>): SessionPromptInput {
    assert.equal(outcome.kind, "completed");
    return unwrap(unwrap(outcome));
}

const TIMEOUT = { timeout: 10_000 };

/** 建一个项目 + 会话，返回作用域与提示词输入引擎。 */
async function newScope(): Promise<{ projectId: string; sessionId: string; session: Session; engine: SessionPromptInputManager }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { projectId: project.id, sessionId: session.id, session, engine: freshCore(ctx.conn).get("sessionPromptInputManager") };
}

describe("提示词输入引擎", () => {
    it("build 按会话解析 agent，产出的渲染上下文里是水合后的可见消息", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();
        const core = freshCore(getNovelMasterTestContext().conn);
        unwrap(await core.get("messageManager").append(sessionId, userMessage("hello engine")));

        const bundle = unwrap(await engine.build(session));

        assert.ok(bundle != null);
        assert.equal(typeof bundle.definition.name, "string");
        assert.equal(bundle.layout, bundle.definition.prompts);
        assert.equal(bundle.renderContext.messages.length, 1);
        assert.equal(bundle.renderContext.messages[0].role, "user");
        // 预置的通用 agent 没有系统提示段落：逻辑输入里就是那一条用户消息。
        assert.equal(bundle.input.system, undefined);
        assert.equal(bundle.input.messages.length, 1);
        assert.ok(bundle.renderContext.workplaceDisplay !== undefined);
    });

    it("assemble 直接吃调用方带来的消息，产物与 build 走同一条链", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();
        const bundle = unwrap(await engine.build(session));

        const direct = assembleOk(await engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: bundle.definition.prompts,
            visible: [],
        }).result);

        assert.ok(direct != null);
        assert.deepEqual(direct.renderContext.messages, bundle.renderContext.messages);
        assert.equal(direct.input.system, bundle.input.system);
    });

    it("assemble 交出在途请求：abort() 后结果落「已取消」，组装体在自己的本地作用域里停下", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();

        const request = engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: unwrap(await engine.build(session)).definition.prompts,
            visible: [],
        });
        request.abort();

        const outcome = await request.result;
        assert.equal(outcome.kind, "cancelled");
        // 已经落定的结果不会被还在跑的组装体改写。
        assert.equal(await request.result, outcome);
    });

    it("组装已经完成后再 abort() 没有效果", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();

        const request = engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: unwrap(await engine.build(session)).definition.prompts,
            visible: [],
        });
        const outcome = await request.result;
        request.abort();

        assert.equal(outcome.kind, "completed");
        assert.equal(unwrap(unwrap(outcome)).input.messages.length, 0);
        assert.equal(await request.result, outcome);
    });
});

describe("提示词输入引擎的回合快照", () => {
    /** 布局的附加信息里用到 `$filetree`，引擎才需要为本回合渲染文件树。 */
    function layoutWithFiletree(bundle: { layout: AgentPromptLayout }): AgentPromptLayout {
        return { ...bundle.layout, customAttach: "文件树：\n$filetree" };
    }

    it("不传 runId 的读口走实时：渲染上下文里不带预取的时间和文件树", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();
        const bundle = unwrap(await engine.build(session));

        const direct = assembleOk(await engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: layoutWithFiletree(bundle),
            visible: [],
        }).result);

        assert.ok(direct != null);
        assert.equal(direct.renderContext.now, undefined);
        assert.equal(direct.renderContext.filetree, undefined);
    });

    it("同一个回合（runId）两次组装复用同一份时间与文件树", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();
        const bundle = unwrap(await engine.build(session));
        const layout = layoutWithFiletree(bundle);
        const params = { sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout, visible: [], runId: `run-${testIsolationSuffix()}` };

        const first = assembleOk(await engine.assemble(params).result);
        const second = assembleOk(await engine.assemble(params).result);

        assert.ok(first != null && second != null);
        assert.equal(second.renderContext.now, first.renderContext.now);
        assert.equal(typeof first.renderContext.filetree, "string");
        assert.equal(second.renderContext.filetree, first.renderContext.filetree);
    });

    it("releaseRun 之后同一个 runId 再来会重新取时间", TIMEOUT, async () => {
        const { projectId, sessionId, session, engine } = await newScope();
        const bundle = unwrap(await engine.build(session));
        const runId = `run-${testIsolationSuffix()}`;
        const params = { sessionId, projectId, workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId), layout: bundle.layout, visible: [], runId };

        const first = assembleOk(await engine.assemble(params).result);
        engine.releaseRun(runId);
        const second = assembleOk(await engine.assemble(params).result);

        assert.ok(first != null && second != null);
        assert.ok(first.renderContext.now instanceof Date);
        assert.notEqual(second.renderContext.now, first.renderContext.now);
    });
});
