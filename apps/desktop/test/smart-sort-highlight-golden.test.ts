/**
 * SmartSortHighlight 本地拷贝金样测试（service-rules §八 T9 desktop 半件）。
 *
 * SmartSortHighlight 是撤出核心包的纯展示件（§一表 24/边界①），desktop 持本地
 * 拷贝 `shared/logic/smart-sort/split-smart-sort-highlight-segments.ts`，与 mobile
 * 拷贝无共享真源——本测试用固定输入断言固定输出锁住拷贝漂移。三条语义（原生
 * 偏移不漂移 / 零宽匹配不进段 / 尾段省略）逐条固化，改动任何一条断言都意味着
 * 有意变更语义，需同步对拍 mobile 拷贝。
 *
 * @module test/smart-sort-highlight-golden
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SmartSortHighlight } from "@shared/logic/smart-sort/split-smart-sort-highlight-segments";

describe("SmartSortHighlight 本地拷贝金样（splitSegments）", () => {
    it("无匹配：整段普通段", () => {
        assert.deepEqual(SmartSortHighlight.splitSegments("abc", []), [{ text: "abc", matched: false }]);
    });

    it("原生偏移切分：普通段/匹配段交替", () => {
        assert.deepEqual(SmartSortHighlight.splitSegments("hello world", [{ index: 0, text: "hello" }]), [
            { text: "hello", matched: true },
            { text: " world", matched: false },
        ]);
        assert.deepEqual(SmartSortHighlight.splitSegments("abc", [{ index: 1, text: "b" }]), [
            { text: "a", matched: false },
            { text: "b", matched: true },
            { text: "c", matched: false },
        ]);
    });

    it("重复 match 文本不漂移：偏移决定切分，不重查 indexOf", () => {
        assert.deepEqual(SmartSortHighlight.splitSegments("aaa", [{ index: 1, text: "a" }]), [
            { text: "a", matched: false },
            { text: "a", matched: true },
            { text: "a", matched: false },
        ]);
    });

    it("零宽匹配不进段、不推进游标", () => {
        assert.deepEqual(SmartSortHighlight.splitSegments("abc", [{ index: 1, text: "" }]), [
            { text: "a", matched: false },
            { text: "bc", matched: false },
        ]);
    });

    it("匹配恰在文本结尾：无尾段", () => {
        assert.deepEqual(SmartSortHighlight.splitSegments("abc", [{ index: 0, text: "abc" }]), [
            { text: "abc", matched: true },
        ]);
    });

    it("多 match 依序消费", () => {
        assert.deepEqual(
            SmartSortHighlight.splitSegments("aXbXc", [
                { index: 1, text: "X" },
                { index: 3, text: "X" },
            ]),
            [
                { text: "a", matched: false },
                { text: "X", matched: true },
                { text: "b", matched: false },
                { text: "X", matched: true },
                { text: "c", matched: false },
            ],
        );
    });
});
