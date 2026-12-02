/**
 * 放置规则（2026-11 目录倒置后）。
 *
 * 依赖方向只有一条：shell → lib/screens → lib/components → lib/hooks →
 * lib/service → lib/manager → lib/repository → core；ui/ 是纯组件层。
 * 本文件守 lib/ 对老目录界面层的边界 + toast 落位（ui/ 对业务层的边界由
 * chat-sessions-static-guard.test.ts 的 ui/ 纯组件层守卫承担）。
 * 读源文件扫 import 说明文，新增违规文件会直接点名。
 */
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from '@jest/globals';

const SRC = path.resolve(__dirname, '../../src');
// 相对路径只认连退两级以上：lib/manager/ 下退两级是 src 的老 components/，
// 退一级是 lib 自己的 components/（层方向合法，不算老目录界面层）。
const OLD_UI_IMPORT = /from\s+['"](?:@\/(?:components|screens)\/|(?:\.\.\/){2,}(?:components|screens)\/)/;

function listSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

// 迁移债（目录倒置时原样带过来的，清掉一项删一项）：这批文件还引着老目录 components/
// 的界面层（WebView 正文、全屏编辑器等尚未迁入 ui/）。
const MIGRATION_DEBT_OLD_UI = new Set(['lib/components/chat/ChatConversationPanel.tsx', 'lib/components/chat/ChatTabProvider.tsx', 'lib/hooks/chat/useChatTabMessageActions.ts', 'lib/hooks/chat/useChatTabScope.ts', 'lib/hooks/chat/useChatTabScrollCache.ts', 'lib/screens/chat/ChatTabScreen.tsx']);

describe('目录放置规则', () => {
    it('lib/ 任何层不引用老目录的界面层（components/、screens/；迁移债见 MIGRATION_DEBT_OLD_UI）', () => {
        const offenders = listSourceFiles(path.join(SRC, 'lib'))
            .filter((file) => OLD_UI_IMPORT.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
            .filter((file) => !MIGRATION_DEBT_OLD_UI.has(file));
        expect(offenders).toEqual([]);
    });

    it('toast 的 hook 住在 ui/toast，取色屏从那里引入', () => {
        expect(fs.readFileSync(path.join(SRC, 'ui/toast/toast-context.tsx'), 'utf8')).toMatch(/export function useToast\(/);
        expect(fs.readFileSync(path.join(SRC, 'lib/screens/appearance/ThemePickerScreen.tsx'), 'utf8')).toContain("from '@/ui/toast/toast-context'");
    });
});
