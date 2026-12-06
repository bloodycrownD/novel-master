import {describe, expect, it} from '@jest/globals';
import {suggestSkillName} from '../src/lib/logic/skills/skill-name-suggest';

describe('suggestSkillName（展示名 → 技能目录名自动生成）', () => {
    it('小写化、非法字符折叠成单个连字符、去首尾连字符', () => {
        expect(suggestSkillName('Chapter Outline')).toBe('chapter-outline');
        expect(suggestSkillName('  My--Skill!!  ')).toBe('my-skill');
        expect(suggestSkillName('A/B:C?D')).toBe('a-b-c-d');
    });

    it('截到 64 字符并再去尾连字符', () => {
        expect(suggestSkillName('a'.repeat(70))).toBe('a'.repeat(64));
        expect(suggestSkillName(`${'a'.repeat(63)}-`)).toBe('a'.repeat(63));
        expect(suggestSkillName(`${'a'.repeat(64)}b`)).toBe('a'.repeat(64));
    });

    it('纯中文等无可保留字符的展示名生成空串（调用方按 SkillName.validate 报错）', () => {
        expect(suggestSkillName('章节大纲')).toBe('');
        expect(suggestSkillName('   ')).toBe('');
    });

    it('中文夹杂 ASCII 时只保留 ASCII 段', () => {
        expect(suggestSkillName('章节 outline 大纲')).toBe('outline');
        expect(suggestSkillName('润色 polish-v2')).toBe('polish-v2');
    });

    it('数字与连字符开头结尾的边界', () => {
        expect(suggestSkillName('-42-')).toBe('42');
        expect(suggestSkillName('9lives')).toBe('9lives');
    });
});
