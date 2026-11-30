/**
 * 放置规则：重构过的功能（features/、ui/、shell/、lib/）不许引用老目录的界面层（components/、screens/）。
 * 读源文件扫 import 说明文，新增违规文件会直接点名。
 */
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from '@jest/globals';

const SRC = path.resolve(__dirname, '../../src');
const REFACTORED_DIRS = ['features', 'ui', 'shell', 'lib'];
// 相对路径只认连退三级以上：features/<f>/<层>/ 下退一级或两级是功能自己的 components/。
const OLD_UI_IMPORT = /from\s+['"](?:@\/(?:components|screens)\/|(?:\.\.\/){3,}(?:components|screens)\/)/;
// Step 0（phase-mobile-move）/ Step 13（phase-mobile-file-browser）迁入或新建的
// 文件：对老 components/ 的既有 import 是登记过的过渡债务——BottomSheetMenu /
// DirectoryRuleSheet / ModalShell / FileReferencePicker / TabIcons / ToastHost
// 重构到哪个组件，就把那个组件换掉或提升 ui/，之后从这份豁免清单里删掉。
const STEP0_MIGRATED = new Set([
    'features/chat/screens/ChatTabScreen.tsx',
    'features/chat/components/ChatConversationPanel.tsx',
    'features/chat/components/ChatTabNavigationProvider.tsx',
    'features/chat/components/ChatTabProvider.tsx',
    'features/chat/components/ProjectDrawer.tsx',
    'features/chat/components/ProjectRow.tsx',
    'features/chat/components/ProjectRowMenu.tsx',
    'features/chat/components/ProjectIcon.tsx',
    'features/chat/hooks/useChatTabController.ts',
    'features/chat/hooks/useChatTabMessageActions.ts',
    'features/chat/hooks/useChatTabMessages.ts',
    'features/chat/hooks/useChatTabScope.ts',
    'features/chat/hooks/useChatTabStream.ts',
    'features/chat/hooks/use-project-drawer.ts',
    'ui/vfs-file-manager/VfsFileManager.tsx',
    'ui/vfs-file-manager/VfsMoveDirPicker.tsx',
    'ui/vfs-file-manager/VfsPromptModal.tsx',
    'ui/vfs-file-manager/TemplatePullButton.tsx',
    'ui/vfs-file-manager/TemplatePushButton.tsx',
    'lib/hooks/useVfsFileManager.ts',
    'shell/navigation/AppHeader.tsx',
]);

function listSourceFiles(dir: string): string[] {
    return fs.readdirSync(dir, {withFileTypes: true}).flatMap((entry) => {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) return listSourceFiles(full);
        return /\.(ts|tsx)$/.test(entry.name) ? [full] : [];
    });
}

describe('目录放置规则', () => {
    it('重构过的目录不引用老目录的界面层', () => {
        const offenders = REFACTORED_DIRS.flatMap((dir) => listSourceFiles(path.join(SRC, dir)))
            .filter((file) => {
                const rel = path.relative(SRC, file).replace(/\\/g, '/');
                return !STEP0_MIGRATED.has(rel) && OLD_UI_IMPORT.test(fs.readFileSync(file, 'utf8'));
            })
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('toast 的 hook 住在 lib/，取色页从那里引入', () => {
        expect(fs.readFileSync(path.join(SRC, 'lib/toast/toast-context.tsx'), 'utf8')).toMatch(/export function useToast\(/);
        expect(fs.readFileSync(path.join(SRC, 'features/appearance/screens/ThemePickerScreen.tsx'), 'utf8')).toContain("from '@/lib/toast/toast-context'");
    });
});
