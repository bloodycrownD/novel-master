/**
 * ModalShell variant 布局契约（regression: 项目抽屉打开看不见）。
 * 背景：left variant 曾错误复用 bottom 的纵向容器（flex-end），左抽屉面板
 * 高度塌陷并被推到屏幕底部，表现为「打开看不见」。
 * 注：ModalShell 渲染链含懒加载模块，TestRenderer 下不稳定，故采用源码契约测
 * （与 webview boot-script 系列同款手法）——断言 variant→容器样式的映射与
 * left 样式定义存在且为横向布局。
 * 样式迁移 B（2026-12-07）：样式定义搬去 styles/ui/dialog/ModalShell.styles.ts，
 * 布局形态断言跟随新家。
 */
import {readFileSync} from 'node:fs';
import {join} from 'node:path';

const src = readFileSync(
    join(__dirname, '../src/ui/dialog/ModalShell.tsx'),
    'utf8',
);
const stylesSrc = readFileSync(
    join(__dirname, '../src/styles/ui/dialog/ModalShell.styles.ts'),
    'utf8',
);

describe('ModalShell variant 布局（regression: 项目抽屉不可见）', () => {
    it('left 样式定义为横向布局（flexDirection: row）', () => {
        expect(stylesSrc).toMatch(
            /left:\s*\{\s*flex:\s*1,\s*flexDirection:\s*'row',/,
        );
    });

    it('containerStyleList 按 center/left/bottom 三分派，left 不再落入 bottom 分支', () => {
        // switch 分派：center / left / bottom 各自独立分支（left 必须独立，不能与 bottom 共享）
        expect(src).toMatch(/case 'center':\s*\{\s*variantStyle = styles\.center;\s*break;/);
        expect(src).toMatch(/case 'left':\s*\{\s*variantStyle = styles\.left;\s*break;/);
        expect(src).toMatch(/default:\s*\{\s*variantStyle = styles\.bottom;/);
    });

    it('leftBackdrop 为遮罩（flex:1，与 drawer 同层横向排布）', () => {
        // 档位收口后 flex:1 由共享布局预设 fill(theme) 工厂内展开承载（等值取法）。
        expect(stylesSrc).toMatch(/leftBackdrop:\s*\{\s*\.\.\.fill\(theme\)\s*\}/);
    });
});
