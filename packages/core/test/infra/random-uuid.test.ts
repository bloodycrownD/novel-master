import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  Random  } from "../../src/api/common/util/random.js";

describe("randomUUID", () => {
    it("returns RFC 9562 v7 format（时间有序；isUuidV4 读口已随 v4 退役）", () => {
        const id = Random.uuid();
        // v7：首段是 48 位毫秒时间戳的 hex，第三段版本位固定 7，第四段 variant 为 10xx。
        assert.match(id, /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    });

    it("returns time-ordered values（同毫秒内单调递增，跨毫秒按时间有序）", () => {
        const first = Random.uuid();
        const second = Random.uuid();
        assert.ok(first < second, "UUIDv7 按字符串排序即按生成先后排序");
    });

    it("returns unique values across repeated calls", () => {
        const ids = new Set<string>();
        for (let i = 0; i < 100; i++) {
            ids.add(Random.uuid());
        }
        assert.equal(ids.size, 100);
    });
});
