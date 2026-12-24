import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import { Completed, Failed } from "@novel-master/core/common";
import {  SqliteVfsRevisionRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-revision.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { Transactional } from "../../src/internal/infra/tdbc/transactional.js";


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

    it("RestorePath.restoreToRevision：head version 不等且正文不同时仍执行 restore", async () => {
        // 短路（同版本 / 同内容哈希跳过）、prefetch、按类注入仓储的测试钩子都已随「回滚强制回退」退役。
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const notePath = `/projects/${project.id}/sessions/${session.id}/workplace/delta.md`;

        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", { blocks: [{ type: "text", text: "a1" }] }));
        // 写文件不记版本：capture 给当时的工作区文件各记一版，这才是可恢复的锚点版本。
        await svfs.write(notePath, "anchor");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        const anchorVersion = unwrap(await svfs.read(notePath)).version;
        await svfs.write(notePath, "tail");

        // restore 链在事务回调内跑，经事务内实例取件——与生产 reconcileVfsPaths 装配同构。
        const outcome = await Transactional.execute(async (tx) => {
            const r = await tx.get("restorePathOps").restoreToRevision({ logicalPath: notePath, version: anchorVersion });
            return r.ok ? new Completed(r.value) : new Failed(r.error);
        });

        assert.equal(outcome.kind, "completed");
        if (outcome.kind !== "completed") return;
        assert.equal(outcome.value, "restored");
        assert.equal(unwrap(await svfs.read(notePath)).content, "anchor");
    });

    it("RB-SC1：head 与 checkpoint 同 version 时回滚截断消息且正文不变", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const stablePath = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

        await svfs.write(stablePath, "keep-me");
        const user1 = unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("u1")));
        const assistant1 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "a1" }],
        }));
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));
        const headVersion = unwrap(await svfs.read(stablePath)).version;

        unwrap(await ctx.messages.append(session.id, "user", new TextBlocks("u2")));
        unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "a2" }],
        }));

        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);

        await ctx.sessionFs.rollbackFilesToMessage(session.id, project.id, assistant1.id);

        assert.equal(unwrap(await svfs.read(stablePath)).content, "keep-me");
        assert.equal(unwrap(await svfs.read(stablePath)).version, headVersion);
        const messages = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(messages.length, 2);
        assert.equal(messages[0]!.id, user1.id);
        assert.equal(messages[1]!.id, assistant1.id);
    });
});
