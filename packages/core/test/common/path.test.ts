import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Path } from "@/api/common/path.js";
import { unwrap, unwrapErr } from "../helpers/result-unwrap.js";

describe("Path.join", () => {
    it("根 + 相对段：可带或不带前导 `/`，多段一次拼", () => {
        assert.equal(unwrap(Path.join("/projects/p1/workplace", "a.md")), "/projects/p1/workplace/a.md");
        assert.equal(unwrap(Path.join("/projects/p1/workplace", "/a.md")), "/projects/p1/workplace/a.md");
        assert.equal(unwrap(Path.join("/projects/p1", "sessions", "s1", "meta")), "/projects/p1/sessions/s1/meta");
    });

    it("拼接后规范化：消解 `.` 与不逃出 base 的 `..` 回溯", () => {
        assert.equal(unwrap(Path.join("/a/b", "./c")), "/a/b/c");
        assert.equal(unwrap(Path.join("/a/b", "c/../d")), "/a/b/d");
        assert.equal(unwrap(Path.join("/a/b", "c/..")), "/a/b");
        assert.equal(unwrap(Path.join("/a/b", "c/", "d/./e")), "/a/b/c/d/e");
    });

    it("逃出 base 的 `..` 段报 VFS_INVALID_PATH（不向上钻；`..` 把新增段弹空即越界）", () => {
        assert.equal(unwrapErr(Path.join("/a/b", "../c")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.join("/a/b", "../../c")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.join("/a/b", "c/../..")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.join("/", "..")).key, "VFS_INVALID_PATH");
    });

    it("尾斜杠与反斜杠：base 带尾斜杠等价；段内反斜杠按分隔符处理", () => {
        assert.equal(unwrap(Path.join("/a/b/", "c")), "/a/b/c");
        assert.equal(unwrap(Path.join("/a/b", "c\\d.txt")), "/a/b/c/d.txt");
    });

    it("无段时返回 base 自身；base 非法走错误通道", () => {
        assert.equal(unwrap(Path.join("/a/b")), "/a/b");
        assert.equal(unwrapErr(Path.join("relative/base", "x")).key, "VFS_INVALID_PATH");
    });
});

describe("Path.relative", () => {
    it("to 相对 from 的路径；to === from 返回空串（有意偏离 Node 的 `.`）", () => {
        assert.equal(unwrap(Path.relative("/a", "/a/b/c")), "b/c");
        assert.equal(unwrap(Path.relative("/a/b", "/a/b/c.txt")), "c.txt");
        assert.equal(unwrap(Path.relative("/a/b", "/a/b")), "");
    });

    it("`/` 端点：相对全树根即去掉 leading `/`；根自身 → 空串", () => {
        assert.equal(unwrap(Path.relative("/", "/a/b")), "a/b");
        assert.equal(unwrap(Path.relative("/", "/")), "");
    });

    it("尾斜杠：from/to 的尾斜杠先规范化再比对", () => {
        assert.equal(unwrap(Path.relative("/a/", "/a/b")), "b");
        assert.equal(unwrap(Path.relative("/a", "/a/b/")), "b");
    });

    it("to 不在 from 之下报 VFS_INVALID_PATH（不产 `../`）；同前缀兄弟目录是越界", () => {
        assert.equal(unwrapErr(Path.relative("/a/b", "/c/d")).key, "VFS_INVALID_PATH");
        // `/projects/p/sessions/s2` 与会话根 `…/sessions/s` 前缀相同但不是子路径
        assert.equal(unwrapErr(Path.relative("/projects/p/sessions/s", "/projects/p/sessions/s2")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.relative("/a/b", "/a/bx")).key, "VFS_INVALID_PATH");
    });

    it("非法入参走错误通道", () => {
        assert.equal(unwrapErr(Path.relative("", "/a")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.relative("/a", "not/absolute")).key, "VFS_INVALID_PATH");
    });
});

describe("Path.dirname", () => {
    it("逐级取父目录；根返回自身", () => {
        assert.equal(unwrap(Path.dirname("/a/b/c")), "/a/b");
        assert.equal(unwrap(Path.dirname("/a")), "/");
        assert.equal(unwrap(Path.dirname("/")), "/");
    });

    it("内部先 normalize：尾斜杠、`.`、内部 `..` 先消解；非法路径保留错误通道", () => {
        assert.equal(unwrap(Path.dirname("/a/b/")), "/a");
        assert.equal(unwrap(Path.dirname("/a/b/../c")), "/a");
        assert.equal(unwrapErr(Path.dirname("")).key, "VFS_INVALID_PATH");
        assert.equal(unwrapErr(Path.dirname("../escape")).key, "VFS_INVALID_PATH");
    });
});
