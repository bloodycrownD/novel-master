/**
 * FileHistoryModal 的标题/还原确认文案（vfs-path-interface §8.2 桌面行）：
 * 标题与 aria-label 用「相对归属根」的展示路径（ipcVfsPath displayRelative），
 * 不属任何业务根回退文件名（basename），不再裸露整条绝对路径（不露 /projects
 * /sessions 内部段）。
 *
 * 行为用例与 fetch-models-modal.test.tsx 同范式：注册 react-alias-hook.mjs
 * 把整棵依赖树动态导入统一到根 react 副本上，用 react-test-renderer 真渲组件；
 * mock 拦在 window.novelMasterDesktop.invoke（ipc client 底层出口），按 channel 路由。
 */
import assert from "node:assert/strict";
import { register } from "node:module";
import { describe, it } from "node:test";
import TestRenderer, {
    type ReactTestRenderer,
} from "react-test-renderer";

// 见文件头注释：先注册钩子，再动态导入 act 与组件（统一根 react 副本）。
register(new URL("./react-alias-hook.mjs", import.meta.url));
const { act } = await import("react");
const { FileHistoryModal } = await import("@/features/workspace/FileHistoryModal");

const ABS_PATH = "/projects/p1/sessions/s1/workplace/资料/笔记.md";

/** 拦在 ipc client 底层出口：fileHistoryList 回单条目；path 按 op 分派预设应答。 */
function makeInvoke(display: { readonly relative: string | null; readonly basename: string }): (channel: string, payload?: unknown) => Promise<unknown> {
    return (channel, payload) => {
        if (channel === "nm:vfs/fileHistoryList") {
            return Promise.resolve({
                ok: true,
                data: {
                    path: (payload as { path: string }).path,
                    entries: [{ version: 1, mtimeMs: 1, source: "user" as const, status: "active" as const, isCurrent: true }],
                },
            });
        }
        if (channel === "nm:vfs/path") {
            const req = payload as { op: string };
            if (req.op === "displayRelative") {
                return Promise.resolve({ ok: true, data: { path: display.relative } });
            }
            if (req.op === "basename") {
                return Promise.resolve({ ok: true, data: { path: display.basename } });
            }
        }
        return Promise.reject(new Error(`测试未预期的 IPC channel: ${channel}`));
    };
}

/** 挂全局 window.novelMasterDesktop，返回还原函数。 */
function mockWindow(invoke: (channel: string, payload?: unknown) => Promise<unknown>): () => void {
    const g = globalThis as unknown as {
        window?: unknown;
        IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const prevWindow = g.window;
    const prevActEnv = g.IS_REACT_ACT_ENVIRONMENT;
    g.window = { novelMasterDesktop: { invoke } };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    return () => {
        g.window = prevWindow;
        g.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    };
}

/** 挂载并等待路径换算与历史列表两个 effect 落地。 */
async function mountModal(invoke: (channel: string, payload?: unknown) => Promise<unknown>): Promise<ReactTestRenderer> {
    const restore = mockWindow(invoke);
    let renderer: ReactTestRenderer | undefined;
    try {
        await act(async () => {
            renderer = TestRenderer.create(<FileHistoryModal path={ABS_PATH} onClose={() => undefined} />);
        });
        // displayRelative（+ 可能的 basename 回退）与 fileHistoryList 是两条异步链，多涮一轮。
        await act(async () => {});
        await act(async () => {});
    } finally {
        restore();
    }
    if (renderer == undefined) {
        throw new Error("渲染失败");
    }
    return renderer;
}

function titleText(root: ReactTestRenderer): string {
    const title = root.root.findByProps({ className: "file-history-modal__title" });
    return (title.children as unknown[]).filter((c): c is string => typeof c === "string").join("");
}

describe("FileHistoryModal 文案（vfs-path-interface §8.2）", () => {
    it("标题用相对归属根路径，不露内部段", async () => {
        const renderer = await mountModal(makeInvoke({ relative: "资料/笔记.md", basename: "笔记.md" }));
        const text = titleText(renderer);
        assert.ok(text.includes("资料/笔记.md"), `标题应含相对路径，实际：${text}`);
        assert.ok(!text.includes("/projects/"), `标题不得裸露绝对路径，实际：${text}`);
        assert.ok(!text.includes("/sessions/"), `标题不得裸露绝对路径，实际：${text}`);
        await act(async () => {
            renderer.unmount();
        });
    });

    it("不属任何业务根 → 回退显示文件名", async () => {
        const renderer = await mountModal(makeInvoke({ relative: null, basename: "笔记.md" }));
        const text = titleText(renderer);
        assert.ok(text.includes("笔记.md"), `标题应回退文件名，实际：${text}`);
        assert.ok(!text.includes("/projects/"), `标题不得裸露绝对路径，实际：${text}`);
        await act(async () => {
            renderer.unmount();
        });
    });
});
