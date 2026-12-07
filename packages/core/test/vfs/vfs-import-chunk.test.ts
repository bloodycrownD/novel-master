/**
 * VfsImportChunk.chunkAdaptive 的纯单元测试：不落库，直接驱动生成器并按脚本
 * 回报每片耗时，把快机翻倍 / 慢机减半 / 临界保持 / fixedSize 恒定 / 空输入
 * 五条路径钉死——片大小序列整段写死，算法任何一步改坏都会红。
 *
 * @module test/vfs/vfs-import-chunk
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  VfsImportChunk, ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK  } from "../../src/internal/domain/component/vfs/vfs-import-chunk.js";

/** 分片大小上界（与实现共用常量，防止测试悄悄跟实现漂移）。 */
const CHUNK = ZIP_AND_CARD_IMPORT_TXN_FILE_CHUNK;

/** 把 n 个元素喂给 chunkAdaptive，每片提交后回报固定 elapsed，收集片大小序列。 */
function shardSizes(n: number, elapsed: number, fixedSize?: number): number[] {
    const items = Array.from({length: n}, (_, i) => i);
    const gen = VfsImportChunk.chunkAdaptive(items, CHUNK, fixedSize);
    const sizes: number[] = [];
    let step = gen.next();
    while (!step.done) {
        sizes.push(step.value.length);
        step = gen.next(elapsed);
    }
    return sizes;
}

describe("VfsImportChunk.chunkAdaptive 自适应分片", () => {
    it("快机器：每片回报 1ms ⇒ 首片 8、逐片翻倍到 200 封顶", () => {
        const sizes = shardSizes(1000, 1);
        assert.deepEqual(sizes, [8, 16, 32, 64, 128, 200, 200, 200, 152]);
        assert.equal(sizes.reduce((a, b) => a + b, 0), 1000, "所有片合计必须等于输入个数");
        assert.ok(sizes.every((n) => n <= CHUNK), "没有任何一片超过上限");
    });

    it("慢机器：每片回报 400ms ⇒ 逐片减半到 1 并停在 1", () => {
        assert.deepEqual(shardSizes(20, 400), [8, 4, 2, 1, 1, 1, 1, 1, 1]);
    });

    it("临界：每片回报 30ms（预算一半到预算之间）⇒ 片大小保持不变", () => {
        assert.deepEqual(shardSizes(40, 30), [8, 8, 8, 8, 8]);
    });

    it("fixedSize 传入：忽略回报耗时，片大小恒定", () => {
        assert.deepEqual(shardSizes(450, 1, 200), [200, 200, 50], "1ms 在自适应下会翻倍，fixedSize 必须压住");
        assert.deepEqual(shardSizes(450, 400, 200), [200, 200, 50], "400ms 在自适应下会减半，fixedSize 必须压住");
    });

    it("空数组：直接 done，不产出任何片", () => {
        const gen = VfsImportChunk.chunkAdaptive([], CHUNK);
        const step = gen.next();
        assert.ok(step.done);
        assert.equal(step.value, undefined);
    });
});
