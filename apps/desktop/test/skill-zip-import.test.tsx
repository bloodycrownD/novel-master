/**
 * 技能 ZIP 导入与编辑信息弹窗（desktop）：
 * - VFS importZipBytes：非法归档字节拒绝（VFS_ZIP_INVALID_ARCHIVE 透出 key，message 走码表）。
 *   技能整包落盘的编排已下沉——新建弹窗改走 ipcVfsZipPick + SkillZip 纯解析 + ipcSkillsInsert，
 *   不再经 importZipBytes 直写技能目录（故此处只锁 VFS 归档校验这一层）。
 * - NewSkillModal：默认渲染「从 ZIP 导入…」入口；version 残留已清理（T-S6）。
 * - SkillInfoEditModal（T-S5）：渲染标题与三字段（消费 coreT 文案），源码契约锁
 *   validateSkillName 消费链、管理页行菜单入口与提交 catch 兑底。
 *
 * 历史沿革：旧版经 Skills.importZip / assertCreateName / list / read 直写技能目录并锁保留名门，
 * 这些 IPC 入口已随技能写接口重构移除（新建统一为 files 入参、ZIP 解码收进 SkillZip 纯组件、
 * 保留名门 SKILL_BUILTIN_NAME_RESERVED 拆退役、改由 core writeSkillFile 承载并经 core 测试覆盖）。
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import { Vfs } from "../src/main/ipc/handlers/vfs.js";
import {
    setupDesktopDbTestEnv,
    teardownDesktopDbTestEnv,
} from "./desktop-db-test-env.js";
import { NewSkillModal } from "@/features/skills/NewSkillModal";
import { SkillInfoEditModal } from "@/features/skills/SkillInfoEditModal";
import { SkillDtoCodec } from "@shared/logic/skills";
import { coreT } from "@shared/logic/core-i18n";
import type { SkillDto } from "@shared/ipc-types";

describe("VFS importZipBytes handler（非法归档拒绝）", () => {
    let tempDir: string;

    before(async () => {
        ({ tempDir } = await setupDesktopDbTestEnv("nm-desktop-skill-zip-"));
    });

    after(async () => {
        await teardownDesktopDbTestEnv(tempDir);
    });

    it("非 zip 字节拒绝（VFS_ZIP_INVALID_ARCHIVE 透出 key，message 走码表）", async () => {
        const res = await Vfs.importZipBytes({
            bytes: new Uint8Array([0x01, 0x02, 0x03, 0x04]),
            directoryPath: "/meta/skills/bad",
        });
        assert.equal(res.ok, false);
        if (!res.ok) {
            assert.equal(res.error.code, "VFS_ZIP_INVALID_ARCHIVE");
            assert.match(res.error.message, /压缩包无效或已损坏/);
        }
    });
});

describe("NewSkillModal（ZIP 导入入口）", () => {
    it("未导入时渲染「从 ZIP 导入…」按钮", () => {
        const html = renderToStaticMarkup(
            <NewSkillModal
                open
                projects={[]}
                onClose={() => undefined}
                onCreated={() => undefined}
            />,
        );
        assert.match(html, /从 ZIP 导入…/);
    });

    it("未打开时不渲染", () => {
        const html = renderToStaticMarkup(
            <NewSkillModal
                open={false}
                projects={[]}
                onClose={() => undefined}
                onCreated={() => undefined}
            />,
        );
        assert.equal(html, "");
    });
});

describe("SkillInfoEditModal（T-S5：编辑信息弹窗）", () => {
    /** 构造一个可渲染的 Skill 实体（global 域普通技能）。 */
    function makeSkill(overrides: Partial<SkillDto> = {}): ReturnType<typeof SkillDtoCodec.from> {
        const dto: SkillDto = {
            name: "my-skill",
            domain: "global",
            projectId: null,
            source: "---\nname: my-skill\ndescription: 原描述\n---\n\n# my-skill\n\n正文。\n",
            version: "1",
            description: "原描述",
            displayName: null,
            disabled: false,
            valid: true,
            overridden: false,
            ...overrides,
        };
        return SkillDtoCodec.from(dto);
    }

    it("普通技能：渲染标题与三字段（名/展示名/描述），名称框可编辑", () => {
        const html = renderToStaticMarkup(
            <SkillInfoEditModal
                open
                skill={makeSkill()}
                onClose={() => undefined}
                onSaved={() => undefined}
            />,
        );
        // 文案经 coreT 解析（与组件同口径），不锁死字面量。
        assert.ok(html.includes(coreT({ key: "ui.skills.edit_info" })), "应渲染编辑信息标题");
        assert.ok(html.includes(coreT({ key: "ui.skills.name_label_plain" })), "应渲染技能名标签");
        assert.ok(html.includes(coreT({ key: "ui.skills.display_name_label" })), "应渲染展示名标签");
        assert.ok(html.includes(coreT({ key: "ui.skills.desc_label_desktop" })), "应渲染描述标签");
        assert.doesNotMatch(html, /readOnly/, "普通技能名称框可编辑");
    });

    it("源码契约：管理页行菜单有「编辑信息」入口，invalid 时禁用（详情页入口按用户拍板移除）", () => {
        const manageSrc = readFileSync(
            fileURLToPath(
                new URL("../renderer/features/settings/SkillsManageView.tsx", import.meta.url),
            ),
            "utf8",
        );
        // 「编辑信息」入口 i18n 后锁 coreT 形态+键名（文案由 catalog 保证）。
        assert.match(manageSrc, /coreT\(\{key: "ui\.skills\.edit_info"\}\)/);
        // invalid（front matter 不可解析）时禁用：menu.skill.valid。
        assert.match(manageSrc, /disabled: !menu\.skill\.valid/);
        assert.match(manageSrc, /SkillInfoEditModal/);
    });

    it("源码契约：校验消费 core validateSkillName，输入期出 reason 内联提示（MF-7）", () => {
        const modalSrc = readFileSync(
            fileURLToPath(
                new URL("../renderer/features/skills/SkillInfoEditModal.tsx", import.meta.url),
            ),
            "utf8",
        );
        // 消费链：@shared/logic/skills 再导出 core 单源，与 mobile 同口径。
        assert.match(
            modalSrc,
            /import \{[^}]*\bvalidateSkillName\b[^}]*\} from "@shared\/logic\/skills"/,
        );
        // 输入期即出 reason（含保留名 SKILL.md / 空白全口径），点保存前拦截。
        assert.match(
            modalSrc,
            /nameChanged && name\.length > 0 \? validateSkillName\(trimmedName\) : null/,
        );
        assert.match(modalSrc, /\{nameIssue\}/);
        // 本地布尔正则口径已退场：不再消费 isValidSkillNameInput。
        assert.doesNotMatch(modalSrc, /isValidSkillNameInput/);
    });

    it("源码契约：提交链路有 catch 兑底（MF-11，对齐 mobile）", () => {
        const modalSrc = readFileSync(
            fileURLToPath(
                new URL("../renderer/features/skills/SkillInfoEditModal.tsx", import.meta.url),
            ),
            "utf8",
        );
        // IPC 极端失败（如 bridge 断连）时 setError 提示，不静默 unhandled rejection。
        assert.match(
            modalSrc,
            /\} catch \(err\) \{[\s\S]*?setError\(err instanceof Error \? err\.message : String\(err\)\);[\s\S]*?return;[\s\S]*?\} finally \{/,
        );
        // catch 块内不调 onClose（失败不停窗，用户可重试）。
        const catchBody = modalSrc.match(/\} catch \(err\) \{([\s\S]*?)\} finally \{/);
        assert.ok(catchBody != null, "应有 catch → finally 结构");
        assert.ok(!catchBody[1]!.includes("onClose"), "catch 内不应调 onClose");
    });
});

describe("NewSkillModal version 残留清理（T-S6）", () => {
    it("源码断言：无 readRes / ipcSkillsRead 调用与乐观锁注释残留", () => {
        const src = readFileSync(
            fileURLToPath(new URL("../renderer/features/skills/NewSkillModal.tsx", import.meta.url)),
            "utf8",
        );
        // 旧乐观锁 era 的取版本 read 与死参数已清理。注意：SkillDtoCodec.fromSource 的
        // version: 0 是新 API 必填字段（非乐观锁残留），故不再对 version: 一刀切。
        expect_no_optimistic_lock_residue(src);
    });
});

function expect_no_optimistic_lock_residue(src: string): void {
    assert.ok(!src.includes("ipcSkillsRead"), "NewSkillModal 不应再调用 ipcSkillsRead");
    assert.ok(!src.includes("readRes"), "不应有 readRes 残留");
    assert.ok(!src.includes("乐观锁"), "不应有过时乐观锁注释");
}