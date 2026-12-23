import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SkillToolRefResolver } from "../../src/internal/domain/component/chat/skill-tool-ref-resolver.js";

describe("resolveSkillToolRefFromInput（tool_use 输入侧解析）", () => {
    it("write 缺省域补 project，携带会话 projectId", () => {
        assert.deepEqual(SkillToolRefResolver.fromInput("skill", { action: "write", name: "demo", content: "x" }, "proj-1"), { domain: "project", projectId: "proj-1", name: "demo" });
    });

    it("edit 显式 global 域：不带 projectId（global 无需定位上下文）", () => {
        assert.deepEqual(SkillToolRefResolver.fromInput("skill", { action: "edit", name: "demo", domain: "global", oldString: "a", newString: "b" }, "proj-1"), { domain: "global", name: "demo" });
    });

    it("read 缺省域返回 undefined——实际命中域只有工具输出知道，等 meta.skillRef", () => {
        assert.equal(SkillToolRefResolver.fromInput("skill", { action: "read", name: "demo" }, "proj-1"), undefined);
    });

    it("read 显式 project 域可解析（pending 卡片也能跳）", () => {
        assert.deepEqual(SkillToolRefResolver.fromInput("skill", { action: "read", name: "demo", domain: "project" }, "proj-1"), { domain: "project", projectId: "proj-1", name: "demo" });
    });

    it("list 无目标技能，返回 undefined", () => {
        assert.equal(SkillToolRefResolver.fromInput("skill", { action: "list" }, "p"), undefined);
    });

    it("非 skill 工具一律返回 undefined", () => {
        assert.equal(SkillToolRefResolver.fromInput("write", { action: "write", name: "demo" }), undefined);
    });

    it("name 缺失返回 undefined；非法 domain 值按缺省回落（镜像工具层默认）", () => {
        assert.equal(SkillToolRefResolver.fromInput("skill", { action: "write" }), undefined);
        // 非法 domain 值在工具 schema 层已被拒；这里防御性按缺省处理（write/edit → project）
        assert.deepEqual(SkillToolRefResolver.fromInput("skill", { action: "write", name: "demo", domain: "team" }), { domain: "project", name: "demo" });
    });

    it("projectId 缺省时 project 域 ref 不带该字段", () => {
        assert.deepEqual(SkillToolRefResolver.fromInput("skill", { action: "write", name: "demo" }), { domain: "project", name: "demo" });
    });
});
