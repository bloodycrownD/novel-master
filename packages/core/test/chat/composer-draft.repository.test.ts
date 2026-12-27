/**
 * T-CD2：ComposerDraftRepository（session kkv `composer` 域 `draft` 键）读写清与降级。
 *
 * 草稿搬到 session kkv 后的持久化契约：整份草稿一次覆盖写、坏 JSON 降级空草稿
 * 不丢正文、序列化为空等价删键、物理落点与迁移后的 chat_session 列无关。
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  ComposerDraftSchema  } from "../../src/api/model/chat/composer-draft.schema.js";
import {  ComposerDraftRepository  } from "../../src/internal/domain/repository/chat/impl/composer-draft.repository.js";
import type { MessageAttachment } from "../../src/api/model/message/message-attachment.schema.js";

let conn: TdbcConnection;

before(async () => {
    BetterSqlite3Register.register();
    conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    freshCore(conn);
});

after(async () => {
    await conn.close();
});

const repo = (): ComposerDraftRepository => getInternalRow("composerDraftRepository");

/** 读 session_kkv_entry 里 composer 域的原始行（物理落点断言用）。 */
const rawRows = async (sessionId: string) =>
    await conn.query<{ key: string; value: string }>(
        "SELECT key, value FROM session_kkv_entry WHERE session_id = ? AND domain = 'composer'",
        [sessionId],
    );

const attach = (path: string): MessageAttachment => ({ name: path, source: "attach", type: "text", content: null, path });

describe("ComposerDraftRepository (T-CD2)", () => {
    it("缺行 query 返回 null；save → query 往返含 annotates", async () => {
        const sessionId = "cd2-roundtrip";
        assert.equal(unwrap(await repo().query(sessionId)), null, "没存过草稿的会话读到 null");

        const draft = {
            text: "写了一半的正文",
            attachments: [attach("/ch1.md")],
            tokenRanges: [{ start: 0, end: 3 }],
            annotates: [{ id: "a1", path: "/ch1.md", originalText: "原句", userAnnotation: "改成这样" }],
        };
        unwrap(await repo().save(sessionId, draft));

        const loaded = unwrap(await repo().query(sessionId));
        assert.deepEqual(loaded, draft, "整份草稿（正文/附件/区间/批注）一次读回");
        assert.deepEqual(
            ComposerDraftSchema.parseJson((await rawRows(sessionId))[0]?.value ?? null),
            draft,
            "物理落点是 session_kkv_entry(composer, draft) 的 JSON",
        );
    });

    it("仓储是整份覆盖写：入参不带 annotates 字段即清空批注，保留批注是服务层的事", async () => {
        const sessionId = "cd2-overwrite";
        unwrap(await repo().save(sessionId, { text: "v1", attachments: [], annotates: [{ id: "a1", path: "/x.md", originalText: "a", userAnnotation: "b" }] }));
        // 仓储层语义：save 的入参即整份草稿，不带 annotates 字段 = 清空批注。
        unwrap(await repo().save(sessionId, { text: "v2", attachments: [] }));
        const loaded = unwrap(await repo().query(sessionId));
        assert.deepEqual(loaded, { text: "v2", attachments: [], annotates: [] });
    });

    it("tokenRanges 语义：undefined 不写字段、[] 照写空数组", async () => {
        const sessionId = "cd2-ranges";
        unwrap(await repo().save(sessionId, { text: "旧草稿", attachments: [] }));
        assert.equal("tokenRanges" in unwrap(await repo().query(sessionId))!, false, "undefined（旧草稿）不写 tokenRanges 键");

        unwrap(await repo().save(sessionId, { text: "确认无胶囊", attachments: [], tokenRanges: [] }));
        const confirmed = unwrap(await repo().query(sessionId));
        assert.deepEqual(confirmed.tokenRanges, [], "[]（确认无胶囊）照写");
    });

    it("save 全空草稿等价删键；clear 删掉已存键", async () => {
        const sessionId = "cd2-empty-clear";
        unwrap(await repo().save(sessionId, { text: "有内容", attachments: [attach("/a.md")] }));
        assert.equal((await rawRows(sessionId)).length, 1);

        unwrap(await repo().save(sessionId, { text: "", attachments: [] }));
        assert.equal(unwrap(await repo().query(sessionId)), null, "序列化为空改走删键");
        assert.equal((await rawRows(sessionId)).length, 0, "session_kkv_entry 里不留空行");

        unwrap(await repo().save(sessionId, { text: "又写了", attachments: [] }));
        unwrap(await repo().clear(sessionId));
        assert.equal(unwrap(await repo().query(sessionId)), null);
        assert.equal((await rawRows(sessionId)).length, 0);
    });

    it("坏 JSON 降级空草稿；顶层非 record 也降级", async () => {
        const sessionId = "cd2-corrupt";
        await new TdbcTemplate(conn).execute(
            "INSERT INTO session_kkv_entry (session_id, domain, key, value) VALUES (#{sessionId}, 'composer', 'draft', #{value})",
            { sessionId, value: "{not json" },
        );
        assert.deepEqual(unwrap(await repo().query(sessionId)), { text: "", attachments: [], annotates: [] });

        await new TdbcTemplate(conn).execute("UPDATE session_kkv_entry SET value = #{value} WHERE session_id = #{sessionId} AND domain = 'composer' AND key = 'draft'", { sessionId, value: "42" });
        assert.deepEqual(unwrap(await repo().query(sessionId)), { text: "", attachments: [], annotates: [] }, "数字也不是 record 形状");
    });

    it("非 attach 附件在写侧被剥掉、读侧不回灌；只有批注的草稿仍写出 JSON", async () => {
        const sessionId = "cd2-attach-filter";
        const workplaceAtt: MessageAttachment = { name: "/w.md", source: "workplace", type: "text", content: null, path: "/w.md", action: "workplaceChange" };
        unwrap(await repo().save(sessionId, { text: "正文", attachments: [attach("/a.md"), workplaceAtt] }));
        const loaded = unwrap(await repo().query(sessionId));
        assert.deepEqual(loaded.attachments, [attach("/a.md")], "workplace 附件不进草稿持久层");

        const annotateOnly = "cd2-annotate-only";
        unwrap(await repo().save(annotateOnly, { text: "", attachments: [], annotates: [{ id: "a1", path: "/x.md", originalText: "a", userAnnotation: "b" }] }));
        assert.equal((await rawRows(annotateOnly))[0]?.key, "draft", "只有批注也是有效草稿，写出 JSON 不删键");
    });
});
