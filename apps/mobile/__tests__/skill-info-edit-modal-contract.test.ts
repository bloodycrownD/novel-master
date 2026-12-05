/**
 * SkillInfoEditModal（mobile）源码契约——技能重命名与描述编辑：
 * - 提交走技能域服务 service().updateSkillInfo，只提交真正变更的字段。
 * - global 域内置技能名称框只读（editable={!builtin}）。
 * - 调用方（管理页行菜单）invalid 技能入口禁用（详情页入口按用户拍板移除）。
 * - NewSkillModal 的 front matter 重写已回收为 core 单源消费。
 *
 * 整屏组件依赖太重（runtime/keyboard/modal），按本仓惯例钉源码契约
 * （同 new-skill-modal-contract.test.ts）。
 */
import {describe, expect, it} from '@jest/globals';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const readSrc = (...parts: string[]) =>
    readFileSync(join(__dirname, '..', 'src', ...parts), 'utf8');

const modalSrc = readSrc('lib', 'components', 'skills', 'SkillInfoEditModal.tsx');
const manageSrc = readSrc('lib', 'screens', 'skills', 'SkillsSettingsScreen.tsx');
const newSkillSrc = readSrc('lib', 'components', 'skills', 'NewSkillModal.tsx');

describe('SkillInfoEditModal 源码契约（T-S5）', () => {
    it('提交走技能域服务 updateSkillInfo，只提交变更字段', () => {
        expect(modalSrc).toMatch(/Services\.get\(\)\.skills\.service\(\)\.updateSkillInfo\(/);
        // 页面不直接碰 runtime：技能调用一律经 Services.get().skills
        expect(modalSrc).not.toMatch(/\bruntime\./);
        // 变更检测：仅字段真的变了才进提交参数；判定与提交值统一先 trim
        // （对齐 desktop：首尾空白不算变更、不带空白落盘，MF-8）
        expect(modalSrc).toMatch(/const trimmedName = name\.trim\(\)/);
        expect(modalSrc).toMatch(/const trimmedDesc = description\.trim\(\)/);
        expect(modalSrc).toMatch(/nameChanged/);
        expect(modalSrc).toMatch(/descChanged/);
        expect(modalSrc).toMatch(
            /nameChanged = !builtin && trimmedName !== target\.name/,
        );
        expect(modalSrc).toMatch(
            /descChanged = trimmedDesc !== \(currentDescription \?\? ''\)/,
        );
        expect(modalSrc).toMatch(
            /\.\.\.\(nameChanged \? \{newName: trimmedName\} : \{\}\)/,
        );
        expect(modalSrc).toMatch(
            /\.\.\.\(descChanged \? \{description: trimmedDesc\} : \{\}\)/,
        );
    });

    it('global 域内置技能：名称框只读（builtin 判定 + editable）', () => {
        expect(modalSrc).toMatch(
            /target\.domain === 'global' && BUILTIN_SKILL_NAMES\.has\(target\.name\)/,
        );
        expect(modalSrc).toMatch(/editable=\{!builtin\}/);
        // i18n 迁移后锁 label 三元的 coreT 形态与两个键名（文案由 catalog 保证）。
        expect(modalSrc).toMatch(/builtin \? coreT\(\{key: "ui\.skills\.name_label_builtin_hint"\}\) : coreT\(\{key: "ui\.skills\.name_label_plain"\}\)/);
    });

    it('保存成功回传最新技能名（调用方据此刷新导航状态）', () => {
        expect(modalSrc).toMatch(
            /onSaved\(nameChanged \? trimmedName : target\.name\)/,
        );
    });
});

describe('入口接线源码契约（T-S5）', () => {
    it('管理页行菜单有「编辑信息」，invalid 技能置灰', () => {
        expect(manageSrc).toMatch(/label: coreT\(\{key: "ui\.skills\.edit_info"\}\)/);
        // 行菜单目标从整行对象收敛为 menuKey，「失效即置灰」的规则由行内的 invalid 带到菜单项上。
        expect(manageSrc).toMatch(/const invalid = !row\.item\.valid/);
        expect(manageSrc).toMatch(/disabled: invalid/);
        expect(manageSrc).toMatch(/<SkillInfoEditModal/);
    });

});

describe('NewSkillModal 消费 core 单源（front matter 重写回收）', () => {
    it('经 skill-ui 再导出消费 SkillFrontMatterValues，无私有实现', () => {
        // nm style 单行化后仍是「从 skill-ui 具名导入」：成员顺序不再是前置条件。
        expect(newSkillSrc).toMatch(
            /import \{[^}]*SkillFrontMatterValues[^}]*\} from '\.\/skill-ui'/,
        );
        // 私有实现已删：不得再出现旧签名的函数定义
        expect(newSkillSrc).not.toMatch(
            /function withFrontMatterValues\(/,
        );
        // 文案更新：不再声称创建后不可改（i18n 后锁 dir_hint 键）
        expect(newSkillSrc).toMatch(/ui\.skills\.name_label_dir_hint/);
        expect(newSkillSrc).not.toMatch(/创建后不可改/);
    });

    it('skill-ui.ts 再导出来自 core 单源', () => {
        const skillUiSrc = readSrc('lib', 'components', 'skills', 'skill-ui.ts');
        expect(skillUiSrc).toMatch(
            /export \{SkillFrontMatterValues\} from '@novel-master\/core\/skills'/,
        );
    });
});
