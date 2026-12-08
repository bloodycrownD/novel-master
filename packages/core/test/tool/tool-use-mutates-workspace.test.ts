import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  ToolUseMutation  } from "../../src/internal/domain/component/tool/tool-use-mutates-workspace.js";

describe("tool-use-mutates-workspace", () => {
    it("write/edit 视为突变", () => {
        assert.equal(
            ToolUseMutation.any([{ name: "write", input: { path: "/a.txt", content: "x" } }]),
            true,
        );
        assert.equal(
            ToolUseMutation.any([{ name: "edit", input: { path: "/a.txt", old: "a", new: "b" } }]),
            true,
        );
    });

    it("read/glob/grep 不突变工作区", () => {
        assert.equal(ToolUseMutation.any([{ name: "read", input: { path: "/a.txt" } }]), false);
        assert.equal(ToolUseMutation.any([{ name: "glob", input: { pattern: "**/*" } }]), false);
        assert.equal(ToolUseMutation.any([{ name: "grep", input: { pattern: "foo" } }]), false);
    });

    it("fs ls 只读不突变", () => {
        assert.equal(ToolUseMutation.any([{ name: "fs", input: { action: "ls", path: "/" } }]), false);
        assert.equal(
            ToolUseMutation.any([{ name: "fs", input: { action: "ls", path: "/dir", recursive: true } }]),
            false,
        );
    });

    it("fs 写操作突变", () => {
        assert.equal(ToolUseMutation.any([{ name: "fs", input: { action: "rm", path: "/a" } }]), true);
        assert.equal(ToolUseMutation.any([{ name: "fs", input: { action: "mkdir", path: "/d" } }]), true);
        assert.equal(
            ToolUseMutation.any([{ name: "fs", input: { action: "mv", from: "/a", to: "/b" } }]),
            true,
        );
    });

    it("fs 命令解析失败时保守视为突变", () => {
        assert.equal(ToolUseMutation.any([{ name: "fs", input: { action: "bad" } }]), true);
        assert.equal(ToolUseMutation.any([{ name: "fs", input: { action: "" } }]), true);
    });

    it("ToolUseMutation.any 并行任一轮突变即 true", () => {
        assert.equal(
            ToolUseMutation.any([
                { name: "read", input: { path: "/a" } },
                { name: "write", input: { path: "/b", content: "x" } },
            ]),
            true,
        );
        assert.equal(
            ToolUseMutation.any([
                { name: "read", input: { path: "/a" } },
                { name: "grep", input: { pattern: "x" } },
            ]),
            false,
        );
    });
});
