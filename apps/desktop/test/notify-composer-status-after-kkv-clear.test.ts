/**
 * Desktop notify-composer-status-after-kkv-clear（T-CR5 / T-UO4）。
 */
import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：原模块级单例 annotateDraftService 出口已删（方案「行名」表），行名 annotateDraft（常驻行），经登记表取。
const annotateDraftService = CoreServices.get("annotateDraftService");
import { IPC_CHANNELS } from "../shared/ipc-types.js";
import { ComposerAttachmentsSuggestForwarder } from "../src/main/ipc/forward-composer-attachments-suggest.js";
import { ComposerStatusRefresh } from "../src/main/services/notify-composer-status-after-kkv-clear.js";

describe("refresh-composer-status-after-kkv-clear (T-CR5)", () => {
    beforeEach(() => {
        annotateDraftService.resetForTests();
    });

    it("Undo rewind/手动：推空 attachments", async () => {
        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        await ComposerStatusRefresh.afterSessionKkvCleared({ projectId: "p1", sessionId: "s1" });
        assert.equal(sent.length, 1);
        assert.equal(sent[0]?.channel, IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST);
        assert.deepEqual(sent[0]?.payload, { sessionId: "s1", attachments: [] });

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });

    it("T-UO4: 置位/压缩推 annotate store 投影（按 path 去重）；无草稿推空", async () => {
        const sent: Array<{ channel: string; payload: unknown }> = [];
        ComposerAttachmentsSuggestForwarder.setTarget(() => {
            return {
                send(channel: string, payload: unknown) {
                    sent.push({ channel, payload });
                },
            } as never;
        });

        annotateDraftService.add("s1", {
            id: "a1",
            path: "/keep.md",
            originalText: "foo",
            userAnnotation: "note1",
        });
        annotateDraftService.add("s1", {
            id: "a2",
            path: "/keep.md",
            originalText: "bar",
            userAnnotation: "note2",
        });
        annotateDraftService.add("s1", {
            id: "a3",
            path: "/other.md",
            originalText: "baz",
            userAnnotation: "note3",
        });

        await ComposerStatusRefresh.afterFloorOrCompaction({ projectId: "p1", sessionId: "s1" });
        assert.equal(sent.length, 1);
        assert.equal(sent[0]?.channel, IPC_CHANNELS.COMPOSER_ATTACHMENTS_SUGGEST);
        assert.deepEqual(sent[0]?.payload, {
            sessionId: "s1",
            attachments: [
                {
                    name: "/keep.md",
                    source: "user_ops",
                    type: "text",
                    content: null,
                    path: "/keep.md",
                    action: "annotate",
                },
                {
                    name: "/other.md",
                    source: "user_ops",
                    type: "text",
                    content: null,
                    path: "/other.md",
                    action: "annotate",
                },
            ],
        });

        // 清空 store 后再推 → 空 attachments（D7 收窄口径）
        annotateDraftService.resetForTests();
        await ComposerStatusRefresh.afterFloorOrCompaction({ projectId: "p1", sessionId: "s1" });
        assert.equal(sent.length, 2);
        assert.deepEqual(sent[1]?.payload, {
            sessionId: "s1",
            attachments: [],
        });

        ComposerAttachmentsSuggestForwarder.setTarget(() => undefined);
    });
});
