/**
 * Composer chip 判定（按 kind 分区：annotate 进 status，其余 ref 进 attach）。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { composerChips } from "../../src/internal/domain/component/chat/composer-chip-calculator.js";

type Chip = { readonly kind: string };

function chip(kind: string): Chip {
    return { kind };
}

function isStatus(a: Chip): boolean {
    return composerChips.partition([a]).status.length === 1;
}

describe("状态 chip 判定（经 partition）", () => {
    it("annotate 进状态 chip；文件 / 图片 / 目录 / 技能是引用", () => {
        assert.equal(isStatus(chip("annotate")), true);
        assert.equal(isStatus(chip("file")), false);
        assert.equal(isStatus(chip("image")), false);
        assert.equal(isStatus(chip("dir")), false);
        assert.equal(isStatus(chip("skill")), false);
    });
});

describe("partitionComposerChipAttachments", () => {
    it("仅 annotate attachments → 仅 status，无 attach 可叉行", () => {
        const items = [chip("annotate")];
        const { status, attach: attachOnly } = composerChips.partition(items);
        assert.deepEqual(status.map((a) => a.kind), ["annotate"]);
        assert.equal(attachOnly.length, 0);
        assert.ok(status.every(isStatus));
    });

    it("混有 ref 时 partition 拆出 status 与 attach", () => {
        const items = [chip("annotate"), chip("file")];
        const { status, attach: attachOnly } = composerChips.partition(items);
        assert.equal(status.length, 1);
        assert.equal(attachOnly.length, 1);
        assert.equal(attachOnly[0]!.kind, "file");
    });

    it("partition 顺序稳定", () => {
        const items = [chip("file"), chip("annotate"), chip("skill"), chip("annotate"), chip("dir")];
        const { status, attach: attachOnly } = composerChips.partition(items);
        assert.deepEqual(status.map((a) => a.kind), ["annotate", "annotate"]);
        assert.deepEqual(attachOnly.map((a) => a.kind), ["file", "skill", "dir"]);
    });
});
