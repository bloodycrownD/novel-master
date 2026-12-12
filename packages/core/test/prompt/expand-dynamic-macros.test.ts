import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/either.js";
import {  DynamicMacrosExpansion  } from "../../src/internal/domain/manager/prompt/expand-dynamic-macros.manager.js";
import type { WorkplaceService } from "../../src/internal/domain/model/workplace/workplace.js";
import {  freshCore, getInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：DynamicMacrosExpansion 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const dynamicMacrosExpansion: DynamicMacrosExpansion = getInternalRow("dynamicMacrosExpansion");

describe("dynamicMacrosExpansion.expand", () => {
    it("T-WEC14：$filetree 展开只走实时 worktree.renderFileTree", async () => {
        // port 已改返回 Result<string, AppError>，mock 同形（裸字符串会落进 Err 分支）
        const renderFileTree = mock.fn(async () => Result.ok("/\n└── note.md 全部加载"));
        const worktree = { renderFileTree } as unknown as WorkplaceService;

        const out = await dynamicMacrosExpansion.expand("树: {{$filetree}}", { workplace: worktree });

        assert.equal(renderFileTree.mock.callCount(), 1);
        assert.equal(out.ok, true);
        assert.match(out.ok ? out.value : "", /note\.md 全部加载/);
    });

    it("T-SNAP1：ctx.filetree 快照优先，不调实时 renderFileTree", async () => {
        const renderFileTree = mock.fn(async () => "/live-tree");
        const worktree = { renderFileTree } as unknown as WorkplaceService;

        const out = await dynamicMacrosExpansion.expand("树: {{$filetree}}", {
            workplace: worktree,
            filetree: "/snapshot-tree",
        });

        assert.equal(renderFileTree.mock.callCount(), 0);
        assert.equal(out.ok, true);
        assert.match(out.ok ? out.value : "", /\/snapshot-tree/);
    });

    it("非法宏返回 PROMPT_INVALID_MACRO，不漏出 infra 的 AppError", async () => {
        const out = await dynamicMacrosExpansion.expand("坏: {{.missing}}", {});

        assert.equal(out.ok, false);
        assert.equal(out.ok ? "" : out.error.key, "PROMPT_INVALID_MACRO");
    });
});
