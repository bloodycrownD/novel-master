/**
 * SqliteModelRepository 的 enabled 往返（模型启用开关）：
 * insert / updateByParams / queryById 的 enabled 转码，且 updateByParams（只写
 * 传了值的列）不把关闭状态抹回默认值。
 *
 * @module test/provider/sqlite-model.repository
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SqliteModelRepository } from "../../src/internal/domain/repository/model/impl/sqlite-model.repository.js";
import { SqliteProviderRepository } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  ModelDefaultSettingsFactory  } from "../../src/internal/domain/component/model/model-default-settings.factory.js";
import { Model } from "../../src/api/model/provider/model.js";
import { LlmProvider } from "../../src/api/model/provider/provider.js";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

function makeModel(id: string, providerId: string, options: { enabled?: boolean; modelName?: string } = {}): Model {
    return new Model(
        id,
        providerId,
        "gpt-rt",
        options.modelName ?? "GPT RT",
        ModelDefaultSettingsFactory.of("gpt-rt"),
        options.enabled ?? true,
        1,
        1,
    );
}

async function makeProvider(template: TdbcTemplate): Promise<string> {
    const provider = new LlmProvider("openai", "https://example.com/v1", "RT Provider", {}, {});
    unwrap(await new SqliteProviderRepository(template).insert(provider));
    return provider.id;
}

describe("SqliteModelRepository enabled roundtrip", () => {
    it("insert / queryById 的 enabled 往返（true 与 false 两形态）", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const providerId = await makeProvider(template);
        const repo = new SqliteModelRepository(template);
        unwrap(await repo.insert(makeModel("rt-on", providerId)));
        unwrap(await repo.insert(makeModel("rt-off", providerId, { enabled: false, modelName: "GPT OFF" })));

        assert.equal(unwrap(await repo.queryById({ id: "rt-on" }))?.enabled, true);
        assert.equal(unwrap(await repo.queryById({ id: "rt-off" }))?.enabled, false);
    });

    it("updateByParams 只写传了值的列：只改 modelName 不会把关闭行抹回启用", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const providerId = await makeProvider(template);
        const repo = new SqliteModelRepository(template);
        unwrap(await repo.insert(makeModel("rt-update", providerId, { enabled: false })));

        const existing = unwrap(await repo.queryById({ id: "rt-update" }));
        assert.ok(existing != null);
        unwrap(await repo.updateByParams({ id: existing.id, modelName: "改名后", updatedAtMs: 2 }));
        const after = unwrap(await repo.queryById({ id: "rt-update" }));
        assert.equal(after?.modelName, "改名后");
        assert.equal(after?.enabled, false, "未传 enabled 时不得被抹回默认 true");
    });
});

describe("SqliteModelRepository token estimator 列", () => {
    it("insert 后读出 null；updateByParams 写入再读回一致；没有的行返回 null", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const providerId = await makeProvider(template);
        const repo = new SqliteModelRepository(template);
        unwrap(await repo.insert(makeModel("est-null", providerId)));

        assert.equal(unwrap(await repo.queryEstimatorById("est-null")), null, "新行不带累加器，读出 null");
        assert.equal(unwrap(await repo.queryEstimatorById("est-missing")), null, "没有的行读出 null");

        const state = JSON.stringify({ schemaVersion: 1, fingerprint: "fp", a: [[1, 2]], g: [3, 4], observations: 5 });
        unwrap(await repo.updateByParams({ id: "est-null", tokenEstimatorJson: state, updatedAtMs: 2 }));
        assert.equal(unwrap(await repo.queryEstimatorById("est-null")), state);
    });

    it("updateByParams 只写传了值的列：只改 enabled 不会抹掉已写入的累加器", async () => {
        const template = new TdbcTemplate(getNovelMasterTestContext().conn);
        const providerId = await makeProvider(template);
        const repo = new SqliteModelRepository(template);
        unwrap(await repo.insert(makeModel("est-keep", providerId)));
        const state = JSON.stringify({ schemaVersion: 1, fingerprint: "keep", a: [[7]], g: [8], observations: 9 });
        unwrap(await repo.updateByParams({ id: "est-keep", tokenEstimatorJson: state }));

        unwrap(await repo.updateByParams({ id: "est-keep", enabled: false }));
        assert.equal(unwrap(await repo.queryEstimatorById("est-keep")), state, "未传 tokenEstimatorJson 时不得清掉原值");
        assert.equal(unwrap(await repo.queryById({ id: "est-keep" }))?.enabled, false);
    });
});
