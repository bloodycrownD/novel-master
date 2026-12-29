/**
 * `saved-model-settings-flatten-v1` 存量迁移。
 *
 * 夹具跑在真实 SQLite（BetterSqlite3 内存库）上：先 bootstrap 建出当前的表，种入各代
 * 形态的 settings_json，再执行迁移体，断言改写结果、改写后读得出来、幂等与坏行的处置。
 *
 * @module test/bootstrap/saved-model-settings-flatten-migration
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TdbcOpen } from "@novel-master/core/common";
import { BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import { NovelMasterBootstrap } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { SavedModelSettingsFlattenV1 } from "../../src/internal/bootstrap/schema-migrations/saved-model-settings-flatten-v1.js";
import { ModelSettingsJson } from "../../src/internal/domain/model/provider/model-settings-from-json.js";

const NOW_MS = 1_700_000_000_000;

async function openBootstrappedConn(): Promise<TdbcConnection> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    await conn.execute("INSERT INTO llm_provider (id, protocol, base_url, display_name, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, ?)", ["provider-1", "openai", "https://example.invalid", "Provider", NOW_MS, NOW_MS]);
    return conn;
}

async function insertSavedModel(conn: TdbcConnection, id: string, settingsJson: string): Promise<void> {
    await conn.execute("INSERT INTO llm_saved_model (id, provider_id, vendor_model_id, model_name, settings_json, enabled, created_at_ms, updated_at_ms) VALUES (?, ?, ?, ?, ?, 1, ?, ?)", [
        id,
        "provider-1",
        `vendor/${id}`,
        id,
        settingsJson,
        NOW_MS,
        NOW_MS,
    ]);
}

async function readSettingsJson(conn: TdbcConnection): Promise<Map<string, string>> {
    const rows = await conn.query<{ id: string; settings_json: string }>("SELECT id, settings_json FROM llm_saved_model ORDER BY id");
    return new Map(rows.map((row) => [String(row.id), String(row.settings_json)]));
}

describe("saved-model-settings-flatten-v1 迁移", () => {
    it("各代存量形态都改写成扁平三字段，且改写后读得出来", async () => {
        const conn = await openBootstrappedConn();
        const sampling = { enabled: true };
        const cases: readonly [string, string, unknown][] = [
            ["nested", { schemaVersion: 2, internal: { contextWindowTokens: 200_000 }, generation: { sampling, thinkingLevel: "high" } }, { contextWindowTokens: 200_000, sampling, thinkingLevel: "high" }],
            ["nested-no-thinking", { schemaVersion: 2, internal: { contextWindowTokens: 100_000 }, generation: { sampling: { enabled: false } } }, { contextWindowTokens: 100_000, sampling: { enabled: false }, thinkingLevel: "off" }],
            ["nested-legacy-thinking-on", { schemaVersion: 2, internal: { contextWindowTokens: 1 }, generation: { sampling: { enabled: false }, thinking: { enabled: true } } }, { contextWindowTokens: 1, sampling: { enabled: false }, thinkingLevel: "medium" }],
            ["nested-legacy-key", { schemaVersion: 2, internal: { contextWindowTokens: 1_000, tokenCounterMode: "heuristic" }, generation: { sampling: { enabled: false }, thinkingLevel: "low" } }, { contextWindowTokens: 1_000, sampling: { enabled: false }, thinkingLevel: "low" }],
            ["v1", { schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false } }, { contextWindowTokens: 128_000, sampling: { enabled: false }, thinkingLevel: "off" }],
            ["v1-legacy-key", { schemaVersion: 1, contextWindowTokens: 2, sampling: { enabled: false }, tokenCounterMode: "heuristic" }, { contextWindowTokens: 2, sampling: { enabled: false }, thinkingLevel: "off" }],
            ["flat-legacy-key", { contextWindowTokens: 5, sampling: { enabled: false }, thinkingLevel: "low", tokenCounterMode: "heuristic" }, { contextWindowTokens: 5, sampling: { enabled: false }, thinkingLevel: "low" }],
        ];
        for (const [id, legacy] of cases) {
            await insertSavedModel(conn, id, JSON.stringify(legacy));
        }

        await SavedModelSettingsFlattenV1.up(conn);

        const stored = await readSettingsJson(conn);
        for (const [id, , expected] of cases) {
            const settings = ModelSettingsJson.fromJson(JSON.parse(stored.get(id) ?? "null"));
            assert.ok(settings.ok, `${id} 改写后应能读出：${settings.ok ? "" : settings.error.message}`);
            assert.deepEqual(JSON.parse(stored.get(id) ?? "null"), expected, id);
            assert.equal(settings.value.thinkingLevel, (expected as { thinkingLevel: string }).thinkingLevel, id);
        }
    });

    it("已是目标形态的行与非对象行字节不变，迁移不报错", async () => {
        const conn = await openBootstrappedConn();
        const flat = '{"contextWindowTokens":7,"sampling":{"enabled":false},"thinkingLevel":"off"}';
        await insertSavedModel(conn, "flat", flat);
        await insertSavedModel(conn, "array", "[]");
        await insertSavedModel(conn, "text", '"text"');

        await SavedModelSettingsFlattenV1.up(conn);

        const stored = await readSettingsJson(conn);
        assert.equal(stored.get("flat"), flat);
        assert.equal(stored.get("array"), "[]");
        assert.equal(stored.get("text"), '"text"');
    });

    it("对已迁移的库再跑一遍，每行 settings_json 字节不变（幂等）", async () => {
        const conn = await openBootstrappedConn();
        await insertSavedModel(conn, "nested", JSON.stringify({ schemaVersion: 2, internal: { contextWindowTokens: 200_000 }, generation: { sampling: { enabled: false }, thinkingLevel: "high" } }));
        await insertSavedModel(conn, "v1", JSON.stringify({ schemaVersion: 1, contextWindowTokens: 128_000, sampling: { enabled: false } }));
        await SavedModelSettingsFlattenV1.up(conn);
        const once = await readSettingsJson(conn);

        await SavedModelSettingsFlattenV1.up(conn);

        assert.deepEqual(await readSettingsJson(conn), once);
    });
});
