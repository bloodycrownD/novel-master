import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  collectNamedExports  } from "./helpers/export-snapshot.js";

// api/internal 重组：扩到全部 27 个桶键 + i18n（特殊出口），扩列是加强不是放松（plan §7）。
// bootstrap 整改（factory 搬 api/factory）：工厂只从 /factory 子路径出，新出口必须进
// 快照体系（否则它是无守卫面），故 SUBPATHS 加 "factory"。
const SUBPATHS = [
    "abort",
    "agent",
    "chat",
    "compaction",
    "errors",
    "events",
    "factory",
    "feature-flags",
    "format",
    "i18n",
    "kkv",
    "llm-protocol",
    "mcp",
    "message-checkpoint",
    "nmtp",
    "preferences",
    "prompt",
    "provider",
    "session-fs",
    "session-kkv",
    "session-run-state",
    "settings",
    "skills",
    "sksp",
    "sksp-node",
    "smart-sort-rule",
    "tokenizer",
    "vfs",
    "workplace",
] as const;

describe("public 子入口 export allowlist 快照", () => {
    for (const name of SUBPATHS) {
        it(`@novel-master/core/${name} 与快照一致`, async () => {
            const snapshot = (
                await import(`./snapshots/public-${name}-allowlist.json`, {
                    with: { type: "json" },
                })
            ).default as string[];
            const mod = await import(`@novel-master/core/${name}`);
            const actual = collectNamedExports(mod as Record<string, unknown>);
            assert.deepEqual(actual, [...snapshot].sort());
        });
    }

    it("T-WEC18: workplace allowlist 无 markDirty 遗留 API", async () => {
        const snapshot = (
            await import("./snapshots/public-workplace-allowlist.json", {
                with: { type: "json" },
            })
        ).default as string[];
        const forbidden = ["createSessionWorktreeSnapshotStore", "markDirty", "getOrRefresh", "invalidateSessionWorktreeSnapshot"];
        for (const name of forbidden) {
            assert.equal(snapshot.includes(name), false, `public/workplace 不应导出 ${name}`);
        }
        assert.ok(snapshot.includes("WorkplaceDisplayAssembler"));
        assert.equal(snapshot.includes("createSessionWorktreeBlockStore"), false, "public/workplace 不应再导出 createSessionWorktreeBlockStore");
        assert.equal(snapshot.includes("captureSessionWorktreeBlock"), false, "public/workplace 不应再导出 captureSessionWorktreeBlock");
        assert.equal(snapshot.includes("getCapturedBlockOrCapture"), false, "public/workplace 不应再导出 getCapturedBlockOrCapture");
    });
});
