/**
 * Composer chip 判定（迁并双端 T-ATD1 / T-AT1 / T-CHIP1/T-AN1；T-X2-1）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  composerChips  } from "../../src/internal/domain/component/chat/composer-chip-calculator.js";

type Chip = { readonly source: string; readonly action?: string };

function chip(partial: Chip): Chip {
    return { source: partial.source, action: partial.action };
}

function isStatus(a: Chip): boolean {
    return composerChips.partition([a]).status.length === 1;
}

describe("状态 chip 判定（经 partition）", () => {
    it("T-AT1: userAttach / attach 不进状态 chip", () => {
        assert.equal(
            isStatus(
                chip({ source: "attach", action: "userAttach" }),
            ),
            false,
        );
        assert.equal(
            isStatus(
                chip({ source: "user_ops", action: "userAttach" }),
            ),
            false,
        );
        assert.equal(isStatus(chip({ source: "attach" })), false);
    });

    it("T-CHIP1/T-AN1: annotate 预览进状态 chip", () => {
        assert.equal(
            isStatus(
                chip({ source: "user_ops", action: "annotate" }),
            ),
            true,
        );
    });

    it("workplace 仍为状态 chip；手改 user_ops（write）不再是（D3）", () => {
        assert.equal(
            isStatus(chip({ source: "workplace" })),
            true,
        );
        assert.equal(
            isStatus(chip({ source: "user_ops", action: "write" })),
            false,
        );
        // 无 action 的 user_ops（历史手改附件）也按非状态处理，防按 source 一刀切误判
        assert.equal(
            isStatus(chip({ source: "user_ops" })),
            false,
        );
    });
});

describe("partitionComposerChipAttachments", () => {
    it("T-ATD1: 仅状态 attachments → 仅 status，无 attach 可叉行", () => {
        const items = [
            chip({ source: "workplace" }),
            chip({ source: "user_ops", action: "annotate" }),
        ];
        const { status, attach: attachOnly } =
            composerChips.partition(items);
        assert.deepEqual(
            status.map((a) => a.action ?? a.source),
            ["workplace", "annotate"],
        );
        assert.equal(attachOnly.length, 0);
        assert.ok(status.every(isStatus));
    });

    it("T-ATD1: 混有历史 attach 时 partition 仍可拆出", () => {
        const items = [
            chip({ source: "workplace" }),
            chip({ source: "attach" }),
        ];
        const { status, attach: attachOnly } =
            composerChips.partition(items);
        assert.equal(status.length, 1);
        assert.equal(attachOnly.length, 1);
        assert.equal(attachOnly[0]?.source, "attach");
    });

    it("T-X2-1: partition 顺序稳定；userAttach 既不进 status 也不进 attach", () => {
        const items = [
            chip({ source: "workplace" }),
            chip({ source: "user_ops", action: "userAttach" }),
            chip({ source: "attach" }),
            chip({ source: "user_ops", action: "annotate" }),
        ];
        const { status, attach: attachOnly } =
            composerChips.partition(items);
        assert.deepEqual(
            status.map((a) => a.action ?? a.source),
            ["workplace", "annotate"],
        );
        assert.deepEqual(
            attachOnly.map((a) => a.source),
            ["attach"],
        );
    });
});
