import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SerializationDecode  } from "@/api/common/serialization/decode.js";

import {  freshCore  } from "../helpers/fresh-core.js";
import {  compactionConditionsSchema  } from "../../src/internal/domain/model/compaction-conditions/compaction-conditions.schema.js";
import {  openNovelMasterTestConnection  } from "../helpers/novel-master.js";
import type { SecretStore } from "@/api/driver/sksp.js";

/** 行表 compactionConditions 构造期经 providerModels 行消费 secretStore：补登一个不触盘的假件（本文件用例不读密钥）。 */
function memorySecretStore(): SecretStore {
    const map = new Map<string, string>();
    return {
        async get(ref) {
            return map.get(ref) ?? null;
        },
        async has(ref) {
            return map.has(ref);
        },
        async set(ref, plain) {
            map.set(ref, plain);
        },
        async delete(ref) {
            return map.delete(ref);
        },
    };
}

describe("compaction conditions v3 migration", () => {
    it("v2 KKV read-once migrates to v4 and writes back", async () => {
        const ctx = await openNovelMasterTestConnection();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const kkv = core.get("kkvService");
        const store = core.get("compactionConditionsService");

        await kkv.set(
            "nm-compaction-conditions",
            "policy",
            JSON.stringify({
                schemaVersion: 2,
                enabled: true,
                tokenThreshold: 12000,
                visibleFloor: 20,
            }),
        );

        const first = unwrap(await store.getConditions());
        assert.equal(first?.schemaVersion, 4);
        assert.equal(first?.tokenRatio, 0.8);
        assert.equal(first?.visibleFloor, 20);
        assert.equal(first?.hideStartDepth, 6);
        assert.equal("tokenThreshold" in (first ?? {}), false);

        const raw = unwrap(await kkv.get("nm-compaction-conditions", "policy"));
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        assert.equal(parsed.schemaVersion, 4);
        assert.equal(parsed.hideStartDepth, 6);
        assert.equal(parsed.tokenThreshold, undefined);

        await ctx.conn.close();
    });

    it("v3 KKV read-once migrates to v4 and writes back", async () => {
        const ctx = await openNovelMasterTestConnection();
        const core = freshCore(ctx.conn);
        core.register("secretStore", memorySecretStore());
        const kkv = core.get("kkvService");
        const store = core.get("compactionConditionsService");

        await kkv.set(
            "nm-compaction-conditions",
            "policy",
            JSON.stringify({
                schemaVersion: 3,
                enabled: true,
                tokenRatio: 0.8,
                visibleFloor: 20,
            }),
        );

        const first = unwrap(await store.getConditions());
        assert.equal(first?.schemaVersion, 4);
        assert.equal(first?.tokenRatio, 0.8);
        assert.equal(first?.visibleFloor, 20);
        assert.equal(first?.hideStartDepth, 6);

        const raw = unwrap(await kkv.get("nm-compaction-conditions", "policy"));
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        assert.equal(parsed.schemaVersion, 4);
        assert.equal(parsed.hideStartDepth, 6);

        await ctx.conn.close();
    });

    it("v2 set is rejected", () => {
        // 四期签名：decode 失败沿 Result.err 回传（不再 throw）。
        const r = SerializationDecode.decode(
            { schemaVersion: 2, enabled: true, tokenThreshold: 12000 },
            compactionConditionsSchema,
        );
        assert.equal(r.ok, false);
    });
});
