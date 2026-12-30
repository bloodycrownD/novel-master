import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { userMessage } from "../helpers/user-message.js";
import { VfsRoots } from "../../src/api/model/vfs/vfs-roots.js";
import { Cancelled } from "../../src/api/common/errors/outcome.js";
import type { SessionPromptInputManager } from "../../src/internal/domain/manager/chat/session-prompt-input.manager.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };
const never = () => null;

/** 建一个项目 + 会话，返回作用域与提示词输入引擎。 */
async function newScope(): Promise<{ projectId: string; sessionId: string; engine: SessionPromptInputManager }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { projectId: project.id, sessionId: session.id, engine: freshCore(ctx.conn).get("sessionPromptInputManager") };
}

describe("提示词输入引擎", () => {
    it("build 按会话解析 agent，产出的渲染上下文里是水合后的可见消息", TIMEOUT, async () => {
        const { projectId, sessionId, engine } = await newScope();
        const core = freshCore(getNovelMasterTestContext().conn);
        unwrap(await core.get("messageManager").append(sessionId, userMessage("hello engine")));

        const bundle = unwrap(await engine.build({ projectId, sessionId }));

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
        const { projectId, sessionId, engine } = await newScope();
        const bundle = unwrap(await engine.build({ projectId, sessionId }));

        const direct = unwrap(await engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: bundle.definition.prompts,
            visible: [],
            checkpoint: never,
        }));

        assert.ok(direct != null);
        assert.deepEqual(direct.renderContext.messages, bundle.renderContext.messages);
        assert.equal(direct.input.system, bundle.input.system);
    });

    it("assemble 的检查点命中时返回 null，且 workplace 段已经问过它", TIMEOUT, async () => {
        const { projectId, sessionId, engine } = await newScope();
        let asked = 0;

        const direct = await engine.assemble({
            sessionId,
            projectId,
            workplaceRootPath: VfsRoots.sessionWorkplace(projectId, sessionId),
            layout: unwrap(await engine.build({ projectId, sessionId })).definition.prompts,
            visible: [],
            checkpoint: () => {
                asked += 1;
                return new Cancelled("user-stop");
            },
        });

        assert.equal(direct, null);
        assert.ok(asked >= 1);
    });
});
