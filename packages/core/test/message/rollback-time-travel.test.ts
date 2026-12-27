/**
 * 回滚的时间倒流行为测试：工作区退回快照那一刻，消息与输入框状态缓存一起处理。
 *
 * 覆盖：
 *  1. rollbackTo（正常截断点）：快照记下的截断点就是当时文件的当前版本；快照之后改过的文件退回、
 *     新建的文件消失；目标消息及它之后的全部删除；file_cache 域清空，别的域不动；
 *     composer 草稿按撤销发送规则重置（undo_send 恢复批注，其余清空）；
 *  2. rollbackTo（NULL 快照）：只删消息，工作区与 file_cache 保持现状；
 *  3. rollbackTo（空串快照）：空串截断点读回不丢，回滚清空工作区；
 *  4. truncateFrom：只删消息、工作区与 file_cache 都不动，草稿仍按撤销发送规则重置；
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
import { Result } from "../../src/api/common/errors/result.js";
import { MessageCheckpointManager } from "../../src/internal/domain/manager/message/message-checkpoint.manager.js";
import { AttachmentXmlCodec } from "../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import { getInternalRow } from "../helpers/fresh-core.js";
import { ComposerDraftManager } from "../../src/internal/domain/manager/chat/composer-draft.manager.js";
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

async function seedComposerCache(ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string, key = "k") {
    const template = new TdbcTemplate(ctx.conn);
    for (const domain of ["file_cache", "unrelated"]) {
        await template.execute("INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES (#{sessionId}, #{domain}, #{key}, 'v')", { sessionId, domain, key });
    }
}

const cacheDomains = async (ctx: ReturnType<typeof getNovelMasterTestContext>, sessionId: string) =>
    (await ctx.conn.query<{ domain: string }>("SELECT DISTINCT domain FROM session_kkv_entry WHERE session_id = ?", [sessionId])).map((row) => row.domain).sort();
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
        assert.deepEqual(await cacheDomains(ctx, session.id), ["unrelated"], "只清 file_cache 域");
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
        assert.deepEqual(await cacheDomains(ctx, session.id), ["file_cache", "unrelated"], "只删对话不清 file_cache，草稿重置单独走");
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

    it("rollbackTo 重置草稿：撤销锚点带批注附件 → 批注解析回草稿、正文保留", async () => {
        const { ctx, session, svfs, wp } = await arrange("tt4");
        const composerDraft = (): ComposerDraftManager => getInternalRow("composerDraftManager");
        unwrap(await composerDraft().save(session.id, { text: "写了一半的新正文", attachments: [] }));
        const annotate = { id: "sent-1", path: "/projects/x.md", originalText: "被撤销的原文", userAnnotation: "被撤销的批注" };
        // 撤销锚点本体：一条带批注附件的 user 消息（undo_send eligible）
        const annotated = NovelMasterChatMessage.builder().role("user")
            .content(TextBlocks.fromText("被撤销的发送"))
            .attachments([AttachmentXmlCodec.encodeAnnotateAttachment(annotate)])
            .build();
        const anchor = unwrap(await ctx.messages.append(session.id, annotated));

        unwrap(await ctx.sessionFs.rollbackTo(anchor.id));

        const draft = unwrap(await composerDraft().get(session.id));
        assert.equal(draft.text, "写了一半的新正文", "undo_send 场景正文保留");
        assert.equal(draft.annotates.length, 1, "锚点消息的批注解析回草稿");
        assert.equal(draft.annotates[0]?.path, annotate.path);
        assert.notEqual(draft.annotates[0]?.id, annotate.id, "恢复的批注 id 是新分配的");
        assert.equal(unwrap(await svfs.read(`${wp}/a.md`)).content, "v1", "锚点拍过快照 → 工作区退回快照（a.md 回到 v1）");
        assert.equal((await svfs.read(`${wp}/b.md`)).ok, false, "快照之后新建的文件消失");
    });

    it("rollbackTo 重置草稿：锚点是 assistant → 清空整份草稿；truncateFrom 不清 file_cache", async () => {
        const { ctx, session } = await arrange("tt5");
        const composerDraft = (): ComposerDraftManager => getInternalRow("composerDraftManager");
        unwrap(await composerDraft().save(session.id, { text: "要被清掉的正文", attachments: [] }));
        await seedComposerCache(ctx, session.id);
        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("回复")).build()));

        unwrap(await ctx.sessionFs.rollbackTo(assistant.id));

        assert.deepEqual(unwrap(await composerDraft().get(session.id)), { text: "", attachments: [], annotates: [] }, "非 undo_send 锚点清空整份草稿");
        assert.deepEqual(await cacheDomains(ctx, session.id), ["unrelated"], "rollbackTo 清 file_cache");
        const remaining = await messageIds(ctx, session.id);
        assert.equal(remaining.length, 3, "锚点（assistant，最后一个）及之后全删，之前的 user 消息留着");

        unwrap(await composerDraft().save(session.id, { text: "又写了", attachments: [] }));
        await seedComposerCache(ctx, session.id, "k2");
        const next = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("再来")).build()));
        unwrap(await ctx.sessionFs.truncateFrom(next.id));
        assert.equal(unwrap(await composerDraft().get(session.id)).text, "又写了", "纯文本 undo_send 锚点不动草稿");
        assert.deepEqual(await cacheDomains(ctx, session.id), ["composer", "file_cache", "unrelated"], "truncateFrom 不清 file_cache（composer 是刚存的草稿域）");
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
