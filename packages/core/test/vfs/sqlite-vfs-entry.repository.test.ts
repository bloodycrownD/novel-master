import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";
import {  Result  } from "../../src/api/common/errors/result.js";

import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  Path  } from "../../src/api/common/util/path.js";
import {  SqliteVfsContentRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-content.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import type { VfsEntryKind } from "../../src/api/model/vfs/vfs-entry-meta.js";
import {  rejectsErr, unwrap  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";

/**
 * SqliteVfsEntryRepository 定向测试（统一路径新形态，Step 3）。
 *
 * 不经 novel-master-fixture（其 import 链拉进 agent 域暂红文件，G-34）：每个用例
 * 自建内存库并执行 canonical DDL（VFS + revision + blob）。port 已去 scope 维度——
 * 全库一棵树、path 全局唯一即主键约束；非递归列目录走 parent_path 等值语句，
 * 递归与子树圈定走范围语句（含根自身等值分支）；rename 单条 UPDATE 同步改写
 * path 与 parent_path；revive 按路径原位重建。
 *
 * 正文走真的内容仓储（`SqliteVfsContentRepository`）：条目仓储只收内容指纹，所以文件都先经
 * `repo.insertFile(路径, 正文)` 这个测试侧小工具落 blob、再写条目行；list 把条目元信息收成
 * `{ path, kind, version }` 再比对（relativePath 是显示层按参照点算的，不在元信息上）。
 */

/** 测试侧的造数据小工具，挂在真仓储实例上；正文经内容仓储落 blob，条目行只记内容指纹。 */
type EntryTestHelpers = {
    insertFile(path: string, plain: string): Promise<Result<{ version: number }, AppError>>;
    updateFile(path: string, plain: string, nextVersion: number): Promise<Result<{ version: number }, AppError>>;
    list(path: string, options?: { recursive?: boolean }): Promise<Result<Array<{ path: string; kind: VfsEntryKind; version: number }>, AppError>>;
    hashOf(plain: string): Promise<string>;
    contentOf(path: string): Promise<string | null>;
};

async function openRepo(): Promise<{ conn: TdbcConnection; repo: SqliteVfsEntryRepository & EntryTestHelpers }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const tdbcTemplate = new TdbcTemplate(conn);
    const repo = new SqliteVfsEntryRepository(tdbcTemplate);
    const content = new SqliteVfsContentRepository(tdbcTemplate);
    const hashOf = async (plain: string): Promise<string> => unwrap(await content.put(plain));
    const list: EntryTestHelpers["list"] = async (path, options) => {
        const listed = options?.recursive === true ? await repo.queryByPrefix({ pathPrefix: path }) : await repo.queryByParent(path);
        if (!listed.ok) {
            return Result.err(listed.error);
        }
        return Result.ok(listed.value.filter((entry) => entry.path !== path).map((entry) => ({ path: entry.path, kind: entry.entryKind, version: entry.version })));
    };
    const helpers: EntryTestHelpers = {
        insertFile: async (path, plain) => {
            const inserted = await repo.insertBatch([{ path, entryKind: "file", contentHash: await hashOf(plain), headVersion: 1, mtimeMs: Date.now() }]);
            return inserted.ok ? Result.ok({ version: 1 }) : Result.err(inserted.error);
        },
        updateFile: async (path, plain, nextVersion) => {
            const updated = await repo.updateByPath(path, { headVersion: nextVersion, contentHash: await hashOf(plain), mtimeMs: Date.now(), fileOnly: true, insertIfMissing: true });
            return updated.ok ? Result.ok({ version: nextVersion }) : Result.err(updated.error);
        },
        list,
        hashOf,
        contentOf: async (path) => {
            const entry = unwrap(await repo.queryByPath(path));
            return entry?.contentHash == null ? null : unwrap(await content.get(entry.contentHash));
        },
    };
    return { conn, repo: Object.assign(repo, helpers) };
}

/** 解包 Result 成功分支；失败直接让测试失败。 */
function normalized(path: string): string {
    const result = Path.normalize(path);
    return result.ok ? result.value : assert.fail(`意外失败：${result.error.message}`);
}

describe("Path.normalize", () => {
    it("normalizes POSIX paths", () => {
        assert.equal(normalized("/a/b"), "/a/b");
        assert.equal(normalized("/a//b"), "/a/b");
        assert.equal(normalized("/"), "/");
    });

    it("rejects invalid paths", () => {
        const result = Path.normalize("relative");
        assert.equal(result.ok, false);
    });
});

describe("SqliteVfsEntryRepository", () => {
    it("inserts and reads entries", async () => {
        const { conn, repo } = await openRepo();
        try {
            const path = "/repo-test/hello.txt";
            unwrap(await repo.insertFile(path, "hi"));
            const entry = unwrap(await repo.queryByPath(path));
            assert.ok(entry);
            assert.equal(await repo.contentOf(path), "hi");
            assert.equal(entry!.version, 1);
            assert.equal(entry!.entryKind, "file");
            assert.equal(entry!.path, path);
        } finally {
            await conn.close();
        }
    });

    it("非递归列目录走 parent_path 等值：子树含孙辈时只返回直接下级，行数恰为下级数", async () => {
        // T-LS1a 的 repository 侧行数口径：WHERE parent_path = ? 读出的行数恰好
        // 等于直接下级数（不随子树大小增长），验收 prd「列目录开销只与这一层有关」。
        const { conn, repo } = await openRepo();
        try {
            const root = "/repo-test/list-parent";
            unwrap(await repo.insert({ path: root, entryKind: "directory" }));
            for (const name of ["a", "b", "c"]) {
                unwrap(await repo.insert({ path: `${root}/${name}`, entryKind: "directory" }));
                // 每个直接下级再挂一层孙辈文件——旧实现按子树范围扫描会连孙辈一起读出
                unwrap(await repo.insertFile(`${root}/${name}/grandchild.txt`, "g"));
            }
            const shallow = unwrap(await repo.list(root));
            assert.deepEqual(shallow.map((e) => e.path).sort(), [
                `${root}/a`,
                `${root}/b`,
                `${root}/c`,
            ].sort());
            assert.equal(shallow.length, 3, "读出行数 = 直接下级数（孙辈不入结果）");
        } finally {
            await conn.close();
        }
    });

    it("lists direct children by default and the whole subtree recursively", async () => {
        const { conn, repo } = await openRepo();
        try {
            const a = "/repo-test/list-tree";
            unwrap(await repo.insert({ path: a, entryKind: "directory" }));
            unwrap(await repo.insert({ path: `${a}/b`, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${a}/b/c`, "c"));
            const shallow = unwrap(await repo.list(a));
            assert.deepEqual(shallow, [{ path: `${a}/b`, kind: "directory", version: 0 }]);
            const recursive = unwrap(await repo.list(a, { recursive: true }));
            assert.deepEqual(recursive.map((e) => e.path).sort(), [`${a}/b`, `${a}/b/c`].sort());
        } finally {
            await conn.close();
        }
    });

    it("list 将路径中的 % 按字面量处理（范围扫描无通配语义，非递归）", async () => {
        const { conn, repo } = await openRepo();
        try {
            const draftDir = "/repo-test/x/v1%draft";
            const wrongDir = "/repo-test/x/v1Xdraft";
            unwrap(await repo.insert({ path: draftDir, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${draftDir}/keep.txt`, "keep"));
            unwrap(await repo.insert({ path: wrongDir, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${wrongDir}/wrong.txt`, "wrong"));

            const shallow = unwrap(await repo.list(draftDir));
            assert.deepEqual(shallow, [{ path: `${draftDir}/keep.txt`, kind: "file", version: 1 }]);
        } finally {
            await conn.close();
        }
    });

    it("list 将路径中的 % 按字面量处理（递归）", async () => {
        const { conn, repo } = await openRepo();
        try {
            const draftDir = "/repo-test/x/v1%draft";
            const wrongDir = "/repo-test/x/v1Xdraft";
            unwrap(await repo.insert({ path: draftDir, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${draftDir}/keep.txt`, "keep"));
            unwrap(await repo.insert({ path: `${draftDir}/nested`, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${draftDir}/nested/deep.txt`, "deep"));
            unwrap(await repo.insert({ path: wrongDir, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${wrongDir}/wrong.txt`, "wrong"));

            const recursive = unwrap(await repo.list(draftDir, { recursive: true }));
            assert.deepEqual(
                recursive.map((e) => e.path).sort(),
                [
                    `${draftDir}/keep.txt`,
                    `${draftDir}/nested`,
                    `${draftDir}/nested/deep.txt`,
                ].sort(),
            );
        } finally {
            await conn.close();
        }
    });

    it("list 将路径中的 _ 按字面量处理（范围扫描无通配语义）", async () => {
        const { conn, repo } = await openRepo();
        try {
            const barDir = "/repo-test/x/foo_bar";
            const wrongPath = "/repo-test/x/fooXbar/wrong.txt";
            unwrap(await repo.insert({ path: barDir, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${barDir}/ok.txt`, "ok"));
            unwrap(await repo.insert({ path: "/repo-test/x/fooXbar", entryKind: "directory" }));
            unwrap(await repo.insertFile(wrongPath, "wrong"));

            const shallow = unwrap(await repo.list(barDir));
            assert.deepEqual(shallow, [{ path: `${barDir}/ok.txt`, kind: "file", version: 1 }]);
        } finally {
            await conn.close();
        }
    });

    it("update 无版本比对：连续覆盖均成功且版本递增", async () => {
        const { conn, repo } = await openRepo();
        try {
            const path = "/repo-test/v.txt";
            unwrap(await repo.insertFile(path, "one"));
            const second = unwrap(await repo.updateFile(path, "two", 2));
            assert.equal(second.version, 2);
            const third = unwrap(await repo.updateFile(path, "three", 3));
            assert.equal(third.version, 3);
            const read = unwrap(await repo.queryByPath(path));
            assert.equal(read?.version, 3);
        } finally {
            await conn.close();
        }
    });

    it("blocks non-recursive delete when children exist", async () => {
        const { conn, repo } = await openRepo();
        try {
            const tree = "/repo-test/tree";
            unwrap(await repo.insert({ path: tree, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${tree}/leaf`, "leaf"));
            await rejectsErr(() => repo.deleteByPath(tree, { recursive: false }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_DIRECTORY_NOT_EMPTY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("deletes recursively", async () => {
        const { conn, repo } = await openRepo();
        try {
            const tree = "/repo-test/tree";
            unwrap(await repo.insert({ path: tree, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${tree}/leaf`, "leaf"));
            unwrap(await repo.deleteByPath(tree, { recursive: true }));
            assert.equal(unwrap(await repo.queryByPath(tree)), null);
            assert.equal(unwrap(await repo.queryByPath(`${tree}/leaf`)), null);
        } finally {
            await conn.close();
        }
    });

    it("non-recursive delete of an explicit root row does not self-match", async () => {
        // 回归：删根行时探测子项不能把根行自身当成 child（deleteChildProbe 的
        // path <> 根自身分支），否则会误报 DIRECTORY_NOT_EMPTY。
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert({ path: "/", entryKind: "directory" }));
            unwrap(await repo.deleteByPath("/", { recursive: false }));
            assert.equal(unwrap(await repo.queryByPath("/")), null);
        } finally {
            await conn.close();
        }
    });

    it("non-recursive delete of root still reports not empty when children exist", async () => {
        const { conn, repo } = await openRepo();
        try {
            unwrap(await repo.insert({ path: "/", entryKind: "directory" }));
            unwrap(await repo.insertFile("/leaf.md", "leaf"));
            await rejectsErr(() => repo.deleteByPath("/", { recursive: false }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_DIRECTORY_NOT_EMPTY"));
            });
        } finally {
            await conn.close();
        }
    });

    it("统一路径全局唯一：同 path 二次 insert 撞 UNIQUE 约束，delete 后可重插", async () => {
        // 旧「跨 scope 隔离」语义随五域模型退役：path 全局唯一即主键约束，
        // 跨域同名路径不再可共存（spec §3.1）。
        const { conn, repo } = await openRepo();
        try {
            const path = "/repo-test/unique/foo.md";
            unwrap(await repo.insertFile(path, "content-A"));
            await assert.rejects(
                () => repo.insertFile(path, "content-B"),
                (e: unknown) => {
                    const cause = e instanceof Error ? e.cause : null;
                    assert.ok(cause instanceof Error, "同 path 二次 insert 应被 UNIQUE(path) 拦下");
                    assert.match(cause.message, /UNIQUE constraint failed/);
                    return true;
                },
                "同 path 二次 insert 应被 UNIQUE(path) 拦下",
            );
            unwrap(await repo.deleteByPath(path, { recursive: false }));
            assert.equal(unwrap(await repo.queryByPath(path)), null);
            unwrap(await repo.insertFile(path, "content-C"));
            assert.equal(await repo.contentOf(path), "content-C");
        } finally {
            await conn.close();
        }
    });

    it("renamePathInScope 单条 UPDATE 同步派生 parent_path：跨目录移动后新父目录能列到该行", async () => {
        const { conn, repo } = await openRepo();
        try {
            const d1 = "/repo-test/rn/from";
            const d2 = "/repo-test/rn/to";
            unwrap(await repo.insert({ path: d1, entryKind: "directory" }));
            unwrap(await repo.insert({ path: d2, entryKind: "directory" }));
            const file = `${d1}/f.md`;
            unwrap(await repo.insertFile(file, "move-me"));

            // di 测试改道（事务写法定稿）：renamePathInScope 的 tx 形参随事务入口迁移
            // 退役，仓储走类内连接自带短事务——直接调用。
            unwrap(await repo.updateByPath(file, { newPath: `${d2}/f.md` }));
            // 旧路径消失、新路径可点查
            assert.equal(unwrap(await repo.queryByPath(file)), null);
            const moved = unwrap(await repo.queryByPath(`${d2}/f.md`));
            assert.ok(moved != null, "移动后的行存在");
            // parent_path 随同一条 UPDATE 派生为新父目录：新父目录列目录能读到该行
            const listed = unwrap(await repo.list(d2));
            assert.deepEqual(listed.map((e) => e.path), [`${d2}/f.md`], "parent_path 已派生为 /d2（旧父目录列不到）");
            assert.equal(unwrap(await repo.list(d1)).length, 0, "旧父目录为空");
        } finally {
            await conn.close();
        }
    });

    it("renamePrefixInScope 改写子树 path + parent_path 且不误伤兄弟子树（/ch 不吃 /chapter）", async () => {
        // M3-6 后继公式回归锁的 repository 侧导航断言：rename /ch → /ch2 后，
        // /chapter 子树原样、/ch2 子树逐级可导航（parent_path 已随子树改写）。
        const { conn, repo } = await openRepo();
        try {
            const base = "/repo-test/rp";
            unwrap(await repo.insert({ path: `${base}/ch`, entryKind: "directory" }));
            unwrap(await repo.insert({ path: `${base}/ch/sub`, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${base}/ch/sub/deep.md`, "deep"));
            unwrap(await repo.insert({ path: `${base}/chapter`, entryKind: "directory" }));
            unwrap(await repo.insertFile(`${base}/chapter/keep.md`, "keep"));

            // di 测试改道（事务写法定稿）：renamePrefixInScope 的 tx 形参随事务入口
            // 迁移退役，仓储走类内连接——直接调用。
            await repo.updateByPrefix(`${base}/ch`, `${base}/ch2`);
            // 兄弟子树原样（含内容与可导航性）
            const sibling = unwrap(await repo.queryByPath(`${base}/chapter/keep.md`));
            assert.ok(sibling != null, "/chapter 子树不受影响");
            assert.equal(await repo.contentOf(`${base}/chapter/keep.md`), "keep");
            // 被改子树逐级导航（等价于 parent_path 已全部改写）
            assert.equal(unwrap(await repo.queryByPath(`${base}/ch/sub/deep.md`)), null);
            const deep = unwrap(await repo.queryByPath(`${base}/ch2/sub/deep.md`));
            assert.ok(deep != null, "子树行已搬到新前缀");
            assert.deepEqual(unwrap(await repo.list(`${base}/ch2`)).map((e) => e.path), [`${base}/ch2/sub`]);
            assert.deepEqual(unwrap(await repo.list(`${base}/ch2/sub`)).map((e) => e.path), [`${base}/ch2/sub/deep.md`]);
            const recursive = unwrap(await repo.list(`${base}/ch2`, { recursive: true }));
            assert.deepEqual(recursive.map((e) => e.path).sort(), [
                `${base}/ch2/sub`,
                `${base}/ch2/sub/deep.md`,
            ].sort());
        } finally {
            await conn.close();
        }
    });

    it("setHeadContentHash 按路径原位重建：parent_path 由语句派生，重建行可点查可列目录", async () => {
        const { conn, repo } = await openRepo();
        try {
            const dir = "/repo-test/revive";
            unwrap(await repo.insert({ path: dir, entryKind: "directory" }));
            const file = `${dir}/gone.md`;
            unwrap(await repo.insertFile(file, "first"));
            unwrap(await repo.deleteByPath(file, { recursive: false }));
            assert.equal(unwrap(await repo.queryByPath(file)), null);

            // 按路径复活（entry 不存在时 setHeadContentHash 按指定版本 / hash / mtime 插入条目行）
            unwrap(await repo.updateByPath(file, { headVersion: 7, contentHash: await repo.hashOf("first"), mtimeMs: 1234, fileOnly: true, insertIfMissing: true }));
            const revived = unwrap(await repo.queryByPath(file));
            assert.ok(revived != null);
            assert.equal(revived!.version, 7);
            assert.equal(revived!.mtimeMs, 1234);
            assert.equal(await repo.contentOf(file), "first", "正文经内容仓储按条目行上的 hash 解出");
            // parent_path 派生正确：父目录列目录能读到复活行
            assert.deepEqual(unwrap(await repo.list(dir)).map((e) => e.path), [file]);
        } finally {
            await conn.close();
        }
    });

    it("listUnderPrefix file entries return path and mtime without content", async () => {
        const { conn, repo } = await openRepo();
        try {
            const root = "/repo-test/meta";
            const aTxt = `${root}/a.txt`;
            const dir = `${root}/dir`;
            unwrap(await repo.insertFile(aTxt, "alpha"));
            unwrap(await repo.insertFile(`${dir}/b.txt`, "beta"));
            unwrap(await repo.insert({ path: dir, entryKind: "directory" }));

            const meta = unwrap(await repo.queryByPrefix({ pathPrefix: root })).filter((entry) => entry.entryKind === "file");
            assert.equal(meta.length, 2);
            assert.deepEqual(
                meta.map((row) => row.path).sort(),
                [aTxt, `${dir}/b.txt`],
            );
            for (const row of meta) {
                assert.equal(typeof row.mtimeMs, "number");
                assert.ok(row.mtimeMs > 0);
                assert.equal("content" in row, false);
            }
        } finally {
            await conn.close();
        }
    });

    it("computeEntrySignature：增/删/改/rename/mkdir 空目录五种写各自改变签名；同数据重复查询稳定", async () => {
        const { conn, repo } = await openRepo();
        try {
            const root = "/repo-test/sig";
            const file = `${root}/sig.txt`;

            const s0 = unwrap(await repo.computeEntrySignature());

            // 增
            unwrap(await repo.insertFile(file, "v1"));
            const s1 = unwrap(await repo.computeEntrySignature());
            assert.notEqual(s1, s0, "insert 改变签名");
            assert.equal(
                unwrap(await repo.computeEntrySignature()),
                s1,
                "同数据重复查询签名稳定（有序拼接确定性）"
            );

            // 改（head_version 参与拼接，断言不依赖 mtime 毫秒粒度）
            unwrap(await repo.updateFile(file, "v2", 2));
            const s2 = unwrap(await repo.computeEntrySignature());
            assert.notEqual(s2, s1, "update 改变签名");

            // rename（只改 path，count/version 集合语义不变——path 敏感签名的核心反例）
            const renamed = `${root}/sig-renamed.txt`;
            unwrap(await repo.updateByPath(file, { newPath: renamed }));
            const s3 = unwrap(await repo.computeEntrySignature());
            assert.notEqual(s3, s2, "rename 改变签名");

            // mkdir 空目录（签名不过滤 entry_kind）
            unwrap(await repo.insert({ path: `${root}/empty-dir`, entryKind: "directory" }));
            const s4 = unwrap(await repo.computeEntrySignature());
            assert.notEqual(s4, s3, "mkdir 空目录改变签名");

            // 删（递归删掉 rename 后的文件行，目录行保留）
            unwrap(await repo.deleteByPath(renamed, { recursive: true }));
            const s5 = unwrap(await repo.computeEntrySignature());
            assert.notEqual(s5, s4, "delete 改变签名");
            assert.equal(
                unwrap(await repo.computeEntrySignature()),
                s5,
                "末态重复查询稳定"
            );
        } finally {
            await conn.close();
        }
    });
});
