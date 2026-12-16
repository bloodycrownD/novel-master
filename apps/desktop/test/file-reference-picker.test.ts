import assert from "node:assert/strict";
import test from "node:test";
import { CoreServices } from "@novel-master/core/registry";

// 对象装配改道：ChatParts 模块级单例出口已删（方案「行名」表），行名 chatParts（常驻行），经登记表取。
const ChatParts = CoreServices.get("chatPartsService");
import { listPickerChildRows } from "@/features/chat/FileReferencePicker";
import type { WorkplaceListRowDto } from "@shared/ipc-types";

/** 夹具补 main 映射层带出的字段（name/parentPath/relativePath，§5.3）。 */
function dirRow(path: string, parentPath: string, relativePath: string): WorkplaceListRowDto {
    return { kind: "dir", path, ruleState: "rule_on", parentPath, relativePath };
}

function fileRow(path: string, name: string, parentPath: string, relativePath: string, inclusionMode: "show" | "hide" = "show", displayState: "full" | "hidden" = "full"): WorkplaceListRowDto {
    return { kind: "file", path, name, parentPath, relativePath, inclusionMode, displayState };
}

const fixtureRows: WorkplaceListRowDto[] = [
    dirRow("/", "/", ""),
    dirRow("/notes", "/", "notes"),
    fileRow("/a.md", "a.md", "/", "a.md"),
    fileRow("/notes/b.md", "b.md", "/notes", "notes/b.md"),
    fileRow("/notes/c.md", "c.md", "/notes", "notes/c.md"),
    fileRow("/hidden.md", "hidden.md", "/", "hidden.md", "hide", "hidden"),
];

test("listPickerChildRows：点目录进 cwd 后仅显示直子（含隐藏文件）", () => {
    const atRoot = listPickerChildRows(fixtureRows, "/");
    assert.deepEqual(
        atRoot.map((r) => r.path),
        ["/notes", "/a.md", "/hidden.md"],
    );

    // 相当于点目录进入 /notes 后的列表
    const inNotes = listPickerChildRows(fixtureRows, "/notes");
    assert.deepEqual(
        inNotes.map((r) => r.path),
        ["/notes/b.md", "/notes/c.md"],
    );
});

test("勾选目录确认产出 @path/ token", () => {
    const dirs = ChatParts.tokensFromPickerSelection(["/notes"], []);
    if (!dirs.ok) throw dirs.error;
    assert.deepEqual(dirs.value, ["@/notes/"]);
    const root = ChatParts.tokensFromPickerSelection(["/"], []);
    if (!root.ok) throw root.error;
    assert.deepEqual(root.value, ["@/"]);
});

test("文件多选确认产出多条 @path token", () => {
    const files = ChatParts.tokensFromPickerSelection([], [
        "/a.md",
        "/notes/b.md",
    ]);
    if (!files.ok) throw files.error;
    assert.deepEqual(files.value, ["@/a.md", "@/notes/b.md"]);
});

test("多目录与多文件同确认不互斥", () => {
    const mixed = ChatParts.tokensFromPickerSelection(
        ["/notes", "/"],
        ["/a.md", "/notes/b.md"],
    );
    if (!mixed.ok) throw mixed.error;
    assert.deepEqual(mixed.value, ["@/notes/", "@/", "@/a.md", "@/notes/b.md"]);
});
