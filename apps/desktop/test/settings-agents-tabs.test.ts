import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const settingsViewsPath = path.join(
    __dirname,
    "..",
    "renderer",
    "features",
    "settings",
    "SettingsViews.tsx",
);
const agentEditorPath = path.join(
    __dirname,
    "..",
    "renderer",
    "features",
    "settings",
    "AgentEditorView.tsx",
);
const shellCssPath = path.join(
    __dirname,
    "..",
    "renderer",
    "styles",
    "shell.css",
);
const agentWorkplaceBlockCardPath = path.join(
    __dirname,
    "..",
    "renderer",
    "features",
    "settings",
    "AgentWorkplaceBlockCard.tsx",
);
const appPath = path.join(__dirname, "..", "renderer", "App.tsx");

describe("AgentsSettingsView 双 tab（agent-config-tabs T-D3）", () => {
    it("tab 化：SegmentedControl 置顶 + agentModeMatchesTab 前端过滤 + 新建随 tab 落库", () => {
        const source = readFileSync(settingsViewsPath, "utf8");
        // tabs 容器与分段控件（主 / 子双 tab，主为默认值；i18n 后锁 coreT 形态+键名）
        assert.match(source, /agents-manage__tabs/);
        assert.match(source, /SegmentedControl/);
        assert.match(source, /label: coreT\(\{key: "ui\.agent\.primary_tab"\}\)/);
        assert.match(source, /label: coreT\(\{key: "ui\.agent\.subagent_tab"\}\)/);
        // 过滤口径收口 core：mode 已并入 definition（agentModeMatchesTab(row.definition?.mode, tab)）
        assert.match(source, /agentModeMatchesTab\(row\.definition\?\.mode, tab\)/);
        // 新建只开前端草稿（保存时才 insert 落盘）；初始作用域随当前 tab
        assert.match(
            source,
            /const mode = tab === "primary" \? "primary" : "subagent";/,
        );
        assert.match(source, /openAgentEditor\(undefined, name, \{ name, mode \}\)/);
    });

    it("general 真实 id 行：shared 常量 + 「内置」徽标 + 走普通 CRUD 菜单（变更点 37 哨兵改造）", () => {
        const source = readFileSync(settingsViewsPath, "utf8");
        // general id 常量经 @shared/logic/agent 从 core 单源 re-export（不再本地硬编码字面量）
        assert.match(source, /import \{[^}]*\bGENERAL_AGENT_ID\b[^}]*\} from "@shared\/logic\/agent"/);
        // 「内置」徽标挂在 general 真实行上（settings-tag--primary；i18n 后锁 coreT 形态+键名）
        assert.match(
            source,
            /settings-tag settings-tag--primary">\s*\{coreT\(\{key: "ui\.common\.builtin"\}\)\}\s*</,
        );
        // 「全部」徽标（mode 为 all 或缺省的行；i18n 后锁 coreT 形态+键名）
        assert.match(
            source,
            /settings-tag settings-tag--muted">\s*\{coreT\(\{key: "ui\.common\.all"\}\)\}\s*</,
        );
        // 合成行退役：不再有 tab 条件合成的 general 只读行
        assert.doesNotMatch(source, /showGeneralRow/);
        // 菜单走与普通行同一套 CRUD（valid general 删除由 core 不可删门拒绝）
        assert.match(source, /\{ label: coreT\(\{key: "ui\.common\.delete"\}\), action: "delete", danger: true \}/);
    });

    it("AgentEditorView general 走正常加载链（真实文件可编辑；哨兵短路拆除）", () => {
        const source = readFileSync(agentEditorPath, "utf8");
        // 无哨兵：不本地定义 general 字面量常量
        assert.doesNotMatch(source, /GENERAL_AGENT_ID = "general"/);
        // 加载链统一走 ipcAgentRegistryGet（general.yaml 是真实文件，get 命中）
        assert.match(source, /ipcAgentRegistryGet\(\{ agentId \}\)/);
        // isBuiltin 只读态与出厂常量直填分支拆除
        assert.doesNotMatch(source, /const isBuiltin = /);
        assert.doesNotMatch(source, /applyDefinition\(DEFAULT_SUBAGENT_DEFINITION, null\)/);
        assert.doesNotMatch(source, /disabled=\{isBuiltin\}/);
    });

    it("shell.css 含 .agents-manage__tabs（复刻技能页 tabs 容器样式）", () => {
        const css = readFileSync(shellCssPath, "utf8");
        assert.match(css, /\.agents-manage__tabs\s*\{/);
    });
});

describe("CR 修复防回归（cr-fix-spec f1/B-001 + f1/A-003 desktop 半）", () => {
    it("AgentWorkplaceBlockCard：PromptCollapsibleField 透传 disabled（堵 general 只读态全屏编辑绕过）", () => {
        const source = readFileSync(agentWorkplaceBlockCardPath, "utf8");
        // 全屏编辑按钮禁用经由 disabled={disabled} 透传（同卡 Switch / textarea 均已接）
        assert.match(
            source,
            /<PromptCollapsibleField[^>]*disabled=\{disabled\}/,
        );
    });

    it("general 合成行：行内用短文案「通用助手 · 不可编辑」，不再引用完整 description", () => {
        const source = readFileSync(settingsViewsPath, "utf8");
        // 双端文案对齐：mobile AgentList 合成行同款（i18n 后锁 coreT 形态+键名）
        assert.match(source, /coreT\(\{key: "ui\.agent\.general_note"\}\)/);
        // 详情页完整描述走 AgentEditorView 的 applyDefinition，本文件不应再引用 description
        assert.doesNotMatch(source, /DEFAULT_SUBAGENT_DEFINITION\.description/);
    });
});

// ── S-D-04 接线兜底（**弱观测**，只锁接线不锁行为；主验收是
//    agent-editor-dirty-guard.test.tsx 的 T-SD04-1/2 行为断言）────────────
describe("S-D-04 dirty 上报与 ⚙ 关闭接线（弱观测兜底）", () => {
    it("AgentEditorView 上报 dirtyViews.add('agentEditor') 并带卸载清理", () => {
        const source = readFileSync(agentEditorPath, "utf8");
        assert.match(source, /nav\.dirtyViews\.add\("agentEditor"\)/);
        assert.match(source, /nav\.dirtyViews\.delete\("agentEditor"\)/);
        // 卸载清理：effect 必须 return 一个 cleanup
        assert.match(
            source,
            /return \(\) => \{\s*nav\.dirtyViews\.delete\("agentEditor"\);/,
        );
    });

    it("App.tsx 的 ⚙ 不再直接 toggle settingsOpen（改走 Overlay 的 requestClose）", () => {
        const source = readFileSync(appPath, "utf8");
        assert.doesNotMatch(
            source,
            /onToggleSettings=\{\(\) => setSettingsOpen\(open => !open\)\}/,
        );
        // 关闭收归 Overlay 内的 handleClose（守卫 + onClose 副作用单点）
        assert.match(source, /settingsOverlayRef\.current\?\.requestClose\(\)/);
        assert.match(source, /<SettingsOverlay\s+ref=\{settingsOverlayRef\}/);
    });

    it("AgentEditorView 不再出现「找不到模型就传 null」的表达式（E 形态守卫）", () => {
        const source = readFileSync(agentEditorPath, "utf8");
        assert.doesNotMatch(source, /pinned != null\s*\?\s*\{providerId/);
        // 新的第三形态必须真的存在于代码里（否则这条守卫是恒真的废断言）
        assert.match(source, /pin = \{ unresolved: true, rawId: def\.model \};/);
    });
});
