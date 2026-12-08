/**
 * 技能 ZIP 导出平铺回归（2026-12-06 用户拍板）：管理页「导出 ZIP」的包根直接是
 * SKILL.md 等文件，不再多一层以技能名命名的目录。
 *
 * - 导出走单目录入口 `export({format:'zip', path: <技能目录>})`（mobile 管理页
 *   skills.exportZip 的最终落点），产物条目相对目标目录（VfsZipPath 命名规则），
 *   本文件锁「技能形状的子树导出后包内条目不含顶层目录前缀」；
 * - 反向兼容：SkillZip.preview（新建弹窗导入预检）只认 zip 根的 SKILL.md——
 *   新平铺格式直接满足；带顶层目录的旧形态包 skillMd=null（预检即报「根缺少
 *   SKILL.md」，不存在按「zip 里有一层目录」解析的导入路径，无需兼容改动）。
 */
import { unzipSync } from "fflate";
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { Path } from "@/api/common/path.js";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";
import { DefaultVfsIoService } from "@/api/service/vfs/impl/vfs-io.service.js";
import { SqliteVfsEntryRepository } from "@/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import { SkillsServiceFactory } from "@/api/factory/skills/create-skills-service.js";
import { VfsZipBuild } from "@/internal/domain/component/zip/vfs-zip-build.js";
import { SkillZip } from "@/internal/domain/component/skills/preview-skill-zip.js";

import { getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

function dec(bytes: Uint8Array): string {
    return new TextDecoder().decode(bytes);
}

/** 建一个带辅助文件的技能（SKILL.md + references/x.md），返回目录绝对路径与技能名。 */
async function seedSkillWithAuxFile(): Promise<{dir: string; name: string}> {
    const ctx = getNovelMasterTestContext();
    const skills = SkillsServiceFactory.create(ctx.conn);
    const name = `zip-flat-${testIsolationSuffix()}`;
    const entry = `---\nname: ${name}\ndescription: 平铺导出回归\n---\n\n# 正文\n`;
    unwrap(await skills.writeSkillFile({ domain: "global", name, content: entry }));
    unwrap(await skills.writeSkillFile({ domain: "global", name, path: "references/x.md", content: "辅助文件" }));
    return {dir: unwrap(Path.join(VfsRoots.skillRoot("global"), name)), name};
}

describe("技能 ZIP 导出平铺（包根直接是 SKILL.md）", () => {
    it("技能目录导出：条目不含顶层目录前缀，子目录相对名与目录标记保留", async () => {
        const ctx = getNovelMasterTestContext();
        const {dir: skillDir, name} = await seedSkillWithAuxFile();
        const io = new DefaultVfsIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn));

        const bytes = unwrap(await io.export({ format: "zip", path: skillDir }));
        const entries = Object.keys(unzipSync(bytes)).sort();

        // 包根直接是 SKILL.md；辅助文件带子目录相对名；目录标记保留；没有 `技能名/` 前缀。
        assert.deepEqual(entries, ["SKILL.md", "references/", "references/x.md"]);
        assert.match(dec(unzipSync(bytes)["SKILL.md"]!), /# 正文/);
        assert.equal(dec(unzipSync(bytes)["references/x.md"]!), "辅助文件");
        assert.ok(!entries.some((entry) => entry.startsWith(`${name}/`)), "不得出现以技能名命名的顶层目录");
    });

    it("平铺包再导入：SkillZip.preview 直接读到 SKILL.md（新建弹窗预检正向闭环）", async () => {
        const ctx = getNovelMasterTestContext();
        const {dir: skillDir, name} = await seedSkillWithAuxFile();
        const io = new DefaultVfsIoService(ctx.conn, new SqliteVfsEntryRepository(ctx.conn));

        const bytes = unwrap(await io.export({ format: "zip", path: skillDir }));
        const preview = unwrap(SkillZip.preview(bytes));
        assert.match(preview.skillMd ?? "", /# 正文/);
        assert.equal(preview.name, name);
        assert.equal(preview.description, "平铺导出回归");
        assert.equal(preview.valid, true);
        assert.equal(preview.fileCount, 2);
    });

    it("带顶层目录的旧形态包：预检 skillMd=null（导入预检只认 zip 根 SKILL.md，无需兼容层）", () => {
        const wrapped = VfsZipBuild.build(new Map([["demo/SKILL.md", "---\nname: demo\ndescription: x\n---\n"]]), ["demo/"]);
        const preview = unwrap(SkillZip.preview(wrapped));
        assert.equal(preview.skillMd, null);
        assert.equal(preview.fileCount, 1);
    });
});
