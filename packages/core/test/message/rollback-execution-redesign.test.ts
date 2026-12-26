/**
 * message-rollback-execution-redesign must-fix 测例：
 * T-RB-STABLE-CP。
 * （T-RB-SQL-ONCE 随紧凑记录形态退役——它 mock 的 listDistinctCheckpointPointersForSession /
 * deleteExceptReachable / deleteUnreferencedUnderScope 三个 API 已删除，「回滚热路径
 * 不做全局扫描」的守护由 rollback-unified 的 T-LS3 SQL 计数断言承接。T-RB-PARTIAL-WRITE
 * 随回滚强制回退退役——reset 不再按同版本 / 同内容哈希短路，每个目标路径都实质拨回。）
 */
import {  outcomeValue  } from "../helpers/outcome-value.js";
import { loadRecordTree, hasCheckpoint } from "../helpers/checkpoint-db.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repository/message/impl/sqlite-message-checkpoint.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("rollback execution redesign", () => {
    it("T-RB-STABLE-CP: 截断后仍可回滚到更早保留 checkpoint，正文正确", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const checkpoints = new SqliteMessageCheckpointRepository(new TdbcTemplate(ctx.conn));
        const stablePath = `/projects/${project.id}/sessions/${session.id}/workplace/stable.md`;

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("1")).build()));
        const assistant1 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "cp1" }]).build()));
        await svfs.write(stablePath, "chapter-1");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant1.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("2")).build()));
        const assistant2 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "cp2" }]).build()));
        await svfs.write(stablePath, "chapter-2");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant2.id));

        unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText("3")).build()));
        const assistant3 = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "cp3" }]).build()));
        await svfs.write(stablePath, "chapter-3");
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, assistant3.id));

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant2.id,
        );
        assert.equal(unwrap(await svfs.read(stablePath)).content, "chapter-2");
        assert.equal((unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length, 4);
        assert.ok(await hasCheckpoint(checkpoints, session.id, assistant1.id));
        assert.ok(await hasCheckpoint(checkpoints, session.id, assistant2.id));
        assert.equal(await hasCheckpoint(checkpoints, session.id, assistant3.id), false);

        await ctx.sessionFs.rollbackFilesToMessage(
            session.id,
            project.id,
            assistant1.id,
        );
        assert.equal(unwrap(await svfs.read(stablePath)).content, "chapter-1");
        assert.equal((unwrap(await ctx.messages.queryByParams({ sessionId: session.id }))).length, 2);
        assert.ok(await hasCheckpoint(checkpoints, session.id, assistant1.id));
        assert.equal(await hasCheckpoint(checkpoints, session.id, assistant2.id), false);
    });
});

