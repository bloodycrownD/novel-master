import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：原模块级单例换名转发 agentActivityService 已删（方案「行名」表），行名 agentActivity，经登记表取（常驻行，进程内同实例）。
const agentActivity = CoreServices.get("agentActivityService");
import { AgentActivityForwarder } from "../src/main/ipc/forward-agent-activity.js";
import { IPC_CHANNELS } from "../shared/ipc-types.js";

describe("forward-agent-activity", () => {
    afterEach(() => {
        while (agentActivity.isActive()) {
            agentActivity.decrement();
        }
    });

    it("refcount 变化时向 renderer 推送 AGENT_ACTIVITY", () => {
        const payloads: Array<{ active: boolean }> = [];
        AgentActivityForwarder.setTarget(() => ({
            send(channel: string, payload: unknown) {
                assert.equal(channel, IPC_CHANNELS.AGENT_ACTIVITY);
                payloads.push(payload as { active: boolean });
            },
        }));
        const detach = AgentActivityForwarder.attach();

        agentActivity.increment();
        agentActivity.decrement();
        detach();

        assert.deepEqual(payloads, [{ active: true }, { active: false }]);
    });
});

