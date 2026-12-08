/**
 * ThemeTokens → react-native-paper MD3 主题，以及由同一份 Material 配色派生的导航主题。
 */
import {DarkTheme, DefaultTheme, type Theme} from '@react-navigation/native';
import {MD3DarkTheme, MD3LightTheme, adaptNavigationTheme, type MD3Theme} from 'react-native-paper';
import {argbFromHex, blueFromArgb, greenFromArgb, hexFromArgb, redFromArgb, type DynamicScheme} from '@material/material-color-utilities';
import type {ThemeTokens} from './tokens';
import {Scheme, type MaterialScheme} from './scheme';

/** 按种子色缓存的导航主题（PaperTheme.buildNavigation 专用，进程级单例状态）。 */
const navigationCache = new Map<string, {LightTheme: Theme; DarkTheme: Theme}>();

export const PaperTheme = {
    build(tokens: ThemeTokens, s: DynamicScheme): MD3Theme {
        // elevation 六档 = surface 掺一点黑/白（与 paper 的 getDynamicThemeElevations 同公式，paper 没有导出它）；
        // 掺的是中性色而不是 primary，浮起的面板不该跟着主题色泛黄泛绿。
        const surface = argbFromHex(tokens.surface);
        const shade = s.isDark ? 0xffffffff : 0x000000;
        const level = (ratio: number): string => {
            const mixed = Scheme.mixRgb(surface, shade, ratio);
            return `rgb(${redFromArgb(mixed)}, ${greenFromArgb(mixed)}, ${blueFromArgb(mixed)})`;
        };
        const base = s.isDark ? MD3DarkTheme : MD3LightTheme;
        return {
            ...base,
            colors: {
                ...base.colors,
                primary: tokens.primary,
                primaryContainer: tokens.primaryContainer,
                // 次级/三级色不用 Material 从种子色转出来的那套（蓝种子会转出偏紫的次级色）：次级色是中性灰，三级色就是主色。
                secondary: tokens.textSecondary,
                secondaryContainer: tokens.surfaceVariant,
                tertiary: tokens.primary,
                tertiaryContainer: tokens.primaryContainer,
                surface: tokens.surface,
                surfaceVariant: tokens.surfaceVariant,
                background: tokens.background,
                error: hexFromArgb(s.error),
                errorContainer: hexFromArgb(s.errorContainer),
                onPrimary: tokens.onPrimary,
                onPrimaryContainer: tokens.onPrimaryContainer,
                onSecondary: tokens.text,
                onSecondaryContainer: tokens.text,
                onTertiary: tokens.onPrimary,
                onTertiaryContainer: tokens.onPrimaryContainer,
                onSurface: tokens.text,
                onSurfaceVariant: tokens.onSurfaceVariant,
                onError: hexFromArgb(s.onError),
                onErrorContainer: hexFromArgb(s.onErrorContainer),
                onBackground: hexFromArgb(s.onBackground),
                outline: tokens.outline,
                outlineVariant: tokens.outlineVariant,
                inverseSurface: hexFromArgb(s.inverseSurface),
                inverseOnSurface: hexFromArgb(s.inverseOnSurface),
                inversePrimary: hexFromArgb(s.inversePrimary),
                shadow: hexFromArgb(s.shadow),
                scrim: hexFromArgb(s.scrim),
                elevation: {level0: 'transparent', level1: level(0.05), level2: level(0.08), level3: level(0.11), level4: level(0.12), level5: level(0.14)},
            },
        };
    },

    // nm-style: keep-public — spec Step 4：RootNavigator 用它构造浅、深两套导航主题；单生产点之外
    // 还有 7 处测试断言「导航主题与 paper 主题同源、按种子色缓存」，内联会把缓存机制搬进组件。
    /** 按种子色缓存：取色预览每个节拍都会重新取导航主题，同一颜色直接复用。 */
    buildNavigation(material: MaterialScheme): {LightTheme: Theme; DarkTheme: Theme} {
        const hit = navigationCache.get(material.seedColor);
        if (hit) {
            return hit;
        }
        if (navigationCache.size >= 64) {
            navigationCache.clear();
        }
        const materialLight = PaperTheme.build(Scheme.tokens(material.light), material.light);
        const materialDark = PaperTheme.build(Scheme.tokens(material.dark), material.dark);
        // react-navigation 基底自带 fonts，adaptNavigationTheme 会一并带上；它的返回类型没体现，这里按实际形状断言。
        const {LightTheme} = adaptNavigationTheme({reactNavigationLight: DefaultTheme, materialLight}) as {LightTheme: Theme};
        const {DarkTheme: dark} = adaptNavigationTheme({reactNavigationDark: DarkTheme, materialDark}) as {DarkTheme: Theme};
        const built = {LightTheme, DarkTheme: dark};
        navigationCache.set(material.seedColor, built);
        return built;
    },
} as const;
