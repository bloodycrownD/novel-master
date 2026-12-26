/**
 * chat_message 全库明文化：写侧形态与重复读稳定性用例
 * （T-MP1 / T-MP6）。
 *
 * 覆盖两条承重约束：
 * - **T-MP1** 写侧明文：新行 content_json 直存 blocks JSON 明文（压缩形态
 *   三列 content_encoding / content_blob 已随 chat-message-drop-legacy-columns-v1
 *   删列退役，行上不再有旧形态可残留，守卫收敛为「content_json 即明文」单列口径）；
 *   updateByParams 改写 content 后行上同步为明文。
 * - **T-MP6** 重复读正确性：同一行多次读取结果一致（读路径无进程内
 *   正文池，每次重新 parse——性能不设断言，只锁正确性）。
 *
 * 读路径单形态收敛（V1' 退役后）：存量压缩行已由反向搬运任务全部解回
 * 明文（真实库谓词归零 + KKV decompressDone 已置实测确认），正文读取的
 * blob 双形态分支随 decodeMessageContent 退役，迁移期混存读（原 T-MP4）
 * 使命完成、用例删除。
 *
 * 接口变更注记：旧三列直查（encoding/blob NULL 断言）随删列迁移退役；
 * 旧 findById / updateContent / batchInsert 读口并入 queryById /
 * updateByParams({ content }) / insertBatch；queryByParams 返回原始 Row[]
 * （不再做模型解析），消息等价比对经 NovelMasterNovelMasterChatMessage.fromRow 解码。
 *
 * @module test/chat/message-plaintext-write
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  randomUUID  } from "node:crypto";
import {  describe, it  } from "node:test";
import { TextBlocks } from "@novel-master/core/model/message";
import {  MessageRepository  } from "../../src/internal/domain/repository/message/impl/message.repository.js";
import { TdbcTemplate } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {
    NovelMasterChatMessage,
    type MessageContent,
} from "../../src/api/model/message/message.js";

novelMasterTestFixture();

/** 造一条可插入的可见消息。 */
function messageFixture(
    sessionId: string,
    seq: number,
    content: MessageContent
): NovelMasterChatMessage {
    return {
        id: randomUUID(),
        sessionId,
        seq,
        role: seq % 2 === 0 ? "assistant" : "user",
        content,
        provider: null,
        createdAtMs: Date.now() + seq,
        hidden: false,
    };
}

/** 新建一个会话并返回 repo。 */
async function newSession(): Promise<{
    sessionId: string;
    repo: MessageRepository;
}> {
    const ctx = getNovelMasterTestContext();
    const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
    const session = unwrap(await ctx.sessions.create(project.id, { title: `S-${testIsolationSuffix()}` }));
    return { sessionId: session.id, repo: new MessageRepository(new TdbcTemplate(ctx.conn)) };
}

/** 直查某行的 content_json 原始形态（压缩三列已删列退役，单列即全部形态）。 */
async function rawContentJson(id: string): Promise<string | null> {
    const ctx = getNovelMasterTestContext();
    const rows = await ctx.conn.query(
        `SELECT content_json
    FROM chat_message
    WHERE id = ?`,
        [id]
    );
    const row = rows[0]!;
    return row.content_json == null ? null : String(row.content_json);
}

describe("chat_message 全库明文化（T-MP1 / T-MP6）", () => {
    it("T-MP1：insert/insertBatch 写明文——content_json 直存 blocks JSON 明文", async () => {
        const { sessionId, repo } = await newSession();
        const content = new TextBlocks("明文化写入的第一条");

        // insert（单条写口）
        const single = messageFixture(sessionId, 1, content);
        unwrap(await repo.insert(single));
        assert.equal(
            await rawContentJson(single.id),
            JSON.stringify(content),
            "content_json 应直存 blocks JSON 明文"
        );

        // insertBatch（fork/copy 的全量写口）
        const batched = [
            messageFixture(sessionId, 2, new TextBlocks("批量写入的第二条")),
            messageFixture(sessionId, 3, new TextBlocks("批量写入的第三条")),
        ];
        unwrap(await repo.insertBatch(batched));
        for (const message of batched) {
            assert.equal(await rawContentJson(message.id), JSON.stringify(message.content), "批量写入行 content_json 必须是明文 JSON");
        }

        // 读回等价（queryByParams 返原始 Row，解码后比正文）。
        const rows = unwrap(await repo.queryByParams({ sessionId: sessionId }));
        assert.equal(rows.length, 3);
        const first = unwrap(NovelMasterChatMessage.fromRow(rows[0]!));
        assert.deepEqual(first.content, JSON.parse(JSON.stringify(content)));
    });

    it("T-MP1 反例：updateByParams 改写 content 后行上即明文（旧口径三列齐置随删列退役）", async () => {
        const { sessionId, repo } = await newSession();
        const oldContent = new TextBlocks("编辑前的旧正文");
        const plain = messageFixture(sessionId, 1, oldContent);
        unwrap(await repo.insert(plain));

        // 前置事实：明文行可读。
        const before = unwrap(await repo.queryById(plain.id));
        assert.ok(before);
        assert.deepEqual(before!.content, JSON.parse(JSON.stringify(oldContent)));

        // 编辑：这条行走 updateByParams({ content })。
        const newContent = new TextBlocks("编辑后的新正文，应覆盖旧正文");
        assert.equal(unwrap(await repo.updateByParams(plain.id, { content: newContent })), true);

        // 行上同步为明文。
        assert.equal(await rawContentJson(plain.id), JSON.stringify(newContent));

        // 读回新正文：读路径只认 content_json，验证写入已生效。
        const after = unwrap(await repo.queryById(plain.id));
        assert.ok(after);
        assert.deepEqual(
            after!.content,
            JSON.parse(JSON.stringify(newContent)),
            "编辑后必须读到新正文（读到旧正文 = 写入未生效）"
        );
        // queryByParams 同款（读路径不止 queryById 一处）。
        const rows = unwrap(await repo.queryByParams({ sessionId: sessionId }));
        assert.equal(rows.length, 1);
        const mapped = unwrap(NovelMasterChatMessage.fromRow(rows[0]!));
        assert.deepEqual(mapped.content, JSON.parse(JSON.stringify(newContent)));
    });

    it("insertBatch 嵌套在 conn.transaction 内（生产 fork/copy 形态）不抛 NESTED_TRANSACTION 且插入完整", async () => {
        const ctx = getNovelMasterTestContext();
        const { sessionId } = await newSession();
        const rows = [
            messageFixture(sessionId, 1, new TextBlocks("事务内批量第一条")),
            messageFixture(sessionId, 2, new TextBlocks("事务内批量第二条")),
            messageFixture(sessionId, 3, new TextBlocks("事务内批量第三条")),
        ];

        // 生产路径形态：fork（message.service）与 copy（session.service）都在
        // conn.transaction(async tx => reposFor(tx)) 的**外层事务内**调
        // insertBatch，repo 持有的 this.conn 就是 tx 句柄——tx 句柄的
        // transaction() 无条件抛 NESTED_TRANSACTION，insertBatch 必须运行时
        // 判定并回落 fn(tx) 直通，否则 fork/copy 当场炸。
        // 没有这条，嵌套判定若被移除，事务外直调用例依然全绿。
        await ctx.conn.transaction(async (tx) => {
            unwrap(await new MessageRepository(new TdbcTemplate(tx)).insertBatch(rows));
        });

        const list = unwrap(await ctx.messages.queryByParams({ sessionId: sessionId }));
        assert.equal(list.length, 3, "事务内 insertBatch 的三行都应落库且已提交");
        assert.deepEqual(
            list.map((m) => m.content),
            rows.map((m) => JSON.parse(JSON.stringify(m.content)))
        );
    });

    it("T-MP6：无正文池环境下重复读结果一致", async () => {
        const { sessionId, repo } = await newSession();
        const content = new TextBlocks(`重复读稳定性-${testIsolationSuffix()}`);
        const plain = messageFixture(sessionId, 1, content);
        unwrap(await repo.insert(plain));

        // 原消息正文池随明文化删除；读路径无进程内缓存，重复读每次都重新
        // parse——正确性不得因此变化。
        const expected = JSON.parse(JSON.stringify(content));
        for (let i = 0; i < 3; i++) {
            const read = unwrap(await repo.queryById(plain.id));
            assert.ok(read, `第 ${i + 1} 次读应命中行`);
            assert.deepEqual(
                read!.content,
                expected,
                `第 ${i + 1} 次读结果不一致（无池环境下重复读必须稳定）`
            );
        }
        const rows = unwrap(await repo.queryByParams({ sessionId: sessionId }));
        assert.deepEqual(unwrap(NovelMasterChatMessage.fromRow(rows[0]!)).content, expected);
    });
});