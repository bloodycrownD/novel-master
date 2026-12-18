import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsToolFilePath  } from "../../src/internal/domain/component/chat/vfs-tool-file-path-resolver.js";

describe("VfsToolFilePath.resolve", () => {
    it("相对路径被拒（「相对路径补 /」宽容入口已随统一路径退役）", () => {
        assert.equal(VfsToolFilePath.resolve("write", { path: "a.md" }), undefined);
        assert.equal(VfsToolFilePath.resolve("write", { path: "notes/a.md" }), undefined);
    });

    it("绝对路径规范化返回", () => {
        assert.equal(VfsToolFilePath.resolve("write", { path: "/x.md" }), "/x.md");
        assert.equal(VfsToolFilePath.resolve("write", { path: "/notes/a.md" }), "/notes/a.md");
    });

    it("vfs.read 前缀剥离后按绝对路径返回", () => {
        assert.equal(VfsToolFilePath.resolve("vfs.read", { path: "/y.md" }), "/y.md");
        // 剥离前缀不复活宽容入口：相对路径依旧被拒
        assert.equal(VfsToolFilePath.resolve("vfs.read", { path: "y.md" }), undefined);
    });

    it("write 首尾空白 trim 后规范化（仅绝对路径）", () => {
        assert.equal(VfsToolFilePath.resolve("write", { path: "  /a.md  " }), "/a.md");
        assert.equal(VfsToolFilePath.resolve("write", { path: "  a.md  " }), undefined);
    });

    it("write 空 path 返回 undefined", () => {
        assert.equal(VfsToolFilePath.resolve("write", { path: "" }), undefined);
    });

    it("write 非法 .. 路径返回 undefined", () => {
        assert.equal(VfsToolFilePath.resolve("write", { path: "/../x" }), undefined);
    });

    it("delete 等非打开工具返回 undefined", () => {
        assert.equal(VfsToolFilePath.resolve("delete", { path: "/a.md" }), undefined);
    });

    it("fs 无 path 返回 undefined", () => {
        assert.equal(VfsToolFilePath.resolve("fs", { command: "ls /" }), undefined);
    });

    it("Bug1: input.file_path 字段名兼容（path 缺失时回退，绝对路径）", () => {
        // 某些 LLM 会用 file_path 而非标准的 path，v1 加兼容兼容。
        assert.equal(
            VfsToolFilePath.resolve("write", { file_path: "/a.md" }),
            "/a.md",
        );
        assert.equal(
            VfsToolFilePath.resolve("edit", { file_path: "/notes/a.md" }),
            "/notes/a.md",
        );
        assert.equal(
            VfsToolFilePath.resolve("vfs.read", { file_path: "/x.md" }),
            "/x.md",
        );
        // 回退同样只收绝对路径
        assert.equal(
            VfsToolFilePath.resolve("write", { file_path: "a.md" }),
            undefined,
        );
    });

    it("Bug1: path 优先于 file_path（两者同在时以 path 为准）", () => {
        assert.equal(
            VfsToolFilePath.resolve("write", { path: "/a.md", file_path: "/b.md" }),
            "/a.md",
        );
    });

    it("Bug1: path 与 file_path 均非字符串时返回 undefined", () => {
        assert.equal(
            VfsToolFilePath.resolve("write", { path: 123, file_path: null }),
            undefined,
        );
    });
});
