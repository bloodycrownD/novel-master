/**
 * 种子色 → ThemeTokens。
 * 背景与文字是中性灰白，不掺主题色：掺了会让整页泛黄泛绿，显得脏。只有主色、主色容器、次级色这些强调色随种子色变。
 * 强调色不直接取 Material 3 tonal spot 的主色：tonal spot 会把主色的饱和度砍到 36、
 * 明度钉死在 40，荧光绿出来是深橄榄、正红出来是砖棕，和用户选的颜色差着两个颜色。
 * 这里主色保留种子色的色相与饱和度，明度只在保证文字看得清的范围内收拢。
 */
import {Hct, SchemeTonalSpot, argbFromHex, argbFromRgb, blueFromArgb, greenFromArgb, hexFromArgb, redFromArgb, type DynamicScheme} from '@material/material-color-utilities';
import type {ThemeMode, ThemeTokens} from './tokens';

export const DEFAULT_SEED_COLOR = '#4DA6FF';

const SEED_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

/** 一对明暗 scheme；ThemeProvider、PaperThemeBridge、RootNavigator 共用同一份。 */
export interface MaterialScheme {
    seedColor: string;
    light: SchemeTonalSpot;
    dark: SchemeTonalSpot;
}

/** 主色明度的收拢范围：浅色模式太深看不出颜色、太浅压不住字；深色模式要在深底上发得出来。 */
const LIGHT_PRIMARY_TONE_RANGE = {min: 25, max: 80};
const DARK_PRIMARY_TONE_RANGE = {min: 50, max: 90};
/** 主色上的文字色：白字对比度够就用白字，不够用同色相的深字。 */
const DARK_TEXT_TONE = 10;
/** 白字压在主色上的最低对比度；达不到就改用深字。默认蓝 #007AFF 配白字正好在这条线上。 */
const MIN_WHITE_TEXT_CONTRAST = 4;
const WHITE = 0xffffffff;
/** 种子色饱和度的上限，再高屏幕也显示不出来，只会被裁剪出色域。 */
const MAX_PRIMARY_CHROMA = 96;

/** WCAG 相对亮度。 */
function relativeLuminance(argb: number): number {
    const channel = (shift: number): number => {
        const c = ((argb >> shift) & 0xff) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

/**
 * 中性底色、文字、边框：与主题色无关，只随明暗模式变。取值沿用主分支的 iOS 系统灰，
 * 深色取值取 VS Code Dark+ 那一路带一点蓝灰的深灰（底 #1E1E1E、卡片 #252526、文字 #D4D4D4），不用纯黑纯白。
 * 默认蓝种子色下应当和主分支一个样。
 */
const NEUTRAL = {
    light: {background: '#F2F2F7', bgSecondary: '#E5E5EA', surface: '#FFFFFF', surfaceElevated: '#FFFFFF', text: '#000000', textSecondary: '#8E8E93', textTertiary: '#C7C7CC', border: '#C6C6C8', borderLight: '#E5E5EA'},
    dark: {background: '#1E1E1E', bgSecondary: '#252526', surface: '#252526', surfaceElevated: '#2D2D30', text: '#D4D4D4', textSecondary: '#9DA0A8', textTertiary: '#6A6D73', border: '#3C3C3C', borderLight: '#2B2B2C'},
} as const;

const MATERIAL_CACHE_LIMIT = 64;
const materialCache = new Map<string, MaterialScheme>();

function withAlpha(hex: string, alpha: number): string {
    // RN 只认 `#RRGGBBAA`（alpha 在末尾），不认 CSS 的 `#AARRGGBB`。
    return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
}

function tokens(s: DynamicScheme): ThemeTokens {
    const neutral = s.isDark ? NEUTRAL.dark : NEUTRAL.light;
    const surface = neutral.surface;
    // 主色、主色上的文字色、主色容器及其文字色：色相与饱和度取种子色。
    // 主色明度跟种子色走，只在保证可读的范围内收拢；主色上的字优先白字，对比度不够换同色相的深字。
    const seed = s.sourceColorHct;
    const chroma = Math.min(seed.chroma, MAX_PRIMARY_CHROMA);
    const toneRange = s.isDark ? DARK_PRIMARY_TONE_RANGE : LIGHT_PRIMARY_TONE_RANGE;
    const tone = Math.min(toneRange.max, Math.max(toneRange.min, seed.tone));
    const primary = hexFromArgb(Hct.from(seed.hue, chroma, tone).toInt());
    const lp = relativeLuminance(Hct.from(seed.hue, chroma, tone).toInt());
    const lw = relativeLuminance(WHITE);
    const whiteContrast = (Math.max(lp, lw) + 0.05) / (Math.min(lp, lw) + 0.05);
    const onPrimary = hexFromArgb(whiteContrast >= MIN_WHITE_TEXT_CONTRAST ? WHITE : Hct.from(seed.hue, chroma * 0.2, DARK_TEXT_TONE).toInt());
    const primaryContainer = hexFromArgb(Hct.from(seed.hue, chroma, s.isDark ? 30 : 90).toInt());
    const onPrimaryContainer = hexFromArgb(Hct.from(seed.hue, chroma * 0.2, s.isDark ? 90 : 10).toInt());
    const onSurfaceVariant = neutral.textSecondary;
    const outline = neutral.border;
    const outlineVariant = neutral.borderLight;
    // 提示色是固定字面量，不随种子色变。error 容器对取 M3 baseline；warning 容器对取与 warning 主色同色相的 tone 10/90 互换；
    // success 容器对与 success 主色同色相（toast 的成败卡片用）。
    const status = s.isDark ? {success: '#30D158', successContainer: '#143D27', onSuccessContainer: '#8FE3B4', warning: '#FF9F0A', warningMuted: 'rgba(255, 159, 10, 0.18)', danger: '#FF453A', errorContainer: '#8C1D18', onErrorContainer: '#F9DEDC', warningContainer: '#5B3A00', onWarningContainer: '#FFDDB0'} : {success: '#34C759', successContainer: '#E4F6EB', onSuccessContainer: '#17663C', warning: '#FF9500', warningMuted: 'rgba(255, 149, 0, 0.12)', danger: '#FF3B30', errorContainer: '#FDECEC', onErrorContainer: '#9E1C22', warningContainer: '#FFDDB0', onWarningContainer: '#5B3A00'};
    return {
        background: neutral.background,
        bgSecondary: neutral.bgSecondary,
        surface,
        surfaceElevated: neutral.surfaceElevated,
        text: neutral.text,
        textSecondary: onSurfaceVariant,
        textTertiary: neutral.textTertiary,
        border: outline,
        borderLight: withAlpha(outlineVariant, 0.6),
        primary,
        onPrimary,
        alwaysWhite: '#FFFFFF',
        primaryContainer,
        onPrimaryContainer,
        surfaceVariant: neutral.bgSecondary,
        onSurfaceVariant,
        outline,
        outlineVariant,
        selection: withAlpha(primary, 0.33),
        headerBackground: surface,
        tabBarBackground: surface,
        tabBarActive: primary,
        tabBarInactive: onSurfaceVariant,
        ...status,
        // 遮罩两档：菜单类（锚定浮窗、底部卡片）用浅的，还能看清底下的内容；对话框类（居中问询）用深的。
        scrimMenu: s.isDark ? 'rgba(0, 0, 0, 0.4)' : 'rgba(0, 0, 0, 0.16)',
        scrimDialog: s.isDark ? 'rgba(0, 0, 0, 0.55)' : 'rgba(0, 0, 0, 0.32)',
        // 圆角是形状不是颜色，不随种子色变。
        radiusFull: 999,
        menuCornerRadius: 12,
        dialogCornerRadius: 20,
        fieldCornerRadius: 12,
        // 数值档位（间距/字号/行高/通用圆角/阴影色）同上，是排版形状不是颜色，不随种子色与明暗模式变，
        // 深浅两套主题取同一组值；档位从 src/styles 全量用量按频率拟定，依据见 docs/Iterations/style-scale/scale.md。
        radiusSm: 8,
        radiusMd: 12,
        radiusLg: 16,
        shadowColor: '#000000',
        spaceXs: 4,
        spaceSm: 8,
        spaceMd: 12,
        spaceLg: 16,
        spaceXl: 20,
        spaceXxl: 24,
        fontXs: 11,
        fontSm: 12,
        fontMd: 13,
        fontLg: 14,
        fontXl: 15,
        fontXxl: 16,
        fontTitle: 18,
        lineHeightXs: 16,
        lineHeightSm: 18,
        lineHeightMd: 20,
    };
}

export const Scheme = {
    DEFAULT_SEED_COLOR,


    /** 合法的 `#RRGGBB` 种子色转大写返回；其余返回 undefined。 */
    normalizeSeedColor: (raw: unknown): string | undefined => (typeof raw === 'string' && SEED_COLOR_PATTERN.test(raw) ? raw.toUpperCase() : undefined),

    /** 非法种子色回退默认绿色。 */
    seedColorOrDefault: (raw: unknown): string => Scheme.normalizeSeedColor(raw) ?? DEFAULT_SEED_COLOR,

    /** 按种子色缓存：取色拖动会在同一批颜色间来回，避免每个预览节拍重算。 */
    material: (seedColor: string): MaterialScheme => {
        const safe = Scheme.seedColorOrDefault(seedColor);
        const hit = materialCache.get(safe);
        if (hit) {
            return hit;
        }
        if (materialCache.size >= MATERIAL_CACHE_LIMIT) {
            materialCache.clear();
        }
        const created = {seedColor: safe, light: new SchemeTonalSpot(Hct.fromInt(argbFromHex(safe)), false, 0), dark: new SchemeTonalSpot(Hct.fromInt(argbFromHex(safe)), true, 0)};
        materialCache.set(safe, created);
        return created;
    },

    tokens,

    tokensFor: (seedColor: string, mode: ThemeMode): ThemeTokens => tokens(Scheme.material(seedColor)[mode]),

    /** 十六进制色尾接 alpha 通道（RN 只认 `#RRGGBBAA`）；token 派生浅底色（如图标块 accent-soft）用。 */
    withAlpha,

    /** RGB 空间混色：a 里掺入 bRatio 比例的 b（与 paper 的 elevation 同公式）。 */
    mixRgb: (a: number, b: number, bRatio: number): number => argbFromRgb(Math.round(redFromArgb(a) * (1 - bRatio) + redFromArgb(b) * bRatio), Math.round(greenFromArgb(a) * (1 - bRatio) + greenFromArgb(b) * bRatio), Math.round(blueFromArgb(a) * (1 - bRatio) + blueFromArgb(b) * bRatio)),
} as const;
