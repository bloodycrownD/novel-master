/**
 * AgentAbortRegistry 单测。
 *
 * 覆盖：
 * - T-R1：register / abort / unregister / has 基本语义 + unregister 所有权比对
 *   （不同 controller 实例不删）；
 * - T-R3：隔离性——register 父 + 子两个 sessionId，abort 子不影响父 controller。
 * - T-TS4：tryRegister claim 语义——已注册时返回 false 且**不覆盖**既有
 *   controller（并发硬互斥地基，见 spec D5）。
 *
 * @module test/service/agent/agent-abort-registry.test
 */

import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
// 构造改道（service-rules §5.4）：原 AgentServiceFactory.createAbortRegistry（裸键）
// 撤出后，按「共享 registry + ABORT_KEY.agent 命名空间」新形态装配——键空间不变
// （红线 R6），断言语义逐字保留（门面仍以裸 sessionId 为键）。
import {  AbortRegistry  } from "../../../src/internal/domain/component/abort/abort-scope-registry.js";
import {  createAgentAbortRegistry  } from "../../../src/internal/domain/component/abort/agent-run-abort-registry.js";
import {  AbortScopeFactory  } from "../../../src/internal/domain/component/abort/abort-scope-factory.js";
import {  ABORT_KEY  } from "../../../src/api/model/abort/abort-key.js";

describe("AgentAbortRegistry", () => {
    describe("T-R1 register/abort/unregister/has + 所有权校验", () => {
        it("register 后 has===true；abort 后 controller.signal.aborted===true；unregister 后 has===false", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const controller = new AbortController();

            registry.register("sess-1", controller);
            assert.equal(registry.has("sess-1"), true);

            registry.abort("sess-1");
            assert.equal(controller.signal.aborted, true);

            registry.unregister("sess-1", controller);
            assert.equal(registry.has("sess-1"), false);
        });

        it("unregister 带所有权比对：不同 controller 实例不删", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const first = new AbortController();
            const second = new AbortController();

            registry.register("sess-1", first);
            // 新 run 覆盖了同一 sessionId 的记录。
            registry.register("sess-1", second);
            assert.equal(registry.has("sess-1"), true);

            // 旧 run 走完 finally 反注册：所有权比对不成立，应跳过删除。
            registry.unregister("sess-1", first);
            assert.equal(registry.has("sess-1"), true);

            // 新 run 反注册：所有权比对成立，删除。
            registry.unregister("sess-1", second);
            assert.equal(registry.has("sess-1"), false);
        });

        it("abort / unregister 未注册的 sessionId 静默 no-op", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const controller = new AbortController();

            // 不应抛错。
            registry.abort("unknown");
            registry.unregister("unknown", controller);
            assert.equal(registry.has("unknown"), false);
            // 未注册就 abort，controller 不应被改动。
            assert.equal(controller.signal.aborted, false);
        });

        it("abort 后不删记录，has 仍为 true，直到 unregister 才清", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const controller = new AbortController();

            registry.register("sess-1", controller);
            registry.abort("sess-1");
            // abort 故意不删——交给 finally 的 unregister 删。
            assert.equal(registry.has("sess-1"), true);

            registry.unregister("sess-1", controller);
            assert.equal(registry.has("sess-1"), false);
        });
    });

    describe("T-R3 中断隔离性", () => {
        it("register 父 + 子两个 sessionId，abort 子不影响父 controller 与父注册状态", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const parentController = new AbortController();
            const childController = new AbortController();

            registry.register("parent-session", parentController);
            registry.register("child-session", childController);

            registry.abort("child-session");

            assert.equal(parentController.signal.aborted, false);
            assert.equal(childController.signal.aborted, true);
            assert.equal(registry.has("parent-session"), true);
            assert.equal(registry.has("child-session"), true);
        });
    });

    describe("T-TS4 tryRegister claim（已注册不覆盖）", () => {
        it("首次 claim 返回 true；同 id 二次 claim 返回 false 且原 controller 仍在", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const winner = new AbortController();
            const loser = new AbortController();

            assert.equal(registry.tryRegister("sess-1", winner), true);
            assert.equal(registry.has("sess-1"), true);

            // 二次 claim 必须失败，且不得覆盖 winner。
            assert.equal(registry.tryRegister("sess-1", loser), false);

            // 关键牙齿：abort 命中的仍是 winner——loser 既没被登记、也未被登记成唯一真源。
            registry.abort("sess-1");
            assert.equal(winner.signal.aborted, true);
            assert.equal(loser.signal.aborted, false);
        });

        it("败方 finally 的 unregister 不误删赢家记录（所有权比对）", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const winner = new AbortController();
            const loser = new AbortController();

            registry.tryRegister("sess-1", winner);
            const claimed = registry.tryRegister("sess-1", loser);
            assert.equal(claimed, false);

            // 败方照常走 finally 反注册：所有权不匹配，记录必须原样保留。
            registry.unregister("sess-1", loser);
            assert.equal(registry.has("sess-1"), true);

            // 赢家反注册才真正释放；释放后可再次 claim。
            registry.unregister("sess-1", winner);
            assert.equal(registry.has("sess-1"), false);
            assert.equal(registry.tryRegister("sess-1", loser), true);
        });

        it("tryRegister 不影响既有 register 覆盖语义（两套语义并行）", () => {
            const registry = createAgentAbortRegistry({registry: new AbortRegistry(), key: ABORT_KEY.agent, fromController: (controller) => AbortScopeFactory.fromController(controller)});
            const first = new AbortController();
            const second = new AbortController();

            registry.register("sess-1", first);
            // register 是无条件覆盖：换成 second。
            registry.register("sess-1", second);

            // 此时 tryRegister 依然判为「已占用」，不覆盖 second。
            const third = new AbortController();
            assert.equal(registry.tryRegister("sess-1", third), false);

            registry.abort("sess-1");
            assert.equal(second.signal.aborted, true);
            assert.equal(first.signal.aborted, false);
            assert.equal(third.signal.aborted, false);
        });
    });
});
