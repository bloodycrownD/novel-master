/**
 * NewSkillModal（mobile）源码契约——ZIP 导入分支的修复、core 单源消费与项目选择器的统一弹窗：
 * - CR D-1：zip 落盘前过保留名新建门（assertSkillNameNotReservedForCreate）。
 * - front matter 重写经 skill-ui 再导出消费 core 单源（原 skill-info-edit-modal-contract 迁入）。
 * - 「选择所属项目」走统一的 OptionPickerDialog（PreferencePickerRow 同一份分流弹窗），
 *   不再用旧的 BottomSheetMenu 底部列表（2026-12-06 拍板）。
 *
 * 整屏组件依赖太重（runtime/keyboard/modal），按本仓惯例钉源码契约。
 *
 * 源码契约测豁免（tests/G-3）：NewSkillModal 依赖 runtime Context、键盘避让与
 * 弹层体系，TestRenderer 行为化需 mock 整条链；本文件锁的是 zip 落盘前的
 * 保留名校验顺序、重写分支的直写形态与选择器接线，属于调用时序契约，源码断言保留。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const src = readFileSync(
    join(__dirname, '..', 'src', 'components', 'skills', 'NewSkillModal.tsx'),
    'utf8',
);
const skillUiSrc = readFileSync(join(__dirname, '..', 'src', 'lib', 'logic', 'skills', 'skill-ui.ts'), 'utf8');

describe('NewSkillModal ZIP 导入源码契约（CR D-1）', () => {
    it('D-1：vfsIo.import 之前过保留名新建门，拒绝时不落盘', () => {
        const assertIdx = src.indexOf('assertSkillNameNotReservedForCreate(');
        const importIdx = src.indexOf('skills.vfsIo.import(');
        expect(assertIdx).toBeGreaterThanOrEqual(0);
        expect(importIdx).toBeGreaterThanOrEqual(0);
        // 校验必须发生在 zip 落盘之前（同名 await 调用，抛错即中止后续落盘）
        expect(assertIdx).toBeLessThan(importIdx);
        // 调用形态：域 + 名 + project 域 projectId（排版容忍，锁首参为 domain）
        expect(src).toMatch(/assertSkillNameNotReservedForCreate\(\s*domain,/);
    });

    it('重写分支存在 writeSkillFile 直写，无 readSkillFile / expectedVersion 残留', () => {
        // 重写分支（表单值与 zip 元数据不一致时触发）：分支内走 writeSkillFile
        const branchIdx = src.indexOf('imported.preview.name !== name');
        expect(branchIdx).toBeGreaterThanOrEqual(0);
        const segment = src.slice(branchIdx);
        expect(segment.indexOf('writeSkillFile(')).toBeGreaterThanOrEqual(0);
        // 文件写入版本校验已整体下线（last-write-wins）：全文不得再出现
        // readSkillFile / expectedVersion 残留。
        expect(src).not.toContain('readSkillFile(');
        expect(src).not.toContain('expectedVersion');
        // 页面不直接碰 runtime：技能调用一律经 Services.get().skills
        expect(src).not.toMatch(/\bruntime\./);
    });
});

describe('NewSkillModal 消费 core 单源（front matter 重写回收）', () => {
    it('经 skill-ui 再导出消费 SkillFrontMatterValues，无私有实现', () => {
        // nm style 单行化后仍是「从 skill-ui 具名导入」：成员顺序不再是前置条件。
        // （skill-ui 已随二次归位进 lib/logic/skills，import 路径同步。）
        expect(src).toMatch(
            /import \{[^}]*SkillFrontMatterValues[^}]*\} from '\.\.\/\.\.\/lib\/logic\/skills\/skill-ui'/,
        );
        // 私有实现已删：不得再出现旧签名的函数定义
        expect(src).not.toMatch(
            /function withFrontMatterValues\(/,
        );
        // 文案更新：不再声称创建后不可改（i18n 后锁 dir_hint 键）
        expect(src).toMatch(/ui\.skills\.name_label_dir_hint/);
        expect(src).not.toMatch(/创建后不可改/);
    });

    it('skill-ui.ts 再导出来自 core 单源', () => {
        expect(skillUiSrc).toMatch(
            /export \{SkillFrontMatterValues\} from '@novel-master\/core\/skills'/,
        );
    });
});

describe('NewSkillModal 项目选择器统一（OptionPickerDialog）', () => {
    it('「选择所属项目」弹统一的选项弹窗（与 PreferencePickerRow 共用一份分流），不再用 BottomSheetMenu', () => {
        // 项目下拉挂统一的 OptionPickerDialog：显隐还是 projectMenuOpen，选中回填 setProjectId。
        expect(src).toMatch(/<OptionPickerDialog\s+visible=\{projectMenuOpen\}/);
        expect(src).toMatch(/onPick=\{item => \{\s*setProjectMenuOpen\(false\);\s*setProjectId\(item\.value\);/);
        // 选项随 projects 稳定（useMemo），带当前选中态。
        expect(src).toMatch(/const projectItems = useMemo<OptionPickerItem<string>\[\]>\(\(\) => projects\.map/);
        expect(src).toMatch(/selected=\{projectId\}/);
        // 旧底部列表选择弹窗退役：不再 import BottomSheetMenu。
        expect(src).not.toMatch(/BottomSheetMenu/);
    });
});
