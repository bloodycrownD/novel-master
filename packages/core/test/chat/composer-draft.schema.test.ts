/**
 * composer-draft.schema 单测：正文/附件/确认区间之外，批注（annotates）随整份草稿
 * 一起持久化（T-CD1）：roundtrip、缺省补 []、坏批注逐条丢弃、只有批注也写出 JSON。
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ComposerDraftSchema, type ComposerDraftTokenRange } from "../../src/api/model/chat/composer-draft.schema.js";

/** 对象是否**自有**某个键（区分「键存在但值 undefined」与「键不存在」）。 */
function hasOwn(value: object, key: string): boolean {
    return Object.prototype.hasOwnProperty.call(value, key);
}

/** 构造坏的区间条目（类型系统上仍声称是 TokenRange，模拟带外写入的运行期垃圾）。 */
function asTokenRanges(items: unknown[]): ComposerDraftTokenRange[] {
    return items as unknown as ComposerDraftTokenRange[];
}

/** 标准 ref 附件（roundtrip 用）。 */
const attachFixture = {
    kind: "file" as const,
    path: "/a.md",
};

const annotateFixture = {
    kind: "annotate" as const,
    id: "a1",
    path: "/ch.md",
    originalText: "划词原文",
    userAnnotation: "批注说明",
};

describe("ComposerDraftSchema.decode", () => {
    it("接受仅 ref 附件的草稿（annotates 必填，空批注也要带字段）", () => {
        const decoded = ComposerDraftSchema.decode({
            text: "hello",
            attachments: [attachFixture],
            annotates: [],
        });
        assert.equal(decoded.ok, true);
        if (!decoded.ok) return;
        assert.equal(decoded.value.text, "hello");
        assert.equal(decoded.value.attachments.length, 1);
        assert.deepEqual(decoded.value.attachments[0], attachFixture);
        assert.deepEqual(decoded.value.annotates, []);
    });

    it("规范化剥掉非 ref 附件（批注 / 旧操作记录）", () => {
        const decoded = ComposerDraftSchema.decode({
            text: "keep",
            attachments: [
                annotateFixture,
                { name: "ops", source: "user_ops", type: "text", content: '<action name="write">\n{}\n</action>', action: "write" },
                attachFixture,
            ],
            annotates: [],
        });
        assert.equal(decoded.ok, true);
        if (!decoded.ok) return;
        assert.equal(decoded.value.attachments.length, 1);
        assert.equal(decoded.value.attachments[0]?.path, "/a.md");
    });
});

describe("ComposerDraftSchema.parseJson / serializeJson round-trip", () => {
    it("round-trip 保留正文与 ref 附件", () => {
        const draft = {
            text: "草稿正文",
            attachments: [{ kind: "file" as const, path: "/ref.md" }],
            annotates: [],
        };
        const json = ComposerDraftSchema.serializeJson(draft);
        assert.ok(json != null);
        assert.deepEqual(ComposerDraftSchema.parseJson(json), draft);
        assert.equal(ComposerDraftSchema.serializeJson({ text: "", attachments: [] }), null);
        assert.deepEqual(ComposerDraftSchema.parseJson(null), {
            text: "",
            attachments: [],
            annotates: [],
        });
        assert.deepEqual(ComposerDraftSchema.parseJson("not-json"), {
            text: "",
            attachments: [],
            annotates: [],
        });
    });

    it("serialize 写入前剥掉非 ref 附件", () => {
        const json = ComposerDraftSchema.serializeJson({
            text: "x",
            attachments: [annotateFixture as never, attachFixture],
        });
        assert.ok(json != null);
        const parsed = JSON.parse(json) as {
            attachments: Array<{ kind: string; path: string }>;
        };
        assert.equal(parsed.attachments.length, 1);
        assert.deepEqual(parsed.attachments[0], attachFixture);
    });

    // ---- 逐条降级：正文永不因附件而丢（vestigial 字段硬化，P2 量级）----

    it("CD-1: 非法附件不牵连正文（text 保留）", () => {
        const raw = JSON.stringify({
            text: "我写了一半",
            attachments: [
                {
                    kind: "file",
                    path: "",
                },
            ],
        });
        const result = ComposerDraftSchema.parseJson(raw);
        assert.equal(result.text, "我写了一半", "正文不应因附件非法而丢");
        assert.equal(result.attachments.length, 0, "非法附件应被逐条丢弃");
    });

    it("CD-2: 部分非法附件逐条丢弃且保序", () => {
        const legal1 = { kind: "file", path: "/a.md" };
        const legal2 = { kind: "file", path: "/b.md" };
        const result = ComposerDraftSchema.parseJson(
            JSON.stringify({
                text: "正文还在",
                attachments: [
                    legal1,
                    { kind: "file", path: "" },
                    { kind: "video", path: "/bad2.md" },
                    legal2,
                ],
            }),
        );
        assert.equal(result.text, "正文还在");
        assert.equal(result.attachments.length, 2, "两条合法附件应存活");
        assert.deepEqual(
            result.attachments.map((a) => ("path" in a ? a.path : "")),
            ["/a.md", "/b.md"],
            "存活项应保持输入顺序",
        );
    });

    it("CD-3: 顶层非草稿形状仍整体降级为空草稿（既有行为回归锁）", () => {
        // JSON.parse 失败 / 非对象 / null / 标量 / 数组
        for (const raw of [
            "not-json",
            "null",
            "123",
            '"just-a-string"',
            "[1,2]",
            JSON.stringify({ attachments: [] }),
        ]) {
            assert.deepEqual(
                ComposerDraftSchema.parseJson(raw),
                { text: "", attachments: [], annotates: [] },
                `顶层非草稿形状（${raw}）应整体降级为空草稿`,
            );
        }
        // 非 ref 附件（批注）仍被剥掉
        const stripped = ComposerDraftSchema.parseJson(
            JSON.stringify({
                text: "keep",
                attachments: [
                    annotateFixture,
                    { kind: "file", path: "/a.md" },
                ],
            }),
        );
        assert.equal(stripped.text, "keep");
        assert.deepEqual(
            stripped.attachments.map((a) => ("path" in a ? a.path : "")),
            ["/a.md"],
            "非 ref 附件仍应被剥掉",
        );
    });
});

// ---- T-CA1：确认态 tokenRanges 的 roundtrip / 校验 / 降级口径（D1）----

describe("T-CA1: 草稿 schema 的 tokenRanges roundtrip 与降级口径", () => {
    it("roundtrip：带 tokenRanges 读写后逐字段相等", () => {
        const draft = {
            text: "$技能 尾追",
            attachments: [{ ...attachFixture }],
            tokenRanges: [
                { start: 0, end: 3 },
                { start: 4, end: 6 },
            ],
            annotates: [],
        };
        const json = ComposerDraftSchema.serializeJson(draft);
        assert.ok(json != null);
        assert.deepEqual(ComposerDraftSchema.parseJson(json), draft);
    });

    it("ComposerDraftSchema.decode 拒收非法区间，合法区间放行", () => {
        const badItems: unknown[] = [
            { start: 3, end: 1 }, // start > end
            { start: 2, end: 2 }, // 零长度
            { start: -1, end: 3 }, // 负数
            { start: 1.5, end: 3 }, // 非整数
            { start: "0", end: 3 }, // 非数字
            { start: 0 }, // 缺 end
            null,
            "0-3",
            [0, 3],
        ];
        for (const item of badItems) {
            const result = ComposerDraftSchema.decode({
                text: "x",
                attachments: [],
                tokenRanges: [item],
                annotates: [],
            });
            assert.equal(
                result.ok,
                false,
                `应拒收 ${JSON.stringify(item)}`
            );
        }
        const okResult = ComposerDraftSchema.decode({
            text: "x",
            attachments: [],
            tokenRanges: [{ start: 0, end: 3 }],
            annotates: [],
        });
        assert.equal(okResult.ok, true);
        assert.deepEqual(
            okResult.ok ? okResult.value.tokenRanges : undefined,
            [{ start: 0, end: 3 }]
        );
    });

    it("坏 ranges + 正文 → text/attachments 保留、tokenRanges 降级为 undefined", () => {
        const badRanges: unknown[] = [
            [{ start: 9, end: 3 }],
            [{ start: 4, end: 4 }],
            [{ start: -2, end: 3 }],
            [{ start: 1.5, end: 3 }],
            [{ start: "0", end: 3 }],
            "0-3",
            null,
            [null],
        ];
        for (const tokenRanges of badRanges) {
            const raw = JSON.stringify({
                text: "正文不能丢",
                attachments: [attachFixture],
                tokenRanges,
            });
            const result = ComposerDraftSchema.parseJson(raw);
            assert.equal(
                result.text,
                "正文不能丢",
                `正文应保留（tokenRanges=${JSON.stringify(tokenRanges)}）`
            );
            assert.equal(
                result.attachments.length,
                1,
                `附件应保留（tokenRanges=${JSON.stringify(tokenRanges)}）`
            );
            assert.equal(
                result.tokenRanges,
                undefined,
                `非法 ranges 应降级为 undefined（tokenRanges=${JSON.stringify(tokenRanges)}）`
            );
        }
    });

    it("字段存在但非法 → 结果对象同样无 tokenRanges 自有键", () => {
        const raw = JSON.stringify({
            text: "正文",
            attachments: [],
            tokenRanges: [{ start: 5, end: 1 }],
        });
        const result = ComposerDraftSchema.parseJson(raw);
        assert.equal(
            hasOwn(result, "tokenRanges"),
            false,
            "非法字段不应留下自有键（防 optional 自带 undefined 键打破 deepEqual）"
        );
    });

    it("serialize 过滤非法条目：丢坏条目、其余照写", () => {
        const json = ComposerDraftSchema.serializeJson({
            text: "正文",
            attachments: [],
            tokenRanges: asTokenRanges([
                { start: 0, end: 3 },
                { start: 5, end: 5 }, // 零长度
                { start: 8, end: 4 }, // 逆序
                { start: -1, end: 2 }, // 负数
                { start: 1.5, end: 4 }, // 非整数
                { start: "9", end: 12 }, // 非数字
                null,
                { start: 10, end: 12 },
            ]),
        });
        assert.ok(json != null);
        assert.deepEqual(JSON.parse(json), {
            text: "正文",
            attachments: [],
            tokenRanges: [
                { start: 0, end: 3 },
                { start: 10, end: 12 },
            ],
            annotates: [],
        });
    });

    it("serialize 全非法 → 写 []，不抛错", () => {
        const json = ComposerDraftSchema.serializeJson({
            text: "正文",
            attachments: [],
            tokenRanges: asTokenRanges([null, { start: 3, end: 1 }, "x"]),
        });
        assert.ok(json != null, "落库链不应被坏区间炸成 null");
        assert.deepEqual(JSON.parse(json).tokenRanges, [], "全空写 []");
    });

    it("serialize：undefined 不写字段，[] 照写（undefined ≠ []）", () => {
        const withoutRanges = ComposerDraftSchema.serializeJson({
            text: "手输$foo",
            attachments: [],
        });
        assert.ok(withoutRanges != null);
        assert.equal(
            hasOwn(JSON.parse(withoutRanges) as object, "tokenRanges"),
            false,
            "undefined 语义（允许兜底扫描）不应落成字段"
        );

        const emptyRanges = ComposerDraftSchema.serializeJson({
            text: "手输$foo",
            attachments: [],
            tokenRanges: [],
        });
        assert.ok(emptyRanges != null);
        const parsed = JSON.parse(emptyRanges) as { tokenRanges?: unknown };
        assert.equal(
            hasOwn(parsed, "tokenRanges"),
            true,
            "[] 语义（确认无胶囊）必须落库"
        );
        assert.deepEqual(parsed.tokenRanges, []);
    });

    it("旧 JSON（无 tokenRanges 字段）→ 结果对象无自有键", () => {
        const result = ComposerDraftSchema.parseJson(
            JSON.stringify({ text: "旧草稿", attachments: [] })
        );
        assert.equal(result.text, "旧草稿");
        assert.equal(result.tokenRanges, undefined);
        assert.equal(hasOwn(result, "tokenRanges"), false);
    });

    it("既有清空口径不变：空正文 + 空附件 → null（即使带 ranges）", () => {
        assert.equal(
            ComposerDraftSchema.serializeJson({
                text: "",
                attachments: [],
                tokenRanges: [{ start: 0, end: 3 }],
            }),
            null,
            "空正文空附件的 NULL 口径优先于 ranges"
        );
    });
});

// ---- T-CD1：批注随草稿持久化的契约 ----

describe("T-CD1: 草稿 schema 的 annotates roundtrip 与降级口径", () => {
    it("roundtrip：带批注读写后逐字段相等", () => {
        const draft = {
            text: "正文",
            attachments: [],
            annotates: [{ ...annotateFixture }],
        };
        const json = ComposerDraftSchema.serializeJson(draft);
        assert.ok(json != null);
        assert.deepEqual(ComposerDraftSchema.parseJson(json), draft);
    });

    it("旧 JSON 没有 annotates 字段 → 读侧缺省补 []（自有键存在）", () => {
        const result = ComposerDraftSchema.parseJson(
            JSON.stringify({ text: "旧草稿", attachments: [] }),
        );
        assert.deepEqual(result.annotates, [], "缺省补空数组");
    });

    it("坏批注逐条丢弃、合法批注保序，正文不牵连", () => {
        const result = ComposerDraftSchema.parseJson(JSON.stringify({
            text: "正文不能丢",
            annotates: [
                { ...annotateFixture },
                { id: "", path: "/bad.md", originalText: "x", userAnnotation: "y" },
                { id: "a2", path: "", originalText: "x", userAnnotation: "y" },
                { ...annotateFixture, id: "a3" },
                "not-an-object",
                null,
            ],
        }));
        assert.equal(result.text, "正文不能丢");
        assert.deepEqual(
            result.annotates.map((d) => d.id),
            ["a1", "a3"],
            "坏批注（空 id / 空 path / 非对象 / null）逐条丢弃，合法项保序",
        );
    });

    it("serialize 过滤坏批注；批注非数组读成 []", () => {
        const json = ComposerDraftSchema.serializeJson({
            text: "正文",
            attachments: [],
            annotates: [{ ...annotateFixture }, { id: "bad" } as never],
        });
        assert.ok(json != null);
        assert.deepEqual(JSON.parse(json).annotates, [{ ...annotateFixture }]);

        const nonArray = ComposerDraftSchema.parseJson(JSON.stringify({
            text: "正文",
            annotates: "garbage",
        }));
        assert.deepEqual(nonArray.annotates, [], "非数组批注读成 []");
    });

    it("只有批注的草稿仍写出 JSON（不再按空草稿清行）", () => {
        const json = ComposerDraftSchema.serializeJson({
            text: "",
            attachments: [],
            annotates: [{ ...annotateFixture }],
        });
        assert.ok(json != null, "有批注就不等价清空");
        assert.equal(JSON.parse(json).text, "");
    });

    it("既有清空口径扩展：正文/附件/批注全空 → null", () => {
        assert.equal(
            ComposerDraftSchema.serializeJson({ text: "", attachments: [], annotates: [] }),
            null,
        );
    });
});
