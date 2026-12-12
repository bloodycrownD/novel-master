/**
 * {@link UserVfsTurnOps} 纯 build 形状锁（layer-exports §4-93 五方法归位后，
 * op 构造收回 core internal——原 mobile 断言的 tool 形状随所有权搬回 core）。
 * 锁 allocToolIds 形态与 save mapping 逐位不变；服务五方法（impl 一行
 * build + executeOp 转手）经本测试与集成测试共同覆盖。
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { UserVfsTurnOps } from "../../src/internal/domain/manager/chat/build-user-vfs-turn-op.manager.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：UserVfsTurnOps 补成类登记内部行 userVfsTurnOps，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const userVfsTurnOps: UserVfsTurnOps = getInternalRow("userVfsTurnOps");

/** allocToolIds 形态：`tu_<前缀>_<时间戳>_<自增序号>_<批内下标>`。 */
function assertAllocToolId(id: string | undefined, prefix: string, index: number): void {
    assert.match(id ?? "", new RegExp(`^tu_${prefix}_\\d+_\\d+_${index}$`));
}

describe("UserVfsTurnOps build 形状（归位后 core 内部锁）", () => {
    it("buildCreateFile 发 write（new-file）且透传 path/content；content 缺省空串", () => {
        const op = userVfsTurnOps.buildCreateFile("/new.md", "hello");
        assert.equal(op.tools.length, 1);
        assertAllocToolId(op.tools[0]!.id, "create", 0);
        assert.deepEqual(op.tools[0] && { name: op.tools[0].name, input: op.tools[0].input }, {
            name: "write",
            input: { path: "/new.md", content: "hello" },
        });
        const empty = userVfsTurnOps.buildCreateFile("/empty.md");
        assert.deepEqual(empty.tools[0]!.input, { path: "/empty.md", content: "" });
    });

    it("buildMkdir 发 fs/mkdir；buildRename 发 fs/mv 透传 from/to", () => {
        const mkdir = userVfsTurnOps.buildMkdir("dir");
        assert.deepEqual(mkdir.tools[0] && { name: mkdir.tools[0].name, input: mkdir.tools[0].input }, {
            name: "fs",
            input: { action: "mkdir", path: "dir" },
        });
        const rename = userVfsTurnOps.buildRename("/a.md", "/b/c.md");
        assert.deepEqual(rename.tools[0] && { name: rename.tools[0].name, input: rename.tools[0].input }, {
            name: "fs",
            input: { action: "mv", from: "/a.md", to: "/b/c.md" },
        });
    });

    it("buildDelete 发 fs/rm 并透传 recursive（缺省 true）", () => {
        const keepParents = userVfsTurnOps.buildDelete("/old", false);
        assert.deepEqual(keepParents.tools[0] && { name: keepParents.tools[0].name, input: keepParents.tools[0].input }, {
            name: "fs",
            input: { action: "rm", path: "/old", recursive: false },
        });
        const recursive = userVfsTurnOps.buildDelete("/old");
        assert.deepEqual(recursive.tools[0]!.input, { action: "rm", path: "/old", recursive: true });
    });

    it("buildSave 内容无变化返回 null（no-op）；baseline null 落 write/new-file", () => {
        assert.equal(userVfsTurnOps.buildSave({ baseline: "same", path: "/a.md", fileContentAtSave: "same" }), null);
        const write = userVfsTurnOps.buildSave({ baseline: null, path: "/new.md", fileContentAtSave: "body" });
        assert.equal(write!.tools.length, 1);
        assert.deepEqual(write!.tools[0] && { name: write!.tools[0].name, input: write!.tools[0].input }, {
            name: "write",
            input: { path: "/new.md", content: "body" },
        });
    });

    it("buildSave 锚点唯一落 edit 多 hunk；锚点不唯一 fallback write", () => {
        const baseline = "a\nb\nc";
        const edit = userVfsTurnOps.buildSave({ baseline, path: "/a.md", fileContentAtSave: "a\nB\nc" });
        assert.equal(edit!.tools.length, 1);
        assertAllocToolId(edit!.tools[0]!.id, "edit", 0);
        assert.deepEqual(edit!.tools[0] && { name: edit!.tools[0].name, input: edit!.tools[0].input }, {
            name: "edit",
            input: { oldString: "b", newString: "B", path: "/a.md" },
        });

        const fallback = userVfsTurnOps.buildSave({ baseline: "one\ntwo", path: "/a.md", fileContentAtSave: "three\nfour" });
        assert.equal(fallback!.tools.length, 1);
        assert.deepEqual(fallback!.tools[0] && { name: fallback!.tools[0].name, input: fallback!.tools[0].input }, {
            name: "write",
            input: { path: "/a.md", content: "three\nfour" },
        });
    });
});
