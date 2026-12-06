/**
 * react-native-unistyles v3 接线（实验分支 exp/unistyles）：
 * - 注册明暗两套主题（内容与 ThemeTokens 同形），主题类型经 module augmentation 登记给库；
 * - StyleSheet.configure 必须先于任何 unistyles 的 StyleSheet.create 执行：App.tsx 与
 *   ThemeProvider 的副作用 import、jest setupFiles（替身之后）两处满足；
 * - 动态种子色：主题内容不是预注册的几套，而是运行时按种子色现算——ThemeProvider 在
 *   mode / scheme 变化时经 UnistylesRuntime.setTheme + updateTheme 把整套 token 原地
 *   喂回去，Unistyles 通知全部样式表重算（组件不经 React 重渲染）。
 * 本文件只有副作用与类型声明，没有导出。
 */
import {StyleSheet} from 'react-native-unistyles';
import {Tokens, lightTheme} from './tokens';

/** Unistyles 主题名 = 明暗模式名；注册的是默认种子色的内容，用户种子色由 ThemeProvider 运行时喂入。 */
const appThemes = {light: lightTheme, dark: Tokens.forMode('dark')};

type AppThemes = typeof appThemes;

declare module 'react-native-unistyles' {
    export interface UnistylesThemes extends AppThemes {}
}

StyleSheet.configure({
    themes: appThemes,
    settings: {initialTheme: 'light'},
});

