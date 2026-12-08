import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { VfsRoots } from "@/api/model/vfs/vfs-roots.js";

describe("VfsRoots 取根函数（字面量锁定）", () => {
    it("全局两根 + 两域技能根", () => {
        assert.equal(VfsRoots.globalMeta(), "/meta");
        assert.equal(VfsRoots.globalWorkplace(), "/workplace");
        assert.equal(VfsRoots.skillRoot("global"), "/meta/skills");
        assert.equal(VfsRoots.skillRoot("project", "p1"), "/projects/p1/meta/skills");
    });

    it("项目五根（根 / meta / workplace / sessions 目录）", () => {
        assert.equal(VfsRoots.projectRoot("p1"), "/projects/p1");
        assert.equal(VfsRoots.projectMeta("p1"), "/projects/p1/meta");
        assert.equal(VfsRoots.projectWorkplace("p1"), "/projects/p1/workplace");
        assert.equal(VfsRoots.projectSessionsDir("p1"), "/projects/p1/sessions");
    });

    it("会话三根（根 / meta / workplace）", () => {
        assert.equal(VfsRoots.sessionRoot("p1", "s1"), "/projects/p1/sessions/s1");
        assert.equal(VfsRoots.sessionMeta("p1", "s1"), "/projects/p1/sessions/s1/meta");
        assert.equal(VfsRoots.sessionWorkplace("p1", "s1"), "/projects/p1/sessions/s1/workplace");
    });
});

describe("VfsRoots.sessionContextOfPath", () => {
    it("等于会话根或在其之下才返回", () => {
        assert.deepEqual(VfsRoots.sessionContextOfPath("/projects/p1/sessions/s1"), { projectId: "p1", sessionId: "s1" });
        assert.deepEqual(VfsRoots.sessionContextOfPath("/projects/p1/sessions/s1/meta/x"), { projectId: "p1", sessionId: "s1" });
        assert.deepEqual(VfsRoots.sessionContextOfPath("/projects/p1/sessions/s1/workplace/a.md"), { projectId: "p1", sessionId: "s1" });
    });

    it("段边界：目录名不是 `sessions` 的路径不命中", () => {
        assert.equal(VfsRoots.sessionContextOfPath("/projects/p1/sessions2/s1"), null);
        assert.equal(VfsRoots.sessionContextOfPath("/projects/p1/session/s1"), null);
    });

    it("其余形态返回 null（全局 / 项目根 / 结构目录 / 根）", () => {
        assert.equal(VfsRoots.sessionContextOfPath("/"), null);
        assert.equal(VfsRoots.sessionContextOfPath("/projects/p1"), null);
        assert.equal(VfsRoots.sessionContextOfPath("/projects/p1/sessions"), null);
        assert.equal(VfsRoots.sessionContextOfPath("/meta"), null);
        assert.equal(VfsRoots.sessionContextOfPath("/workplace/a.md"), null);
    });
});

describe("VfsRoots.projectIdOfPath", () => {
    it("等于项目根或在项目根之下返回编号", () => {
        assert.equal(VfsRoots.projectIdOfPath("/projects/p1"), "p1");
        assert.equal(VfsRoots.projectIdOfPath("/projects/p1/workplace/a.md"), "p1");
        assert.equal(VfsRoots.projectIdOfPath("/projects/p1/sessions/s1/meta"), "p1");
    });

    it("段边界与其余形态返回 null", () => {
        // `/projects/p1x` 是编号为 p1x 的项目根自身，正常命中
        assert.equal(VfsRoots.projectIdOfPath("/projects/p1x"), "p1x");
        assert.equal(VfsRoots.projectIdOfPath("/projectsx/p1"), null);
        assert.equal(VfsRoots.projectIdOfPath("/projects"), null);
        assert.equal(VfsRoots.projectIdOfPath("/"), null);
        assert.equal(VfsRoots.projectIdOfPath("/meta/skills/x"), null);
    });
});

describe("VfsRoots.relativeToOwningRoot", () => {
    it("会话工作区文件相对会话工作区根", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/sessions/s1/workplace/设定/人物.md"), "设定/人物.md");
    });

    it("会话根自身、会话元数据、项目元数据返回 null（调用方退回文件名）", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/sessions/s1"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/sessions/s1/meta/kv"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/meta/agents/general.yaml"), null);
    });

    it("项目工作区文件相对项目工作区根；项目工作区根自身 null", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/workplace/a.md"), "a.md");
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/workplace"), null);
    });

    it("技能目录两域各相对技能根；技能根自身 null", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/meta/skills/我的技能/SKILL.md"), "我的技能/SKILL.md");
        assert.equal(VfsRoots.relativeToOwningRoot("/meta/skills"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/meta/skills/我的技能/SKILL.md"), "我的技能/SKILL.md");
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/meta/skills"), null);
    });

    it("全局工作区文件相对 `/workplace`；根自身 null", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/workplace/大纲.md"), "大纲.md");
        assert.equal(VfsRoots.relativeToOwningRoot("/workplace"), null);
    });

    it("不属于任何根（结构目录、`/`、非法路径）返回 null", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/sessions"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("not-a-path"), null);
    });

    it("段边界：同前缀兄弟目录不误判", () => {
        assert.equal(VfsRoots.relativeToOwningRoot("/projects/p1/workplacex/a.md"), null);
        assert.equal(VfsRoots.relativeToOwningRoot("/meta/skillsx/x.md"), null);
    });
});

describe("VfsRoots.remapRuleRootAfterRename", () => {
    it("六个业务根各命中自身（等于根）", () => {
        assert.equal(VfsRoots.remapRuleRootAfterRename("/meta"), "/meta");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/workplace"), "/workplace");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/meta"), "/projects/p1/meta");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/workplace"), "/projects/p1/workplace");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions/s1/meta"), "/projects/p1/sessions/s1/meta");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions/s1/workplace"), "/projects/p1/sessions/s1/workplace");
    });

    it("业务根之下的子路径命中所在业务根", () => {
        assert.equal(VfsRoots.remapRuleRootAfterRename("/meta/skills/x/SKILL.md"), "/meta");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/workplace/设定/a.md"), "/projects/p1/workplace");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/meta/skills/x/SKILL.md"), "/projects/p1/meta");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions/s1/workplace/tmp/out.txt"), "/projects/p1/sessions/s1/workplace");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions/s1/meta/kv"), "/projects/p1/sessions/s1/meta");
    });

    it("结构目录与会话根兜底 `/`", () => {
        assert.equal(VfsRoots.remapRuleRootAfterRename("/"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/sessions/s1"), "/");
    });

    it("段边界（有意收紧）：同前缀兄弟路径落兜底 `/`", () => {
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/workplacex"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/projects/p1/metax/a.md"), "/");
        assert.equal(VfsRoots.remapRuleRootAfterRename("/meta/agents/general.yaml"), "/meta");
    });
});
