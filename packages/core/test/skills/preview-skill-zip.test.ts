/**
 * SkillZip.parse：技能 zip 预检（新建弹窗预填）。
 *
 * - 根 SKILL.md 存在：提取 name/description 与文件清单；
 * - front matter 无效：valid=false、字段可空但 skillMd 保留（调用方可补全后重建）；
 * - 根无 SKILL.md：skillMd=null（调用方报「zip 根缺少 SKILL.md」）；
 * - 目录标记条目不进 files（旧 SkillZipScanner.preview 的 fileCount 口径即 files.length）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  ZipBuild  } from "../../src/api/common/zip/zip-build.js";
import {  SkillZip  } from "../../src/api/model/skills/skill-zip.js";
import { unwrap } from "../helpers/result-unwrap.js";

function zipOf(files: Record<string, string>, dirs: string[] = []): Uint8Array {
    return ZipBuild.build(new Map(Object.entries(files)), dirs);
}

describe("SkillZip.parse", () => {
    it("根含 SKILL.md：提取 front matter 元数据与文件数（目录条目不计）", async () => {
        const bytes = zipOf(
            {
                "SKILL.md": "---\nname: demo\ndescription: 演示技能\n---\n# 正文",
                "references/x.md": "辅助",
            },
            ["references"],
        );
        const info = unwrap(await SkillZip.parse(bytes));
        assert.equal(info.name, "demo");
        assert.equal(info.description, "演示技能");
        assert.equal(info.valid, true);
        assert.equal(info.files.length, 2);
        assert.match(info.skillMd ?? "", /# 正文/);
    });

    it("front matter 无效：valid=false，name/description 可空但 skillMd 保留", async () => {
        const bytes = zipOf({"SKILL.md": "# 没有 front matter"});
        const info = unwrap(await SkillZip.parse(bytes));
        assert.equal(info.valid, false);
        assert.equal(info.name, null);
        assert.equal(info.description, null);
        assert.match(info.skillMd ?? "", /没有 front matter/);
        assert.equal(info.files.length, 1);
    });

    it("zip 根缺少 SKILL.md：skillMd=null（嵌套目录不算根）", async () => {
        const bytes = zipOf({"demo/SKILL.md": "---\nname: demo\n---\n"});
        const info = unwrap(await SkillZip.parse(bytes));
        assert.equal(info.skillMd, null);
        assert.equal(info.name, null);
        assert.equal(info.files.length, 1);
    });

    it("description 含冒号等特殊字符可正常提取（YAML 双引号标量）", async () => {
        const bytes = zipOf({
            "SKILL.md": '---\nname: demo\ndescription: "含: 冒号 与 引号"\n---\n',
        });
        const info = unwrap(await SkillZip.parse(bytes));
        assert.equal(info.description, "含: 冒号 与 引号");
    });
});