/**
 * Skills IPC handlers：真实 DB 集成测（新建/清单/合并视图/更新/删除/
 * 辅助文件/校验拒绝）。
 *
 * 旧注册表时代的 write/list/read/toggle/move/updateInfo 入口已退役，本文件
 * 锁新契约：disabled 活在 SKILL.md front matter（update 携带）、改名与跨范围
 * 移动统一走 update、query 恒域显式、内置技能靠查重拦截新建。
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { VfsRoots } from "@novel-master/core/model/vfs";
import type { SkillDto } from "../shared/ipc-types.js";
import { SkillDoc, SkillDtoCodec } from "../shared/logic/skills.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { Skills } from "../src/main/ipc/handlers/skills.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

/** renderer 新建技能的入口（NewSkillModal）同款：模板 source → 实体 → DTO。 */
function skillDto(
    name: string,
    description: string,
    domain: "global" | "project",
    projectId: string | null,
    disabled = false,
): SkillDto {
    const source = SkillDoc.create(name, description, null, "desktop");
    const entity = SkillDtoCodec.fromSource({ name, domain, projectId, version: null, source });
    return { ...SkillDtoCodec.to(entity), disabled };
}

describe("skills IPC handlers", () => {
    let tempDir: string;
    let projectId: string;
    let otherProjectId: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-skills-"));

        const project = await Projects.create({ name: "skills-ipc" });
        assert.equal(project.ok, true);
        if (!project.ok) {
            return;
        }
        projectId = project.data.id;

        const other = await Projects.create({ name: "skills-ipc-other" });
        assert.equal(other.ok, true);
        if (other.ok) {
            otherProjectId = other.data.id;
        }

        // 项目技能 foo（后置全局同名副本，验证覆盖合并）
        const insertProject = await Skills.insert({
            skill: skillDto("foo", "项目域技能", "project", projectId),
        });
        assert.equal(insertProject.ok, true);
        // 全局技能 bar + 同名 foo
        for (const [name, desc] of [
            ["bar", "全局技能"],
            ["foo", "全局同名技能"],
        ] as const) {
            const res = await Skills.insert({ skill: skillDto(name, desc, "global", null) });
            assert.equal(res.ok, true);
        }
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("query 按域返回清单（含有效性）", async () => {
        const globalList = await Skills.query({ domain: "global" });
        assert.equal(globalList.ok, true);
        if (!globalList.ok) {
            return;
        }
        // 测试库 bootstrap 种入内置技能 agent-config，清单含它属预期
        assert.deepEqual(
            globalList.data.map((s) => s.name).sort(),
            ["agent-config", "bar", "foo"],
        );
        const foo = globalList.data.find((s) => s.name === "foo");
        assert.ok(foo);
        assert.equal(foo!.valid, true);
        assert.equal(foo!.disabled, false);

        const projectList = await Skills.query({
            domain: "project",
            projectId,
        });
        assert.equal(projectList.ok, true);
        if (projectList.ok) {
            assert.deepEqual(
                projectList.data.map((s) => s.name),
                ["foo"],
            );
        }
    });

    it("effective 合并视图：同名项目副本覆盖并标 overridden", async () => {
        const res = await Skills.effective({ projectId });
        assert.equal(res.ok, true);
        if (!res.ok) {
            return;
        }
        // 含 bootstrap 种入的内置技能 agent-config（global 有效）
        assert.deepEqual(
            res.data.map((s) => s.name),
            ["agent-config", "bar", "foo"],
        );
        const foo = res.data.find((s) => s.name === "foo")!;
        assert.equal(foo.domain, "project");
        assert.equal(foo.overridden, true);
        assert.equal(foo.valid, true);
        const bar = res.data.find((s) => s.name === "bar")!;
        assert.equal(bar.domain, "global");
        assert.equal(bar.overridden, false);
    });

    it("query 显式 domain 读原件 source", async () => {
        const projectRead = await Skills.query({
            domain: "project",
            projectId,
            name: "foo",
        });
        assert.equal(projectRead.ok, true);
        if (projectRead.ok) {
            assert.equal(projectRead.data.length, 1);
            assert.equal(projectRead.data[0]!.domain, "project");
            assert.match(projectRead.data[0]!.source ?? "", /项目域技能/);
        }

        const globalRead = await Skills.query({ domain: "global", name: "foo" });
        assert.equal(globalRead.ok, true);
        if (globalRead.ok) {
            assert.equal(globalRead.data.length, 1);
            assert.equal(globalRead.data[0]!.domain, "global");
            assert.match(globalRead.data[0]!.source ?? "", /全局同名技能/);
        }
    });

    it("update 禁用往返：front matter status 随 DTO，合并视图保留禁用条目", async () => {
        const current = await Skills.query({ domain: "global", name: "bar" });
        assert.equal(current.ok, true);
        if (!current.ok) {
            return;
        }
        const barDto = current.data[0]!;

        const off = await Skills.update({
            location: { domain: "global", name: "bar" },
            skill: { ...barDto, disabled: true },
        });
        assert.equal(off.ok, true);

        const disabledQuery = await Skills.query({ domain: "global", name: "bar" });
        assert.equal(disabledQuery.ok, true);
        if (disabledQuery.ok) {
            assert.equal(disabledQuery.data[0]!.disabled, true);
            assert.match(disabledQuery.data[0]!.source ?? "", /status: "disabled"/);
        }

        // 合并视图不过滤禁用条目：禁用状态取自技能文件自身的 front matter
        const disabledView = await Skills.effective({ projectId });
        assert.equal(disabledView.ok, true);
        if (disabledView.ok) {
            const bar = disabledView.data.find((s) => s.name === "bar");
            assert.ok(bar != null, "禁用条目仍应出现在合并视图");
            assert.equal(bar!.disabled, true);
        }

        const on = await Skills.update({
            location: { domain: "global", name: "bar" },
            skill: { ...barDto, disabled: false },
        });
        assert.equal(on.ok, true);
        const restored = await Skills.query({ domain: "global", name: "bar" });
        assert.equal(restored.ok, true);
        if (restored.ok) {
            assert.equal(restored.data[0]!.disabled, false);
        }
    });

    it("insert 校验：project 域缺 projectId 返回 SKILL_MISSING_PROJECT_ID；非法技能名返回 SKILL_INVALID_NAME", async () => {
        const missingProject = await Skills.insert({
            skill: skillDto("nope", "缺项目编号", "project", null),
        });
        assert.equal(missingProject.ok, false);
        if (!missingProject.ok) {
            assert.equal(missingProject.error.code, "SKILL_MISSING_PROJECT_ID");
        }

        const badName = await Skills.insert({
            skill: { ...skillDto("valid-name", "非法名", "global", null), name: "has space" },
        });
        assert.equal(badName.ok, false);
        if (!badName.ok) {
            assert.equal(badName.error.code, "SKILL_INVALID_NAME");
        }
    });

    it("remove 后清单与合并视图同步移除；再删不存在的返回 SKILL_NOT_FOUND", async () => {
        const insert = await Skills.insert({
            skill: skillDto("foo", "其他项目技能", "project", otherProjectId),
        });
        assert.equal(insert.ok, true);

        const removed = await Skills.remove({
            domain: "project",
            projectId: otherProjectId,
            name: "foo",
        });
        assert.equal(removed.ok, true);

        const afterDelete = await Skills.query({
            domain: "project",
            projectId: otherProjectId,
        });
        assert.equal(afterDelete.ok, true);
        if (afterDelete.ok) {
            assert.equal(afterDelete.data.length, 0);
        }

        const again = await Skills.remove({
            domain: "project",
            projectId: otherProjectId,
            name: "foo",
        });
        assert.equal(again.ok, false);
        if (!again.ok) {
            assert.equal(again.error.code, "SKILL_NOT_FOUND");
            assert.equal(again.error.message, "技能不存在：foo");
        }
    });

    it("insert 携带辅助文件落盘（经统一 VFS 树读回）", async () => {
        const insert = await Skills.insert({
            skill: skillDto("aux", "带辅助文件", "project", projectId),
            files: [{ path: "references/x.md", content: "辅助内容" }],
        });
        assert.equal(insert.ok, true);

        // 技能域不再提供文件清单/读取入口，辅助文件经 VFS 统一树观测
        const read = await Vfs.read({
            path: `${VfsRoots.skillRoot("project", projectId)}/aux/references/x.md`,
        });
        assert.equal(read.ok, true);
        if (read.ok) {
            assert.equal(read.data.content, "辅助内容");
        }
    });

    it("update 改名：目录迁移并同步 front matter，旧名消失；仅改描述不动目录", async () => {
        const current = await Skills.query({ domain: "global", name: "bar" });
        assert.equal(current.ok, true);
        if (!current.ok) {
            return;
        }
        const barDto = current.data[0]!;

        // 改名：新名可读且 front matter name 同步；旧名查无（query 按名返回空清单）
        const renamed = await Skills.update({
            location: { domain: "global", name: "bar" },
            skill: { ...barDto, name: "bar-renamed" },
        });
        assert.equal(renamed.ok, true);

        const readNew = await Skills.query({ domain: "global", name: "bar-renamed" });
        assert.equal(readNew.ok, true);
        if (!readNew.ok) {
            return;
        }
        assert.equal(readNew.data.length, 1);
        assert.match(readNew.data[0]!.source ?? "", /name: "bar-renamed"/);
        assert.equal(readNew.data[0]!.valid, true);

        const readOld = await Skills.query({ domain: "global", name: "bar" });
        assert.equal(readOld.ok, true);
        if (readOld.ok) {
            assert.equal(readOld.data.length, 0, "旧名不应再有技能");
        }

        // 仅改描述：目录不迁（同名可读）、description 更新
        const descRes = await Skills.update({
            location: { domain: "global", name: "bar-renamed" },
            skill: { ...readNew.data[0]!, description: "改过的描述" },
        });
        assert.equal(descRes.ok, true);
        const list = await Skills.query({ domain: "global" });
        assert.equal(list.ok, true);
        if (list.ok) {
            const item = list.data.find((s) => s.name === "bar-renamed");
            assert.ok(item != null);
            assert.equal(item!.description, "改过的描述");
        }
    });

    it("update 撞名与内置技能新建拒绝：错误码与中文文案透传", async () => {
        const current = await Skills.query({ domain: "global", name: "bar-renamed" });
        assert.equal(current.ok, true);
        if (!current.ok) {
            return;
        }

        // 域内撞名：SKILL_ALREADY_EXISTS（core 事务内错误解包后仍透传）
        const dup = await Skills.update({
            location: { domain: "global", name: "bar-renamed" },
            skill: { ...current.data[0]!, name: "foo" },
        });
        assert.equal(dup.ok, false);
        if (!dup.ok) {
            assert.equal(dup.error.code, "SKILL_ALREADY_EXISTS");
            // IPC 边界 formatIpcError 经 userMessageOf + coreT 解析回中文。
            assert.equal(dup.error.message, "目标范围已存在同名技能：foo");
        }

        // 内置技能 agent-config 已由 bootstrap 种入：查重拦截二次新建
        // （旧的 BUILTIN_SKILL_RENAME 专属改名保护已随注册表退役）
        const builtinInsert = await Skills.insert({
            skill: skillDto("agent-config", "内置占位", "global", null),
        });
        assert.equal(builtinInsert.ok, false);
        if (!builtinInsert.ok) {
            assert.equal(builtinInsert.error.code, "SKILL_ALREADY_EXISTS");
            assert.equal(builtinInsert.error.message, "已存在同名技能：agent-config");
        }
    });

    it("update 跨范围移动：项目 → 全局，禁用状态随内容迁移，撞名错误码透传", async () => {
        // 造一个禁用状态的项目技能，搬去 global：项目清单消失、全局清单出现且仍禁用
        const insert = await Skills.insert({
            skill: skillDto("movable", "待搬技能", "project", projectId, true),
        });
        assert.equal(insert.ok, true);

        const current = await Skills.query({ domain: "project", projectId, name: "movable" });
        assert.equal(current.ok, true);
        if (!current.ok) {
            return;
        }
        assert.equal(current.data[0]!.disabled, true, "insert 应按 DTO 写入 status: disabled");

        const moved = await Skills.update({
            location: { domain: "project", projectId, name: "movable" },
            skill: { ...current.data[0]!, domain: "global", projectId: null },
        });
        assert.equal(moved.ok, true);

        const projectList = await Skills.query({ domain: "project", projectId });
        assert.equal(projectList.ok, true);
        if (projectList.ok) {
            assert.equal(
                projectList.data.find((s) => s.name === "movable"),
                undefined,
                "源范围清单不应再有该技能",
            );
        }
        const globalList = await Skills.query({ domain: "global", name: "movable" });
        assert.equal(globalList.ok, true);
        if (globalList.ok) {
            const item = globalList.data.find((s) => s.name === "movable");
            assert.ok(item != null, "搬移后应出现在全局清单");
            assert.equal(item!.disabled, true, "禁用状态应随内容迁移到目标范围");
        }

        // 目标撞名：SKILL_ALREADY_EXISTS，中文文案透传；源技能原样
        await Skills.insert({ skill: skillDto("clash-mv", "撞名源", "project", projectId) });
        await Skills.insert({ skill: skillDto("clash-mv", "全局占位", "global", null) });
        const clashSrc = await Skills.query({ domain: "project", projectId, name: "clash-mv" });
        assert.equal(clashSrc.ok, true);
        if (!clashSrc.ok) {
            return;
        }
        const clash = await Skills.update({
            location: { domain: "project", projectId, name: "clash-mv" },
            skill: { ...clashSrc.data[0]!, domain: "global", projectId: null },
        });
        assert.equal(clash.ok, false);
        if (!clash.ok) {
            assert.equal(clash.error.code, "SKILL_ALREADY_EXISTS");
            assert.equal(clash.error.message, "目标范围已存在同名技能：clash-mv");
        }
        const sourceIntact = await Skills.query({ domain: "project", projectId, name: "clash-mv" });
        assert.equal(sourceIntact.ok, true);
        if (sourceIntact.ok) {
            assert.match(sourceIntact.data[0]!.source ?? "", /撞名源/);
        }
    });
});