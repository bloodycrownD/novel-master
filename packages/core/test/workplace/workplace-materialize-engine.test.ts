import {  unwrap  } from "../helpers/result-unwrap.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import type { VfsEntryRepository } from "../../src/internal/domain/repo/vfs/port/vfs-entry.port.js";
import {  WorkplaceRuleEngine  } from "../../src/internal/domain/manager/workplace/workplace-rule-engine.manager.js";
import {  registerInternalRow  } from "../helpers/fresh-core.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  WorkplaceMaterializeEngine  } from "../../src/internal/domain/manager/workplace/workplace-materialize-engine.manager.js";
import {  DEFAULT_WORKPLACE_DIR_RULE  } from "../../src/api/model/workplace/default-dir-rule.js";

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

        const spyRepo = createSpyVfs(
            new Map([
                [`${ROOT}/show/a.md`, "FULL-A"],
                [`${ROOT}/hdr/b.md`, "---\ntitle: B\n---\nbody"],
            ]),
        );

        // di 测试改道（对象装配方案「测试」节）：materializeBlockFromView 的 vfs 参数改生产内部
        // 经 repos 行按类取仓储——spy 假件经假 repos 行登记进登记表。
        registerInternalRow("repos", {
            get: (ctor: unknown) => (ctor === SqliteVfsEntryRepository ? spyRepo : undefined),
            execute: (fn: (tx: unknown) => unknown) => fn({ get: (c: unknown) => (c === SqliteVfsEntryRepository ? spyRepo : undefined) }),
            executeForResult: (fn: (tx: unknown) => unknown) => fn({ get: (c: unknown) => (c === SqliteVfsEntryRepository ? spyRepo : undefined) }),
        } as never);
        const block = unwrap(await WorkplaceMaterializeEngine.materializeBlockFromView(
            view,
            ctx.mtimeByPath,
        ));

        assert.equal(spyRepo.findByPathCalls.length, 2);
        assert.ok(spyRepo.findByPathCalls.includes(`${ROOT}/show/a.md`));
        assert.ok(spyRepo.findByPathCalls.includes(`${ROOT}/hdr/b.md`));
        assert.match(block, /FULL-A/);
        assert.match(block, /title: B/);
        assert.match(block, /d\.md/);
        assert.doesNotMatch(block, /c\.md/);
    });
});
