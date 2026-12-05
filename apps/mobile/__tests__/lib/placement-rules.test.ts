/**
 * 放置规则（2026-11 目录倒置后）。
 *
 * 依赖方向只有一条：shell → lib/screens → lib/components → lib/hooks →
 * lib/service → lib/manager → lib/repository → core；ui/ 是纯组件层。
 * 本文件守 lib/ 与 shell/ 对老目录界面层的边界 + toast 落位（ui/ 对业务层的
 * 边界由 chat-sessions-static-guard.test.ts 的 ui/ 纯组件层守卫承担）。
 * 读源文件扫 import 说明文，新增违规文件会直接点名。
 */
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from '@jest/globals';

const SRC = path.resolve(__dirname, '../../src');
// 相对路径只认连退两级以上：lib/manager/ 下退两级是 src 的老 components/，
// 退一级是 lib 自己的 components/（层方向合法，不算老目录界面层）。
const OLD_UI_IMPORT = /from\s+['"](?:@\/(?:components|screens)\/|(?:\.\.\/){2,}(?:components|screens)\/)/;
// shell/ 的老目录界面层正则还含 navigation/、theme/：两个老目录已于 2026-12 目录归位
// 退役（context 与主题入口各归 lib/hooks、lib/components/app、ui/theme），正则保留防复辟。
const SHELL_OLD_UI_IMPORT = /from\s+['"](?:@\/(?:components|screens|navigation|theme)\/|(?:\.\.\/){2,}(?:components|screens|navigation|theme)\/)/;

function listSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

/** 一条 import 语句是否纯类型导入（import type … / import {type A, type B} …）；纯类型不算界面层耦合。 */
function isTypeOnlyImport(statement: string): boolean {
    if (/^\s*import\s+type\b/.test(statement)) return true;
    const braces = statement.match(/\{([^}]*)\}/);
    if (braces == null) return false;
    const specs = braces[1].split(',').map(spec => spec.trim()).filter(Boolean);
    return specs.length > 0 && specs.every(spec => /^type\s/.test(spec));
}

// 迁移债（清掉一项删一项）：旧 components/ 债（ChatConversationPanel 等六件）已随
// 2026-12 组件分拣清掉；token-usage 图表与详情弹窗对老 screens/ 样式/格式化的债已随
// 2026-12 段三收尾清掉（format/styles 落 lib/components/usage-stats，与组件同层）。
const MIGRATION_DEBT_OLD_UI = new Set<string>();

// 迁移债（清掉一项删一项）：RootNavigator 对老 screens/ 的页面引用已随段三收尾清掉
//（根导航现在引 lib/screens/<功能>/）。AppHeader / ToastHost 的旧债（navigation
// context 与主题入口）已随 2026-12 目录归位清掉。
const MIGRATION_DEBT_SHELL_OLD_UI = new Set<string>();

describe('目录放置规则', () => {
    it('lib/ 任何层不引用老目录的界面层（components/、screens/；迁移债见 MIGRATION_DEBT_OLD_UI）', () => {
        const offenders = listSourceFiles(path.join(SRC, 'lib'))
            .filter((file) => OLD_UI_IMPORT.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
            .filter((file) => !MIGRATION_DEBT_OLD_UI.has(file));
        expect(offenders).toEqual([]);
    });

    it('shell/ 不引用老目录的界面层（components/、screens/、navigation/、theme/；纯类型导入豁免；迁移债见 MIGRATION_DEBT_SHELL_OLD_UI）', () => {
        const offenders = listSourceFiles(path.join(SRC, 'shell'))
            .filter((file) => {
                const statements = fs.readFileSync(file, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
                return statements.some((stmt) => SHELL_OLD_UI_IMPORT.test(stmt) && !isTypeOnlyImport(stmt));
            })
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
            .filter((file) => !MIGRATION_DEBT_SHELL_OLD_UI.has(file));
        expect(offenders).toEqual([]);
    });

    it('toast 的 hook 住在 ui/toast，取色屏从那里引入', () => {
        expect(fs.readFileSync(path.join(SRC, 'ui/toast/toast-context.tsx'), 'utf8')).toMatch(/export function useToast\(/);
        expect(fs.readFileSync(path.join(SRC, 'lib/screens/appearance/ThemePickerScreen.tsx'), 'utf8')).toContain("from '@/ui/toast/toast-context'");
    });
});
