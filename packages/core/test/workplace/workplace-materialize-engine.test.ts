import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { VfsEntryRepository } from "@/internal/domain/repo/vfs/port/vfs-entry.port.js";
import {  WorkplaceRuleEngine  } from "@/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import {  WorkplaceMaterializeEngine  } from "@/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import {  DEFAULT_WORKPLACE_DIR_RULE  } from "@/api/model/workplace/default-dir-rule.js";

const ROOT = "/projects/p1/workplace";

function dirRule(dirPath: string, fillPolicy: "header" | "hidden" | "filename") {
    return { dirPath, ruleEnabled: true, ...DEFAULT_WORKPLACE_DIR_RULE, headCount: 0, tailCount: 0, fillPolicy };
}

function createSpyVfs(
    contents: ReadonlyMap<string, string>,
): VfsEntryRepository & { findByPathCalls: string[] } {
    const findByPathCalls: string[] = [];
    return {
        findByPathCalls,
        list: async () => [],
        findByPath: async (path: string) => {
            findByPathCalls.push(path);
            const content = contents.get(path);
            if (content == null) {
                return Result.ok(null);
            }
            return Result.ok({ entryId: 1, path, content, version: 1, mtimeMs: 0 });
        },
        findContentHash: async () => null,
        insert: async () => ({ version: 1 }),
        insertWithContentHash: async () => ({ version: 1 }),
        insertAtVersion: async () => ({ version: 1 }),
        insertDirectory: async () => undefined,
        update: async () => ({ version: 1 }),
        updateWithContentHash: async () => ({ version: 1 }),
        setHeadContentHash: async () => undefined,
        delete: async () => ({ deleted: true }),
        listAllPaths: async () => [],
        listDirectoryPathsUnderPrefix: async () => [],
        listDirectoryMetaUnderPrefix: async () => [],
        listEntriesUnderPrefix: async () => [],
        listFileMetaUnderPrefix: async () => [],
        listFileHeadsUnderPrefix: async () => [],
        scanContents: async () => [],
    } as unknown as VfsEntryRepository & { findByPathCalls: string[] };
}

describe("worktree materialize engine", () => {
    it("T-WEC16：仅 full/header 读正文，hidden/filename 不 findByPath", async () => {
        const ctx = {
            dirRuleMap: new Map([
                [`${ROOT}/hdr`, dirRule(`${ROOT}/hdr`, "header")],
                [`${ROOT}/hid`, dirRule(`${ROOT}/hid`, "hidden")],
                [`${ROOT}/fn`, dirRule(`${ROOT}/fn`, "filename")],
            ]),
            fileRuleMap: new Map([
                [`${ROOT}/show/a.md`, { path: `${ROOT}/show/a.md`, inclusionMode: "show" as const }],
            ]),
            fileSet: new Set([
                `${ROOT}/show/a.md`,
                `${ROOT}/hdr/b.md`,
                `${ROOT}/hid/c.md`,
                `${ROOT}/fn/d.md`,
            ]),
            mtimeByPath: new Map([
                [`${ROOT}/show/a.md`, 100],
                [`${ROOT}/hdr/b.md`, 200],
                [`${ROOT}/hid/c.md`, 300],
                [`${ROOT}/fn/d.md`, 400],
            ]),
            allDirs: new Set([ROOT, `${ROOT}/show`, `${ROOT}/hdr`, `${ROOT}/hid`, `${ROOT}/fn`]),
            dirPathSet: new Set([ROOT, `${ROOT}/show`, `${ROOT}/hdr`, `${ROOT}/hid`, `${ROOT}/fn`]),
        };

        const view = unwrap(WorkplaceRuleEngine.evaluateView(ROOT, ctx));
        assert.equal(view.displayByPath.get(`${ROOT}/show/a.md`), "full");
        assert.equal(view.displayByPath.get(`${ROOT}/hdr/b.md`), "header");
        assert.equal(view.displayByPath.get(`${ROOT}/hid/c.md`), "hidden");
        assert.equal(view.displayByPath.get(`${ROOT}/fn/d.md`), "filename");

        const vfs = createSpyVfs(
            new Map([
                [`${ROOT}/show/a.md`, "FULL-A"],
                [`${ROOT}/hdr/b.md`, "---\ntitle: B\n---\nbody"],
            ]),
        );

        const block = unwrap(await WorkplaceMaterializeEngine.materializeBlockFromView(
            view,
            vfs,
            ctx.mtimeByPath,
        ));

        assert.equal(vfs.findByPathCalls.length, 2);
        assert.ok(vfs.findByPathCalls.includes(`${ROOT}/show/a.md`));
        assert.ok(vfs.findByPathCalls.includes(`${ROOT}/hdr/b.md`));
        assert.match(block, /FULL-A/);
        assert.match(block, /title: B/);
        assert.match(block, /d\.md/);
        assert.doesNotMatch(block, /c\.md/);
    });
});
