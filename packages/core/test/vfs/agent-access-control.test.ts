import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/driver/tdbc";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/internal/infra/tdbc/ports/connection.port.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  FilteringVfsService  } from "../../src/internal/domain/manager/vfs/filtering-vfs.manager.js";
import {  AgentAllowedPaths  } from "../../src/internal/domain/component/vfs/agent-allowed-paths.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repo/vfs/impl/sqlite-vfs-entry.repository.js";
import {  ToolPathPolicy  } from "../../src/internal/domain/component/tool/tool-path-policy.js";
import {  ToolRegistry  } from "../../src/internal/domain/component/tool/tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/tool-runner.manager.js";
import {  FileTools  } from "../../src/internal/domain/manager/tool/vfs-tools.manager.js";
import type {  BuiltinToolContext  } from "../../src/internal/domain/manager/tool/builtin-tool-context.manager.js";
import type { VfsContentStore } from "../../src/internal/domain/repo/vfs/port/vfs-content-store.port.js";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  AppError  } from "../../src/api/common/errors/app-error.js";

/**
 * 访问规则定向测试（spec Step 8 / §3.3，T-ACC1 + T-ACC2）。
 *
 * 验收行：会话智能体可读本会话 workplace、所属项目 meta/workplace、全局
 * meta/workplace；同项目其他会话与其他项目全部拒绝（读写、列目录双重断言，
 * prd.md:211-212）；从 `/` 逐级 list 能走到 `/projects/{pid}/meta`（目录行
 * 过滤细则的导航链）；范围内 meta 与 workplace 全部可写（A-5，prd.md:107）；
 * `..` 逃逸被拒（normalize 后比对）、glob cwd / grep pathPrefix 越界被拒、
 * 子代理范围与父会话相同（prd.md:213）。
 *
 * 不经 novel-master-fixture（G-34 窗口）：自建内存库 + canonical DDL +
 * 内存版 VfsContentStore（G-9 窗口），inner 走 VfsManager 纯 repo 形态
 * （无 revision / maintenance 挂点，与访问过滤正交）。
 */

const PROJECT = "p1";
const SESSION = "s1";

/** 内存版 VfsContentStore（hash 递增确定性串，与 repository 定向测试同款）。 */
function memoryContentStore(): VfsContentStore {
    const blobs = new Map<string, string>();
    let seq = 0;
    return {
        put: async (plain) => {
            const hash = `hash-${seq += 1}`;
            blobs.set(hash, plain);
            return hash;
        },
        get: async (hash) => {
            const plain = blobs.get(hash);
            return plain != null ? Result.ok(plain) : Result.err(new AppError("VFS_CONTENT_BLOB_MISSING", { detail: `blob 缺失: ${hash}`, contentHash: hash }));
        },
        getMany: async (hashes) => {
            const map = new Map<string, string>();
            for (const hash of hashes) {
                const plain = blobs.get(hash);
                if (plain != null) map.set(hash, plain);
            }
            return Result.ok(map);
        },
        gc: async () => 0,
        ensureBlob: async (hash, fallbackPlain) => {
            if (!blobs.has(hash)) {
                if (fallbackPlain == null) throw new AppError("VFS_NOT_FOUND", { detail: `blob 缺失: ${hash}` });
                blobs.set(hash, fallbackPlain);
            }
            return hash;
        },
        findExistingBlobHashes: async (hashes) => new Set([...hashes].filter((hash) => blobs.has(hash))),
    };
}

/** 三级同构夹具树：全局 / 项目 p1 / 兄弟会话 s1+s2 / 其他项目 p2（write 自动补父链目录行）。 */
const TREE_FILES: readonly (readonly [path: string, content: string])[] = [
    ["/meta/skills/大纲循环/SKILL.md", "全局技能正文"],
    ["/workplace/全局模板.md", "全局模板内容"],
    ["/projects/p1/meta/项目设定.md", "项目设定内容"],
    ["/projects/p1/workplace/项目模板.md", "项目模板内容"],
    ["/projects/p1/sessions/s1/workplace/大纲.md", "会话一大纲"],
    ["/projects/p1/sessions/s1/meta/会话备忘.md", "会话一备忘"],
    ["/projects/p1/sessions/s2/workplace/大纲.md", "会话二大纲"],
    ["/projects/p1/sessions/s2/meta/会话备忘.md", "会话二备忘"],
    ["/projects/p2/workplace/别项目.md", "其他项目内容"],
    ["/projects/p2/meta/别项目设定.md", "其他项目设定"],
];

async function openAccess(): Promise<{ conn: TdbcConnection; inner: VfsManager; allowed: FilteringVfsService }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    const inner = new VfsManager(new SqliteVfsEntryRepository(conn, memoryContentStore()));
    for (const [path, content] of TREE_FILES) {
        unwrap(await inner.write(path, content));
    }
    return { conn, inner, allowed: new FilteringVfsService(inner, AgentAllowedPaths.build(PROJECT, SESSION)) };
}

const pathsOf = (entries: readonly { readonly path: string }[]): string[] => entries.map((entry) => entry.path).sort();

/** 生产装配形态（run-agent-turn 主/子两处）：六个文件工具全量注册，ctx.vfs 换装过滤服务、allowedPaths 接同一集合。 */
function openRunner(allowed: FilteringVfsService): { runner: ToolRunner<BuiltinToolContext>; ctx: BuiltinToolContext } {
    const tools = FileTools.create();
    assert.ok(tools.some((tool) => tool.name === "fs"), "内置文件工具面必须含 fs");
    const registry = new ToolRegistry<BuiltinToolContext>();
    for (const tool of tools) {
        registry.register(tool);
    }
    return { runner: new ToolRunner(registry), ctx: { vfs: allowed, projectId: PROJECT, sessionId: SESSION, allowedPaths: AgentAllowedPaths.build(PROJECT, SESSION) } };
}

describe("AgentAllowedPaths.build（spec §3.3 前缀集合）", () => {
    it("返回五个前缀：本会话整棵子树 + 项目与全局的两个子目录", () => {
        assert.deepEqual(AgentAllowedPaths.build("p1", "s1"), [
            "/projects/p1/sessions/s1",
            "/projects/p1/meta",
            "/projects/p1/workplace",
            "/meta",
            "/workplace",
        ]);
    });

    it("不放行 /projects/{pid} 整段（兄弟会话不得漏进可见范围）", () => {
        const allowed = AgentAllowedPaths.build("p1", "s1");
        assert.equal(allowed.includes("/projects/p1"), false);
    });
});

describe("T-ACC1 会话智能体可见范围", () => {
    it("可读本会话 workplace、所属项目 meta/workplace、全局 meta/workplace（prd.md:211）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            assert.equal(unwrap(await allowed.read("/projects/p1/sessions/s1/workplace/大纲.md")).content, "会话一大纲");
            assert.equal(unwrap(await allowed.read("/projects/p1/meta/项目设定.md")).content, "项目设定内容");
            assert.equal(unwrap(await allowed.read("/projects/p1/workplace/项目模板.md")).content, "项目模板内容");
            assert.equal(unwrap(await allowed.read("/meta/skills/大纲循环/SKILL.md")).content, "全局技能正文");
            assert.equal(unwrap(await allowed.read("/workplace/全局模板.md")).content, "全局模板内容");
        } finally {
            await conn.close();
        }
    });

    it("写断言（A-5）：全局、所属项目、本会话的 meta 与 workplace 各写入成功（prd.md:107 范围内全部可写）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            const targets: readonly [string, string][] = [
                ["/meta/新全局笔记.md", "写全局 meta"],
                ["/workplace/新全局模板.md", "写全局 workplace"],
                ["/projects/p1/meta/新项目笔记.md", "写项目 meta"],
                ["/projects/p1/workplace/新项目模板.md", "写项目 workplace"],
                ["/projects/p1/sessions/s1/meta/新会话笔记.md", "写会话 meta"],
                ["/projects/p1/sessions/s1/workplace/新大纲.md", "写会话 workplace"],
            ];
            for (const [path, content] of targets) {
                unwrap(await allowed.write(path, content));
                assert.equal(unwrap(await allowed.read(path)).content, content, `写入后回读失败：${path}`);
            }
        } finally {
            await conn.close();
        }
    });

    it("同项目其他会话与其他项目全部拒绝：读、写、删、建目录（prd.md:212）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.read("/projects/p1/sessions/s2/workplace/大纲.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.write("/projects/p1/sessions/s2/workplace/越权.md", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.read("/projects/p2/workplace/别项目.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.write("/projects/p2/workplace/越权.md", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.delete("/projects/p2/workplace/别项目.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.mkdir("/projects/p3"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            await rejectsErr(() => allowed.mkdir("/projects/p1/sessions/s2/workplace/新目录"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
        } finally {
            await conn.close();
        }
    });

    it("列目录看不到越界路径：根只见 meta/workplace/projects，sessions 层只见本会话（prd.md:212）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            assert.deepEqual(pathsOf(unwrap(await allowed.list("/"))), ["/meta", "/projects", "/workplace"]);
            assert.deepEqual(pathsOf(unwrap(await allowed.list("/projects"))), ["/projects/p1"]);
            assert.deepEqual(pathsOf(unwrap(await allowed.list("/projects/p1/sessions"))), ["/projects/p1/sessions/s1"]);
            assert.deepEqual(pathsOf(unwrap(await allowed.list("/projects/p1"))), [
                "/projects/p1/meta",
                "/projects/p1/sessions",
                "/projects/p1/workplace",
            ]);
        } finally {
            await conn.close();
        }
    });

    it("从 / 逐级 list 能走到 /projects/p1/meta（目录行过滤细则的导航链）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            const root = unwrap(await allowed.list("/"));
            assert.ok(pathsOf(root).includes("/projects"), "根层必须看得见 /projects 目录行");
            const projects = unwrap(await allowed.list("/projects"));
            assert.deepEqual(pathsOf(projects), ["/projects/p1"]);
            const p1 = unwrap(await allowed.list("/projects/p1"));
            assert.ok(pathsOf(p1).includes("/projects/p1/meta"), "项目层必须看得见 meta 目录行");
            const meta = unwrap(await allowed.list("/projects/p1/meta"));
            assert.deepEqual(pathsOf(meta), ["/projects/p1/meta/项目设定.md"]);
        } finally {
            await conn.close();
        }
    });

    it("递归 list 同样被过滤：结果无兄弟会话与其他项目的任何行", async () => {
        const { conn, allowed } = await openAccess();
        try {
            const paths = pathsOf(unwrap(await allowed.list("/", { recursive: true })));
            assert.ok(paths.length > 0);
            for (const path of paths) {
                assert.ok(!path.startsWith("/projects/p1/sessions/s2"), `递归结果泄漏兄弟会话路径：${path}`);
                assert.ok(!path.startsWith("/projects/p2"), `递归结果泄漏其他项目路径：${path}`);
            }
            assert.ok(paths.includes("/projects/p1/meta/项目设定.md"));
            assert.ok(paths.includes("/meta/skills/大纲循环/SKILL.md"));
        } finally {
            await conn.close();
        }
    });
});

describe("T-ACC2 加固口径", () => {
    it("`..` 逃逸被拒（normalize 后比对）：中途逃逸到兄弟会话按越界拒", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.read("/projects/p1/sessions/s1/workplace/../../s2/workplace/大纲.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"), `应报 VFS_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
            });
            await rejectsErr(() => allowed.write("/projects/p1/sessions/s1/workplace/../../s2/workplace/越权.md", "x"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
        } finally {
            await conn.close();
        }
    });

    it("越根的 ..（normalize 失败）报 VFS_INVALID_PATH，不落越界读", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.read("/projects/p1/sessions/s1/../../../../../x.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_INVALID_PATH"));
            });
        } finally {
            await conn.close();
        }
    });

    it("glob：cwd 越界被拒；无 cwd 时结果过滤；范围内 cwd 正常收窄", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.glob("**/*.md", { cwd: "/projects/p2/workplace" }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            const all = unwrap(await allowed.glob("**/*.md"));
            assert.ok(all.includes("/projects/p1/sessions/s1/workplace/大纲.md"));
            assert.ok(!all.includes("/projects/p1/sessions/s2/workplace/大纲.md"), "glob 结果泄漏兄弟会话文件");
            assert.ok(!all.includes("/projects/p2/workplace/别项目.md"), "glob 结果泄漏其他项目文件");
            const scoped = unwrap(await allowed.glob("**/*.md", { cwd: "/projects/p1/meta" }));
            assert.deepEqual(scoped, ["/projects/p1/meta/项目设定.md"]);
        } finally {
            await conn.close();
        }
    });

    it("grep：pathPrefix 越界被拒；结果过滤后无越界命中", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.grep("大纲", { pathPrefix: "/projects/p2/workplace" }), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            const matches = unwrap(await allowed.grep("大纲"));
            const hitPaths = matches.map((match) => match.path);
            assert.ok(hitPaths.includes("/projects/p1/sessions/s1/workplace/大纲.md"));
            assert.ok(!hitPaths.includes("/projects/p1/sessions/s2/workplace/大纲.md"), "grep 结果泄漏兄弟会话命中");
            assert.ok(!hitPaths.includes("/projects/p2/workplace/别项目.md"), "grep 结果泄漏其他项目命中");
        } finally {
            await conn.close();
        }
    });

    it("子代理范围与父会话相同：读 /projects/p1/meta 成功、兄弟会话仍拒（prd.md:213）", async () => {
        const { conn, inner } = await openAccess();
        try {
            // run-agent-turn 的子装配点透传父会话坐标生成的同一份集合（不按子会话 id 重算，spec §3.3）。
            const childAllowed = new FilteringVfsService(inner, AgentAllowedPaths.build(PROJECT, SESSION));
            assert.equal(unwrap(await childAllowed.read("/projects/p1/meta/项目设定.md")).content, "项目设定内容");
            assert.equal(unwrap(await childAllowed.read("/projects/p1/sessions/s1/workplace/大纲.md")).content, "会话一大纲");
            await rejectsErr(() => childAllowed.read("/projects/p1/sessions/s2/workplace/大纲.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            // 对照（本用例的牙）：按子会话 id 重算会得到兄弟会话 s2 的视角——父会话
            // 文件不可见、s2 文件反而可见。透传与重算两种实现在此观测面行为不同，
            // 上面的成功断言才咬得住「透传父会话集合」的接线（run-agent-turn 子装配点）。
            const recomputed = new FilteringVfsService(inner, AgentAllowedPaths.build(PROJECT, "s2"));
            await rejectsErr(() => recomputed.read("/projects/p1/sessions/s1/workplace/大纲.md"), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"));
            });
            assert.equal(unwrap(await recomputed.read("/projects/p1/sessions/s2/workplace/大纲.md")).content, "会话二大纲");
        } finally {
            await conn.close();
        }
    });
});

describe("ToolPathPolicy 第二道闸（Step 8 抽取与 normalize）", () => {
    const ctx = { allowedPaths: AgentAllowedPaths.build(PROJECT, SESSION) };

    it("顶层 path 逃逸（.. 消解后越界）被拒", () => {
        assert.equal(
            ToolPathPolicy.check({ path: "/projects/p1/sessions/s1/workplace/../../s2/workplace/大纲.md" }, ctx),
            "/projects/p1/sessions/s1/workplace/../../s2/workplace/大纲.md",
        );
        assert.equal(ToolPathPolicy.check({ path: "/projects/p1/meta/项目设定.md" }, ctx), null);
    });

    it("相对路径（normalize 失败）在启用 allowedPaths 时被拒", () => {
        assert.equal(ToolPathPolicy.check({ path: "相对/路径.md" }, ctx), "相对/路径.md");
    });

    it("glob options.cwd 越界被拒", () => {
        assert.equal(ToolPathPolicy.check({ pattern: "**/*.md", options: { cwd: "/projects/p2/workplace" } }, ctx), "/projects/p2/workplace");
    });

    it("grep options.pathPrefix 越界被拒", () => {
        assert.equal(ToolPathPolicy.check({ pattern: "x", options: { pathPrefix: "/projects/p1/sessions/s2" } }, ctx), "/projects/p1/sessions/s2");
    });

    it("父链目录放行（主闸 isVisiblePath 同款宽口径）：五前缀的祖先链不被第二道闸拦断导航", () => {
        assert.equal(ToolPathPolicy.check({ action: "ls", path: "/projects" }, ctx), null);
        assert.equal(ToolPathPolicy.check({ action: "ls", path: "/projects/p1" }, ctx), null);
        assert.equal(ToolPathPolicy.check({ action: "ls", path: "/projects/p1/sessions" }, ctx), null);
        assert.equal(ToolPathPolicy.check({ pattern: "**/*.md", options: { cwd: "/projects/p1" } }, ctx), null);
        // 宽口径的边界在叶子不在中间层：不是任一前缀祖先的兄弟分支照旧拒——
        // p2 整段与 p1 下的兄弟会话 s2 都不在任何 allowed 前缀的后代链上
        assert.equal(ToolPathPolicy.check({ action: "ls", path: "/projects/p2" }, ctx), "/projects/p2");
        assert.equal(ToolPathPolicy.check({ action: "ls", path: "/projects/p1/sessions/s2" }, ctx), "/projects/p1/sessions/s2");
        assert.equal(
            ToolPathPolicy.check({ action: "ls", path: "/projects/p1/sessions/s2/workplace/大纲.md" }, ctx),
            "/projects/p1/sessions/s2/workplace/大纲.md",
        );
    });

    it("extractInputPaths：抽取 options.cwd / options.pathPrefix；filePath 幽灵字段不再抽取", () => {
        assert.deepEqual(
            ToolPathPolicy.extractInputPaths({ pattern: "**/*.md", options: { cwd: "/workplace" } }),
            ["/workplace"],
        );
        assert.deepEqual(
            ToolPathPolicy.extractInputPaths({ pattern: "x", options: { pathPrefix: "/meta" } }),
            ["/meta"],
        );
        assert.deepEqual(ToolPathPolicy.extractInputPaths({ filePath: "/workplace/幽灵.md" }), []);
    });
});

describe("ToolRunner 双闸串联（真实 fs 工具 × FilteringVfsService，T-ACC1 导航链的验收形态）", () => {
    const entriesOf = (out: unknown): string[] => (out as { entries: readonly { path: string }[] }).entries.map((entry) => entry.path).sort();

    it("fs ls 从 / 逐级走到 /projects/p1/meta：policy 放行父链、主闸返回过滤后条目，兄弟会话分支不可达", async () => {
        const { conn, allowed } = await openAccess();
        try {
            const { runner, ctx } = openRunner(allowed);
            const root = unwrap(await runner.call("fs", { action: "ls", path: "/" }, ctx));
            assert.ok(entriesOf(root).includes("/projects"), "根层必须看得见 /projects 目录行（第二道闸不再拦断导航链）");
            assert.deepEqual(entriesOf(unwrap(await runner.call("fs", { action: "ls", path: "/projects" }, ctx))), ["/projects/p1"]);
            assert.deepEqual(entriesOf(unwrap(await runner.call("fs", { action: "ls", path: "/projects/p1" }, ctx))), [
                "/projects/p1/meta",
                "/projects/p1/sessions",
                "/projects/p1/workplace",
            ]);
            // sessions 层只见父链上的本会话，兄弟分支到叶子都不可达（宽口径的边界在叶子）
            assert.deepEqual(entriesOf(unwrap(await runner.call("fs", { action: "ls", path: "/projects/p1/sessions" }, ctx))), ["/projects/p1/sessions/s1"]);
            const meta = unwrap(await runner.call("fs", { action: "ls", path: "/projects/p1/meta" }, ctx));
            assert.deepEqual(entriesOf(meta), ["/projects/p1/meta/项目设定.md"]);
        } finally {
            await conn.close();
        }
    });

    it("双闸串联下越界叶子仍被拒在 policy 层（TOOL_FORBIDDEN，tool.run 不执行）", async () => {
        const { conn, allowed } = await openAccess();
        try {
            const { runner, ctx } = openRunner(allowed);
            await rejectsErr(() => runner.call("fs", { action: "ls", path: "/projects/p1/sessions/s2/workplace/大纲.md" }, ctx), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "TOOL_FORBIDDEN"), `应报 TOOL_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
            });
        } finally {
            await conn.close();
        }
    });
});

describe("祖先目录突变闸（独立复审 2026-12-05：递归删除不得删穿整树）", () => {
    /** allowedPaths 五前缀的父链目录：读导航放行，突变（删/写/建/改名）必须全拒。 */
    const ANCESTORS = ["/projects", "/projects/p1", "/projects/p1/sessions"] as const;
    const policyCtx = { allowedPaths: AgentAllowedPaths.build(PROJECT, SESSION) };
    const expectForbidden = (e: unknown, label: string): void => {
        assert.ok(AppErrorOps.is(e, "VFS_FORBIDDEN"), `${label} 应报 VFS_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
    };

    it("主闸：祖先目录 delete / hardDelete 全拒（rm 自动递归删穿整树的入口），整树原样", async () => {
        const { conn, inner, allowed } = await openAccess();
        try {
            for (const dir of ANCESTORS) {
                await rejectsErr(() => allowed.delete(dir, {recursive: true}), (e: unknown) => expectForbidden(e, `delete ${dir}`));
                await rejectsErr(() => allowed.delete(dir), (e: unknown) => expectForbidden(e, `delete ${dir}（默认 options）`));
                await rejectsErr(() => allowed.hardDelete(dir, {recursive: true}), (e: unknown) => expectForbidden(e, `hardDelete ${dir}`));
            }
            // 牙：任一祖先层被放行，rm 的自动递归会把兄弟会话、项目 meta、自己的
            // 文件整树删穿——这里逐项断言全部还在
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s1/workplace/大纲.md")).content, "会话一大纲");
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s2/workplace/大纲.md")).content, "会话二大纲");
            assert.equal(unwrap(await inner.read("/projects/p1/meta/项目设定.md")).content, "项目设定内容");
            assert.equal(unwrap(await inner.read("/projects/p2/meta/别项目设定.md")).content, "其他项目设定");
        } finally {
            await conn.close();
        }
    });

    it("主闸：祖先目录上的 write / mkdir / renamePath / renamePrefix 全拒", async () => {
        const { conn, allowed } = await openAccess();
        try {
            await rejectsErr(() => allowed.write("/projects/越权.md", "x"), (e: unknown) => expectForbidden(e, "write 祖先层"));
            await rejectsErr(() => allowed.mkdir("/projects/p1/sessions"), (e: unknown) => expectForbidden(e, "mkdir 祖先层"));
            await rejectsErr(() => allowed.renamePrefix("/projects", "/projects-renamed"), (e: unknown) => expectForbidden(e, "renamePrefix /projects"));
            await rejectsErr(() => allowed.renamePrefix("/projects/p1/sessions", "/projects/p1/sessions-x"), (e: unknown) => expectForbidden(e, "renamePrefix sessions 层"));
            await rejectsErr(() => allowed.renamePath("/projects/p1/sessions/s1/workplace/大纲.md", "/projects/偷走.md"), (e: unknown) => expectForbidden(e, "renamePath 越界 to"));
        } finally {
            await conn.close();
        }
    });

    it("严格口径的边界在自身命中：递归删除本会话子树根放行，兄弟会话不受波及", async () => {
        const { conn, inner, allowed } = await openAccess();
        try {
            unwrap(await allowed.delete("/projects/p1/sessions/s1", {recursive: true}));
            const own = await inner.list("/projects/p1/sessions/s1/workplace");
            assert.ok(!own.ok && AppErrorOps.is(own.error, "VFS_NOT_FOUND"), "本会话子树应已删净");
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s2/workplace/大纲.md")).content, "会话二大纲");
        } finally {
            await conn.close();
        }
    });

    it("第二道闸：突变 action 与 write/edit 形态的祖先路径按严格口径拒，ls 导航照旧放行", () => {
        assert.equal(ToolPathPolicy.check({action: "rm", path: "/projects"}, policyCtx), "/projects");
        assert.equal(ToolPathPolicy.check({action: "rm", path: "/projects/p1"}, policyCtx), "/projects/p1");
        assert.equal(ToolPathPolicy.check({action: "rmdir", path: "/projects/p1/sessions"}, policyCtx), "/projects/p1/sessions");
        assert.equal(ToolPathPolicy.check({action: "mkdir", path: "/projects"}, policyCtx), "/projects");
        assert.equal(ToolPathPolicy.check({action: "mv", from: "/projects/p1", to: "/projects-renamed"}, policyCtx), "/projects/p1");
        assert.equal(ToolPathPolicy.check({action: "cp", from: "/projects/p1", to: "/projects/p1/sessions/s1/workplace/偷.png"}, policyCtx), "/projects/p1");
        assert.equal(ToolPathPolicy.check({path: "/projects/越权.md", content: "x"}, policyCtx), "/projects/越权.md");
        // ls 是读导航：祖先链照旧放行（T-ACC1 导航链不被本闸误杀）
        assert.equal(ToolPathPolicy.check({action: "ls", path: "/projects"}, policyCtx), null);
        // 自身命中（含前缀根自身）的突变照常放行——严格口径不拦合法操作
        assert.equal(ToolPathPolicy.check({action: "rm", path: "/projects/p1/sessions/s1"}, policyCtx), null);
        assert.equal(ToolPathPolicy.check({action: "rm", path: "/projects/p1/meta"}, policyCtx), null);
    });

    it("双闸串联：fs rm /projects 在 policy 层拒（TOOL_FORBIDDEN，run 不执行），整树原样", async () => {
        const { conn, inner, allowed } = await openAccess();
        try {
            const { runner, ctx } = openRunner(allowed);
            await rejectsErr(() => runner.call("fs", {action: "rm", path: "/projects"}, ctx), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "TOOL_FORBIDDEN"), `应报 TOOL_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
            });
            // 复审端到端探针的回归锁：探针放行形态下这条 rm 把兄弟会话、项目 meta、
            // 自己的文件整树删穿——这里断言什么都没少
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s2/workplace/大纲.md")).content, "会话二大纲");
            assert.equal(unwrap(await inner.read("/projects/p2/meta/别项目设定.md")).content, "其他项目设定");
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s1/workplace/大纲.md")).content, "会话一大纲");
        } finally {
            await conn.close();
        }
    });

    it("fs rm 的目录自动递归在自身范围内保持：mkdir + write + rm（不带 -r）删净子树", async () => {
        const { conn, inner, allowed } = await openAccess();
        try {
            const { runner, ctx } = openRunner(allowed);
            const dir = "/projects/p1/sessions/s1/workplace/tmp待删";
            unwrap(await runner.call("fs", {action: "mkdir", path: dir}, ctx));
            unwrap(await runner.call("write", {path: `${dir}/note.md`, content: "x"}, ctx));
            unwrap(await runner.call("fs", {action: "rm", path: dir}, ctx));
            const gone = await inner.list(dir);
            assert.ok(!gone.ok && AppErrorOps.is(gone.error, "VFS_NOT_FOUND"), "rm 目录（自动递归）后自身行与子树应删净");
        } finally {
            await conn.close();
        }
    });
});
