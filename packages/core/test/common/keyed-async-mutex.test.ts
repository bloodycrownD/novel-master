import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { KeyedAsyncMutex } from "../../src/api/common/util/concurrency.js";

const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

describe("KeyedAsyncMutex", () => {
    it("同键按入队顺序依次执行，前一个结束前后一个不起", async () => {
        const mutex = new KeyedAsyncMutex();
        const trace: string[] = [];
        const first = mutex.run("a", async () => { trace.push("1-start"); await tick(); trace.push("1-end"); });
        const second = mutex.run("a", async () => { trace.push("2-start"); await tick(); trace.push("2-end"); });
        const third = mutex.run("a", async () => { trace.push("3-start"); trace.push("3-end"); });
        await Promise.all([first, second, third]);
        assert.deepEqual(trace, ["1-start", "1-end", "2-start", "2-end", "3-start", "3-end"]);
    });

    it("不同键互不等待", async () => {
        const mutex = new KeyedAsyncMutex();
        const trace: string[] = [];
        const slow = mutex.run("a", async () => { trace.push("a-start"); await tick(); trace.push("a-end"); });
        const fast = mutex.run("b", async () => { trace.push("b-start"); trace.push("b-end"); });
        await Promise.all([slow, fast]);
        assert.deepEqual(trace, ["a-start", "b-start", "b-end", "a-end"]);
    });

    it("任务失败不影响同键后面的任务，失败原样抛给调用方", async () => {
        const mutex = new KeyedAsyncMutex();
        const trace: string[] = [];
        const failed = mutex.run("a", async () => { throw new Error("boom"); });
        const next = mutex.run("a", async () => { trace.push("next"); return 7; });
        await assert.rejects(failed, /boom/);
        assert.equal(await next, 7);
        assert.deepEqual(trace, ["next"]);
    });

    it("任务里再入队另一个键不会死锁", async () => {
        const mutex = new KeyedAsyncMutex();
        const result = await mutex.run("a", () => mutex.run("b", () => mutex.run("c", async () => { await tick(); return "deep"; })));
        assert.equal(result, "deep");
    });

    it("大量任务跨键并发时，每个键内部仍保持入队顺序", async () => {
        const mutex = new KeyedAsyncMutex();
        const seen: string[][] = Array.from({ length: 10 }, () => []);
        await Promise.all(Array.from({ length: 200 }, (_, index) => {
            const key = String(index % 10);
            const orderInKey = Math.floor(index / 10);
            return mutex.run(key, async () => { await tick(); seen[Number(key)]!.push(String(orderInKey)); });
        }));
        for (const orders of seen) {
            assert.deepEqual(orders, Array.from({ length: 20 }, (_, index) => String(index)));
        }
    });

    it("每个任务返回自己的结果，不会串到别的任务上", async () => {
        const mutex = new KeyedAsyncMutex();
        const results = await Promise.all(Array.from({ length: 50 }, (_, index) => mutex.run(String(index % 3), async () => { await tick(); return index * 2; })));
        assert.deepEqual(results, Array.from({ length: 50 }, (_, index) => index * 2));
    });

    it("键没有排队者时自动清掉，不会越积越多", async () => {
        const mutex = new KeyedAsyncMutex();
        await Promise.all(Array.from({ length: 50 }, (_, index) => mutex.run(`key-${index}`, () => tick())));
        await tick();
        const tails = (mutex as unknown as { tails: Map<string, Promise<void>> }).tails;
        assert.equal(tails.size, 0);
    });
});
