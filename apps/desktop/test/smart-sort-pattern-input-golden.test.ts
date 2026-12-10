/**
 * PatternInput 本地拷贝金样测试（service-rules §八 T9 desktop 半件）。
 *
 * PatternInput 是撤出核心包的纯展示件（§一表 25/边界①），desktop 持本地拷贝
 * `shared/logic/smart-sort/parse-pattern-input.ts`，与 mobile 拷贝无共享真源——
 * 本测试用固定输入断言固定输出锁住拷贝漂移。用例值在拷贝落地时从 core 本体
 * 语义逐条固化，改动任何一条断言都意味着有意变更语义，需同步对拍 mobile 拷贝。
 *
 * @module test/smart-sort-pattern-input-golden
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { PatternInput } from "@shared/logic/smart-sort/parse-pattern-input";

describe("PatternInput 本地拷贝金样（parse）", () => {
    it("裸 pattern：不以 / 开头整体作 pattern、flags 空", () => {
        assert.deepEqual(PatternInput.parse("第(\\d+)章"), { pattern: "第(\\d+)章", flags: "" });
        assert.deepEqual(PatternInput.parse("abc"), { pattern: "abc", flags: "" });
        assert.deepEqual(PatternInput.parse(""), { pattern: "", flags: "" });
    });

    it("合法字面量：最右未转义 / 收尾，body/flags 拆出", () => {
        assert.deepEqual(PatternInput.parse("/第(\\d+)章/i"), { pattern: "第(\\d+)章", flags: "i" });
        assert.deepEqual(PatternInput.parse("/[a-z]/g"), { pattern: "[a-z]", flags: "g" });
        assert.deepEqual(PatternInput.parse("/x/gimsuy"), { pattern: "x", flags: "gimsuy" });
        assert.deepEqual(PatternInput.parse("/x/"), { pattern: "x", flags: "" });
    });

    it("body 内转义 / 不截断：\\/ 留在 body", () => {
        assert.deepEqual(PatternInput.parse("/a\\/b/"), { pattern: "a\\/b", flags: "" });
    });

    it("非法字面量降级为裸 pattern：坏 flags / 重复 flags / body 未转义 / / 空 body / 未闭合", () => {
        assert.deepEqual(PatternInput.parse("/x/q"), { pattern: "/x/q", flags: "" });
        assert.deepEqual(PatternInput.parse("/x/ii"), { pattern: "/x/ii", flags: "" });
        assert.deepEqual(PatternInput.parse("/a/b/i"), { pattern: "/a/b/i", flags: "" });
        assert.deepEqual(PatternInput.parse("//"), { pattern: "//", flags: "" });
        assert.deepEqual(PatternInput.parse("/unclosed"), { pattern: "/unclosed", flags: "" });
    });
});

describe("PatternInput 本地拷贝金样（format 与往返）", () => {
    it("format 恒为 /pattern/flags 形态，body 内未转义 / 转义为 \\/", () => {
        assert.equal(PatternInput.format("第(\\d+)章", "i"), "/第(\\d+)章/i");
        assert.equal(PatternInput.format("a/b", "gi"), "/a\\/b/gi");
        assert.equal(PatternInput.format("x", ""), "/x/");
        assert.equal(PatternInput.format("", ""), "//");
    });

    it("往返：不含 / 的 pattern 字面无损；含 / 的 pattern 回读为 \\-转义字面（正则语义等价，本体既定行为）", () => {
        for (const [pattern, flags] of [
            ["第(\\d+)章", "i"],
            ["x", ""],
            ["a\\/b", ""],
        ] as const) {
            const round = PatternInput.parse(PatternInput.format(pattern, flags));
            assert.deepEqual(round, { pattern, flags });
        }
        // "a/b" → format "/a\/b/gi" → parse 回读字面 "a\/b"（\/ 即正则里的 /，匹配行为不变）。
        assert.deepEqual(PatternInput.parse(PatternInput.format("a/b", "gi")), { pattern: "a\\/b", flags: "gi" });
    });
});
