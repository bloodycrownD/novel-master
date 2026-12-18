import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  UserVfsSaveMappingCalculator  } from "../../src/internal/domain/component/vfs/user-vfs-save-mapping-calculator.js";

/** 保存映射的输入（与用户保存操作管理器的入参同形）。 */
type SaveParams = Parameters<typeof UserVfsSaveMappingCalculator.mapToToolUses>[0];

describe("save baseline parity", () => {
    it("T-BL-01: disk baseline differs from stale memory baseline mapping", () => {
        const diskB = "line1\nline2\nline3";
        const memoryA = "line1\nOLD\nline3";
        const contentC = "line1\nLINE2\nline3";

        // 用户保存时基线取磁盘当前内容（读不到才是 null，按新文件处理）。
        const baseline: SaveParams["baseline"] = diskB;

        const fromDisk = UserVfsSaveMappingCalculator.mapToToolUses({ baseline, path: "/note.md", fileContentAtSave: contentC });
        const fromMemory = UserVfsSaveMappingCalculator.mapToToolUses({ baseline: memoryA, path: "/note.md", fileContentAtSave: contentC });

        assert.notDeepEqual(fromDisk, fromMemory);
        assert.equal(fromDisk.kind, "edit");
    });

    it("T-BL-02: disk baseline small edit maps to edit", () => {
        const baseline = "line1\nline2\nline3";
        const content = "line1\nLINE2\nline3";
        const mapped = UserVfsSaveMappingCalculator.mapToToolUses({ baseline, path: "/a.txt", fileContentAtSave: content });
        assert.equal(mapped.kind, "edit");
    });
});
