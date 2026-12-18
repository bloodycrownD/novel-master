import assert from "node:assert/strict";
import {  describe, it, mock  } from "node:test";
import {  Result  } from "../../src/api/common/errors/result.js";
import {  DynamicMacrosExpansion  } from "../../src/internal/domain/manager/prompt/expand-dynamic-macros.manager.js";
import type { WorkplaceManager } from "../../src/internal/domain/manager/workplace/workplace.manager.js";
import {  freshCore, getInternalRow, registerInternalRow  } from "../helpers/fresh-core.js";
import type { TdbcConnection } from "@novel-master/core/driver/tdbc";

// di 测试改道（对象装配方案「测试」节）：DynamicMacrosExpansion 补成类登记内部行，静态调用改取行后调实例方法。
freshCore({} as TdbcConnection);
const dynamicMacrosExpansion: DynamicMacrosExpansion = getInternalRow("dynamicMacrosExpansion");

describe("dynamicMacrosExpansion.expand", () => {
    it("T-WEC14：$filetree 展开只走实时 worktree.renderFileTree", async () => {
        // port 已改返回 Result<string, AppError>，mock 同形（裸字符串会落进 Err 分支）
        const renderFileTree = mock.fn(async (_rootPath: string) => Result.ok("/\n└── note.md 全部加载"));
        // ctx 已改传根路径（服务不再绑定根）：实时渲染经内部行 workplaceManager 现取，登记行假件承接 mock
        registerInternalRow("workplaceManager", { renderFileTree } as unknown as WorkplaceManager);

        const out = await dynamicMacrosExpansion.expand("树: {{$filetree}}", { workplaceRootPath: "/projects/p1/sessions/s1/workplace" });

        assert.equal(renderFileTree.mock.callCount(), 1);
        assert.equal(renderFileTree.mock.calls[0]?.arguments[0], "/projects/p1/sessions/s1/workplace");
        assert.equal(out.ok, true);
        assert.match(out.ok ? out.value : "", /note\.md 全部加载/);
    });

    it("T-SNAP1：ctx.filetree 快照优先，不调实时 renderFileTree", async () => {
        // mock 同 Result 形态（port 契约）；快照优先时本 mock 一次都不该被调
        const renderFileTree = mock.fn(async () => Result.ok("/live-tree"));
        registerInternalRow("workplaceManager", { renderFileTree } as unknown as WorkplaceManager);

        const out = await dynamicMacrosExpansion.expand("树: {{$filetree}}", {
            workplaceRootPath: "/projects/p1/sessions/s1/workplace",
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
