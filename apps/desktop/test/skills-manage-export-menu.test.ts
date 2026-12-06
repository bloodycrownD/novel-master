/**
 * 技能管理页「导出 ZIP」入口（T-E5）：源码级断言（照 workspace-zip-menu 模式）。
 * 菜单项位于「编辑」后「删除」前；调用契约与 NewSkillModal 导入链对称：
 * directoryPath = 技能根（ipcVfsResolveRoot）join 技能名（ipcVfsPath，界面不自拼
 * 模板，vfs-path-interface §5.4）+ fileName {name}.zip。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

const source = readFileSync(
    fileURLToPath(
        new URL(
            "../renderer/features/settings/SkillsManageView.tsx",
            import.meta.url,
        ),
    ),
    "utf8",
);

describe("SkillsManageView 导出 ZIP 入口（源码断言）", () => {
    it("行菜单含「导出 ZIP」，排在编辑后、删除前", () => {
        // i18n 后菜单四项锁 coreT 调用形态+键名（文案由 catalog 保证），顺序意图不变。
        const exportIdx = source.indexOf('{ label: coreT({key: "ui.skills.export_zip"}), action: "export-zip" }');
        const editIdx = source.indexOf('{ label: coreT({key: "ui.common.edit"}), action: "edit" }');
        const deleteIdx = source.indexOf('{ label: coreT({key: "ui.common.delete"}), action: "delete", danger: true }');
        assert.ok(exportIdx > 0, "缺少「导出 ZIP」菜单项");
        assert.ok(editIdx > 0 && editIdx < exportIdx, "导出应排在编辑之后");
        assert.ok(deleteIdx > exportIdx, "导出应排在删除之前");
    });

    it("导出分支先解析技能根再 join 技能名，调 ipcVfsZipExport 并附 fileName", () => {
        assert.ok(
            source.includes('ipcVfsResolveRoot({ scope: "skills", skillDomain: current.ref.domain, projectId: current.ref.projectId })'),
            "directoryPath 的技能根应经 IPC 按业务编号解析",
        );
        assert.ok(
            source.includes('ipcVfsPath({ op: "join", base: skillRoot.data.rootPath, segments: [current.ref.name] })'),
            "directoryPath 应为技能根 join 技能名（路径计算 main 代做）",
        );
        assert.ok(
            source.includes("fileName: `${current.ref.name}.zip`"),
            "fileName 应为 {技能名}.zip",
        );
        // 根路径模板已收口（§5.5 守卫同款禁用片段）：源码面不得再有自拼模板
        assert.ok(!source.includes("/meta/skills/${"), "不应残留 /meta/skills 模板");
        assert.ok(!source.includes('"/meta/skills"'), "不应残留 /meta/skills 字面量");
        // scope 枚举已退役：请求面不得再带 workspaceScope/projectId 维度
        assert.ok(!source.includes("workspaceScope"), "不应残留 workspaceScope 维度");
    });
});
