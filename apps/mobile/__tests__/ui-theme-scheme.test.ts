/**
 * 主题地基 T-T1～T-T4：种子色 → token → paper 主题 → 导航主题。
 */
import {describe, expect, it} from '@jest/globals';
import {Contrast, Hct, argbFromHex, blueFromArgb, greenFromArgb, lstarFromArgb, redFromArgb} from '@material/material-color-utilities';
import {MD3LightTheme} from 'react-native-paper';
import {Scheme} from '@/ui/theme/scheme';
import {PaperTheme} from '@/ui/theme/paper-theme';
import {Tokens} from '@/ui/theme/tokens';

/** paper 默认主题的主色（palette.primary40）。 */
const PAPER_DEFAULT_PRIMARY = '#6750a4';
const PAPER_DARK_ELEVATIONS = ['rgb(37, 35, 42)', 'rgb(44, 40, 49)', 'rgb(49, 44, 56)', 'rgb(51, 46, 58)', 'rgb(52, 49, 63)'];
const SEEDS = ['#007AFF', '#FDFBFF', '#FF0000', '#000000', '#00BFFF', '#FFD700', '#123456'];

function tone(hex: string): number {
    return Hct.fromInt(argbFromHex(hex)).tone;
}

/** WCAG 对比度。 */
function contrast(a: string, b: string): number {
    return Contrast.ratioOfTones(lstarFromArgb(argbFromHex(a)), lstarFromArgb(argbFromHex(b)));
}

describe('T-T1/T-T2 种子色 → token 色阶与对比度', () => {
    // 主色不走 Material 的固定色阶：色相、饱和度保留种子色，明度只在保证可读的范围内收拢。
    it.each(SEEDS)('种子色 %s：主色色相与种子色一致、饱和度不被砍到 36，onPrimary 对比度 ≥ 4', seed => {
        const seedHct = Hct.fromInt(argbFromHex(seed));
        const light = Scheme.tokensFor(seed, 'light');
        const dark = Scheme.tokensFor(seed, 'dark');
        for (const primary of [light.primary, dark.primary]) {
            const hct = Hct.fromInt(argbFromHex(primary));
            // 无彩色种子（黑/白/灰）没有色相可言，不比。
            if (seedHct.chroma >= 5) {
                expect(Math.min(Math.abs(hct.hue - seedHct.hue), 360 - Math.abs(hct.hue - seedHct.hue))).toBeLessThan(3);
            }
            expect(hct.chroma).toBeGreaterThanOrEqual(Math.min(seedHct.chroma, 96) * 0.6);
        }
        expect(tone(light.primary)).toBeGreaterThanOrEqual(24.5);
        expect(tone(light.primary)).toBeLessThanOrEqual(80.5);
        expect(tone(dark.primary)).toBeGreaterThanOrEqual(49.5);
        expect(contrast(light.onPrimary, light.primary)).toBeGreaterThanOrEqual(4);
        expect(contrast(dark.onPrimary, dark.primary)).toBeGreaterThanOrEqual(4);
    });

    it('荧光绿、正红不会再变成深橄榄、砖棕：主色与种子色同一色相，浅色明度差距不超过收拢范围', () => {
        const green = Scheme.tokensFor('#29FF00', 'light');
        const red = Scheme.tokensFor('#FF0000', 'light');
        expect(tone(green.primary)).toBeCloseTo(80, 0);
        expect(green.onPrimary.toUpperCase()).not.toBe('#FFFFFF');
        expect(Math.abs(Hct.fromInt(argbFromHex(red.primary)).hue - Hct.fromInt(argbFromHex('#FF0000')).hue)).toBeLessThan(3);
    });

    it('默认种子色是淡蓝色，默认 token 即由蓝色种子生成的配色', () => {
        expect(Scheme.DEFAULT_SEED_COLOR).toBe('#4DA6FF');
        const tokens = Tokens.forMode('light');
        expect(tokens.primary).toBe(Scheme.tokensFor('#4DA6FF', 'light').primary);
        expect(tokens.primary.toUpperCase()).toBe('#4DA6FF');
        expect(tokens.primary.toLowerCase()).not.toBe(PAPER_DEFAULT_PRIMARY);
    });

    it('映射表：header/tabBar 取 surface，bgSecondary 是分组灰，文字取 onSurface/onSurfaceVariant/outline', () => {
        const s = Scheme.material('#007AFF').light;
        const t = Scheme.tokens(s);
        expect(t.headerBackground).toBe(t.surface);
        expect(t.tabBarBackground).toBe(t.surface);
        // 分组底色比卡片深一档（主分支同款 iOS 灰）。
        expect(t.bgSecondary).toBe('#E5E5EA');
        expect(t.tabBarActive).toBe(t.primary);
        expect(t.tabBarInactive).toBe(t.onSurfaceVariant);
        expect(t.textSecondary).toBe(t.onSurfaceVariant);
        expect(t.textTertiary).toBe('#C7C7CC');
        expect(t.border).toBe(t.outline);
        expect(t.selection).toMatch(/^#[0-9a-f]{6}54$/i);
        expect(t.selection.slice(1, 7)).toBe(t.primary.slice(1));
        expect(t.borderLight).toMatch(/^#[0-9a-f]{6}99$/i);
        expect(t.surfaceElevated).toBe('#FFFFFF');
    });

    it('背景、文字、边框是中性灰白：浅色模式纯白底，且不随种子色变', () => {
        expect(Scheme.tokensFor('#29FF00', 'light').surface).toBe('#FFFFFF');
        expect(Scheme.tokensFor('#29FF00', 'light').background).toBe('#F2F2F7');
        for (const seed of SEEDS) {
            expect(Scheme.tokensFor(seed, 'light').surfaceElevated).toBe(Scheme.tokensFor('#007AFF', 'light').surfaceElevated);
            expect(Scheme.tokensFor(seed, 'light').textSecondary).toBe(Scheme.tokensFor('#007AFF', 'light').textSecondary);
            expect(Scheme.tokensFor(seed, 'light').outlineVariant).toBe(Scheme.tokensFor('#007AFF', 'light').outlineVariant);
        }
    });
});

describe('T-T3 提示色四键不随种子色变', () => {
    it.each(['light', 'dark'] as const)('%s 模式下任意种子色的提示色相同', mode => {
        const base = Scheme.tokensFor('#007AFF', mode);
        for (const seed of SEEDS) {
            const t = Scheme.tokensFor(seed, mode);
            expect({success: t.success, warning: t.warning, warningMuted: t.warningMuted, danger: t.danger}).toEqual({success: base.success, warning: base.warning, warningMuted: base.warningMuted, danger: base.danger});
        }
    });
});

describe('非法种子色回退默认', () => {
    it.each(['', 'zzz', '#FFF', '#GGGGGG', '#12345', 'red'])('非法值 %j 的 token 等于默认配色', seed => {
        expect(Scheme.normalizeSeedColor(seed)).toBeUndefined();
        expect(Scheme.tokensFor(seed, 'light')).toEqual(Scheme.tokensFor('#4DA6FF', 'light'));
    });

    it('normalizeSeedColor 接受 #RRGGBB 并转大写；非法值不进 context', () => {
        expect(Scheme.normalizeSeedColor('#ff00aa')).toBe('#FF00AA');
        expect(Scheme.normalizeSeedColor(42)).toBeUndefined();
    });
});

describe('T-T4 paper 主题与导航主题', () => {
    const SCALAR_KEYS = Object.keys(MD3LightTheme.colors).filter(key => key !== 'elevation') as (keyof MD3ColorKeys)[];
type MD3ColorKeys = typeof MD3LightTheme.colors;

    it('MD3Colors 的标量键共 32 个（测试面与 paper 版本同步）', () => {
        expect(SCALAR_KEYS).toHaveLength(32);
    });

    it.each(['light', 'dark'] as const)('%s：32 个颜色键与 elevation 六档非空，无 paper 默认紫色', mode => {
        const s = Scheme.material('#007AFF')[mode];
        const theme = PaperTheme.build(Scheme.tokens(s), s);
        for (const key of SCALAR_KEYS) {
            expect(theme.colors[key]).toBeTruthy();
            expect(String(theme.colors[key]).toLowerCase()).not.toBe(PAPER_DEFAULT_PRIMARY);
        }
        const levels = ['level0', 'level1', 'level2', 'level3', 'level4', 'level5'] as const;
        for (const level of levels) {
            expect(theme.colors.elevation[level]).toBeTruthy();
            expect(PAPER_DARK_ELEVATIONS).not.toContain(theme.colors.elevation[level]);
        }
        expect(theme.colors.elevation.level0).toBe('transparent');
        expect(theme.dark).toBe(mode === 'dark');
    });

    it('paper 主题取 token：primary/onPrimary/surface/background/text/outline', () => {
        const s = Scheme.material('#FF0000').light;
        const t = Scheme.tokens(s);
        const theme = PaperTheme.build(t, s);
        expect(theme.colors.primary).toBe(t.primary);
        expect(theme.colors.onPrimary).toBe(t.onPrimary);
        expect(theme.colors.primaryContainer).toBe(t.primaryContainer);
        expect(theme.colors.surface).toBe(t.surface);
        expect(theme.colors.surfaceVariant).toBe(t.surfaceVariant);
        expect(theme.colors.background).toBe(t.background);
        expect(theme.colors.onSurface).toBe(t.text);
        expect(theme.colors.onSurfaceVariant).toBe(t.onSurfaceVariant);
        expect(theme.colors.outline).toBe(t.outline);
        expect(theme.colors.outlineVariant).toBe(t.outlineVariant);
    });

    it('surfaceDisabled / onSurfaceDisabled / backdrop 继承基底', () => {
        const light = PaperTheme.build(Scheme.tokensFor('#FF0000', 'light'), Scheme.material('#FF0000').light);
        const dark = PaperTheme.build(Scheme.tokensFor('#FF0000', 'dark'), Scheme.material('#FF0000').dark);
        expect(light.colors.surfaceDisabled).not.toBe(dark.colors.surfaceDisabled);
        expect(light.colors.backdrop).toBeTruthy();
        expect(dark.colors.backdrop).toBeTruthy();
    });

    it('elevation level2 = surface 掺 8% 黑（浅色）/白（深色），与种子色无关', () => {
        const expectedOf = (seed: string, mode: 'light' | 'dark') => {
            const s = Scheme.material(seed)[mode];
            const t = Scheme.tokens(s);
            const surface = argbFromHex(t.surface);
            const shade = mode === 'dark' ? 0xffffffff : 0x000000;
            const theme = PaperTheme.build(t, s);
            const expected = [redFromArgb, greenFromArgb, blueFromArgb].map(channel => Math.round(channel(surface) * 0.92 + channel(shade) * 0.08));
            return [theme.colors.elevation.level2, `rgb(${expected.join(', ')})`] as const;
        };
        for (const mode of ['light', 'dark'] as const) {
            expect(expectedOf('#007AFF', mode)[0]).toBe(expectedOf('#007AFF', mode)[1]);
            expect(expectedOf('#29FF00', mode)[0]).toBe(expectedOf('#007AFF', mode)[0]);
        }
    });

    it.each(['light', 'dark'] as const)('%s 导航主题的 primary/background/text/border 与 token 一致', mode => {
        const nav = PaperTheme.buildNavigation(Scheme.material('#FF0000'));
        const t = Scheme.tokensFor('#FF0000', mode);
        const theme = mode === 'dark' ? nav.DarkTheme : nav.LightTheme;
        expect(theme.colors.primary).toBe(t.primary);
        expect(theme.colors.background).toBe(t.background);
        expect(theme.colors.text).toBe(t.text);
        expect(theme.colors.border).toBe(t.outline);
        expect(theme.dark).toBe(mode === 'dark');
        expect(theme.fonts.regular.fontFamily).toBeTruthy();
    });

    it('同一份种子色只算一次：Scheme.material 与 PaperTheme.buildNavigation 按种子色复用同一对象', () => {
        const first = Scheme.material('#FF0000');
        expect(Scheme.material('#ff0000')).toBe(first);
        expect(Scheme.material('#00FF00')).not.toBe(first);
        expect(Scheme.material('not-a-color')).toBe(Scheme.material('#4DA6FF'));
        expect(Scheme.tokensFor('#FF0000', 'dark')).toEqual(Scheme.tokens(first.dark));
        expect(PaperTheme.buildNavigation(first)).toBe(PaperTheme.buildNavigation(Scheme.material('#FF0000')));
        expect(PaperTheme.buildNavigation(first).LightTheme.colors.primary).toBe(Scheme.tokens(first.light).primary);
        expect(PaperTheme.buildNavigation(first).DarkTheme.colors.primary).toBe(Scheme.tokens(first.dark).primary);
    });

    it('不同种子色给出不同的导航主题', () => {
        const green = PaperTheme.buildNavigation(Scheme.material('#007AFF'));
        const red = PaperTheme.buildNavigation(Scheme.material('#FF0000'));
        expect(green.LightTheme.colors.primary).not.toBe(red.LightTheme.colors.primary);
        expect(green.DarkTheme.colors.primary).not.toBe(red.DarkTheme.colors.primary);
    });
});
