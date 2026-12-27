/**
 * 回滚的时间倒流行为测试：工作区退回快照那一刻，消息与输入框状态缓存一起处理。
 *
 * 覆盖：
 *  1. rollbackTo（正常截断点）：快照记下的截断点就是当时文件的当前版本；快照之后改过的文件退回、
 *     新建的文件消失；目标消息及它之后的全部删除；输入框状态缓存按域清空，别的域不动；
 *  2. rollbackTo（NULL 快照）：只删消息，工作区保持现状；
 *  3. rollbackTo（空串快照）：空串截断点读回不丢，回滚清空工作区；
 *  4. truncateFrom：只删消息、工作区不动，缓存同样清空；
 *  5. append 继承上一条的截断点；
 *  6. 工作区恢复失败（版本管理器返回错误）：报 SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED、带 cause，
 *     文案不带内层细节。
 *
 * @module test/message/rollback-time-travel.test
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppErrorOps } from "../../src/api/common/errors/app-error.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import { ErrorMessage } from "../../src/api/common/i18n/error-message.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { tCore } from "../helpers/core-i18n.js";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING } from "../../src/api/model/session-kkv/session-kkv-domains.js";
import { Result } from "../../src/api/common/errors/result.js";
import { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";

novelMasterTestFixture();

/** 建一个「一条已拍快照的消息 + 两条后续消息」的会话；快照时只有 a.md，之后改了它、新建了 b.md。 */
async function arrange(label: string) {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${label}-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id));
    const svfs = ctx.sessionVfs(project.id, session.id);
    const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
    const append = (text: string) => ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).build());

    const first = unwrap(await append("anchor"));
    await svfs.write(`${wp}/a.md`, "v1");
    unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, first.id));
    const headAtSnapshot = unwrap(await ctx.conn.query<{ head_version: string }>("SELECT head_version FROM vfs_entry WHERE path = ?", [`${wp}/a.md`]))[0]?.head_version;
    assert.ok(headAtSnapshot != null, "拍快照会给文件记版本");
    unwrap(await append("second"));
    unwrap(await append("third"));
    await svfs.write(`${wp}/a.md`, "v2");
    await svfs.write(`${wp}/b.md`, "new");
    return { ctx, session, svfs, wp, first, headAtSnapshot };
}

async function seedComposerCache(ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string) {
    const template = new TdbcTemplate(ctx.conn);
    for (const domain of [SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_USER_VFS_PENDING, "unrelated"]) {
        await template.execute("INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES (#{sessionId}, #{domain}, 'k', 'v')", { sessionId, domain });
    }
}

const cacheDomains = async (ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string) =>
    (await ctx.conn.query<{ domain: string }>("SELECT domain FROM session_kkv_entry WHERE session_id = ?", [sessionId])).map((row) => row.domain).sort();
const messageIds = async (ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string) =>
    (await ctx.conn.query<{ id: string }>("SELECT id FROM chat_message WHERE session_id = ? ORDER BY seq", [sessionId])).map((row) => row.id);

describe("rollback-time-travel", () => {
    it("rollbackTo：工作区退回快照、消息截断、输入框缓存清空", async () => {
        const { ctx, session, svfs, wp, first, headAtSnapshot } = await arrange("tt1");
        const second = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))[1];
        assert.ok(second != null);
        await seedComposerCache(ctx, session.id);

        unwrap(await ctx.sessionFs.rollbackTo(second.id));

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v1", "改过的文件退回快照时的内容");
        assert.equal((await svfs.read(`${wp}/b.md`)).ok, false, "快照之后新建的文件消失");
        const headAfter = unwrap(await ctx.conn.query<{ head_version: string }>("SELECT head_version FROM vfs_entry WHERE path = ?", [`${wp}/a.md`]))[0]?.head_version;
        assert.equal(headAfter, headAtSnapshot, "快照记的截断点就是拍快照时 a.md 的当前版本");
        const ids = await messageIds(ctx, session.id);
        assert.deepEqual(ids, [first.id], "目标及它之后全删，目标之前的那条留着");
        assert.deepEqual(await cacheDomains(ctx, session.id), ["unrelated"], "只清输入框相关两个域");
    });

    it("truncateFrom：只删消息、工作区不动、输入框缓存清空", async () => {
        const { ctx, session, svfs, wp, first } = await arrange("tt2");
        const second = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))[1];
        assert.ok(second != null);
        await seedComposerCache(ctx, session.id);

        unwrap(await ctx.sessionFs.truncateFrom(second.id));

        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v2", "工作区不动");
        assert.equal(unwrap(await svfs.read(`${wp}/b.md`)).content, "new", "工作区不动");
        assert.deepEqual(await messageIds(ctx, session.id), [first.id], "目标及它之后全删");
        assert.deepEqual(await cacheDomains(ctx, session.id), ["unrelated"], "只删对话也清输入框缓存");
    });

    it("NULL 快照只删消息，不动工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const first = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("first")).build()));
        assert.equal((unwrap(await ctx.messages.queryById(first.id))).snapshotVersion ?? null, null, "未拍快照的消息没有截断点");
        await svfs.write(`${wp}/a.md`, "draft");
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("second")).build()));
        await svfs.write(`${wp}/a.md`, "changed");
        await svfs.write(`${wp}/b.md`, "new");

        unwrap(await ctx.sessionFs.rollbackTo(first.id));

        assert.deepEqual(await messageIds(ctx, session.id), [], "目标及之后的消息全删");
        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "changed", "NULL 快照不动文件");
        assert.equal(unwrap(await svfs.read(`${wp}/b.md`)).content, "new");
    });

    it("空串快照：读回仍是空串，回滚清空工作区", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;

        const first = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("empty")).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, first.id));
        const readBack = unwrap(await ctx.messages.queryById(first.id));
        assert.ok(readBack != null);
        assert.equal(readBack.snapshotVersion, "", "空串截断点读出来不被丢，也不是 null");

        await svfs.write(`${wp}/a.md`, "later");
        await svfs.write(`${wp}/sub/b.md`, "nested");

        unwrap(await ctx.sessionFs.rollbackTo(first.id));

        assert.deepEqual(await messageIds(ctx, session.id), []);
        assert.equal((await svfs.read(`${wp}/a.md`)).ok, false, "空串快照回滚清空工作区");
        assert.equal((await svfs.read(`${wp}/sub/b.md`)).ok, false);
    });

    it("append 新消息继承上一条的截断点", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await svfs.write(`${wp}/a.md`, "v1");
        const first = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("first")).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, first.id));
        const snapshot = unwrap(await ctx.messages.queryById(first.id)).snapshotVersion;
        assert.ok(snapshot != null && snapshot.length > 0);

        const second = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("second")).build()));
        const secondRead = unwrap(await ctx.messages.queryById(second.id));
        assert.equal(secondRead.snapshotVersion, snapshot, "新消息沿用上一条的截断点");
    });

    it("工作区恢复失败：报专用错误码、带 cause，文案不带内层细节", async () => {
        const { ctx, first } = await arrange("tt3");
        const real = freshCore(ctx.conn);
        const inner = new Error("revision 内容读不出来");
        // 只把版本管理器换成「恢复必失败」的替身，其余行照旧。
        const pickup = { get: (name: string) => (name === "vfsVersionManager" ? { rewindTo: async () => Result.err(inner) } : real.get(name as never)) };
        const rollback = new MessageCheckpointManager();
        rollback.bindContainer(pickup as never);

        const failed = await rollback.rollbackTo(first.id);

        assert.equal(failed.ok, false);
        if (failed.ok) {
            return;
        }
        const error = failed.error;
        assert.ok(AppErrorOps.is(error, "SESSION_FS_ROLLBACK_VFS_RESTORE_FAILED"));
        assert.equal(error.cause, inner, "内层错误挂在 cause 上");
        assert.equal(tCore(ErrorMessage.userOf(error) ?? error.message), "工作区无法恢复");
    });
});
