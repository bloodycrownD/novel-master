/**
 * T-CS1 / T-CS2：ContentStore put/get/gc（含他 session 引用不可误删）。
 * 另含 T-BB1 / T-BB2 / T-BB3：写侧恒二进制 + 存量 base64 文本行读兼容。
 */
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import { Hash } from "../../src/api/common/util/hash.js";
import {  ZlibCodec, VFS_CONTENT_ENCODING_ZLIB_B64, VFS_CONTENT_ENCODING_ZLIB  } from "../../src/internal/domain/component/common/zlib-codec.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

novelMasterTestFixture();

/** 构造 quick-sqlite 时代写入的 base64 文本行内容（bytes 列的 TEXT 形态）。 */
function legacyB64Text(plain: string): string {
    return Buffer.from(ZlibCodec.compress(new TextEncoder().encode(plain))).toString(
        "base64",
    );
}

describe("VfsContentPort", () => {
    it("T-CS1: 相同明文 → 相同 hash，blob 表仅一行", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const plain = `hello-cs1-${testIsolationSuffix()}`;
        const h1 = unwrap(await store.insert(plain));
        const h2 = unwrap(await store.insert(plain));
        assert.equal(h1, h2);
        assert.equal(h1, Hash.sha256Hex(plain));

        const rows = await conn.query<{ n: number }>(
            `SELECT COUNT(*) AS n FROM vfs_content_blob WHERE content_hash = ?`,
            [h1],
        );
        assert.equal(Number(rows[0]!.n), 1);
    });

    it("T-CS2: put/get 往返；encoding=zlib；byte_len=压缩后长度", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));

        const cases = [
            "",
            "中文正文与标点，。！",
            `${"长正文".repeat(200)}-${testIsolationSuffix()}`,
        ];

        for (const plain of cases) {
            const hash = unwrap(await store.insert(plain));
            const got = unwrap(await store.queryByHashes([hash])).get(hash);
            assert.equal(got, plain);

            const meta = await conn.query<{
                encoding: string;
                byte_len: number;
                bytes: Uint8Array;
            }>(
                `SELECT encoding, byte_len, bytes FROM vfs_content_blob WHERE content_hash = ?`,
                [hash],
            );
            assert.equal(meta.length, 1);
            assert.equal(meta[0]!.encoding, VFS_CONTENT_ENCODING_ZLIB);
            assert.ok(meta[0]!.bytes instanceof Uint8Array);
            assert.equal(Number(meta[0]!.byte_len), meta[0]!.bytes.byteLength);
            assert.notEqual(String(meta[0]!.bytes), "[object Object]");
        }
    });

    it("T-BB1: 新写入恒为二进制 BLOB（encoding=zlib，TYPEOF(bytes)=blob）", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const plain = `new-write-binary-${testIsolationSuffix()}-中文`;

        const hash = unwrap(await store.insert(plain));
        assert.equal(unwrap(await store.queryByHashes([hash])).get(hash), plain);

        const meta = await conn.query<{
            encoding: string;
            byte_len: number;
            bytes: Uint8Array;
            bytes_type: string;
        }>(
            `SELECT encoding, byte_len, bytes, TYPEOF(bytes) AS bytes_type
    FROM vfs_content_blob
    WHERE content_hash = ?`,
            [hash],
        );
        assert.equal(meta.length, 1);
        assert.equal(meta[0]!.encoding, VFS_CONTENT_ENCODING_ZLIB);
        assert.equal(meta[0]!.bytes_type, "blob");
        assert.ok(meta[0]!.bytes instanceof Uint8Array);
        // byte_len 必须是落库字节的物理长度，不是 base64 文本长度。
        assert.equal(Number(meta[0]!.byte_len), meta[0]!.bytes.byteLength);
    });

    it("T-BB2: 存量 zlib-b64 文本行仍可读（queryByHashes 认）", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const plain = `legacy-zlib-b64-${testIsolationSuffix()}-中文`;
        const contentHash = Hash.sha256Hex(plain);
        const b64 = legacyB64Text(plain);

        // 直插模拟 RN 存量库：encoding=zlib-b64，bytes 列存 base64 文本。
        await conn.execute(
            `INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len)
    VALUES (?, ?, ?, ?)`,
            [contentHash, VFS_CONTENT_ENCODING_ZLIB_B64, b64, b64.length],
        );

        assert.equal(unwrap(await store.queryByHashes([contentHash])).get(contentHash), plain);

        const many = unwrap(await store.queryByHashes([contentHash]));
        assert.equal(many.get(contentHash), plain);

        const after = await conn.query<{ encoding: string }>(
            `SELECT encoding FROM vfs_content_blob WHERE content_hash = ?`,
            [contentHash],
        );
        assert.equal(after[0]!.encoding, VFS_CONTENT_ENCODING_ZLIB_B64);
    });

    it("T-BB3: get：encoding=zlib 且 bytes 为 base64 string 时兜底解码", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const plain = `legacy-zlib-string-${testIsolationSuffix()}`;
        const contentHash = Hash.sha256Hex(plain);
        const b64 = legacyB64Text(plain);

        // 模拟存量：encoding 仍标 zlib，但列里实际是 base64 文本（RN 读回形态）。
        await conn.execute(
            `INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len)
    VALUES (?, ?, ?, ?)`,
            [contentHash, VFS_CONTENT_ENCODING_ZLIB, b64, b64.length],
        );

        assert.equal(unwrap(await store.queryByHashes([contentHash])).get(contentHash), plain);
    });

    it("同 hash 复用行不改 encoding / bytes（存量 b64 行不被 put 改写）", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const plain = `reuse-encoding-${testIsolationSuffix()}`;
        const contentHash = Hash.sha256Hex(plain);
        const b64 = legacyB64Text(plain);

        // 先手插一条存量 zlib-b64 文本行，再 put 同明文：应复用、不改写。
        await conn.execute(
            `INSERT INTO vfs_content_blob (content_hash, encoding, bytes, byte_len)
    VALUES (?, ?, ?, ?)`,
            [contentHash, VFS_CONTENT_ENCODING_ZLIB_B64, b64, b64.length],
        );

        const hash = unwrap(await store.insert(plain));
        assert.equal(hash, contentHash);

        const meta = await conn.query<{
            encoding: string;
            bytes: string;
            byte_len: number;
        }>(
            `SELECT encoding, bytes, byte_len FROM vfs_content_blob WHERE content_hash = ?`,
            [hash],
        );
        assert.equal(meta.length, 1);
        assert.equal(meta[0]!.encoding, VFS_CONTENT_ENCODING_ZLIB_B64);
        assert.equal(typeof meta[0]!.bytes, "string");
        assert.equal(meta[0]!.bytes, b64);
        assert.equal(Number(meta[0]!.byte_len), b64.length);
        assert.equal(unwrap(await store.queryByHashes([hash])).get(hash), plain);
    });

    it("gc：删除孤立 blob，保留被 vfs_entry 引用的 blob", async () => {
        const { conn } = getNovelMasterTestContext();
        const store = new SqliteVfsContentRepository(new TdbcTemplate(conn));
        const entryRepo = new SqliteVfsEntryRepository(new TdbcTemplate(conn));
        const suffix = testIsolationSuffix();

        // hashA 被 vfs_entry 引用 → gc 后应保留。
        const hashA = unwrap(await store.insert(`entry-referenced-${suffix}`));
        unwrap(await entryRepo.insert([{ path: `/kept-${suffix}.md`, entryKind: "file", contentHash: hashA, headVersion: 1, mtimeMs: Date.now() }]));

        // hashB 无人引用 → 孤立，gc 后应被删。
        const hashB = unwrap(await store.insert(`orphan-${suffix}`));

        const deleted = unwrap(await store.deleteUnreferenced());
        // 共享内存库里可能有先前用例遗留的孤立 blob，所以只断言「至少删了 hashB」。
        assert.ok(deleted >= 1, `gc 应至少清扫 1 个孤立 blob，实际 ${deleted}`);

        assert.equal(unwrap(await store.queryByHashes([hashA])).get(hashA), `entry-referenced-${suffix}`);
        assert.equal(unwrap(await store.queryByHashes([hashB])).has(hashB), false, "孤立 blob 已删除");
    });
});
