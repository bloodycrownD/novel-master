import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError, AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { Result } from "../../src/api/common/errors/result.js";
import { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import { freshCore } from "../helpers/fresh-core.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 一条已拍快照的消息加一条后续消息；快照之后改过 poem.md。 */
async function arrange() {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
    const append = async (text: string) => unwrap(await ctx.messages.append(session.id, unwrap(NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).build())));
    const first = await append("poem");
    await svfs.write(`${wp}/poem.md`, "roses");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, first.id));
    await svfs.write(`${wp}/poem.md`, "violets");
    await append("more");
    return { ctx, session, svfs, wp, first };
}

describe("rollback degraded fallback", () => {
    it("DF1/DF2: 工作区恢复失败可降级；随后 truncateFrom 只删对话，文件保持现状", async () => {
        const { ctx, session, svfs, wp, first } = await arrange();
        // 只把版本管理器换成「恢复必失败」的替身，其余行照旧。
        const real = freshCore(ctx.conn);
        const pickup = { get: (name: string) => (name === "vfsVersionManager" ? { rewindTo: async () => Result.err(new Error("revision 内容读不出来")) } : real.get(name as never)) };
        const failing = new MessageCheckpointManager();
        failing.bindContainer(pickup as never);

        const rejected = await failing.rollbackTo(first.id);

        assert.equal(rejected.ok, false);
        if (rejected.ok) {
            return;
        }
        assert.ok(AppErrorOps.is(rejected.error, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"));
        assert.equal(ctx.sessionFs.isVfsDegradable(rejected.error), true);
        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        assert.equal(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).length, 2, "失败的回滚不删消息");

        unwrap(await ctx.sessionFs.truncateFrom(first.id));

        assert.equal(unwrap(await svfs.read(`${wp}/poem.md`)).content, "violets");
        assert.equal(unwrap(await ctx.messages.queryByParams({ sessionId: session.id })).length, 0, "兜底删掉目标消息及之后的全部消息");
    });

    it("DF6: isVfsDegradable 沿 cause 链查，环与其它错误都不可降级", () => {
        const restoreFailed = new AppError("SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED", { detail: "工作区无法恢复：测试" });
        const { isVfsDegradable } = getNovelMasterTestContext().sessionFs;
        assert.equal(isVfsDegradable(restoreFailed), true);
        assert.equal(isVfsDegradable(new Error("wrapped", { cause: restoreFailed })), true);
        assert.equal(isVfsDegradable(new AppError("SESSION_FS_ROLLBACK_MESSAGE_NOT_FOUND", { messageId: "m1" })), false);
        assert.equal(isVfsDegradable(new Error("generic")), false);
        assert.equal(isVfsDegradable(null), false);
        assert.equal(isVfsDegradable(undefined), false);
        const loop: { cause?: unknown } = new Error("loop");
        loop.cause = loop;
        assert.equal(isVfsDegradable(loop), false);
    });
});
