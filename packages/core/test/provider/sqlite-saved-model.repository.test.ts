/**
 * SqliteSavedModelRepository 的 enabled 往返（模型启用开关）：
 * insert / updateById / findById 的 enabled 转码，且 updateById（整行回写）
 * 按读-改-写口径不把 enabled 抹回默认值。
 *
 * @module test/provider/sqlite-saved-model.repository
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SqliteSavedModelRepository } from "../../src/internal/domain/repository/provider/impl/sqlite-saved-model.repository.js";
import { DefaultSavedModelSettings } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import type { SavedModel } from "../../src/api/model/provider/saved-model.js";
import { getNovelMasterTestContext, novelMasterTestFixture } from "../helpers/novel-master-fixture.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  DefaultSavedModelSettings  } from "../../src/internal/domain/manager/provider/default-saved-model-settings.manager.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：DefaultSavedModelSettings 补成类登记内部行 defaultSavedModelSettings，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const defaultSavedModelSettings: DefaultSavedModelSettings = getInternalRow("defaultSavedModelSettings");

novelMasterTestFixture();

const PROVIDER_ID = "prov-enabled-rt";

function savedModelFixture(id: string, overrides: Partial<SavedModel> = {}): SavedModel {
    return {
        id,
        providerId: PROVIDER_ID,
        vendorModelId: "gpt-rt",
        modelName: "GPT RT",
        settings: defaultSavedModelSettings.of("gpt-rt"),
        enabled: true,
        createdAtMs: 1,
        updatedAtMs: 1,
        ...overrides,
    };
}

describe("SqliteSavedModelRepository enabled roundtrip", () => {
    it("insert / findById 的 enabled 往返（true 与 false 两形态）", async () => {
        const conn = getNovelMasterTestContext().conn;
        await conn.execute("INSERT INTO llm_provider ( id, protocol, base_url, display_name, headers_json, is_builtin, created_at_ms, updated_at_ms ) VALUES (?, 'openai', 'https://example.com/v1', 'RT Provider', '{}', 0, 1, 1)", [PROVIDER_ID]);
        const repo = new SqliteSavedModelRepository(conn);
        unwrap(await repo.insert(savedModelFixture("rt-on")));
        unwrap(await repo.insert(savedModelFixture("rt-off", { enabled: false })));

        assert.equal(unwrap(await repo.findById("rt-on"))?.enabled, true);
        assert.equal(unwrap(await repo.findById("rt-off"))?.enabled, false);
    });

    it("updateById 整行回写：读-改-写携带 enabled，不会把关闭行抹回启用", async () => {
        const conn = getNovelMasterTestContext().conn;
        // 与上一条共享 fixture 库：provider 行用 INSERT OR IGNORE 防主键冲突。
        await conn.execute("INSERT OR IGNORE INTO llm_provider ( id, protocol, base_url, display_name, headers_json, is_builtin, created_at_ms, updated_at_ms ) VALUES (?, 'openai', 'https://example.com/v1', 'RT Provider', '{}', 0, 1, 1)", [PROVIDER_ID]);
        const repo = new SqliteSavedModelRepository(conn);
        unwrap(await repo.insert(savedModelFixture("rt-update", { enabled: false })));

        // 读出关闭实体 → 只改 modelName → 整行回写：enabled 保持 false。
        const existing = unwrap(await repo.findById("rt-update"));
        assert.ok(existing != null);
        unwrap(await repo.updateById({ ...existing, modelName: "改名后", updatedAtMs: 2 }));
        const after = unwrap(await repo.findById("rt-update"));
        assert.equal(after?.modelName, "改名后");
        assert.equal(after?.enabled, false, "updateById 不把 enabled 抹回默认 true");
    });
});
