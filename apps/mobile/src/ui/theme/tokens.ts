/**
 * 主题 token：键集合与默认配色。值由种子色生成（见 scheme.ts）。
 */
import {Scheme} from './scheme';

export type ThemeMode = 'light' | 'dark';

export interface ThemeTokens {
    background: string;
    bgSecondary: string;
    surface: string;
    surfaceElevated: string;
    text: string;
    textSecondary: string;
    textTertiary: string;
    border: string;
    borderLight: string;
    primary: string;
    /** 主色上的文字 / 图标色（淡色种子下会回退成深字）。 */
    onPrimary: string;
    /** 压在实底强调色上、要求恒为白字的场合（分段标签选中项等）；不随种子色与明暗模式变。 */
    alwaysWhite: string;
    primaryContainer: string;
    onPrimaryContainer: string;
    surfaceVariant: string;
    onSurfaceVariant: string;
    outline: string;
    outlineVariant: string;
    /**
     * 文本选中高亮（柔和 tint，非 primary 原色整块）。
     * Composer 等输入框 `selectionColor` 使用。
     */
    selection: string;
    headerBackground: string;
    tabBarBackground: string;
    tabBarActive: string;
    tabBarInactive: string;
    success: string;
    /** success 容器色对：浅绿底配深绿字（toast 的成功卡片），固定值不随种子色变。 */
    successContainer: string;
    onSuccessContainer: string;
    warning: string;
    warningMuted: string;
    danger: string;
    /** error 容器色对：浅红底配深红字（Badge soft、toast 的失败卡片），与 danger 主色不同源、固定值不随种子色变。 */
    errorContainer: string;
    onErrorContainer: string;
    /** warning 容器色对：与 warning 主色同色相的浅底深字（M3 容器对做法），固定值不随种子色变。 */
    warningContainer: string;
    onWarningContainer: string;
    /** 胶囊圆角（Badge / Tabs 选中态等全圆形状）。 */
    radiusFull: number;
    /** 菜单容器圆角（M3 shape corner-medium：12dp）。 */
    menuCornerRadius: number;
    /** 居中弹窗卡片的圆角。 */
    dialogCornerRadius: number;
    /** 填充式输入框的圆角。 */
    fieldCornerRadius: number;
    /**
     * 数值档位（2026-12 档位收口，从 src/styles 全量用量按频率拟定，依据见
     * docs/Iterations/style-scale/scale.md）。间距/字号/行高/通用圆角是排版形状、
     * 阴影色现状深浅两套本就同值，所以下面全部 token 深浅两套取同一组值。
     * 替换规则：只有样式里写的数值与档位值完全相等时才换成 token，不在档位上的数值保持字面量。
     */
    /** 通用圆角小档 8（小控件，15 处）。 */
    radiusSm: number;
    /** 通用圆角中档 12（普通容器，16 处；与 menu/fieldCornerRadius 同值不同义——那两个是部件语义档）。 */
    radiusMd: number;
    /** 通用圆角大档 16（卡片类容器，17 处）。 */
    radiusLg: number;
    /** 卡片阴影色：现状字面量 `'#000'`/`'black'`（同一黑色）共 9 处收口，深浅两套同值。 */
    shadowColor: string;
    /** 间距小档 4（padding/margin/gap 合计 61 处）。 */
    spaceXs: number;
    /** 间距标准档 8（合计 118 处，最高频间距）。 */
    spaceSm: number;
    /** 间距中档 12（合计 72 处）。 */
    spaceMd: number;
    /** 间距大档 16（合计 64 处）。 */
    spaceLg: number;
    /** 间距加大档 20（合计 20 处）。 */
    spaceXl: number;
    /** 间距特大档 24（合计 18 处）。 */
    spaceXxl: number;
    /** 字号角标 11（Badge、图表角标，12 处）。 */
    fontXs: number;
    /** 字号辅助文字 12（56 处，最高频字号）。 */
    fontSm: number;
    /** 字号正文次要 13（44 处）。 */
    fontMd: number;
    /** 字号正文 14（34 处）。 */
    fontLg: number;
    /** 字号正文强调 15（行标题、正文强调，28 处）。 */
    fontXl: number;
    /** 字号输入/菜单 16（13 处）。 */
    fontXxl: number;
    /** 字号卡片/对话框标题 18（12 处）。 */
    fontTitle: number;
    /** 行高 16（配 11/12 号字，11 处）。 */
    lineHeightXs: number;
    /** 行高 18（配 12/13 号字，16 处）。 */
    lineHeightSm: number;
    /** 行高 20（配 14 号字，10 处）。 */
    lineHeightMd: number;
    /** 菜单类浮层（锚定浮窗、底部卡片）背后的遮罩色。 */
    scrimMenu: string;
    /** 居中对话框背后的遮罩色。 */
    scrimDialog: string;
}

/** 默认种子色下的浅色 token（测试与无 Provider 的纯样式计算用）。 */
export const lightTheme: ThemeTokens = Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, 'light');

// nm-style: keep-public — token 模块的类别容器（forMode 的 keep 理由见成员上）；生产单点消失后
// 仍是无 Provider 处取默认配色的接缝，测试经 Tokens.forMode 消费。
export namespace Tokens {
    // nm-style: keep-public — token 模块的类别 API（默认种子色配色，注释即契约「测试与无 Provider
    // 的纯样式计算用」）；8 处测试锁定映射表，生产单点不应把映射逻辑搬进调用方。
    /** 默认种子色下的配色；用户自定义种子色后的 token 由 ThemeProvider 给出。 */
    export function forMode(mode: ThemeMode): ThemeTokens {
        return Scheme.tokensFor(Scheme.DEFAULT_SEED_COLOR, mode);
    }
}
