/**
 * truncate-tail-in-transaction 单测。
 *
 * 截断只删消息与检查点锚点（紧凑记录形态，变更点 24：sweepRevisions /
 * deferGlobalOrphanGc 参数随旧账本退役）——孤儿版本回收统一交 version-cleanup
 * 维护任务（T-GC1 / T-MT2 承载），本文件不再锁事务内全局清扫。
 */

import {  outcomeValue  } from "../helpers/outcome-value.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/chat";
import {  SqliteMessageCheckpointRepository  } from "../../src/internal/domain/repo/message-checkpoint/impl/sqlite-message-checkpoint.repository.js";
import {  SESSION_KKV_DOMAIN_FILE_CACHE, SESSION_KKV_DOMAIN_RULE_SNAPSHOT, SESSION_KKV_DOMAIN_USER_VFS_PENDING, USER_VFS_PENDING_QUEUE_KEY, RULE_SNAPSHOT_CANON_KEY  } from "@/api/model/session-kkv/session-kkv-domains.js";
import {  TruncateTail  } from "../../src/internal/domain/manager/message-checkpoint/truncate-tail-in-transaction.manager.js";
import {  SqliteMessageRepository  } from "../../src/internal/domain/repo/chat/impl/sqlite-message.repository.js";
import {  SqliteSessionKkvRepository  } from "../../src/internal/domain/repo/session-kkv/impl/sqlite-session-kkv.repository.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

describe("TruncateTail.truncate", () => {
    it("截断 seq > afterSeq 的消息并清理 checkpoint 锚点", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const notePath = `/projects/${project.id}/sessions/${session.id}/workplace/a.md`;

        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        const m2 = unwrap(await ctx.messages.append(session.id, "assistant", {
            blocks: [{ type: "text", text: "2" }],
        }));
        await svfs.write(notePath, "v1", { versionCheck: false });
        unwrap(await ctx.messageCheckpoint.capture(session.id, project.id, m2.id));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("3")));

        await ctx.conn.transaction(async (tx) => {
            await new TruncateTail().truncate({ messageRepo: new SqliteMessageRepository(tx), checkpointRepo: new SqliteMessageCheckpointRepository(tx), sessionKkv: new SqliteSessionKkvRepository(tx) }, {
                sessionId: session.id,
                afterSeq: m1.seq,
            });
        });

        const left = outcomeValue(await ctx.messages.listBySession(session.id));
        assert.equal(left.length, 1);
        assert.equal(left[0]!.id, m1.id);

        const checkpoints = new SqliteMessageCheckpointRepository(ctx.conn);
        assert.equal(
            await checkpoints.hasCheckpoint(session.id, m2.id),
            false,
            "被截断消息的检查点锚点应同步清掉（紧凑记录形态下锚点即全部状态）",
        );
        assert.equal(unwrap(await svfs.read(notePath)).content, "v1");
    });

    it("tail 非空时清空 file_cache / pending；保留 rule_snapshot", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionKkv = getInternalRow("sessionKkv");
        await sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_USER_VFS_PENDING,
            USER_VFS_PENDING_QUEUE_KEY,
            "[]",
        );
        await sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/a.md",
            '{"body":"x","mtimeMs":1}',
        );
        await sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
            RULE_SNAPSHOT_CANON_KEY,
            "[]",
        );
        await sessionKkv.set(
            session.id,
            "other_domain",
            "keep",
            "value",
        );

        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("1")));
        unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("2")));

        await ctx.conn.transaction(async (tx) => {
            await new TruncateTail().truncate({ messageRepo: new SqliteMessageRepository(tx), checkpointRepo: new SqliteMessageCheckpointRepository(tx), sessionKkv: new SqliteSessionKkvRepository(tx) }, {
                sessionId: session.id,
                afterSeq: m1.seq,
            });
        });

        assert.equal(
            unwrap(await sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_USER_VFS_PENDING,
                USER_VFS_PENDING_QUEUE_KEY,
            )),
            null,
        );
        assert.equal(
            unwrap(await sessionKkv.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            null,
        );
        assert.equal(
            unwrap(await sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_RULE_SNAPSHOT,
                RULE_SNAPSHOT_CANON_KEY,
            )),
            "[]",
        );
        assert.equal(unwrap(await sessionKkv.get(session.id, "other_domain", "keep")), "value");
    });

    it("afterSeq 之后无消息时不改状态条 kkv", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const sessionKkv = getInternalRow("sessionKkv");
        const pendingJson = "[]";
        await sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_USER_VFS_PENDING,
            USER_VFS_PENDING_QUEUE_KEY,
            pendingJson,
        );
        await sessionKkv.set(
            session.id,
            SESSION_KKV_DOMAIN_FILE_CACHE,
            "full:/a.md",
            '{"body":"x","mtimeMs":1}',
        );

        const m1 = unwrap(await ctx.messages.append(session.id, "user", TextBlocks.of("only")));

        await ctx.conn.transaction(async (tx) => {
            await new TruncateTail().truncate({ messageRepo: new SqliteMessageRepository(tx), checkpointRepo: new SqliteMessageCheckpointRepository(tx), sessionKkv: new SqliteSessionKkvRepository(tx) }, {
                sessionId: session.id,
                afterSeq: m1.seq,
            });
        });

        assert.equal(
            unwrap(await sessionKkv.get(
                session.id,
                SESSION_KKV_DOMAIN_USER_VFS_PENDING,
                USER_VFS_PENDING_QUEUE_KEY,
            )),
            pendingJson,
        );
        assert.equal(
            unwrap(await sessionKkv.get(session.id, SESSION_KKV_DOMAIN_FILE_CACHE, "full:/a.md")),
            '{"body":"x","mtimeMs":1}',
        );
    });
});
