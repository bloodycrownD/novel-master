import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  WorkplaceRuleEngine  } from "@/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import {  DEFAULT_WORKPLACE_DIR_RULE  } from "@/api/model/workplace/default-dir-rule.js";

const ROOT = "/workplace";

describe("worktree rule engine (unit)", () => {
    it("T-WEC15：纯函数 rows 仅含 enum 且 displayByPath 与 file 行一致", () => {
        const ctx = {
            dirRuleMap: new Map([
                [
                    `${ROOT}/batch`,
                    {
                        dirPath: `${ROOT}/batch`,
                        ruleEnabled: true,
                        ...DEFAULT_WORKPLACE_DIR_RULE,
                        headCount: 0,
                        tailCount: 0,
                        fillPolicy: "hidden" as const,
                    },
                ],
            ]),
            fileRuleMap: new Map([
                [
                    `${ROOT}/batch/show-a.md`,
                    {
                        path: `${ROOT}/batch/show-a.md`,
                        inclusionMode: "show" as const,
                    },
                ],
                [
                    `${ROOT}/batch/show-b.md`,
                    {
                        path: `${ROOT}/batch/show-b.md`,
                        inclusionMode: "show" as const,
                    },
                ],
            ]),
            fileSet: new Set([
                `${ROOT}/batch/f0.md`,
                `${ROOT}/batch/show-a.md`,
                `${ROOT}/batch/show-b.md`,
            ]),
            mtimeByPath: new Map([
                [`${ROOT}/batch/f0.md`, 100],
                [`${ROOT}/batch/show-a.md`, 200],
                [`${ROOT}/batch/show-b.md`, 300],
            ]),
            allDirs: new Set([ROOT, `${ROOT}/batch`]),
            dirPathSet: new Set([ROOT, `${ROOT}/batch`]),
        };

        const view = unwrap(WorkplaceRuleEngine.evaluateView(ROOT, ctx));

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

        assert.equal(view.displayByPath.size, ctx.fileSet.size);
        const showA = view.rows.find(
            (r) => r.kind === "file" && r.path === `${ROOT}/batch/show-a.md`,
        );
        assert.ok(showA && showA.kind === "file");
        assert.equal(showA.inclusionMode, "show");
        assert.equal(showA.displayState, "full");
    });
});
