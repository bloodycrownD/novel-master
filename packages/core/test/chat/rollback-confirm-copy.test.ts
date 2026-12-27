import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  createTranslator, type MessageCatalog  } from "../../src/api/common/i18n/translator.js";
import type { ChatMessageKey } from "@/api/model/chat/keys.js";
import {  RollbackConfirmView  } from "@/internal/domain/component/message/rollback-confirm.js";

// i18n 双轨收敛：catalog 唯一真源迁 yaml chat 段，测试消费生成物。
import { CHAT_CATALOGS } from "../../src/api/common/i18n/generated-chat-catalog.js";
const zhCN = CHAT_CATALOGS["zh-CN"] as MessageCatalog<ChatMessageKey>;
const enUS = CHAT_CATALOGS["en-US"] as MessageCatalog<ChatMessageKey>;
const translateZh = createTranslator({ "zh-CN": zhCN }, "zh-CN");
const translateEn = createTranslator({ "en-US": enUS }, "en-US");

describe("RollbackConfirmView", () => {
    it("undo_send primary 含「及之后」", () => {
        const message = translateZh(RollbackConfirmView.descriptor("undo_send", "primary"));
        assert.match(message, /及之后/);
        assert.match(message, /撤销相关文件修改/);
        assert.doesNotMatch(message, /\*\*/);
    });

    it("rewind primary 与 undo_send 同文案（回滚统一为一个操作，都删此消息及之后）", () => {
        const message = translateZh(RollbackConfirmView.descriptor("rewind", "primary"));
        assert.match(message, /及之后/);
        assert.match(message, /撤销相关文件修改/);
    });

    // 「undo_send / rewind degraded」两条已删：降级确认档位已随 dfb385ae4（降级确认
    // 流程退役，isVfsDegradable 删除）整体移除，RollbackConfirmKind 只剩 primary / backfill。

    it("backfill undo_send 末句为发送前状态", () => {
        const message = translateZh(RollbackConfirmView.descriptor("undo_send", "backfill", { missingPaths: ["/a.md"] }));
        assert.match(message, /回滚至发送前状态/);
        assert.doesNotMatch(message, /回滚至锚点/);
        assert.match(message, /· a\.md/);
    });

    it("backfill rewind 末句为这条消息之前的状态", () => {
        const message = translateZh(RollbackConfirmView.descriptor("rewind", "backfill", { missingPaths: ["/a.md"] }));
        assert.match(message, /回滚至这条消息之前的状态/);
        assert.doesNotMatch(message, /回滚至发送前状态/);
    });

    it("descriptor 返回可序列化 key + params", () => {
        assert.deepEqual(RollbackConfirmView.descriptor("undo_send", "primary"), { key: "chat.rollback.confirm.primary.undo_send" });
        assert.deepEqual(RollbackConfirmView.descriptor("rewind", "backfill", { missingPaths: ["/a.md"] }), {
            key: "chat.rollback.confirm.backfill",
            params: {
                files: [{ key: "chat.rollback.confirm.backfill.file", params: { path: "a.md" } }],
                tail: { key: "chat.rollback.confirm.backfill.tail.rewind" },
            },
        });
    });

    it("en-US catalog 可翻译同一 descriptor", () => {
        const message = translateEn(RollbackConfirmView.descriptor("rewind", "primary"));
        assert.match(message, /revert related file changes/);
    });

    it("字符串直传通道原样返回", () => {
        assert.equal(translateZh("legacy toast"), "legacy toast");
    });
});
