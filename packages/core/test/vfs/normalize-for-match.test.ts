import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsEditCalculator  } from "../../src/internal/domain/component/vfs/vfs-edit-calculator.js";

/** 弯引号常量，方便用例阅读。 */
const LDQ = "\u201C"; // “
const RDQ = "\u201D"; // ”
const LSQ = "\u2018"; // ‘
const RSQ = "\u2019"; // ’
/** 日式引号常量。 */
const LCB = "\u300C"; // 「
const RCB = "\u300D"; // 」
const LWCB = "\u300E"; // 『
const RWCB = "\u300F"; // 』
/** 全角空格。 */
const IDSP = "\u3000";

/**
 * 替换定位用的归一化（引号族 → 直引号、全角空格 → 半角空格）。
 * 归一化本身已是替换计算的内部步骤，这里从 VfsEditCalculator.calculate 观察：
 * 文件与 oldString 归一化后相等就能命中，命中后落盘的是原文切片 + newString。
 */

function calculate(content: string, oldString: string, newString = "〔中〕") {
    return VfsEditCalculator.calculate(content, oldString, newString, { path: "/a.md" });
}

describe("替换定位的归一化：字符族映射（全部 1:1）", () => {
    it("弯双引号与直双引号互相命中", () => {
        const result = calculate(`${LDQ}x${RDQ}。`, `"x"`);
        assert.ok(result.ok);
        if (result.ok) {
            assert.equal(result.value.content, `〔中〕。`);
            assert.equal(result.value.replacements, 1);
        }
        assert.ok(calculate(`"x"。`, `${LDQ}x${RDQ}`).ok);
    });

    it("弯单引号与直单引号互相命中", () => {
        assert.ok(calculate(`${LSQ}x${RSQ}。`, `'x'`).ok);
        assert.ok(calculate(`'x'。`, `${LSQ}x${RSQ}`).ok);
    });

    it("日式角引号「」归到直双引号", () => {
        assert.ok(calculate(`${LCB}x${RCB}。`, `"x"`).ok);
        assert.ok(calculate(`"x"。`, `${LCB}x${RCB}`).ok);
    });

    it("日式白角引号『』归到直单引号", () => {
        assert.ok(calculate(`${LWCB}x${RWCB}。`, `'x'`).ok);
        assert.ok(calculate(`'x'。`, `${LWCB}x${RWCB}`).ok);
    });

    it("全角空格与半角空格互相命中", () => {
        assert.ok(calculate(`a${IDSP}b。`, "a b").ok);
        assert.ok(calculate("a b。", `a${IDSP}b`).ok);
    });

    it("无映射字符不改动：写法不同的原文照旧不命中", () => {
        assert.ok(calculate("普通中文 abc 123。", "普通中文 abc 123").ok);
        assert.equal(calculate("普通中文 abc。", "普通中文 abd").ok, false);
        assert.ok(calculate("emoji 👨‍👩‍👧 end。", "👨‍👩‍👧").ok);
    });

    it("混合场景：弯引号 + 日式引号 + 全角空格一起归一化", () => {
        const content = `${LDQ}你${IDSP}好${RDQ}${LCB}嗨${RCB}`;
        assert.ok(calculate(content, `"你 好""嗨"`).ok);
    });
});

describe("替换定位的归一化：不变量（严格 1:1）", () => {
    const samples = [
        `${LDQ}${RDQ}${LSQ}${RSQ}`,
        `${LCB}${RCB}${LWCB}${RWCB}`,
        `a${IDSP}b`,
        "普通中文",
        `emoji ${LWCB}👨‍👩‍👧${RWCB} end`,
    ];

    it("归一化保持码元数：命中段两侧的原文切片不串位", () => {
        // 每个样本整体命中（原文与 oldString 相同），替换后应只剩前缀 + newString + 后缀。
        for (const s of samples) {
            const result = calculate(`前${s}后`, s, "#");
            assert.ok(result.ok, `应命中: ${s}`);
            if (result.ok) {
                assert.equal(result.value.content, "前#后", `切片位置错了: ${s}`);
            }
        }
    });

    it("映射字符混在命中段中间时，命中段长度按原文算", () => {
        const result = calculate(`${LCB}一${IDSP}二${RCB}尾`, `"一 二"`, "X");
        assert.ok(result.ok);
        if (result.ok) {
            assert.equal(result.value.content, "X尾");
        }
    });

    it("oldString 为空串不算命中", () => {
        const result = VfsEditCalculator.calculate("任意原文", "", "X", { path: "/a.md" });
        assert.equal(result.ok, false);
        if (!result.ok) {
            assert.equal(result.error.key, "VFS_REPLACE_NOT_FOUND");
        }
    });
});

describe("替换定位的归一化：边界（省略号不归一化）", () => {
    it("省略号 …… 与 ... 不互相命中", () => {
        assert.equal(calculate("等一下……", "...").ok, false);
        assert.ok(calculate("等一下……", "……").ok);
        assert.ok(calculate("...", "...").ok);
    });
});
