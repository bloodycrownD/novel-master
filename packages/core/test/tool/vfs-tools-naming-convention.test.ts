/**
 * 文件工具的命名约定文案（变更点 29 / M1-41，T-SK4 的约定载体）：
 * write 工具 description 必须让模型每轮可见两条约定——新建技能用合规 name
 * 建目录（displayName 写 frontmatter）、新建智能体定义用 agent-{编号} 文件名。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  FileTools  } from "../../src/internal/domain/manager/tool/vfs/vfs-tools.manager.js";

describe("write 工具命名约定说明（M1-41）", () => {
    const write = FileTools.create().find((t) => t.name === "write");
    it("description 含新建技能约定（合规 name 建目录 + displayName 进 frontmatter）", () => {
        assert.ok(write != null);
        const desc = write.description({} as never);
        assert.match(desc, /小写字母、数字、连字符/);
        assert.match(desc, /\/meta\/skills\//);
        assert.match(desc, /displayName/);
        assert.match(desc, /frontmatter/);
    });
    it("description 含新建智能体定义约定（agent-{编号} 文件名即身份 + name 展示名唯一）", () => {
        assert.ok(write != null);
        const desc = write.description({} as never);
        assert.match(desc, /agent-\{编号\}/);
        assert.match(desc, /\/meta\/agents\//);
        assert.match(desc, /文件名即身份/);
    });
});
