import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";
import type { VfsEntryMeta } from "../../src/api/model/vfs/vfs-entry-meta.js";

const ROOT = "/workplace";

describe("WorkplaceEval.evaluate（unit）", () => {
    it("T-WEC15：纯函数 rows 仅含 enum 且 displayByPath 与 file 行一致", () => {
        const dirRule: VfsEntryMeta["rule"] = { kind: "directory", enabled: true, sortField: "name", sortOrder: "asc", headCount: 0, tailCount: 0, fillPolicy: "hidden" };
        const entries: VfsEntryMeta[] = [
            { path: `${ROOT}/batch`, kind: "directory", mtimeMs: 0, version: 0, rule: dirRule },
            { path: `${ROOT}/batch/f0.md`, kind: "file", mtimeMs: 100, version: 0, rule: { kind: "file", inclusionMode: "auto" } },
            { path: `${ROOT}/batch/show-a.md`, kind: "file", mtimeMs: 200, version: 0, rule: { kind: "file", inclusionMode: "show" } },
            { path: `${ROOT}/batch/show-b.md`, kind: "file", mtimeMs: 300, version: 0, rule: { kind: "file", inclusionMode: "show" } },
        ];

        const view = unwrap(WorkplaceEval.evaluate(ROOT, entries, []));

        for (const row of view.rows) {
            if (row.kind === "dir") {
                assert.ok(row.ruleState === "rule_on" || row.ruleState === "rule_off");
                assert.ok(!("inclusionMode" in row));
                assert.ok(!("displayState" in row));
            } else {
                assert.ok(
                    row.inclusionMode === "auto" ||
                        row.inclusionMode === "show" ||
                        row.inclusionMode === "hide",
                );
                assert.equal(row.displayState, view.displayByPath.get(row.path));
                assert.ok(!("ruleState" in row));
            }
        }

        assert.equal(view.displayByPath.size, 3);
        const showA = view.rows.find(
            (r) => r.kind === "file" && r.path === `${ROOT}/batch/show-a.md`,
        );
        assert.ok(showA && showA.kind === "file");
        assert.equal(showA.inclusionMode, "show");
        assert.equal(showA.displayState, "full");
    });
});
