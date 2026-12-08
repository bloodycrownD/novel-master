/**
 * message-rollback-execution-redesign must-fix 测例：
 * T-RB-PARTIAL-WRITE / T-RB-STABLE-CP。
 * （T-RB-SQL-ONCE 随紧凑记录形态退役——它 mock 的 listDistinctCheckpointPointersForSession /
 * deleteExceptReachable / deleteUnreferencedUnderScope 三个 API 已删除，「回滚热路径
 * 不做全局扫描」的守护由 rollback-unified 的 T-LS3 SQL 计数断言承接。）
 */
import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  SqliteMessageCheckpointRepository  } from "@/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  RevisionAwareVfsService  } from "@/internal/domain/manager/vfs/revision-aware.manager.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("rollback execution redesign", () => {
    it("T-RB-PARTIAL-WRITE: 多文件仅 diff 路径实质 reset", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const wp = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const fileCount = 6;
        const diffCount = 2;

        const anchorAssistant = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "anchor" }],
        }));
        for (let i = 0; i < fileCount; i++) {
            await svfs.write(`${wp}/partial-${i}.md`, `anchor-${i}`, {
                versionCheck: false,
            });
        }
        unwrap(await ctx.messageCheckpoint.capture(
            session.id,
            project.id,
            anchorAssistant.id,
        ));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("tail")));
        const tailAssistant = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "tail" }],
        }));
        for (let i = 0; i < diffCount; i++) {
            await svfs.write(`${wp}/partial-${i}.md`, `tail-${i}`, {
                versionCheck: false,
            });
        }
        unwrap(await ctx.messageCheckpoint.capture(
            session.id,
            project.id,
            tailAssistant.id,
        ));

        const resetSpy = mock.method(RevisionAwareVfsService.prototype, "resetHeadToVersion");
        try {
            await ctx.sessionFs.rollbackFilesToMessage(
                session.id,
                project.id,
                anchorAssistant.id,
            );
        } finally {
            resetSpy.mock.restore();
        }

        // 仅 diff 路径实质拨回，未变的文件走同 content_hash 短路不产生 write。
        assert.equal(resetSpy.mock.callCount(), diffCount);
        for (let i = 0; i < diffCount; i++) {
            assert.equal(unwrap(await svfs.read(`${wp}/partial-${i}.md`)).content, `anchor-${i}`);
        }
        for (let i = diffCount; i < fileCount; i++) {
            assert.equal(unwrap(await svfs.read(`${wp}/partial-${i}.md`)).content, `anchor-${i}`);
        }
    });

    it("T-RB-STABLE-CP: 截断后仍可回滚到更早保留 checkpoint，正文正确", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const checkpoints = new SqliteMessageCheckpointRepository(ctx.conn);
        const stablePath = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

        const user1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "cp1" }],
        }));
        await svfs.write(stablePath, "chapter-1", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("2")));
        const assistant2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "cp2" }],
        }));
        await svfs.write(stablePath, "chapter-2", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("3")));
        const assistant3 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "cp3" }],
        }));
        await svfs.write(stablePath, "chapter-3", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant3.id));

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant2.id,
        );
        assert.equal(unwrap(await svfs.read(stablePath)).content, "chapter-2");
        assert.equal((outcomeValue(await ctx.messages.listBySession(session.id))).length, 4);
        assert.ok(await checkpoints.hasCheckpoint(session.id, assistant1.id));
        assert.ok(await checkpoints.hasCheckpoint(session.id, assistant2.id));
        assert.equal(await checkpoints.hasCheckpoint(session.id, assistant3.id), false);

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );
        assert.equal(unwrap(await svfs.read(stablePath)).content, "chapter-1");
        assert.equal((outcomeValue(await ctx.messages.listBySession(session.id))).length, 2);
        assert.ok(await checkpoints.hasCheckpoint(session.id, assistant1.id));
        assert.equal(await checkpoints.hasCheckpoint(session.id, assistant2.id), false);
    });
});

