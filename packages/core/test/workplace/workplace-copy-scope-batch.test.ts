/**
 * T-WP1②：规则住在条目元信息上，整树复制（project → session，经 sessions.create 的工作区初始化）
 * 时规则随条目一起复制到新前缀（字段逐项一致），源子树不动。
 *
 * 规则表与 copyRules 已退役：规则是条目上的 rule_json，复制走 VfsTreeManager.copy 的
 * 「取源子树条目含规则 → 映射目标路径 → 批插」。旧用例里按条数计的 DELETE / INSERT SQL
 * 计数与「清空目标独有规则」语义都已不存在，故删除。
 *
 * @module test/workplace/workplace-copy-scope-batch
 */
import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  getInternalRow  } from "../helpers/fresh-core.js";
import type { InclusionMode } from "../../src/api/model/workplace/workplace.js";
import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

/** 正文规则与 dirRule/fileRule 辅助同形，便于逐项比对。 */
function dirRule(i: number) {
    return { kind: "directory", enabled: i % 2 === 0, sortField: "name", sortOrder: "asc", headCount: i, tailCount: 50 - i, fillPolicy: "header" } as const;
}

function inclusionMode(i: number): InclusionMode {
    return i % 3 === 0 ? "show" : i % 3 === 1 ? "hide" : "auto";
}

describe("T-WP1 规则随整树复制（project → session）", () => {
    it("50 目录 + 50 文件条目规则：创建会话后全部复制到会话工作区，前缀改写、字段逐项一致，源不动", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const vfsMetaService = getInternalRow("vfsMetaService");
        const FROM = `/projects/${project.id}/workplace`;

        // 在项目工作区造 50 个目录 + 50 个文件，各带规则
        const N = 50;
        for (let i = 0; i < N; i++) {
            await pvfs.write(`${FROM}/dir-${i}/file-${i}.md`, `c-${i}`);
        }
        for (let i = 0; i < N; i++) {
            unwrap(await vfsMetaService.update(`${FROM}/dir-${i}`, dirRule(i)));
            unwrap(await vfsMetaService.update(`${FROM}/dir-${i}/file-${i}.md`, { kind: "file", inclusionMode: inclusionMode(i) }));
        }

        const session = unwrap(await ctx.sessions.create(project.id));
        const TO = `/projects/${project.id}/sessions/${session.id}/workplace`;
        const svfs = ctx.sessionVfs(project.id, session.id);

        const toMetas = unwrap(await svfs.tree(TO));
        const byPath = new Map(toMetas.map((meta) => [meta.path, meta]));
        for (let i = 0; i < N; i++) {
            const dirMeta = byPath.get(`${TO}/dir-${i}`);
            assert.ok(dirMeta != null, `目标应有 ${TO}/dir-${i}`);
            assert.equal(dirMeta.kind, "directory");
            assert.deepEqual(dirMeta.rule, dirRule(i), "dir 规则除前缀外逐字段一致");
            const fileMeta = byPath.get(`${TO}/dir-${i}/file-${i}.md`);
            assert.ok(fileMeta != null, `目标应有 ${TO}/dir-${i}/file-${i}.md`);
            assert.equal(fileMeta.kind, "file");
            assert.deepEqual(fileMeta.rule, { kind: "file", inclusionMode: inclusionMode(i) });
        }
        assert.equal(toMetas.filter((meta) => meta.kind === "directory").length, N, "目标目录数应为 50");
        assert.equal(toMetas.filter((meta) => meta.kind === "file").length, N, "目标文件数应为 50");

        // 源子树不应被复制改动
        const fromMetas = unwrap(await pvfs.tree(FROM));
        assert.equal(fromMetas.filter((meta) => meta.kind === "directory").length, N, "源目录数不变");
        const fromDir = fromMetas.find((meta) => meta.path === `${FROM}/dir-0`);
        assert.ok(fromDir != null);
        assert.deepEqual(fromDir.rule, dirRule(0));
    });

    it("复制是值拷贝：之后改项目条目的规则不影响会话里已复制的规则", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`P-${testIsolationSuffix()}`));
        const pvfs = ctx.projectVfs(project.id);
        const vfsMetaService = getInternalRow("vfsMetaService");
        const FROM = `/projects/${project.id}/workplace`;
        await pvfs.write(`${FROM}/dir/a.md`, "a");
        unwrap(await vfsMetaService.update(`${FROM}/dir/a.md`, { kind: "file", inclusionMode: "show" }));

        const session = unwrap(await ctx.sessions.create(project.id));
        const TO = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await vfsMetaService.update(`${FROM}/dir/a.md`, { kind: "file", inclusionMode: "hide" }));

        const svfs = ctx.sessionVfs(project.id, session.id);
        const copied = unwrap(await svfs.tree(TO)).find((meta) => meta.path === `${TO}/dir/a.md`);
        assert.ok(copied != null);
        assert.deepEqual(copied.rule, { kind: "file", inclusionMode: "show" }, "会话侧规则应保留复制时的值");
    });
});
