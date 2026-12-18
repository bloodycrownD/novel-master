/**
 * VfsEntryNameChecker.validate 单测：拍板规则的拒绝用例（控制字符、NUL、纯空白、
 * 首尾空格、`.`/`..`）与放行用例（中文、中间空格、括号、标点、emoji、全角）。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsEntryNameChecker  } from "../../../src/internal/domain/component/vfs/vfs-entry-name-validator.js";

describe("VfsEntryNameChecker.validate", () => {
    describe("拒绝", () => {
        it("换行符（\\n / \\r / \\r\\n）", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("第\n2章"), {
                ok: false,
                reason: {key: "error.vfs.invalid_name.control_chars"},
            });
            assert.equal(VfsEntryNameChecker.validate("第\r2章").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a\r\nb").ok, false);
        });

        it("制表符与其它 C0 控制字符", () => {
            assert.equal(VfsEntryNameChecker.validate("a\tb").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a\u0000b").ok, false);
            assert.equal(VfsEntryNameChecker.validate("\u0001").ok, false);
            assert.equal(VfsEntryNameChecker.validate("结尾\u001f").ok, false);
        });

        it("DEL 与 C1 控制字符（U+007F / U+0080–U+009F）", () => {
            assert.equal(VfsEntryNameChecker.validate("a\u007fb").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a\u0085b").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a\u009fb").ok, false);
        });

        it("Windows 禁止符号 ? / * : \" < > \（? 必须拒绝，不在放行标点里）", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("a?b"), {
                ok: false,
                reason: {key: "error.vfs.invalid_name.forbidden_symbols"},
            });
            assert.equal(VfsEntryNameChecker.validate("a&b=c?d!e").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a*b").ok, false);
            assert.equal(VfsEntryNameChecker.validate('a"b').ok, false);
            assert.equal(VfsEntryNameChecker.validate("a<b").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a>b").ok, false);
            assert.equal(VfsEntryNameChecker.validate("a\b").ok, false);
        });

        it("纯空白名（空串 / 空格 / 全角空格 / 混合）", () => {
            assert.deepEqual(VfsEntryNameChecker.validate(""), {
                ok: false,
                reason: {key: "error.vfs.invalid_name.blank"},
            });
            assert.equal(VfsEntryNameChecker.validate("   ").ok, false);
            assert.equal(VfsEntryNameChecker.validate("\u3000").ok, false);
            assert.equal(VfsEntryNameChecker.validate(" \u3000\t ").ok, false);
        });

        it("首尾空格（半角与全角）", () => {
            assert.deepEqual(VfsEntryNameChecker.validate(" 第2章"), {
                ok: false,
                reason: {key: "error.vfs.invalid_name.edge_spaces"},
            });
            assert.equal(VfsEntryNameChecker.validate("第2章 ").ok, false);
            assert.equal(VfsEntryNameChecker.validate("　第2章").ok, false);
            assert.equal(VfsEntryNameChecker.validate("第2章\u3000").ok, false);
        });

        it(". 与 ..", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("."), {
                ok: false,
                reason: {key: "error.vfs.invalid_name.dotdot"},
            });
            assert.equal(VfsEntryNameChecker.validate("..").ok, false);
        });
    });

    describe("放行", () => {
        it("中文名与中文标点", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("第一章：开端"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("番外·婚礼"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("《主线》"), { ok: true });
        });

        it("中间空格与数字序号", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("第 2 章"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("Chapter 3 Draft"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("⑫⑬"), { ok: true });
        });

        it("括号、方头括号与英文标点", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("【大纲】"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("设定(草稿)"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("notes_v2.final"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("a&b=c!d"), { ok: true });
        });

        it("emoji 与全角字符", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("草稿📝"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("ＦＵＬＬ－ＷＩＤＴＨ"), {
                ok: true,
            });
            assert.deepEqual(VfsEntryNameChecker.validate("！？…—"), { ok: true });
        });

        it("普通 ASCII 与混合", () => {
            assert.deepEqual(VfsEntryNameChecker.validate("outline.md"), { ok: true });
            assert.deepEqual(VfsEntryNameChecker.validate("章2-v3 (修).txt"), { ok: true });
        });
    });
});
