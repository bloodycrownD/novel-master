/**
 * ComposerDraftService（ComposerDraftManager）行为测试：T-CD3 保存保留批注、T-CD4
 * 批注 CRUD/chip/订阅广播、T-CD5 撤销发送的草稿重置、写队列并发保序。
 *
 * 无内存副本：值每次直读 session kkv，测试经另一会话的 draft 断言持久化落点。
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import { freshCore } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import { Result } from "../../src/api/common/errors/result.js";
import { NovelMasterChatMessage } from "../../src/api/model/message/message.js";
import { TextBlocks } from "../../src/api/model/message/text-blocks.js";
import { AttachmentXmlCodec } from "../../src/internal/domain/component/chat/attachment/attachment-xml-codec.js";
import type { MessageAttachment } from "../../src/api/model/message/message-attachment.schema.js";
import type { ComposerDraftService } from "../../src/api/service/chat/port/composer-draft.port.js";
import type { AnnotateDraft } from "../../src/api/model/chat/annotate-draft.schema.js";

let conn: TdbcConnection;
let service: ComposerDraftService;

before(async () => {
    BetterSqlite3Register.register();
    conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    service = freshCore(conn).get("composerDraftService");
});

after(async () => {
    await conn.close();
});

const attach = (path: string): MessageAttachment => ({ name: path, source: "attach", type: "text", content: null, path });
const annotate = (id: string, path: string): AnnotateDraft => ({ id, path, originalText: `原文-${id}`, userAnnotation: `批注-${id}` });
const userMessage = (text: string, attachments?: readonly MessageAttachment[]) =>
    NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(text)).attachments(attachments).build();

describe("ComposerDraftService (T-CD3)", () => {
    it("缺行 get 返回空草稿；save 保留已有 annotates 且不发信号", async () => {
        const sessionId = "cd3-preserve";
        assert.deepEqual(unwrap(await service.get(sessionId)), { text: "", attachments: [], annotates: [] });

        unwrap(await service.addAnnotate(sessionId, annotate("a1", "/x.md")));
        const signals: string[] = [];
        const unsubscribe = service.subscribe((id) => signals.push(id));

        unwrap(await service.save(sessionId, { text: "新的正文", attachments: [attach("/y.md")], tokenRanges: [{ start: 0, end: 1 }] }));

        const draft = unwrap(await service.get(sessionId));
        assert.equal(draft.text, "新的正文");
        assert.deepEqual(draft.attachments, [attach("/y.md")]);
        assert.deepEqual(draft.annotates, [annotate("a1", "/x.md")], "批注不被正文保存冲掉");
        assert.deepEqual(draft.tokenRanges, [{ start: 0, end: 1 }]);
        assert.deepEqual(signals, [], "只存文本不广播");

        unsubscribe();
    });

    it("save 全空（正文/附件全空且本来无批注）等价清空草稿", async () => {
        const sessionId = "cd3-clear-empty";
        unwrap(await service.save(sessionId, { text: "临时", attachments: [] }));
        unwrap(await service.save(sessionId, { text: "", attachments: [] }));
        assert.deepEqual(unwrap(await service.get(sessionId)), { text: "", attachments: [], annotates: [] });
    });
});

describe("ComposerDraftService (T-CD4)", () => {
    it("add/update/remove 按 id 精确改删；写成功广播会话信号", async () => {
        const sessionId = "cd4-crud";
        const signals: string[] = [];
        const unsubscribe = service.subscribe((id) => signals.push(id));

        unwrap(await service.addAnnotate(sessionId, annotate("a1", "/one.md")));
        unwrap(await service.addAnnotate(sessionId, annotate("a2", "/two.md")));
        assert.deepEqual(signals, [sessionId, sessionId], "add 每次广播");

        unwrap(await service.updateAnnotate(sessionId, "a2", { userAnnotation: "改过的批注", originalText: "改过的原文" }));
        let draft = unwrap(await service.get(sessionId));
        assert.equal(draft.annotates.find((d) => d.id === "a2")?.userAnnotation, "改过的批注");
        assert.equal(draft.annotates.find((d) => d.id === "a2")?.originalText, "改过的原文");
        assert.equal(draft.annotates.find((d) => d.id === "a1")?.userAnnotation, "批注-a1", "别的批注不动");

        const beforeCount = signals.length;
        unwrap(await service.updateAnnotate(sessionId, "missing", { userAnnotation: "x" }));
        assert.equal(signals.length, beforeCount, "找不到 id 不写不广播");
        unwrap(await service.removeAnnotate(sessionId, "missing"));
        assert.equal(signals.length, beforeCount, "删不存在的 id 不广播");

        unwrap(await service.removeAnnotate(sessionId, "a1"));
        draft = unwrap(await service.get(sessionId));
        assert.deepEqual(draft.annotates.map((d) => d.id), ["a2"]);

        unsubscribe();
    });

    it("removeAnnotate 删空也广播；annotateChips 按 path 去重、跳过伪 path", async () => {
        const sessionId = "cd4-chips";
        const signals: string[] = [];
        const unsubscribe = service.subscribe((id) => signals.push(id));

        unwrap(await service.addAnnotate(sessionId, annotate("a1", "/same.md")));
        unwrap(await service.addAnnotate(sessionId, annotate("a2", "/same.md")));
        unwrap(await service.addAnnotate(sessionId, { ...annotate("a3", "chat://__message__:42") }));

        const chips = unwrap(await service.annotateChips(sessionId));
        assert.deepEqual(chips, [{ name: "/same.md", source: "user_ops", type: "text", content: null, path: "/same.md", action: "annotate" }], "同 path 只一只 chip，伪 path 被跳过");

        unwrap(await service.removeAnnotate(sessionId, "a1"));
        unwrap(await service.removeAnnotate(sessionId, "a2"));
        assert.deepEqual(unwrap(await service.annotateChips(sessionId)), [], "删光后 chip 消失");
        assert.ok(signals.length >= 4, "remove（含删空路径上的每次写）都广播过");

        unsubscribe();
    });

    it("clear 清空整份草稿并广播；退订后不再收到信号", async () => {
        const sessionId = "cd4-clear";
        const seen: string[] = [];
        const unsubscribe = service.subscribe((id) => seen.push(id));

        unwrap(await service.save(sessionId, { text: "正文", attachments: [attach("/a.md")] }));
        unwrap(await service.addAnnotate(sessionId, annotate("a1", "/a.md")));
        unwrap(await service.clear(sessionId));
        assert.deepEqual(unwrap(await service.get(sessionId)), { text: "", attachments: [], annotates: [] }, "clear 连批注一起清");

        const seenAtUnsub = seen.length;
        unsubscribe();
        unwrap(await service.addAnnotate(sessionId, annotate("a2", "/b.md")));
        assert.equal(seen.length, seenAtUnsub, "退订后收不到信号");
    });

    it("并发 save 与 addAnnotate 经会话队列保序，annotates 不被覆盖", async () => {
        const sessionId = "cd4-queue";
        // 同一会话上并发挂十个写：一半纯文本 save、一半 addAnnotate，交错完成也不丢批注。
        const writes: Promise<unknown>[] = [];
        for (let i = 0; i < 10; i += 1) {
            writes.push(i % 2 === 0
                ? service.save(sessionId, { text: `正文-${i}`, attachments: [] })
                : service.addAnnotate(sessionId, annotate(`a${i}`, `/p${i}.md`)));
        }
        for (const w of writes) {
            unwrap(await w);
        }
        const draft = unwrap(await service.get(sessionId));
        assert.equal(draft.text, "正文-8", "最后完成的 save 决定正文");
        assert.equal(draft.annotates.length, 5, "五条批注全在，没有被并发 save 抹掉");
    });
});

describe("ComposerDraftService resetAfterRollback (T-CD5)", () => {
    it("undo_send 消息带批注附件 → 解析回 annotates，保留现有正文；恢复的批注 id 不与现有一致（新 id）", async () => {
        const sessionId = "cd5-restore";
        unwrap(await service.save(sessionId, { text: "写了一半的新正文", attachments: [] }));
        unwrap(await service.addAnnotate(sessionId, annotate("kept", "/keep.md")));

        const message = userMessage("被撤销的发送", [
            AttachmentXmlCodec.encodeAnnotateAttachment({ ...annotate("sent", "/sent.md"), originalText: "被撤销的原文", userAnnotation: "被撤销的批注" }),
        ]);
        unwrap(await service.resetAfterRollback(sessionId, message));

        const draft = unwrap(await service.get(sessionId));
        assert.equal(draft.text, "写了一半的新正文", "正文保留");
        assert.equal(draft.annotates.some((d) => d.path === "/keep.md"), true, "已有批注保留");
        const restored = draft.annotates.filter((d) => d.path === "/sent.md");
        assert.equal(restored.length, 1, "撤销发送的批注解析回草稿");
        assert.notEqual(restored[0]?.id, "sent", "恢复的批注 id 是新生成的，不复用消息里的 id");
    });

    it("undo_send 纯文本消息（无批注附件）→ 草稿不动", async () => {
        const sessionId = "cd5-plain-undo";
        unwrap(await service.save(sessionId, { text: "正文", attachments: [] }));
        unwrap(await service.addAnnotate(sessionId, annotate("kept", "/keep.md")));

        unwrap(await service.resetAfterRollback(sessionId, userMessage("纯文本撤销")));

        const draft = unwrap(await service.get(sessionId));
        assert.equal(draft.text, "正文");
        assert.deepEqual(draft.annotates.map((d) => d.id), ["kept"], "纯文本 undo_send 不碰未发送批注");
    });

    it("非 undo_send 消息（assistant / 带 toolResult）→ 清空整份草稿并广播", async () => {
        const sessionId = "cd5-clear-otherwise";
        const signals: string[] = [];
        const unsubscribe = service.subscribe((id) => signals.push(id));
        unwrap(await service.save(sessionId, { text: "要被清掉的", attachments: [] }));
        unwrap(await service.addAnnotate(sessionId, annotate("a1", "/x.md")));

        unwrap(await service.resetAfterRollback(sessionId, NovelMasterChatMessage.builder().role("assistant").content(TextBlocks.fromText("回复")).build()));
        assert.deepEqual(unwrap(await service.get(sessionId)), { text: "", attachments: [], annotates: [] });

        unwrap(await service.save(sessionId, { text: "又写了", attachments: [] }));
        const toolMessage = NovelMasterChatMessage.builder().role("user").content([
            { type: "tool_result", toolUseId: "tu1", tool: "read", result: Result.ok("工具回传") },
        ]).build();
        unwrap(await service.resetAfterRollback(sessionId, toolMessage));
        assert.deepEqual(unwrap(await service.get(sessionId)), { text: "", attachments: [], annotates: [] });
        assert.ok(signals.length >= 2, "清空分支每次广播");

        unsubscribe();
    });
});
