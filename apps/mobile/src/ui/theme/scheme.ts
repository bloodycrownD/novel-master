/**
 * 种子色 → ThemeTokens（Material 3 tonal spot 配色）。
 */
import {Hct, SchemeTonalSpot, argbFromHex, argbFromRgb, blueFromArgb, greenFromArgb, hexFromArgb, redFromArgb, type DynamicScheme} from '@material/material-color-utilities';
import type {ThemeMode, ThemeTokens} from './tokens';

export const DEFAULT_SEED_COLOR = '#007AFF';

const SEED_COLOR_PATTERN = /^#[0-9A-Fa-f]{6}$/;

/** 一对明暗 scheme；ThemeProvider、PaperThemeBridge、RootNavigator 共用同一份。 */
export interface MaterialScheme {
    seedColor: string;
    light: SchemeTonalSpot;
    dark: SchemeTonalSpot;
}

const MATERIAL_CACHE_LIMIT = 64;
const materialCache = new Map<string, MaterialScheme>();

function withAlpha(hex: string, alpha: number): string {
    // RN 只认 `#RRGGBBAA`（alpha 在末尾），不认 CSS 的 `#AARRGGBB`。
    return `${hex}${Math.round(alpha * 255).toString(16).padStart(2, '0')}`;
}

function tokens(s: DynamicScheme): ThemeTokens {
    const surface = hexFromArgb(s.surface);
    const primary = hexFromArgb(s.primary);
    const onSurfaceVariant = hexFromArgb(s.onSurfaceVariant);
    const outline = hexFromArgb(s.outline);
    const outlineVariant = hexFromArgb(s.outlineVariant);
    // 提示色是固定字面量，不随种子色变。
    const status = s.isDark ? {success: '#30D158', warning: '#FF9F0A', warningMuted: 'rgba(255, 159, 10, 0.18)', danger: '#FF453A'} : {success: '#34C759', warning: '#FF9500', warningMuted: 'rgba(255, 149, 0, 0.12)', danger: '#FF3B30'};
    return {
        background: hexFromArgb(s.background),
        bgSecondary: surface,
        surface,
        surfaceElevated: hexFromArgb(Scheme.mixRgb(s.surface, s.primary, 0.08)),
        text: hexFromArgb(s.onSurface),
        textSecondary: onSurfaceVariant,
        textTertiary: outline,
        border: outline,
        borderLight: withAlpha(outlineVariant, 0.6),
        primary,
        onPrimary: hexFromArgb(s.onPrimary),
        primaryContainer: hexFromArgb(s.primaryContainer),
        onPrimaryContainer: hexFromArgb(s.onPrimaryContainer),
        surfaceVariant: hexFromArgb(s.surfaceVariant),
        onSurfaceVariant,
        outline,
        outlineVariant,
        selection: withAlpha(primary, 0.33),
        headerBackground: surface,
        tabBarBackground: surface,
        tabBarActive: primary,
        tabBarInactive: onSurfaceVariant,
        ...status,
        // 圆角是形状不是颜色，不随种子色变。
        menuCornerRadius: 12,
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

    /** RGB 空间混色：a 里掺入 bRatio 比例的 b（与 paper 的 elevation 同公式）。 */
    mixRgb: (a: number, b: number, bRatio: number): number => argbFromRgb(Math.round(redFromArgb(a) * (1 - bRatio) + redFromArgb(b) * bRatio), Math.round(greenFromArgb(a) * (1 - bRatio) + greenFromArgb(b) * bRatio), Math.round(blueFromArgb(a) * (1 - bRatio) + blueFromArgb(b) * bRatio)),
} as const;
