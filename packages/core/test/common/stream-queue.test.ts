import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { StreamQueue } from "../../src/api/common/cancel/stream-queue.js";

describe("StreamQueue", () => {
    it("先 push 后 next 立刻取到", async () => {
        const queue = new StreamQueue<string>();
        queue.push("a");
        queue.push("b");
        assert.deepEqual(await queue.next(), { done: false, value: "a" });
        assert.deepEqual(await queue.next(), { done: false, value: "b" });
    });

    it("next 先等、push 后落定", async () => {
        const queue = new StreamQueue<string>();
        const waiting = queue.next();
        queue.push("a");
        assert.deepEqual(await waiting, { done: false, value: "a" });
    });

    it("close 让等待中的 next 立刻以 done 结束", async () => {
        const queue = new StreamQueue<string>();
        const waiting = queue.next();
        queue.close();
        assert.deepEqual(await waiting, { done: true, value: undefined });
        assert.deepEqual(await queue.next(), { done: true, value: undefined });
    });

    it("close 之后 push 丢弃，已积压的值先取完再结束", async () => {
        const queue = new StreamQueue<string>();
        queue.push("pending");
        queue.close();
        queue.push("dropped");
        assert.deepEqual(await queue.next(), { done: false, value: "pending" });
        assert.deepEqual(await queue.next(), { done: true, value: undefined });
    });
});
