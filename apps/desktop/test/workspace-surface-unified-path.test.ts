/**
 * T-SF1（决定 A 段）/ T-SF3（prd.md:207）desktop 侧自动化断言。
 *
 * - T-SF1 别名映射删除（grep 断言）：resolve-vfs-scope.ts / handlers/physical.ts
 *   两个文件已删，desktop 全域无 workspaceScope / WorkspacePanelScope /
 *   ipcPhysical 残留；PreviewPane 的 toCoreVfsScope 第二份陷阱映射同删。
 * - T-SF3 项目/会话改名后路径不变、内容不丢：统一路径模型用 id 不用名称
 *   （构造性保证），端到端锁一遍 —— 改名前后同一路径 read 内容一致。
 *
 * 库环境走 setupDesktopDbTestEnv（真实 runtime + 真实 bootstrap），直调 handler。
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { DesktopRuntimeSingleton } from "../src/main/runtime/desktop-runtime-singleton.js";
import { Projects } from "../src/main/ipc/handlers/projects.js";
import { AgentRegistry } from "../src/main/ipc/handlers/agent-registry.js";
import { Agent } from "../src/main/ipc/handlers/agent.js";
import { Sessions } from "../src/main/ipc/handlers/sessions.js";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const desktopRoot = path.join(__dirname, "..");

/** 递归收集 desktop 源码目录（src/renderer/shared）的 ts/tsx/mjs 文件。 */
function collectSourceFiles(): string[] {
    const out: string[] = [];
    const walk = (dir: string): void => {
        if (!existsSync(dir)) {
            return;
        }
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) {
                walk(full);
            } else if (/\.(tsx?|mjs)$/.test(entry.name)) {
                out.push(full);
            }
        }
    };
    walk(path.join(desktopRoot, "src"));
    walk(path.join(desktopRoot, "renderer"));
    walk(path.join(desktopRoot, "shared"));
    return out;
}

describe("T-SF1（决定 A）：session→project 别名映射两处已删 + scope 维度退役", () => {
    it("resolve-vfs-scope.ts 与 handlers/physical.ts 文件已删除", () => {
        assert.equal(
            existsSync(path.join(desktopRoot, "src", "main", "ipc", "resolve-vfs-scope.ts")),
            false,
            "resolve-vfs-scope.ts（含 session→project 陷阱映射 :28-30）应已删除",
        );
        assert.equal(
            existsSync(path.join(desktopRoot, "src", "main", "ipc", "handlers", "physical.ts")),
            false,
            "handlers/physical.ts（PHYSICAL 两通道）应已删除",
        );
    });

    it("desktop 源码面（src/renderer/shared）grep 无 scope 枚举与物理树通道残留", () => {
        const offenders: string[] = [];
        for (const file of collectSourceFiles()) {
            const src = readFileSync(file, "utf8");
            if (/workspaceScope|WorkspacePanelScope|ipcPhysicalList|ipcPhysicalRead|PHYSICAL_LIST|PHYSICAL_READ/.test(src)) {
                offenders.push(path.relative(desktopRoot, file));
            }
        }
        assert.deepEqual(offenders, []);
    });

    it("PreviewPane 的 toCoreVfsScope 第二份陷阱映射同删", () => {
        const preview = readFileSync(path.join(desktopRoot, "renderer", "layout", "PreviewPane.tsx"), "utf8");
        assert.ok(!preview.includes("toCoreVfsScope"), "PreviewPane 不应再有 scope 换算映射");
        // session 面板面向当前会话工作区（决定 A）：批注判定是布尔前缀判定（§2 允许
        // 留前端），前缀来源 = ipcVfsResolveRoot 解析出的会话工作区根 state——界面
        // 不自拼 `/projects/{id}/…` 模板（vfs-path-interface §2/§5.4）。
        assert.ok(
            preview.includes('ipcVfsResolveRoot({ scope: "sessionWorkplace"'),
            "PreviewPane 应经 IPC 按业务编号取会话工作区根",
        );
        assert.ok(
            preview.includes("previewFile?.path.startsWith(`${sessionWorkplaceRoot}/`)"),
            "批注域按会话工作区根前缀判定",
        );
    });
});

// T-SF1（决定 B / Step 16 / 变更点 39）的生产代码扫描面——spec Step 16 qa 断言逐项；
// docs/、docs/.iteration-state.yaml、.agents/skills/ 等历史留痕按 spec 豁免，
// 不在本清单内即天然豁免，因此全仓 grep 不能拿本清单替换。
const CLI_REMNANT_SCAN_ROOTS = [
    "tsconfig.json",
    "knip.json",
    ".github/workflows/ci.yml",
    "package-lock.json",
    "scripts",
    "tools/nm-style",
    "apps/desktop/src",
    "apps/desktop/renderer",
    "apps/desktop/shared",
    "apps/desktop/scripts",
    "apps/mobile/src",
    "apps/mobile/scripts",
];
const CLI_REMNANT_BINARY_EXT = /\.(png|jpe?g|gif|bmp|ico|icns|webp|ttf|otf|woff2?|eot|mp4|webm|zip|wasm|node|exe|dll|pdb)$/;

describe("T-SF1（决定 B）：apps/cli 已整体移除且生产代码面无残留引用", () => {
    it("apps/cli 目录已删除", () => {
        assert.equal(
            existsSync(path.join(desktopRoot, "..", "cli")),
            false,
            "apps/cli 应已整体移除（决定 B：命令行应用不再维护）",
        );
    });

    it("生产代码面 grep 无 apps/cli 与 @novel-master/cli 残留", () => {
        const repoRoot = path.join(desktopRoot, "..", "..");
        const offenders: string[] = [];
        const walk = (abs: string): void => {
            const stat = statSync(abs);
            if (stat.isFile()) {
                if (CLI_REMNANT_BINARY_EXT.test(abs)) return;
                const src = readFileSync(abs, "utf8");
                const matched = src.match(/apps\/cli|@novel-master\/cli/);
                if (matched) offenders.push(`${path.relative(repoRoot, abs)}（命中 ${matched[0]}）`);
                return;
            }
            for (const entry of readdirSync(abs, { withFileTypes: true })) walk(path.join(abs, entry.name));
        };
        for (const root of CLI_REMNANT_SCAN_ROOTS) walk(path.join(repoRoot, root));
        assert.deepEqual(offenders, []);
    });
});

describe("T-SF3：项目/会话改名后路径不变、内容不丢（prd.md:207）", () => {
    let tempDir: string;
    let projectId: string;
    let sessionId: string;
    let projectFilePath: string;
    let sessionFilePath: string;
    const projectFileContent = "项目工作区内容（改名不应影响）";
    const sessionFileContent = "会话工作区内容（改名不应影响）";

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-t-sf3-"));

        const project = await Projects.create({ name: "改名前项目名" });
        assert.equal(project.ok, true);
        if (!project.ok) return;
        projectId = project.data.id;

        const blank = await AgentRegistry.createBlank();
        assert.equal(blank.ok, true);
        if (blank.ok) {
            await Agent.setCurrent({ agentId: blank.data.agentId });
        }

        const session = await Sessions.create({ projectId, title: "改名前会话标题" });
        assert.equal(session.ok, true);
        if (!session.ok) return;
        sessionId = session.data.id;

        projectFilePath = `/projects/${projectId}/workplace/主文.md`;
        sessionFilePath = `/projects/${projectId}/sessions/${sessionId}/workplace/草稿.md`;
        const w1 = await Vfs.write({ path: projectFilePath, content: projectFileContent });
        assert.equal(w1.ok, true);
        const w2 = await Vfs.write({ path: sessionFilePath, content: sessionFileContent });
        assert.equal(w2.ok, true);
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("项目改名：同一路径可读、内容不变", async () => {
        const renamed = await Projects.rename({ id: projectId, name: "改名后项目名" });
        assert.equal(renamed.ok, true);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const read = await rtR.value.vfs().read(projectFilePath);
        assert.ok(read.ok, "项目改名后原路径应仍可读（路径用 id 不用名称）");
        if (read.ok) {
            assert.equal(read.value.content, projectFileContent);
        }
    });

    it("会话改名：同一路径可读、内容不变", async () => {
        const renamed = await Sessions.rename({ id: sessionId, title: "改名后会话标题" });
        assert.equal(renamed.ok, true);

        const rtR = await DesktopRuntimeSingleton.get();
        if (!rtR.ok) throw rtR.error;
        const read = await rtR.value.vfs().read(sessionFilePath);
        assert.ok(read.ok, "会话改名后原路径应仍可读（路径用 id 不用名称）");
        if (read.ok) {
            assert.equal(read.value.content, sessionFileContent);
        }
    });
});
