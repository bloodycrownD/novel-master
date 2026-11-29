/**
 * 项目图标精选 emoji 清单的形状：数量、去重、字符合法（单个 emoji，至多带一个 VS16）。
 * UI 面板与 KKV 读校验都吃这份清单，形状坏了界面与存储会一起出错。
 */
import {describe, expect, it} from '@jest/globals';
import {ProjectEmojiCatalog} from '@/lib/icons/project-emoji';

describe('ProjectEmojiCatalog', () => {
    it('按类别分组：每个类别有名字与非空 emoji 数组', () => {
        expect(ProjectEmojiCatalog.groups.length).toBeGreaterThan(0);
        for (const group of ProjectEmojiCatalog.groups) {
            expect(group.label).not.toBe('');
            expect(group.emojis.length).toBeGreaterThan(0);
        }
    });

    it('精选总数在 120–200 之间（太少不够选、太多网格卡）', () => {
        expect(ProjectEmojiCatalog.flat.length).toBeGreaterThanOrEqual(120);
        expect(ProjectEmojiCatalog.flat.length).toBeLessThanOrEqual(200);
    });

    it('字符与英文名都唯一', () => {
        const chars = ProjectEmojiCatalog.flat.map(item => item.char);
        const names = ProjectEmojiCatalog.flat.map(item => item.name);
        expect(new Set(chars).size).toBe(chars.length);
        expect(new Set(names).size).toBe(names.length);
    });

    it('每个字符都是单个真实 emoji（一个码点，至多带一个变体选择符 U+FE0F）', () => {
        for (const item of ProjectEmojiCatalog.flat) {
            const codePoints = [...item.char];
            const vs16 = codePoints.filter(codePoint => codePoint === '\uFE0F');
            expect(vs16.length).toBeLessThanOrEqual(1);
            const withoutVs16 = codePoints.filter(codePoint => codePoint !== '\uFE0F');
            expect(withoutVs16).toHaveLength(1);
            expect(new RegExp('\\p{Extended_Pictographic}', 'u').test(withoutVs16[0]!)).toBe(true);
        }
    });

    it('每个 emoji 都带非空且同一项内不重复的中文搜索词（zh）', () => {
        for (const item of ProjectEmojiCatalog.flat) {
            expect(item.zh.length).toBeGreaterThan(0);
            expect(new Set(item.zh).size).toBe(item.zh.length);
            for (const word of item.zh) {
                expect(word.trim().length).toBeGreaterThan(0);
            }
        }
    });

    it('扁平视图与分组数据一致：每项带着所在类别的名字', () => {
        const grouped = ProjectEmojiCatalog.groups.flatMap(group =>
            group.emojis.map(item => ({...item, group: group.label})),
        );
        expect(ProjectEmojiCatalog.flat).toEqual(grouped);
    });

    it('exists 只认清单内的字符', () => {
        expect(ProjectEmojiCatalog.exists('🚀')).toBe(true);
        expect(ProjectEmojiCatalog.exists('🪀')).toBe(false);
        expect(ProjectEmojiCatalog.exists('')).toBe(false);
    });
});
