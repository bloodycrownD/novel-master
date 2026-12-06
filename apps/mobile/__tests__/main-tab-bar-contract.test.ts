/**
 * 悬浮底栏「height: 0 假高度」契约守卫。
 *
 * 悬浮胶囊靠四处协同：screenOptions 给导航库报 tabBarStyle {height: 0}、
 * ChatTabScreen 对话态/列表态两个分支都报 height: 0、MainTabBar 只从
 * options.tabBarStyle 读 display 而自身高度取 MainTabBarMetrics.barHeight、
 * 各 tab 页根滚动容器按 bottomClearance 留白。任何一处被改（例如清 lint 时
 * 简化 setOptions），导航库就按真实高度给页面让位，悬浮整体失效。
 * 断言手法是读源码字符串匹配（同 ui-tabs-badge.test.tsx）。
 */
import {readdirSync, readFileSync} from 'fs';
import {basename, join} from 'path';
import {describe, expect, it} from '@jest/globals';
import {MainTabBarMetrics} from '@/lib/logic/main-tab-bar/main-tab-bar-metrics';

const SRC = join(__dirname, '../src');
const ROOT_NAVIGATOR = join(SRC, 'shell/navigation/RootNavigator.tsx');
const CHAT_TAB_SCREEN = join(SRC, 'screens/chat/ChatTabScreen.tsx');
const MAIN_TAB_BAR = join(SRC, 'shell/navigation/MainTabBar.tsx');

/** 每个根滚动容器都必须调用 bottomClearance 留白，缺一处末项就被胶囊盖住。 */
const BOTTOM_CLEARANCE_CALLERS = ['SessionListPanel.tsx', 'WorkspaceVfsBrowser.tsx', 'ProfileTabScreen.tsx'];

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const entry of readdirSync(dir, {withFileTypes: true})) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) collectFiles(full, acc);
        else if (/\.(ts|tsx)$/.test(entry.name)) acc.push(full);
    }
    return acc;
}

describe('悬浮底栏 height:0 契约', () => {
    it('RootNavigator 的 screenOptions 把 tabBarStyle 高度报成 0（页面内容才铺得到屏幕底边）', () => {
        expect(readFileSync(ROOT_NAVIGATOR, 'utf8')).toContain('screenOptions={{headerShown: false, tabBarStyle: {height: 0}}}');
    });

    it('ChatTabScreen 的 setOptions 两个分支都报 height: 0', () => {
        // 对话态 display none、列表态只有 height: 0；任一分支漏掉，导航库就按真实高度顶开页面。
        expect(readFileSync(CHAT_TAB_SCREEN, 'utf8')).toContain("tabBarStyle: ctx.chatSubview === 'conversation' ? {height: 0, display: 'none'} : {height: 0}");
    });

    it('MainTabBar 只以 flatten(...)?.display 形式读 tabBarStyle，高度取 MainTabBarMetrics.barHeight', () => {
        const source = readFileSync(MAIN_TAB_BAR, 'utf8');
        // 含 tabBarStyle 的代码行（排除注释）只能有一条；整体铺进容器 style 会是第二条，也会把 height: 0 落到本容器上。
        const codeLines = source.split('\n').filter(line => line.includes('tabBarStyle') && !/^\s*(?:\/\/|\*|\/\*)/.test(line));
        expect(codeLines).toHaveLength(1);
        expect(codeLines[0]).toContain('StyleSheet.flatten(descriptors[current.key].options.tabBarStyle)');
        expect(codeLines[0]).toContain("?.display === 'none'");
        expect(source).toContain('MainTabBarMetrics.barHeight(insets.bottom)');
    });

    it('MainTabBarMetrics 数值契约：barHeight 与 bottomClearance', () => {
        // 48 = dock 档胶囊本体高度，12 = 末项与胶囊上沿的内容间隙；宿主 insets 在移动端常见区间内取点。
        for (const bottom of [0, 8, 16, 24, 48]) {
            expect(MainTabBarMetrics.barHeight(bottom)).toBe(MainTabBarMetrics.TOP_PADDING + 48 + Math.max(MainTabBarMetrics.MIN_BOTTOM_PADDING, bottom));
            expect(MainTabBarMetrics.bottomClearance(bottom)).toBe(MainTabBarMetrics.barHeight(bottom) + 12);
        }
    });

    it('bottomClearance 的调用方覆盖全部根滚动容器（新增 tab 页要加，见 metrics 文件头）', () => {
        const callers = collectFiles(SRC).filter(file => readFileSync(file, 'utf8').includes('bottomClearance')).map(file => basename(file));
        expect(callers).toEqual(expect.arrayContaining(BOTTOM_CLEARANCE_CALLERS));
    });
});
