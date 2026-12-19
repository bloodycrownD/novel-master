import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SqliteProviderRepository  } from "../../src/internal/domain/repository/provider/impl/sqlite-provider.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  LlmProvider  } from "../../src/api/model/provider/provider.js";
import {  ProviderChanges  } from "../../src/internal/domain/repository/provider/port/provider.port.js";
import {  unwrap  } from "../helpers/result-unwrap.js";
import {  getNovelMasterTestContext, novelMasterTestFixture  } from "../helpers/novel-master-fixture.js";

novelMasterTestFixture();

const EMPTY_DISPLAY_PROVIDER_ID = "aaaaaaaa-bbbb-4ccc-dddd-eeeeeeeeeeee";
const BLANK_DISPLAY_PROVIDER_ID = "bbbbbbbb-bbbb-4ccc-dddd-eeeeeeeeeeee";
const NOW_MS = 1_700_000_000_000;

/** 直接写入 llm_provider 行，用于模拟脏数据。 */
async function insertProviderRow(
    conn: ReturnType<typeof getNovelMasterTestContext>["conn"],
    id: string,
    displayName: string,
): Promise<void> {
    await conn.execute(
        `INSERT INTO llm_provider ( id, builtin_key, protocol, base_url, display_name, headers_json, body_params_json, is_builtin,
    created_at_ms, updated_at_ms )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
            id,
            null,
            "openai",
            "https://example.com/v1",
            displayName,
            "{}",
            "{}",
            0,
            NOW_MS,
            NOW_MS,
        ],
    );
}

function expectEmptyDisplayNameError(error: unknown, providerId: string): boolean {
    return (
        AppErrorOps.is(error, "PROVIDER_INVALID_ARGUMENT") &&
        error.message.includes("display_name 不得为空") &&
        (error.details as {providerId?: string} | undefined)?.providerId === providerId
    );
}

/** 直接写脏 body_params_json 列，验证读降级。 */
async function updateBodyParamsRaw(
    conn: ReturnType<typeof getNovelMasterTestContext>["conn"],
    id: string,
    raw: string,
): Promise<void> {
    await conn.execute(
        `UPDATE llm_provider SET body_params_json = ? WHERE id = ?`,
        [raw, id],
    );
}

describe("SqliteProviderRepository", () => {
    it("C-1：空 display_name 行 queryById 走 Err（INVALID_ARGUMENT），不得回退 UUID", async () => {
        const ctx = getNovelMasterTestContext();
        await insertProviderRow(ctx.conn, EMPTY_DISPLAY_PROVIDER_ID, "");
        const repo = new SqliteProviderRepository(new TdbcTemplate(ctx.conn));

        const read = await repo.queryById(EMPTY_DISPLAY_PROVIDER_ID);
        assert.ok(!read.ok, "毒行 queryById 应走 Err 通道");
        if (!read.ok) {
            assert.ok(expectEmptyDisplayNameError(read.error, EMPTY_DISPLAY_PROVIDER_ID));
        }
    });

    it("C-1：空白 display_name 行 queryById 走 Err（INVALID_ARGUMENT）", async () => {
        const ctx = getNovelMasterTestContext();
        await insertProviderRow(ctx.conn, BLANK_DISPLAY_PROVIDER_ID, "   ");
        const repo = new SqliteProviderRepository(new TdbcTemplate(ctx.conn));

        const read = await repo.queryById(BLANK_DISPLAY_PROVIDER_ID);
        assert.ok(!read.ok, "毒行 queryById 应走 Err 通道");
        if (!read.ok) {
            assert.ok(expectEmptyDisplayNameError(read.error, BLANK_DISPLAY_PROVIDER_ID));
        }
    });

    it("C-1：空 display_name 行 queryAll 走 Err（INVALID_ARGUMENT），不得回退 UUID", async () => {
        const ctx = getNovelMasterTestContext();
        const badId = "cccccccc-bbbb-4ccc-dddd-eeeeeeeeeeee";
        await insertProviderRow(ctx.conn, badId, "");
        const repo = new SqliteProviderRepository(new TdbcTemplate(ctx.conn));

        const listed = await repo.queryAll();
        assert.ok(!listed.ok, "毒行 queryAll 应走 Err 通道");
        if (!listed.ok) {
            assert.ok(AppErrorOps.is(listed.error, "PROVIDER_INVALID_ARGUMENT"));
            const providerId = (listed.error.details as {providerId?: string} | undefined)?.providerId;
            assert.match(listed.error.message, /display_name 不得为空/);
            assert.match(providerId ?? "", /^[0-9a-f-]{36}$/i);
            assert.notEqual(listed.error.message.trim(), providerId);
        }
    });

    it("B-1：bodyParams round-trip 保留任意 JSON 值（boolean/number/嵌套对象）", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SqliteProviderRepository(new TdbcTemplate(ctx.conn));
        const bodyParams = {
            tool_stream: true,
            top_k: 5,
            nested: { deep: { list: [1, "a", null] } },
            label: "文本",
        };
        const provider = new LlmProvider("openai", "https://example.com/v1", "round-trip", {}, bodyParams);

        unwrap(await repo.insert(provider));
        const read = unwrap(await repo.queryById(provider.id));
        assert.ok(read != null);
        assert.deepEqual(read.bodyParams, bodyParams);

        // update 清空语义：显式空对象写回后读出 {}
        unwrap(await repo.updateByParams(new ProviderChanges({ id: provider.id, bodyParams: {}, updatedAtMs: Date.now() })));
        const cleared = unwrap(await repo.queryById(provider.id));
        assert.ok(cleared != null);
        assert.deepEqual(cleared.bodyParams, {});
    });

    it("B-2：脏 body_params_json（数组根/非 JSON）降级空对象不抛错", async () => {
        const ctx = getNovelMasterTestContext();
        const repo = new SqliteProviderRepository(new TdbcTemplate(ctx.conn));
        const dirtyId = "eeeeeeee-bbbb-4ccc-dddd-eeeeeeeeeeee";
        await insertProviderRow(ctx.conn, dirtyId, "dirty");
        await updateBodyParamsRaw(ctx.conn, dirtyId, "[1,2]");
        const arrRoot = unwrap(await repo.queryById(dirtyId));
        assert.ok(arrRoot != null);
        assert.deepEqual(arrRoot.bodyParams, {});

        await updateBodyParamsRaw(ctx.conn, dirtyId, "not-json");
        const badJson = unwrap(await repo.queryById(dirtyId));
        assert.ok(badJson != null);
        assert.deepEqual(badJson.bodyParams, {});
    });
});
