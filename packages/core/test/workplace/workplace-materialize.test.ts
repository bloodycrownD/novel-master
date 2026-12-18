/**
 * worktree materialize：列表路径不读正文；持久块只给展示的文件读正文。
 *
 * 计数方式：把条目仓储行、内容仓储行换成计数代理，其余方法原样转给真实仓储。
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  boundWorkplace  } from "../helpers/bound-workplace.js";
import { WorkplaceEval } from "../../src/api/common/workplace/workplace-eval.js";
import type { FillPolicy, InclusionMode, SortField, SortOrder, WorkplaceListRow } from "../../src/api/model/workplace/workplace.js";
import { DEFAULT_WORKPLACE_DIR_RULE } from "../../src/api/model/workplace/default-dir-rule.js";
import type { VfsEntryRule } from "../../src/api/model/vfs/vfs-entry-meta.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import { getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import { SqliteVfsEntryRepository } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";

/** 改目录规则：整份覆盖写到目录条目上（目录条目必须已存在）；没给的字段取默认目录规则，没给 ruleEnabled 视为启用。 */
async function setDirRule(p: { dirPath: string; ruleEnabled?: boolean; sortField?: SortField; sortOrder?: SortOrder; headCount?: number; tailCount?: number; fillPolicy?: FillPolicy }): Promise<void> {
    const rule: VfsEntryRule = { kind: "directory", enabled: p.ruleEnabled ?? true, sortField: p.sortField ?? DEFAULT_WORKPLACE_DIR_RULE.sortField, sortOrder: p.sortOrder ?? DEFAULT_WORKPLACE_DIR_RULE.sortOrder, headCount: p.headCount ?? DEFAULT_WORKPLACE_DIR_RULE.headCount, tailCount: p.tailCount ?? DEFAULT_WORKPLACE_DIR_RULE.tailCount, fillPolicy: p.fillPolicy ?? DEFAULT_WORKPLACE_DIR_RULE.fillPolicy };
    unwrap(await getInternalRow("vfsMetaService").update(p.dirPath, rule));
}

/** 改文件规则：整份覆盖写到文件条目上（文件条目必须已存在）。 */
async function setFileRule(p: { path: string; inclusionMode: InclusionMode }): Promise<void> {
    unwrap(await getInternalRow("vfsMetaService").update(p.path, { kind: "file", inclusionMode: p.inclusionMode }));
}

/** 平铺列表行：经工作区服务评估（读库 + 缓存）后取 DFS 行。 */
async function listRows(rootPath: string): Promise<WorkplaceListRow[]> {
    return WorkplaceEval.buildListRows(unwrap(await getInternalRow("workplaceManager").evaluateRuleView(rootPath)));
}

const calls = {
    queryByPrefixFile: 0,
    queryByPath: 0,
    getActiveFile: 0,
};

const COUNTED_NAMES = ["queryByPrefix", "queryByPath", "getActiveFile"] as const;

/** 把一个仓储行换成计数代理：calls 里登记的方法每次被调都计数，其余原样转给真实仓储。 */
function spyRow(rowName: "vfsEntryRepository" | "vfsContentRepository"): object {
    const row = getInternalRow(rowName);
    const spying = new Proxy(row, {
        get(target, prop) {
            const countName = COUNTED_NAMES.find((name) => name === prop);
            if (countName != null) {
                return (...args: unknown[]) => {
                    const isFilePrefixScan = countName === "queryByPrefix" && (args[0] as { entryKind?: string } | undefined)?.entryKind === "file";
                    if (countName !== "queryByPrefix" || isFilePrefixScan) {
                        calls[countName === "queryByPrefix" ? "queryByPrefixFile" : countName] += 1;
                    }
                    return (target[countName as keyof typeof target] as (...a: unknown[]) => unknown).apply(target, args);
                };
            }
            const value = target[prop as keyof typeof target];
            return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
    });
    registerInternalRow(rowName, spying as never);
    return spying;
}

let spyingInstalled = false;

function createSpyingWorkplaceService(rootPath: string) {
    if (spyingInstalled) {
        return { wt: boundWorkplace(getInternalRow("workplaceManager"), rootPath), calls };
    }
    spyingInstalled = true;
    const entrySpy = spyRow("vfsEntryRepository");
    spyRow("vfsContentRepository");
    // 物化引擎经 repositoryManager 现取条目仓储：按构造器拦一道，条目仓储给计数代理，其余照旧。
    const realManager = getInternalRow("repositoryManager");
    registerInternalRow("repositoryManager", new Proxy(realManager, {
        get(target, prop) {
            if (prop === "get") {
                return (ctor: abstract new (...args: never[]) => unknown) => (ctor === SqliteVfsEntryRepository ? entrySpy : target.get(ctor as never));
            }
            const value = target[prop as keyof typeof target];
            return typeof value === "function" ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
    }) as never);

    const wt = boundWorkplace(getInternalRow("workplaceManager"), rootPath);

    return { wt, calls };
}

novelMasterTestFixture();

describe("worktree materialize", () => {
    it("列表路径从不扫正文、不逐文件点查", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/hidden/a.md`, "A");
        await pvfs.write(`${root}/hidden/b.md`, "B");
        await pvfs.write(`${root}/visible/c.md`, "C");

        createSpyingWorkplaceService(root);
        await setFileRule({
            path: `${root}/visible/c.md`,
            inclusionMode: "show",
        });

        calls.queryByPrefixFile = 0;
        calls.queryByPath = 0;
        calls.getActiveFile = 0;
        const rows = await listRows(root);
        assert.ok(rows.length >= 4);
        assert.equal(calls.queryByPrefixFile, 0);
        assert.equal(calls.queryByPath, 0);
        assert.equal(calls.getActiveFile, 0, "评估只读元信息，正文一次都不读");
    });

    it("filename 档位不读正文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/fn/a.md`, "BODY-A");
        await pvfs.write(`${root}/fn/b.md`, "BODY-B");

        const { wt } = createSpyingWorkplaceService(root);
        await setDirRule({
            dirPath: `${root}/fn`,
            ruleEnabled: true,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "filename",
        });

        calls.queryByPath = 0;
        calls.getActiveFile = 0;
        const block = unwrap(await wt.materializePersistBlock(root));
        assert.equal(calls.queryByPath, 0);
        assert.equal(calls.getActiveFile, 0);
        assert.match(block.workplaceDisplay, /a\.md/);
        assert.match(block.workplaceDisplay, /b\.md/);
        assert.doesNotMatch(block.workplaceDisplay, /BODY-A/);
    });

    it("只给 full / header 档位的文件读正文", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        for (let i = 0; i < 10; i += 1) {
            await pvfs.write(`${root}/batch/f${i}.md`, `body-${i}`);
        }
        await pvfs.write(`${root}/batch/show-a.md`, "FULL-A");
        await pvfs.write(`${root}/batch/show-b.md`, "FULL-B");

        const { wt } = createSpyingWorkplaceService(root);
        await setFileRule({
            path: `${root}/batch/show-a.md`,
            inclusionMode: "show",
        });
        await setFileRule({
            path: `${root}/batch/show-b.md`,
            inclusionMode: "show",
        });
        await setDirRule({
            dirPath: `${root}/batch`,
            headCount: 0,
            tailCount: 0,
            fillPolicy: "hidden",
        });

        calls.queryByPath = 0;
        calls.getActiveFile = 0;
        const block = unwrap(await wt.materializePersistBlock(root));
        assert.equal(
            calls.queryByPath,
            2,
            "only show (full) files read content; auto files hidden",
        );
        assert.equal(calls.getActiveFile, 2, "正文也只读这两份");
        assert.match(block.workplaceDisplay, /show-a\.md/);
        assert.match(block.workplaceDisplay, /show-b\.md/);
    });

    it("renderFileTree 含加载后缀", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const root = `/projects/${project.id}/workplace`;
        await pvfs.write(`${root}/a.md`, "A");
        await pvfs.write(`${root}/b.md`, "B");

        const { wt } = createSpyingWorkplaceService(root);
        await setFileRule({
            path: `${root}/a.md`,
            inclusionMode: "show",
        });

        const fileTree = unwrap(await wt.renderFileTree(root));
        assert.match(fileTree, /a\.md 全部加载/);
    });
});
