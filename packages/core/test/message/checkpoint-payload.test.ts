/**
 * 紧凑检查点记录的 payload 编解码（T-RB4 编码面，spec S-5）。
 *
 * 转义集 = 控制字符 ∪ `%`：`%` → `%25`、`\x1E` → `%1E`、`\x1F` → `%1F`；
 * 解码单遍从左到右、只还原转义集内的三种形态——`%41` 往返不变、字面
 * `%25xx` 往返不变（还原为 `%25xx` 后不再二次解码）。
 *
 * @module test/message/checkpoint-payload
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  CheckpointPayload  } from "../../src/internal/domain/component/message/checkpoint-payload-codec.js";

describe("CheckpointPayload.encode / decode", () => {
    it("基本往返：条目按存储串排序、\\x1E 分隔、version\\x1F路径", () => {
        const { payload, recordHash } = CheckpointPayload.encode([
            { path: "b.md", version: "3" },
            { path: "a/c.md", version: "1" },
        ]);
        assert.equal(payload, ["1\x1Fa/c.md", "3\x1Fb.md"].join("\x1E"));
        assert.equal(recordHash, CheckpointPayload.encode([{ path: "a/c.md", version: "1" }, { path: "b.md", version: "3" }]).recordHash);
        assert.deepEqual(CheckpointPayload.decode(payload), [{ path: "a/c.md", version: "1" }, { path: "b.md", version: "3" }]);
    });

    it("T-RB4：%41 往返不变（% 被转义后，字面 41 是普通字符）", () => {
        const entry = { path: "%41.md", version: "7" };
        const { payload } = CheckpointPayload.encode([entry]);
        // % → %25，其余原样：payload 内出现 %2541
        assert.ok(payload.includes("%2541.md"), `payload 应含转义形态: ${JSON.stringify(payload)}`);
        assert.deepEqual(CheckpointPayload.decode(payload), [entry]);
    });

    it("T-RB4/S-5：字面 %25xx 文件名往返不变（单遍解码不二次展开）", () => {
        const entry = { path: "%25xx.md", version: "2" };
        const { payload } = CheckpointPayload.encode([entry]);
        assert.ok(payload.includes("%2525xx.md"), `payload 应含双重转义形态: ${JSON.stringify(payload)}`);
        assert.deepEqual(CheckpointPayload.decode(payload), [entry]);
    });

    it("T-RB4：控制字符文件名往返不变（\\x1E / \\x1F 按字节编码）", () => {
        const entries = [
            { path: "a\x1Eb.md", version: "4" },
            { path: "a\x1Fc.md", version: "5" },
        ];
        const { payload } = CheckpointPayload.encode(entries);
        // 控制字符已转义，payload 内不再有裸 \x1E/\x1F 出现在路径段
        const pathPart = payload.split("\x1E").map((item) => item.split("\x1F")[1]).join("");
        assert.ok(!pathPart.includes("\x1E") && !pathPart.includes("\x1F"), `路径段不得含裸控制字符: ${JSON.stringify(payload)}`);
        const decoded = CheckpointPayload.decode(payload);
        // 转义后的存储串排序（%1E < %1F），解码按该顺序还原
        assert.deepEqual(decoded, [{ path: "a\x1Eb.md", version: "4" }, { path: "a\x1Fc.md", version: "5" }]);
    });

    it("同树必同 hash、异树异 hash（去重键的确定性）", () => {
        const tree = [{ path: "a.md", version: "1" }, { path: "b.md", version: "2" }];
        const same = CheckpointPayload.encode([...tree].reverse());
        const other = CheckpointPayload.encode([{ path: "a.md", version: "1" }, { path: "b.md", version: "3" }]);
        assert.equal(same.recordHash, CheckpointPayload.encode(tree).recordHash);
        assert.notEqual(other.recordHash, CheckpointPayload.encode(tree).recordHash);
    });

    it("空 payload 与残缺条目按空/丢弃处理，解码有定义", () => {
        assert.deepEqual(CheckpointPayload.decode(""), []);
        // 无 version 前缀的残缺条目整条丢弃，合法条目保留
        const { payload } = CheckpointPayload.encode([{ path: "keep.md", version: "9" }]);
        assert.deepEqual(CheckpointPayload.decode(`broken\x1E${payload}`), [{ path: "keep.md", version: "9" }]);
        assert.deepEqual(CheckpointPayload.decode("9\x1E"), []);
        assert.deepEqual(CheckpointPayload.decode("\x1Enoversion"), []);
    });

    it("T-RB4：未登记的 %XX 转义（如 %ZZ、%2）原样保留，不做宽泛还原", () => {
        // %2X 形态不在转义集（只有 %25/%1E/%1F），单遍扫描原样保留
        const raw = "7\x1Fp%2q%ZZ.md";
        assert.deepEqual(CheckpointPayload.decode(raw), [{ path: "p%2q%ZZ.md", version: "7" }]);
    });
});
