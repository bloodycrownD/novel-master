/**
 * T-FC1：FileCacheRepository / StreamMetricsRepository（session kkv 域仓储）读写清。
 *
 * 域名收敛进仓储私有常量后的行为契约：file_cache 的 set/get/getByKeys/clear 只碰
 * 本会话本域，别的域（composer / stream_metrics / unrelated）与会话互不干扰；
 * stream_metrics 的 save/query/clear 是单键快照的覆盖读写删。
 */

import assert from "node:assert/strict";
import {  after, before, describe, it  } from "node:test";
import {  NovelMasterBootstrap  } from "../../src/internal/bootstrap/novel-master-bootstrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import { freshCore, getInternalRow } from "../helpers/fresh-core.js";
import { unwrap } from "../helpers/result-unwrap.js";
import {  FileCacheRepository  } from "../../src/internal/domain/repository/session-kkv/impl/file-cache.repository.js";
import {  StreamMetricsRepository  } from "../../src/internal/domain/repository/session-run-state/impl/stream-metrics.repository.js";

let conn: TdbcConnection;

before(async () => {
    BetterSqlite3Register.register();
    conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    await NovelMasterBootstrap.init(conn);
    freshCore(conn);
});

after(async () => {
    await conn.close();
});

const fileCache = (): FileCacheRepository => getInternalRow("fileCacheRepository");
const streamMetrics = (): StreamMetricsRepository => getInternalRow("streamMetricsRepository");

/** 直查 kkv 表，断言域隔离（不经过被测仓储自己）。 */
const domainsOf = async (sessionId: string) =>
    (await conn.query<{ domain: string }>("SELECT DISTINCT domain FROM session_kkv_entry WHERE session_id = ?", [sessionId])).map((row) => row.domain).sort();

describe("FileCacheRepository (T-FC1)", () => {
    it("set → get 往返；缺键 get 返回 null", async () => {
        const sessionId = "fc1-roundtrip";
        assert.equal(unwrap(await fileCache().get(sessionId, "full:/a.md")), null);
        unwrap(await fileCache().set(sessionId, "full:/a.md", JSON.stringify({ body: "正文", mtimeMs: 1 })));
        assert.equal(unwrap(await fileCache().get(sessionId, "full:/a.md")), JSON.stringify({ body: "正文", mtimeMs: 1 }));
        assert.equal(unwrap(await fileCache().get(sessionId, "full:/missing.md")), null);
    });

    it("getByKeys 批量读：miss 键不进结果", async () => {
        const sessionId = "fc1-many";
        unwrap(await fileCache().set(sessionId, "full:/a.md", "a"));
        unwrap(await fileCache().set(sessionId, "full:/b.md", "b"));
        const got = unwrap(await fileCache().getByKeys(sessionId, ["full:/a.md", "full:/b.md", "full:/gone.md"]));
        assert.equal(got.size, 2);
        assert.equal(got.get("full:/a.md"), "a");
        assert.equal(got.get("full:/b.md"), "b");
        assert.equal(got.has("full:/gone.md"), false);
        assert.equal(unwrap(await fileCache().getByKeys(sessionId, [])).size, 0);
    });

    it("clear 只清本会话 file_cache 域；composer / stream_metrics / unrelated 与别的会话不动", async () => {
        const sessionId = "fc1-clear-scope";
        const other = "fc1-other-session";
        unwrap(await fileCache().set(sessionId, "full:/a.md", "a"));

        // 用 sessionKkv 端口种上别的域与别的会话，证明 clear 的清空半径只有本会话 file_cache。
        const sessionKkv = getInternalRow("sessionKkv");
        unwrap(await sessionKkv.set(sessionId, "composer", "draft", "{\"text\":\"x\",\"attachments\":[],\"annotates\":[]}"));
        unwrap(await sessionKkv.set(sessionId, "stream_metrics", "finalRate", "{}"));
        unwrap(await sessionKkv.set(sessionId, "unrelated", "k", "v"));
        unwrap(await fileCache().set(other, "full:/b.md", "b"));

        unwrap(await fileCache().clear(sessionId));

        assert.equal(unwrap(await fileCache().get(sessionId, "full:/a.md")), null, "本会话 file_cache 被清");
        assert.deepEqual(await domainsOf(sessionId), ["composer", "stream_metrics", "unrelated"], "本会话别的域全在");
        assert.equal(unwrap(await fileCache().get(other, "full:/b.md")), "b", "别的会话 file_cache 不动");
    });
});

describe("StreamMetricsRepository (T-FC1)", () => {
    it("缺行 query 返回 null；save → query 覆盖写往返；clear 删键", async () => {
        const sessionId = "sm1-roundtrip";
        assert.equal(unwrap(await streamMetrics().query(sessionId)), null);

        unwrap(await streamMetrics().save(sessionId, "{\"tps\":12.5}"));
        assert.equal(unwrap(await streamMetrics().query(sessionId)), "{\"tps\":12.5}");

        unwrap(await streamMetrics().save(sessionId, "{\"tps\":30.1}"));
        assert.equal(unwrap(await streamMetrics().query(sessionId)), "{\"tps\":30.1}", "save 是覆盖写");

        unwrap(await streamMetrics().clear(sessionId));
        assert.equal(unwrap(await streamMetrics().query(sessionId)), null);
        assert.deepEqual(await domainsOf(sessionId).then((domains) => domains.filter((domain) => domain === "stream_metrics")), [], "clear 后不留残留行");
    });
});
