import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import {  WorkplaceFileTreeFormatter  } from "../../src/internal/domain/component/workplace/workplace-file-tree.formatter.js";
import {  unwrap  } from "../helpers/result-unwrap.js";

describe("worktree file tree", () => {
    it("renders nested dirs and files", () => {
        const root = "/projects/p1/sessions/s1/workplace/w";
        const allDirs = new Set([root, `${root}/src`, `${root}/tests`]);
        const fileSet = new Set([
            `${root}/src/index.ts`,
            `${root}/src/utils.ts`,
            `${root}/tests/index.test.ts`,
            `${root}/package.json`,
            `${root}/README.md`,
        ]);
        const tree = unwrap(WorkplaceFileTreeFormatter.render({
            rootPath: root,
            allDirs,
            fileSet,
            dirRuleMap: new Map(),
            mtimeByPath: new Map(),
        }));
        assert.equal(
            tree,
            [
                "w/",
                "├── src/",
                "│   ├── index.ts",
                "│   └── utils.ts",
                "├── tests/",
                "│   └── index.test.ts",
                "├── package.json",
                "└── README.md",
            ].join("\n"),
        );
    });

    it("uses last segment as root label（根 `/` 原样）", () => {
        assert.equal(WorkplaceFileTreeFormatter.rootLabel("/projects/p1/sessions/s1/workplace"), "workplace");
        assert.equal(WorkplaceFileTreeFormatter.rootLabel("/workplace"), "workplace");
        assert.equal(WorkplaceFileTreeFormatter.rootLabel("/"), "/");
    });

    it("returns root line only when empty", () => {
        const tree = unwrap(WorkplaceFileTreeFormatter.render({
            rootPath: "/projects/p1/sessions/s1/workplace",
            allDirs: new Set(["/projects/p1/sessions/s1/workplace"]),
            fileSet: new Set(),
            dirRuleMap: new Map(),
            mtimeByPath: new Map(),
        }));
        assert.equal(tree, "workplace/");
    });
});
