import {  unwrap, rejectsErr  } from "../helpers/result-unwrap.js";
import {  AppErrorOps  } from "../../src/api/common/errors/app-error.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  FsCommandParser, type FsToolInput  } from "../../src/internal/domain/component/command/fs-command.parser.js";
import type { VfsManager } from "../../src/internal/domain/manager/vfs/vfs.manager.js";
import {  getInternalRow  } from "../helpers/fresh-core.js";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

describe("fs-command parser", () => {
    it("parses ls variants", () => {
        // 四期签名：FsCommandParser.parse 失败沿 Result.err 回传，成功解包取命令。
        assert.deepEqual(unwrap(FsCommandParser.parse({ action: "ls" })), {
            kind: "ls",
            dir: "/",
            recursive: false,
        });
        assert.deepEqual(unwrap(FsCommandParser.parse({ action: "ls", path: "/docs" })), {
            kind: "ls",
            dir: "/docs",
            recursive: false,
        });
        assert.deepEqual(
            unwrap(FsCommandParser.parse({ action: "ls", path: "/docs", recursive: true })),
            {
                kind: "ls",
                dir: "/docs",
                recursive: true,
            },
        );
    });

    it("parses mv/rm -r/mkdir/cp -r", () => {
        assert.deepEqual(
            unwrap(FsCommandParser.parse({ action: "mv", from: "/a", to: "/b" })),
            { kind: "mv", from: "/a", to: "/b" },
        );
        assert.deepEqual(
            unwrap(FsCommandParser.parse({ action: "rm", path: "/dir", recursive: true })),
            { kind: "rm", path: "/dir", recursive: true },
        );
        assert.deepEqual(unwrap(FsCommandParser.parse({ action: "mkdir", path: "/new" })), {
            kind: "mkdir",
            path: "/new",
        });
        assert.deepEqual(
            unwrap(FsCommandParser.parse({
                action: "cp",
                from: "/src",
                to: "/dst",
                recursive: true,
            })),
            { kind: "cp", from: "/src", to: "/dst", recursive: true },
        );
    });

    it("支持路径含空格与中文", () => {
        assert.deepEqual(
            unwrap(FsCommandParser.parse({ action: "rm", path: "/my note.md" })),
            { kind: "rm", path: "/my note.md", recursive: false },
        );
        assert.deepEqual(
            unwrap(FsCommandParser.parse({ action: "mv", from: "/诗歌 集", to: "/poems" })),
            { kind: "mv", from: "/诗歌 集", to: "/poems" },
        );
    });

    it("FsCommandParser.classify distinguishes ls from rm", () => {
        assert.equal(FsCommandParser.classify({ action: "ls", path: "/" }).mutating, false);
        assert.equal(FsCommandParser.classify({ action: "rm", path: "x" }).mutating, true);
        assert.equal(
            FsCommandParser.classify({ action: "mv", from: "/a", to: "/b" }).mutating,
            true,
        );
    });

    it("rejects illegal inputs", () => {
        const bad: FsToolInput[] = [
            { action: "foo" },
            { action: "rm" },
            { action: "mv", from: "/a" },
            { action: "cp", to: "/b" },
        ];
        for (const input of bad) {
            const r = FsCommandParser.parse(input);
            assert.ok(!r.ok);
            if (!r.ok) assert.ok(AppErrorOps.is(r.error, "TOOL_INVALID_ARGUMENT"));
        }
    });
});

describe("fs-command integration", () => {
    novelMasterTestFixture();

    it("FsCommandParser.execute mv/rm -r/mkdir/cp -r", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id) as unknown as VfsManager;
        // 统一路径模型：夹具挂 per-session workplace 子树（树根路径全局唯一，跨用例互踩）。
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;

        unwrap(await vfs.write(`${root}/a.txt`, "body"));
        unwrap(
            await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "mv", from: `${root}/a.txt`, to: `${root}/b.txt` })), undefined),
        );
        assert.equal(unwrap(await vfs.read(`${root}/b.txt`)).content, "body");

        unwrap(await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "mkdir", path: `${root}/dir` })), undefined));
        unwrap(await vfs.write(`${root}/dir/x.txt`, "x"));
        unwrap(
            await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({
                    action: "cp",
                    from: `${root}/dir`,
                    to: `${root}/copy`,
                    recursive: true,
                })), undefined),
        );
        assert.equal(unwrap(await vfs.read(`${root}/copy/x.txt`)).content, "x");

        unwrap(
            await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "rm", path: `${root}/copy`, recursive: true })), undefined),
        );
        await rejectsErr(() => vfs.read(`${root}/copy/x.txt`));
    });

    it("rm without recursive recursively deletes non-empty directory", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id) as unknown as VfsManager;
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${root}/.keep`, "")); // mkdir 单层不递归，先建 workplace 根链

        unwrap(await vfs.mkdir(`${root}/55`));
        unwrap(await vfs.write(`${root}/55/诗歌.txt`, "poem"));

        unwrap(await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "rm", path: `${root}/55` })), undefined));
        await rejectsErr(() => vfs.ls(`${root}/55`));
    });

    it("rmdir fails on non-empty directory", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id) as unknown as VfsManager;
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        unwrap(await vfs.write(`${root}/.keep`, "")); // mkdir 单层不递归，先建 workplace 根链
        unwrap(await vfs.mkdir(`${root}/dir`));
        await vfs.write(`${root}/dir/a.txt`, "stay");

        await rejectsErr(() =>
            getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "rmdir", path: `${root}/dir` })), undefined),
        );
    });

    it("ls output truncates at 50KB", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`p-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const vfs = ctx.sessionVfs(project.id, session.id) as unknown as VfsManager;
        const root = `/projects/${project.id}/sessions/${session.id}/workplace`;
        for (let i = 0; i < 4000; i++) {
            unwrap(await vfs.write(`${root}/f-${i}.txt`, "x"));
        }
        const out = unwrap(
            await getInternalRow("fsCommandManager").execute(unwrap(FsCommandParser.parse({ action: "ls", path: root, recursive: true })), undefined),
        );
        assert.ok("entries" in out);
        assert.equal(out.truncated, true);
        assert.ok(out.entries.length < out.total);
    });
});
