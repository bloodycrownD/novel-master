/**
 * VfsEntryNameValidator.validate 单测：拍板规则的拒绝用例（控制字符、NUL、纯空白、
 * 首尾空格、`.`/`..`）与放行用例（中文、中间空格、括号、标点、emoji、全角）。
 *
 * 契约翻修：validate 现在返回 `Result<void, AppError<"VFS_INVALID_NAME">>`，
 * 旧 `{ ok, reason: { key } }` 的拒绝理由挪进了 AppError.messageKey（descriptor 透传）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsEntryNameValidator  } from "../../../src/internal/domain/component/vfs/vfs-entry-name.validator.js";

/** 拒绝 + 理由键断言（旧 reason.key 的现居所在 messageKey）。 */
function expectReject(name: string, messageKey: string): void {
    const result = VfsEntryNameValidator.validate(name);
    assert.equal(result.ok, false, `"${name}" 应被拒绝`);
    if (!result.ok) {
        assert.equal(result.error.messageKey, messageKey, `"${name}" 的拒绝理由应为 ${messageKey}`);
    }
}

/** 放行断言。 */
function expectAccept(name: string): void {
    assert.equal(VfsEntryNameValidator.validate(name).ok, true, `"${name}" 应被放行`);
}

describe("VfsEntryNameValidator.validate", () => {
    describe("拒绝", () => {
        it("换行符（\\n / \\r / \\r\\n）", () => {
            expectReject("第\n2章", "error.vfs.invalid_name.control_chars");
            assert.equal(VfsEntryNameValidator.validate("第\r2章").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a\r\nb").ok, false);
        });

        it("制表符与其它 C0 控制字符", () => {
            assert.equal(VfsEntryNameValidator.validate("a\tb").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a\u0000b").ok, false);
            assert.equal(VfsEntryNameValidator.validate("\u0001").ok, false);
            assert.equal(VfsEntryNameValidator.validate("结尾\u001f").ok, false);
        });

        it("DEL 与 C1 控制字符（U+007F / U+0080–U+009F）", () => {
            assert.equal(VfsEntryNameValidator.validate("a\u007fb").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a\u0085b").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a\u009fb").ok, false);
        });

        it("Windows 禁止符号 ? / * : \" < > \\（? 必须拒绝，不在放行标点里）", () => {
            expectReject("a?b", "error.vfs.invalid_name.forbidden_symbols");
            assert.equal(VfsEntryNameValidator.validate("a&b=c?d!e").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a*b").ok, false);
            assert.equal(VfsEntryNameValidator.validate('a"b').ok, false);
            assert.equal(VfsEntryNameValidator.validate("a<b").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a>b").ok, false);
            assert.equal(VfsEntryNameValidator.validate("a\\b").ok, false);
        });

        it("纯空白名（空串 / 空格 / 全角空格 / 混合）", () => {
            expectReject("", "error.vfs.invalid_name.blank");
            assert.equal(VfsEntryNameValidator.validate("   ").ok, false);
            assert.equal(VfsEntryNameValidator.validate("\u3000").ok, false);
            assert.equal(VfsEntryNameValidator.validate(" \u3000\t ").ok, false);
        });

        it("首尾空格（半角与全角）", () => {
            expectReject(" 第2章", "error.vfs.invalid_name.edge_spaces");
            assert.equal(VfsEntryNameValidator.validate("第2章 ").ok, false);
            assert.equal(VfsEntryNameValidator.validate("　第2章").ok, false);
            assert.equal(VfsEntryNameValidator.validate("第2章\u3000").ok, false);
        });

        it(". 与 ..", () => {
            expectReject(".", "error.vfs.invalid_name.dotdot");
            assert.equal(VfsEntryNameValidator.validate("..").ok, false);
        });
    });

    describe("放行", () => {
        it("中文名与中文标点", () => {
            expectAccept("第一章：开端");
            expectAccept("番外·婚礼");
            expectAccept("《主线》");
        });

        it("中间空格与数字序号", () => {
            expectAccept("第 2 章");
            expectAccept("Chapter 3 Draft");
            expectAccept("⑫⑬");
        });

        it("括号、方头括号与英文标点", () => {
            expectAccept("【大纲】");
            expectAccept("设定(草稿)");
            expectAccept("notes_v2.final");
            expectAccept("a&b=c!d");
        });

        it("emoji 与全角字符", () => {
            expectAccept("草稿📝");
            expectAccept("ＦＵＬＬ－ＷＩＤＴＨ");
            expectAccept("！？…—");
        });

        it("普通 ASCII 与混合", () => {
            expectAccept("outline.md");
            expectAccept("章2-v3 (修).txt");
        });
    });
});