import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("rollback version restore（(path, version) 寻址形态）", () => {
    it("list({ path, version })：有行即命中，无行返回空", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        unwrap(await ctx.sessions.create(project.id));
        const revisions = new SqliteVfsRevisionRepository(new TdbcTemplate(ctx.conn));

        // 全局发号续号（bootstrap 启动段已占用前面的号）。
        const max = unwrap(await revisions.queryMaxVersion());
        unwrap(await revisions.insert({ version: max + 1, path: "/blob-only.md", status: "active", mtimeMs: 1, source: "user", contentHash: "hash-blob-body" }));

        assert.equal(unwrap(await revisions.queryByParams({ path: "/blob-only.md", version: max + 1 })).length, 1);
        assert.equal(unwrap(await revisions.queryByParams({ path: "/blob-only.md", version: max + 2 })).length, 0);
        const meta = unwrap(await revisions.queryByParams({ path: "/blob-only.md", version: max + 1 }))[0];
        assert.equal(meta?.status, "active");
    });

    it("RB-SC1：head 与 checkpoint 同 version 时回滚截断消息且正文不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const stablePath = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

        await svfs.write(stablePath, "keep-me");
        const user1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("u1")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "a1" }]).build()));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        const headVersion = unwrap(await svfs.read(stablePath)).version;

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("u2")).build()));
        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "a2" }]).build()));

        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(stablePath)).content, "keep-me");
        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);
        const messages = unwrap(await ctx.messages.queryByParams({ sessionId: session.id }));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});
