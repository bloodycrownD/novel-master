import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  ChatTokenCount  } from "../../../src/internal/domain/component/tokenizer/count-tokens.js";

/** 可预测的 mock 编码器：token 数 = 文本长度，便于断言包装开销。 */
const lenEncode = (text: string): number => text.length;

describe("countTokens", () => {
    it("非 0301：每条 +3，encode role+content，尾部 +3", () => {
        const count = ChatTokenCount.count(lenEncode, [{ role: "r", content: "abc" }]);
        // 3 + encode("r") + encode("abc") + 3 = 3 + 1 + 3 + 3 = 10
        assert.equal(count, 10);
    });

    it("name 字段额外 encode 并 +1", () => {
        const count = ChatTokenCount.count(lenEncode, [{ role: "r", content: "abc", name: "nn" }]);
        // 3 + 1 + 3 + 2 + 1(perName) + 3 = 13
        assert.equal(count, 13);
    });

    it("0301：每条 +4，name -1，尾部 +3+9", () => {
        const count = ChatTokenCount.count(lenEncode, [{ role: "r", content: "abc", name: "nn" }], "gpt-3.5-turbo-0301");
        // 4 + 1 + 3 + 2 + (-1) + 3 + 9 = 21
        assert.equal(count, 21);
    });

    it("省略 tiktokenModel 时按非 0301 处理", () => {
        const count = ChatTokenCount.count(lenEncode, [{ role: "r", content: "abc" }]);
        assert.equal(count, 10);
    });

    it("空消息列表：仅尾部 +3", () => {
        assert.equal(ChatTokenCount.count(lenEncode, []), 3);
    });
});
