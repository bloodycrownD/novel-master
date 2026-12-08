/**
 * T-S8：泛化 `AbortRegistry` 的登记/中断/释放语义。
 *
 * 与 `signal-view.test.ts` 区分：那一份测的是裸 `AbortSignal` 的只读适配，
 * 本文件才锁 registry 自身——abort(key) 只取消该 key、unregister 所有权比对、
 * register 覆盖 vs tryRegister 冲突。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";

import {  AbortRegistryFactory  } from "@/internal/domain/component/abort/abort-registry.js";
import {  AbortScopeFactory  } from "@/internal/domain/component/abort/create-abort-scope.js";
import {  ABORT_KEY  } from "@/api/model/abort/abort-key.js";

describe("AbortRegistry 泛化语义（T-S8）", () => {
    it("abort(key) 只取消该 key；其余登记项保持未中断", () => {
        const registry = AbortRegistryFactory.create();
        const backup = AbortScopeFactory.create();
        const sync = AbortScopeFactory.create();
        registry.register(ABORT_KEY.backup("r1"), backup);
        registry.register(ABORT_KEY.cloudSync("local"), sync);

        registry.abort(ABORT_KEY.backup("r1"));

        assert.equal(backup.reason, "user-stop");
        assert.equal(backup.signal.aborted, true);
        assert.equal(sync.reason, null);
        assert.equal(sync.signal.aborted, false);
        // abort 不删登记：删除交给 finally 的 unregister。
        assert.equal(registry.has(ABORT_KEY.backup("r1")), true);
    });

    it("abort(key, reason) 保留显式原因；未登记 key 静默 no-op", () => {
        const registry = AbortRegistryFactory.create();
        const scope = AbortScopeFactory.create();
        registry.register(ABORT_KEY.usageStats("u1"), scope);

        registry.abort("not-registered");
        assert.equal(scope.reason, null);

        registry.abort(ABORT_KEY.usageStats("u1"), "timeout");
        assert.equal(scope.reason, "timeout");
        assert.equal(scope.checkpoint()?.kind, "cancelled");
    });

    it("unregister 所有权比对：旧 scope 的反注册不误删覆盖后的新 scope", () => {
        const registry = AbortRegistryFactory.create();
        const oldScope = AbortScopeFactory.create();
        const newScope = AbortScopeFactory.create();
        registry.register(ABORT_KEY.compaction("s1"), oldScope);
        registry.register(ABORT_KEY.compaction("s1"), newScope);

        registry.unregister(ABORT_KEY.compaction("s1"), oldScope);
        assert.equal(registry.has(ABORT_KEY.compaction("s1")), true);

        registry.unregister(ABORT_KEY.compaction("s1"), newScope);
        assert.equal(registry.has(ABORT_KEY.compaction("s1")), false);
    });

    it("register 覆盖语义：同 key 后写生效，abort 只命中新 scope", () => {
        const registry = AbortRegistryFactory.create();
        const first = AbortScopeFactory.create();
        const second = AbortScopeFactory.create();
        registry.register("same-key", first);
        registry.register("same-key", second);

        registry.abort("same-key");
        assert.equal(first.reason, null);
        assert.equal(second.reason, "user-stop");

        registry.unregister("same-key", first);
        assert.equal(registry.has("same-key"), true);
        registry.unregister("same-key", second);
        assert.equal(registry.has("same-key"), false);
    });

    it("tryRegister 冲突返回 false 且不覆盖既有 scope", () => {
        const registry = AbortRegistryFactory.create();
        const winner = AbortScopeFactory.create();
        const loser = AbortScopeFactory.create();

        assert.equal(registry.tryRegister("k", winner), true);
        assert.equal(registry.tryRegister("k", loser), false);

        // 败方照常走 finally：所有权比对不删赢家。
        registry.unregister("k", loser);
        assert.equal(registry.has("k"), true);
        registry.unregister("k", winner);
        assert.equal(registry.has("k"), false);
        // 释放后可重新 claim。
        assert.equal(registry.tryRegister("k", loser), true);
    });
});
