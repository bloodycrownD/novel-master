import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  KkvModelSuggestionRepository  } from "../../src/internal/domain/repository/provider/impl/kkv-model-suggestion.repository.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";


novelMasterTestFixture();

describe("KkvModelSuggestionRepository", () => {
    it("fetch upserts to KKV and provider delete clears key", async () => {
        const ctx = getNovelMasterTestContext();
        // 仓储构造已清空：kkv 经取值属性取登记行 kkvService，测试另取同一行做断言。
        const kkv = freshCore(ctx.conn).get("kkvService");
        const repo = new KkvModelSuggestionRepository();

        await repo.upsert({
            providerId: "openai",
            vendorModelId: "gpt-4o",
            displayName: "GPT-4o",
            stale: false,
            lastSeenAtMs: 1000,
        });
        await repo.upsert({
            providerId: "openai",
            vendorModelId: "gpt-4o-mini",
            displayName: null,
            stale: false,
            lastSeenAtMs: 2000,
        });

        const list = unwrap(await repo.listByProvider("openai"));
        assert.equal(list.length, 2);

        const raw = unwrap(await kkv.get("nm-model-suggestions", "openai"));
        assert.match(raw, /gpt-4o/);

        await repo.markStaleExcept("openai", new Set(["gpt-4o"]));
        const afterStale = unwrap(await repo.listByProvider("openai"));
        const mini = afterStale.find((s) => s.vendorModelId === "gpt-4o-mini");
        assert.equal(mini?.stale, true);

        await repo.deleteByProvider("openai");
        const keys = unwrap(await kkv.listKeys("nm-model-suggestions"));
        assert.ok(!keys.includes("openai"));
    });
});
