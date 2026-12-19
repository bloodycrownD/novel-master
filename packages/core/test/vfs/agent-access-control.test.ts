import assert from "node:assert/strict";
import {  freshCore  } from "../helpers/fresh-core.js";
import {  describe, it  } from "node:test";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import { TdbcOpen } from "@novel-master/core/common";
import {  BETTER_SQLITE3_DRIVER_NAME, BetterSqlite3Register  } from "@novel-master/tdbc-driver-better-sqlite3";
import type { TdbcConnection } from "../../src/api/driver/tdbc.js";
import {
    VFS_CONTENT_BLOB_SCHEMA_STATEMENTS,
    VFS_REVISION_SCHEMA_STATEMENTS,
    VFS_SCHEMA_STATEMENTS,
} from "../../src/internal/generated/schema/schema.generated.js";
import {  VfsManager  } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  SqliteVfsEntryRepository  } from "../../src/internal/domain/repository/vfs/impl/sqlite-vfs-entry.repository.js";
import {  TdbcTemplate  } from "../../src/internal/infra/tdbc/logic/tdbc-template.js";
import {  VfsRoots  } from "../../src/api/model/vfs/vfs-roots.js";
import {  ToolPathPolicy  } from "../../src/internal/domain/component/tool/tool-path-policy.js";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";
import {  ToolRunner  } from "../../src/internal/domain/manager/tool/core/tool-runner.manager.js";
import {  FileTools  } from "../../src/internal/domain/manager/tool/vfs/vfs-tools.manager.js";
import type {  BuiltinToolContext  } from "../../src/internal/domain/manager/tool/core/builtin-tool-context.manager.js";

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
 * 不经 novel-master-fixture（G-34 窗口）：自建内存库 + canonical DDL，inner 走
 * VfsManager 纯 repo 形态。范围限制不再包在 VFS 外面（restrictVfs 已删），
 * 落在文件工具入口的 VfsPathScopePolicy（主闸，ctx.allowedPaths）与 ToolRunner
 * 的 ToolPathPolicy（第二道闸）——可见范围断言一律经真实工具（ToolRunner）做。
 */

const PROJECT = "p1";
const SESSION = "s1";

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

async function openAccess(): Promise<{ conn: TdbcConnection; inner: VfsManager }> {
    BetterSqlite3Register.register();
    const conn = await TdbcOpen.open("tdbc:sqlite:file::memory:", { driver: BETTER_SQLITE3_DRIVER_NAME, filename: ":memory:" });
    for (const sql of [...VFS_SCHEMA_STATEMENTS, ...VFS_REVISION_SCHEMA_STATEMENTS, ...VFS_CONTENT_BLOB_SCHEMA_STATEMENTS]) {
        await conn.execute(sql);
    }
    // 默认装配与生产同构（freshCore 装代绑 conn）。
    freshCore(conn);
    // 夹具只建表、没走 bootstrap：列根目录前先种根行 `/`（与 bootstrap 的 seedRootEntry 同口径）。
    unwrap(await new SqliteVfsEntryRepository(new TdbcTemplate(conn)).insert({ path: "/", entryKind: "directory" }));
    const inner = new VfsManager();
    for (const [path, content] of TREE_FILES) {
        unwrap(await inner.write(path, content));
    }
    return { conn, inner };
}

/** 生产装配形态（run-agent-turn 主/子两处）：六个文件工具全量注册，ctx.vfs 是不过滤的 VfsManager、allowedPaths 接会话可见前缀集合。 */
function openRunner(inner: VfsManager): { runner: ToolRunner<BuiltinToolContext>; ctx: BuiltinToolContext } {
    const tools = FileTools.create();
    assert.ok(tools.some((tool) => tool.name === "fs"), "内置文件工具面必须含 fs");
    const registry = mountToolRegistry();
    for (const tool of tools) {
        registry.register(tool);
    }
    return { runner: new ToolRunner(), ctx: { vfs: inner, projectId: PROJECT, sessionId: SESSION, allowedPaths: VfsRoots.sessionAllowedPaths(PROJECT, SESSION) } };
}

describe("VfsRoots.sessionAllowedPaths（spec §3.3 前缀集合）", () => {
    it("返回五个前缀：本会话整棵子树 + 项目与全局的两个子目录", () => {
        assert.deepEqual(VfsRoots.sessionAllowedPaths("p1", "s1"), [
            "/projects/p1/sessions/s1",
            "/projects/p1/meta",
            "/projects/p1/workplace",
            "/meta",
            "/workplace",
        ]);
    });

    it("不放行 /projects/{pid} 整段（兄弟会话不得漏进可见范围）", () => {
        const allowed = VfsRoots.sessionAllowedPaths("p1", "s1");
        assert.equal(allowed.includes("/projects/p1"), false);
    });
});

describe("T-ACC1 会话智能体可见范围（经文件工具入口）", () => {
    const expectToolForbidden = (e: unknown, label: string): void => {
        assert.ok(AppErrorOps.is(e, "TOOL_FORBIDDEN"), `${label} 应报 TOOL_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
    };

    it("可读本会话 workplace、所属项目 meta/workplace、全局 meta/workplace（prd.md:211）", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const read = async (path: string) => unwrap(await runner.call<{ content: string }>("read", { path }, ctx)).content;
            assert.equal(await read("/projects/p1/sessions/s1/workplace/大纲.md"), "会话一大纲");
            assert.equal(await read("/projects/p1/sessions/s1/meta/会话备忘.md"), "会话一备忘");
            assert.equal(await read("/projects/p1/meta/项目设定.md"), "项目设定内容");
            assert.equal(await read("/projects/p1/workplace/项目模板.md"), "项目模板内容");
            assert.equal(await read("/meta/skills/大纲循环/SKILL.md"), "全局技能正文");
            assert.equal(await read("/workplace/全局模板.md"), "全局模板内容");
        } finally {
            await conn.close();
        }
    });

    it("写断言（A-5）：全局、所属项目、本会话的 meta 与 workplace 各写入成功（prd.md:107 范围内全部可写）", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const targets: readonly [string, string][] = [
                ["/meta/新全局笔记.md", "写全局 meta"],
                ["/workplace/新全局模板.md", "写全局 workplace"],
                ["/projects/p1/meta/新项目笔记.md", "写项目 meta"],
                ["/projects/p1/workplace/新项目模板.md", "写项目 workplace"],
                ["/projects/p1/sessions/s1/meta/新会话笔记.md", "写会话 meta"],
                ["/projects/p1/sessions/s1/workplace/新大纲.md", "写会话 workplace"],
            ];
            for (const [path, content] of targets) {
                unwrap(await runner.call("write", { path, content }, ctx));
                assert.equal(unwrap(await inner.read(path)).content, content, `写入后回读失败：${path}`);
            }
        } finally {
            await conn.close();
        }
    });

    it("同项目其他会话与其他项目全部拒绝：读、写、删、建目录（prd.md:212）", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            await rejectsErr(() => runner.call("read", { path: "/projects/p1/sessions/s2/workplace/大纲.md" }, ctx), (e: unknown) => expectToolForbidden(e, "read 兄弟会话"));
            await rejectsErr(() => runner.call("write", { path: "/projects/p1/sessions/s2/workplace/越权.md", content: "x" }, ctx), (e: unknown) => expectToolForbidden(e, "write 兄弟会话"));
            await rejectsErr(() => runner.call("read", { path: "/projects/p2/workplace/别项目.md" }, ctx), (e: unknown) => expectToolForbidden(e, "read 其他项目"));
            await rejectsErr(() => runner.call("write", { path: "/projects/p2/workplace/越权.md", content: "x" }, ctx), (e: unknown) => expectToolForbidden(e, "write 其他项目"));
            await rejectsErr(() => runner.call("fs", { action: "rm", path: "/projects/p2/workplace/别项目.md" }, ctx), (e: unknown) => expectToolForbidden(e, "rm 其他项目"));
            await rejectsErr(() => runner.call("fs", { action: "mkdir", path: "/projects/p3" }, ctx), (e: unknown) => expectToolForbidden(e, "mkdir 其他项目根"));
            await rejectsErr(() => runner.call("fs", { action: "mkdir", path: "/projects/p1/sessions/s2/workplace/新目录" }, ctx), (e: unknown) => expectToolForbidden(e, "mkdir 兄弟会话"));
            // 越界调用一个都没落到树上：兄弟会话与其他项目的文件原样，没有新建任何目录。
            assert.equal(unwrap(await inner.read("/projects/p1/sessions/s2/workplace/大纲.md")).content, "会话二大纲");
            assert.equal(unwrap(await inner.read("/projects/p2/workplace/别项目.md")).content, "其他项目内容");
            assert.ok(!unwrap(await inner.ls("/projects")).some((entry) => entry.path === "/projects/p3"));
            assert.ok(!unwrap(await inner.ls("/projects/p1/sessions/s2/workplace")).some((entry) => entry.path.endsWith("新目录")));
        } finally {
            await conn.close();
        }
    });

    it("`..` 逃逸被拒（normalize 后比对）：中途逃逸到兄弟会话按越界拒；越根的 .. 同样被拒", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            await rejectsErr(() => runner.call("read", { path: "/projects/p1/sessions/s1/workplace/../../s2/workplace/大纲.md" }, ctx), (e: unknown) => expectToolForbidden(e, "read .. 逃逸"));
            await rejectsErr(() => runner.call("write", { path: "/projects/p1/sessions/s1/workplace/../../s2/workplace/越权.md", content: "x" }, ctx), (e: unknown) => expectToolForbidden(e, "write .. 逃逸"));
            await rejectsErr(() => runner.call("read", { path: "/projects/p1/sessions/s1/../../../../../x.md" }, ctx), (e: unknown) => expectToolForbidden(e, "read 越根 .."));
            assert.ok(!unwrap(await inner.ls("/projects/p1/sessions/s2/workplace")).some((entry) => entry.path.endsWith("越权.md")));
        } finally {
            await conn.close();
        }
    });

    it("glob：cwd 越界被拒；无 cwd 时结果过滤；范围内 cwd 正常收窄", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            await rejectsErr(() => runner.call("glob", { pattern: "**/*.md", options: { cwd: "/projects/p2/workplace" } }, ctx), (e: unknown) => expectToolForbidden(e, "glob cwd 越界"));
            const all = unwrap(await runner.call<{ paths: string[] }>("glob", { pattern: "**/*.md" }, ctx)).paths;
            assert.ok(all.includes("/projects/p1/sessions/s1/workplace/大纲.md"));
            assert.ok(!all.includes("/projects/p1/sessions/s2/workplace/大纲.md"), "glob 结果泄漏兄弟会话文件");
            assert.ok(!all.includes("/projects/p2/workplace/别项目.md"), "glob 结果泄漏其他项目文件");
            const scoped = unwrap(await runner.call<{ paths: string[] }>("glob", { pattern: "**/*.md", options: { cwd: "/projects/p1/meta" } }, ctx)).paths;
            assert.deepEqual(scoped, ["/projects/p1/meta/项目设定.md"]);
        } finally {
            await conn.close();
        }
    });

    it("grep：pathPrefix 越界被拒；结果过滤后无越界命中", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            await rejectsErr(() => runner.call("grep", { pattern: "大纲", options: { pathPrefix: "/projects/p2/workplace" } }, ctx), (e: unknown) => expectToolForbidden(e, "grep pathPrefix 越界"));
            const hitPaths = unwrap(await runner.call<{ matches: { path: string }[] }>("grep", { pattern: "大纲" }, ctx)).matches.map((match) => match.path);
            assert.ok(hitPaths.includes("/projects/p1/sessions/s1/workplace/大纲.md"));
            assert.ok(!hitPaths.includes("/projects/p1/sessions/s2/workplace/大纲.md"), "grep 结果泄漏兄弟会话命中");
            assert.ok(!hitPaths.includes("/projects/p2/workplace/别项目.md"), "grep 结果泄漏其他项目命中");
        } finally {
            await conn.close();
        }
    });
});

describe("ToolRunner 双闸串联（真实 fs 工具，T-ACC1 导航链的验收形态）", () => {
    const entriesOf = (out: unknown): string[] => (out as { entries: readonly { path: string }[] }).entries.map((entry) => entry.path).sort();

    it("fs ls 从 / 逐级走到 /projects/p1/meta：policy 放行父链、主闸返回过滤后条目，兄弟会话分支不可达", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const root = unwrap(await runner.call("fs", { action: "ls", path: "/" }, ctx));
            assert.ok(entriesOf(root).includes("/projects"), "根层必须看得见 /projects 目录行（第二道闸不再拦断导航链）");
            assert.deepEqual(entriesOf(root), ["/meta", "/projects", "/workplace"]);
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

    it("列目录看不到越界路径：根只见 meta/workplace/projects，sessions 层只见本会话（prd.md:212）", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const ls = async (path: string) => entriesOf(unwrap(await runner.call("fs", { action: "ls", path }, ctx)));
            assert.deepEqual(await ls("/"), ["/meta", "/projects", "/workplace"]);
            assert.deepEqual(await ls("/projects"), ["/projects/p1"]);
            assert.deepEqual(await ls("/projects/p1/sessions"), ["/projects/p1/sessions/s1"]);
            assert.deepEqual(await ls("/projects/p1"), [
                "/projects/p1/meta",
                "/projects/p1/sessions",
                "/projects/p1/workplace",
            ]);
        } finally {
            await conn.close();
        }
    });

    it("递归 ls 同样被过滤：结果无兄弟会话与其他项目的任何行", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const paths = entriesOf(unwrap(await runner.call("fs", { action: "ls", path: "/", recursive: true }, ctx)));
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
    it("双闸串联下越界叶子仍被拒在 policy 层（TOOL_FORBIDDEN，tool.run 不执行）", async () => {
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            await rejectsErr(() => runner.call("fs", { action: "ls", path: "/projects/p1/sessions/s2/workplace/大纲.md" }, ctx), (e: unknown) => {
                assert.ok(AppErrorOps.is(e, "TOOL_FORBIDDEN"), `应报 TOOL_FORBIDDEN，实际 ${AppErrorOps.is(e) ? e.key : String(e)}`);
            });
        } finally {
            await conn.close();
        }
    });
});

describe("ToolPathPolicy 第二道闸（Step 8 抽取与 normalize）", () => {
    const ctx = { allowedPaths: VfsRoots.sessionAllowedPaths(PROJECT, SESSION) };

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

describe("祖先目录突变闸（独立复审 2026-12-05：递归删除不得删穿整树；主闸已随 restrictVfs 删除，只剩第二道闸）", () => {
    const policyCtx = { allowedPaths: VfsRoots.sessionAllowedPaths(PROJECT, SESSION) };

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
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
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
        const { conn, inner } = await openAccess();
        try {
            const { runner, ctx } = openRunner(inner);
            const dir = "/projects/p1/sessions/s1/workplace/tmp待删";
            unwrap(await runner.call("fs", {action: "mkdir", path: dir}, ctx));
            unwrap(await runner.call("write", {path: `${dir}/note.md`, content: "x"}, ctx));
            unwrap(await runner.call("fs", {action: "rm", path: dir}, ctx));
            const gone = await inner.ls(dir);
            assert.ok(!gone.ok && AppErrorOps.is(gone.error, "VFS_NOT_FOUND"), "rm 目录（自动递归）后自身行与子树应删净");
        } finally {
            await conn.close();
        }
    });
});
