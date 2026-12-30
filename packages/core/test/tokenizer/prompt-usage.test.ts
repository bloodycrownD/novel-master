import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import type { PromptUsageManager } from "../../src/internal/domain/manager/tokenizer/prompt-usage.manager.js";

novelMasterTestFixture();

const TIMEOUT = { timeout: 10_000 };

/** 建一个没配模型的会话，返回作用域与 token 读口。 */
async function newScope(): Promise<{ projectId: string; sessionId: string; manager: PromptUsageManager }> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    return { projectId: project.id, sessionId: session.id, manager: freshCore(ctx.conn).get("promptUsageManager") };
}

describe("会话 token 读口（在途请求）", () => {
    it("不按停时落到完成分支：带着 token 数与上下文窗口的读数", TIMEOUT, async () => {
        const { projectId, sessionId, manager } = await newScope();

        const outcome = await manager.estimateSession({ projectId, sessionId }).result;

        assert.ok(outcome.kind === "completed");
        assert.ok(outcome.value.ok);
        assert.equal(typeof outcome.value.value.tokenCount, "number");
        assert.ok(outcome.value.value.contextWindow > 0);
    });

    it("发起后立刻按停：落 Replaced，不等计算", TIMEOUT, async () => {
        const { projectId, sessionId, manager } = await newScope();

        const request = manager.estimateSession({ projectId, sessionId });
        request.abort();

        assert.equal((await request.result).kind, "replaced");
    });

    it("落定之后再按停没有任何效果", TIMEOUT, async () => {
        const { projectId, sessionId, manager } = await newScope();
        const request = manager.estimateSession({ projectId, sessionId });

        const settled = await request.result;
        request.abort();

        assert.equal(await request.result, settled);
        assert.ok(settled.kind === "completed");
    });
});
