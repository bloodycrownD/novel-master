import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Errors  } from "../../src/api/common/errors/errors.js";
import {  tCore  } from "../helpers/core-i18n.js";

/** descriptor → 经测试 translator 渲染后的中文文案（key 直读 zh-CN catalog）。 */
function render(error: AppError): string {
    return tCore(Errors.vfsMessageForUser(error));
}

describe("Errors.vfsMessageForUser", () => {
    it("REPLACE_NOT_FOUND 返回中文刷新提示", () => {
        const err = new AppError("VFS_REPLACE_NOT_FOUND", { path: "/projects/proj-1/sessions/sess-1/note.md", oldStringLength: 4, longestCommonSubstring: "", lcsLength: 0, lcsOccurrences: 0, detail: "Replace string not found in /note.md" });
        assert.equal(
            render(err),
            "文件内容已变更，无法应用本次修改。请刷新文件后重新编辑。",
        );
    });

    it("NOT_FOUND 返回中文不存在提示（CONFLICT 已随版本校验下线）", () => {
        const err = new AppError("VFS_NOT_FOUND", {path: "/projects/proj-1/sessions/sess-1/note.md", detail: "Path not found: /note.md"});
        assert.equal(
            render(err),
            "文件不存在或已被删除。",
        );
    });

    it("ALREADY_EXISTS 返回名称不能重复", () => {
        const err = new AppError("VFS_ALREADY_EXISTS", {path: "/projects/proj-1/sessions/sess-1/note.md", detail: "Path already exists: /note.md"});
        assert.equal(
            render(err),
            "名称不能重复",
        );
    });

    it("带 messageKey 的错误优先透传 descriptor（INVALID_NAME 迁移路径）", () => {
        const err = new AppError("VFS_INVALID_NAME", { descriptor: { key: "error.vfs.invalid_name.blank" }, path: "" });
        assert.deepEqual(Errors.vfsMessageForUser(err), {key: "error.vfs.invalid_name.blank"});
    });

    it("VFS 错误码自带文案模板（DIRECTORY_NOT_EMPTY 带路径）", () => {
        const err = new AppError("VFS_DIRECTORY_NOT_EMPTY", {path: "/note.md", detail: "Directory not empty: /note.md"});
        assert.equal(render(err), "目录不为空：/note.md");
    });

    it("FORBIDDEN 返回越界提示并带路径", () => {
        const err = new AppError("VFS_FORBIDDEN", {path: "/projects/p2/meta/skills/x.md", detail: "Path outside allowed scope"});
        assert.equal(render(err), "无权访问该路径（不在允许范围内）：/projects/p2/meta/skills/x.md");
    });

});
