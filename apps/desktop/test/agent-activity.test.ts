import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：原模块级单例换名转发 agentActivityService 已删（方案「行名」表），行名 agentActivity，经登记表取（常驻行，进程内同实例）。
const agentActivity = CoreServices.get("agentActivityService");

describe("agent-activity refcount", () => {
    afterEach(() => {
        while (agentActivity.isActive()) {
            agentActivity.decrement();
        }
    });

    it("increment 后 agentActivity.isActive 为 true", () => {
        agentActivity.increment();
        assert.equal(agentActivity.isActive(), true);
    });

    it("decrement 归零后幂等", () => {
        agentActivity.increment();
        agentActivity.decrement();
        assert.equal(agentActivity.isActive(), false);
        agentActivity.decrement();
        assert.equal(agentActivity.isActive(), false);
    });

    it("多次 decrement 不会下溢", () => {
        agentActivity.decrement();
        agentActivity.decrement();
        assert.equal(agentActivity.isActive(), false);
    });

    it("subscribe 在 0→1 与 1→0 时通知", () => {
        const events: boolean[] = [];
        const unsubscribe = agentActivity.subscribe((active) => {
            events.push(active);
        });

        agentActivity.increment();
        agentActivity.decrement();
        unsubscribe();

        assert.deepEqual(events, [true, false]);
    });

    it("decrement 幂等时不重复通知 false", () => {
        const events: boolean[] = [];
        const unsubscribe = agentActivity.subscribe((active) => {
            events.push(active);
        });

        agentActivity.increment();
        agentActivity.decrement();
        agentActivity.decrement();
        unsubscribe();

        assert.deepEqual(events, [true, false]);
    });
});

