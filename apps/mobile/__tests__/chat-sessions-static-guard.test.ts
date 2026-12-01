/**
 * T-U0：Step 0（phase-mobile-move）目录迁移静态守卫。
 *
 * 对话页功能迁入 features/chat/、文件浏览器相关七文件暂放 features/files/、
 * 顶栏迁入 shell/navigation/、mobile-scope / useMobileScope / useVfsBackNavigation
 * 落位 lib/、三个 vfs IO service 三合一为 lib/repository/vfs-io.repository.ts。
 * 守卫按读源码字符串匹配的手法（同 chat-tab-provider-static-guard.test.ts）：
 * 老位置文件必须不存在、全仓（src / __tests__ / e2e，含 jest.mock、require
 * 字符串与静态守卫里的源码路径）不得再出现旧路径；Step 0 之后在
 * features/chat、features/files 下新建的文件不得 import src/components/ 界面层
 * （Step 0 原样迁入的文件有白名单豁免，属过渡债务）；功能之间只准经
 * `@/features/<name>/service/…` 互相引用，且 features/ 下不开 index.ts。
 */
import {existsSync, readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const REPO_ROOT = join(__dirname, '..');
const SRC = join(REPO_ROOT, 'src');
const SCAN_DIRS = ['src', '__tests__', 'e2e'];
const SCAN_SKIP = new Set(['node_modules', 'webview-dist', 'android', 'ios', 'build', '.gradle']);
/** 守卫自身的 token 表与注释里含老路径字面量，扫描时排除自己。 */
const SELF_PATH = '__tests__/chat-sessions-static-guard.test.ts';

/** Step 0 迁走的旧路径片段（相对 src，带边界防止命中新路径的子串）。 */
const DEAD_PATH_TOKENS = [
    'screens/tabs/chat-tab/',
    'screens/tabs/ChatTabScreen',
    'features/projects/components/',
    'features/projects/hooks/',
    'components/vfs/VfsFileManager',
    'components/vfs/vfs-row-mapper',
    'components/vfs/vfs-direct-children-order',
    'components/vfs/vfs-move-path',
    'components/vfs/vfs-file-manager/',
    '@/hooks/useVfsBackNavigation',
    'src/hooks/useVfsBackNavigation',
    '@/hooks/useMobileScope',
    'src/hooks/useMobileScope',
    'chat-tab/chat-link-nav',
    'components/chrome/AppHeader',
    '@/navigation/header-config',
    'src/navigation/header-config',
    'runtime/mobile-scope',
    'services/vfs-zip.service',
    'services/vfs-single-file.service',
    'services/vfs-character-card.service',
    // Step 13（phase-mobile-file-browser）：features/files 暂放位与老 service 全部退役。
    'features/files/VfsFileManager',
    'features/files/vfs-row-mapper',
    'features/files/vfs-direct-children-order',
    'features/files/vfs-move-path',
    'features/files/vfs-file-manager/',
    'services/vfs-operations.service',
    'services/workplace-operations.service',
    'services/user-vfs-turn-execute.service',
    'services/workplace-rule-delta-draft.service',
    // mobile-03 Step 6（phase-mobile-move）：迁入 ui/ 与 lib/ 的组件、IO 编排层、
    // 控制器 hook 的老位置退役。useDismissOverlaysOnBlur / useBatchSelection 的
    // 新家在 lib/hooks/ 下、含「hooks/」子串，token 带边界防误伤。
    'components/sheet/BottomSheetMenu',
    'components/sheet/DirectoryRuleSheet',
    'components/ui/ModalShell',
    'components/ui/PickerListModal',
    'components/ui/AppModal',
    'services/rn-file-io',
    'services/document-io',
    'services/app-toast',
    '@/hooks/useDismissOverlaysOnBlur',
    'src/hooks/useDismissOverlaysOnBlur',
    '@/hooks/useBatchSelection',
    'src/hooks/useBatchSelection',
    'lib/hooks/useVfsFileManager',
    // Step 6 迁移债补完：document-pick 三件套（选文件封装 + 两个 MIME 表）并入
    // lib/io/document-io.ts，老 services 位置退役。
    'services/document-pick',
    'services/vfs-single-file-document-pick',
    'services/character-card-document-pick',
] as const;

/** Step 0 后必须不存在的老位置。 */
const GONE_PATHS = [
    'src/screens/tabs/ChatTabScreen.tsx',
    'src/screens/tabs/chat-tab',
    'src/components/chrome/AppHeader.tsx',
    'src/navigation/header-config.ts',
    // Step 13：文件浏览器 7 个老 service（前四个本步删除，后三个 Step 0 已三合一）
    // 与并入 dir-rule-form 的 fill-policy-mobile 一并退役。
    'src/services/vfs-operations.service.ts',
    'src/services/workplace-operations.service.ts',
    'src/services/user-vfs-turn-execute.service.ts',
    'src/services/workplace-rule-delta-draft.service.ts',
    'src/services/vfs-zip.service.ts',
    'src/services/vfs-single-file.service.ts',
    'src/services/vfs-character-card.service.ts',
    'src/services/fill-policy-mobile.ts',
    // mobile-03 Step 6（phase-mobile-move）：迁入 ui/、lib/ 的十件套老位置。
    'src/components/sheet/BottomSheetMenu.tsx',
    'src/components/sheet/DirectoryRuleSheet.tsx',
    'src/components/ui/ModalShell.tsx',
    'src/components/ui/PickerListModal.tsx',
    'src/components/ui/AppModal.tsx',
    'src/services/rn-file-io.ts',
    'src/services/document-io.ts',
    'src/services/app-toast.ts',
    'src/hooks/useDismissOverlaysOnBlur.ts',
    'src/hooks/useBatchSelection.ts',
    'src/lib/hooks/useVfsFileManager.ts',
    // Step 6 迁移债补完：document-pick 三件套并入 lib/io/document-io.ts。
    'src/services/document-pick.ts',
    'src/services/vfs-single-file-document-pick.ts',
    'src/services/character-card-document-pick.ts',
] as const;

/** Step 0 原样迁入的文件（相对 features/），豁免「不 import src/components/ 界面层」约束。 */
const STEP0_MIGRATED = new Set([
    'chat/screens/ChatTabScreen.tsx',
    'chat/components/ChatConversationPanel.tsx',
    'chat/components/ChatTabNavigationProvider.tsx',
    'chat/components/ChatTabProvider.tsx',
    'chat/components/ProjectDrawer.tsx',
    'chat/components/ProjectRow.tsx',
    'chat/components/ProjectRowMenu.tsx',
    'chat/components/ProjectIcon.tsx',
    'chat/hooks/useChatTabController.ts',
    'chat/hooks/useChatTabMessageActions.ts',
    'chat/hooks/useChatTabMessages.ts',
    'chat/hooks/useChatTabScope.ts',
    'chat/hooks/useChatTabScrollCache.ts',
    'chat/hooks/use-project-drawer.ts',
]);

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SCAN_SKIP.has(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) {
            collectFiles(full, acc);
        } else if (/\.(ts|tsx)$/.test(name)) {
            acc.push(full);
        }
    }
    return acc;
}

/** 绝对路径 → 相对仓库根的 POSIX 路径（win32 下 relative 产出反斜杠）。 */
function toRepoRel(full: string): string {
    return relative(REPO_ROOT, full).split('\\').join('/');
}

/** 源码文件路径集合（相对仓库根，POSIX 分隔符）。 */
function repoSources(): string[] {
    return SCAN_DIRS.flatMap(dir => collectFiles(join(REPO_ROOT, dir))).map(toRepoRel);
}

describe('T-U0: Step 0 目录迁移静态守卫', () => {
    it.each(GONE_PATHS)('%s 不存在', rel => {
        expect(existsSync(join(REPO_ROOT, rel))).toBe(false);
    });

    it('src/shell/navigation/ 只有 AppHeader.tsx 与 header-config.ts', () => {
        expect(readdirSync(join(SRC, 'shell/navigation')).sort()).toEqual(['AppHeader.tsx', 'header-config.ts']);
    });

    it('全仓 import / mock / 源码路径字符串不含旧路径', () => {
        const offenders: string[] = [];
        for (const rel of repoSources()) {
            if (rel === SELF_PATH) continue;
            const content = readFileSync(join(REPO_ROOT, rel), 'utf8');
            for (const token of DEAD_PATH_TOKENS) {
                if (content.includes(token)) {
                    offenders.push(`${rel} :: ${token}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（扫描范围覆盖了迁移文件）', () => {
        const sources = repoSources();
        expect(sources).toContain('src/features/chat/screens/ChatTabScreen.tsx');
        expect(sources).toContain('src/lib/repository/vfs.repository.ts');
        expect(sources).toContain('src/ui/vfs-file-manager/VfsFileManager.tsx');
        expect(sources).toContain('src/shell/navigation/AppHeader.tsx');
        expect(sources.some(p => p.startsWith('__tests__/'))).toBe(true);
    });
});

describe('T-U0: src/ui/ 纯组件层禁引业务层', () => {
    it("ui/ 下文件不 import features/、navigation/、services/、shell/", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(features|navigation|services|shell)\//.test(content) || /from '(\.\.\/)+(features|navigation|services|shell)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // mobile-03 Step 6（phase-mobile-move）扩展：ui/ 是纯组件层，manager 与
    // repository 是业务装配，依赖方向 ui ← lib，不许反向。
    it("ui/ 下文件不 import lib/manager、lib/repository", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/lib\/(manager|repository)\//.test(content) || /from '(\.\.\/)+lib\/(manager|repository)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // 老 hooks/（src/hooks/）是未迁移目录，ui/ 不许新增依赖；ModalShell 的
    // 键盘避让两条（useAndroidModalKeyboardAvoid / useAdaptiveKeyboardSheetStyle）
    // 是登记过的过渡债务（mobile-03 spec Step 6），搬走后从豁免里删掉。
    it("ui/ 下文件不 import 老 hooks/（ModalShell 键盘避让豁免除外）", () => {
        const EXEMPT = new Set(['ui/dialog/ModalShell.tsx']);
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const rel = toRepoRel(full).replace(/^src\//, '');
            if (EXEMPT.has(rel)) continue;
            const content = readFileSync(full, 'utf8');
            if (/@\/hooks\//.test(content) || /from '(\.\.\/)+hooks\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // mobile-03 Step 9（phase-mobile-card）：ui/ 的主题取用统一走 @/ui/theme/ThemeContext，
    // 老 theme/（src/theme/）是未迁移目录，ui/ 不许再引（Step 9 起生效）。
    it("ui/ 下文件不 import 老 theme/", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/theme\//.test(content) || /from '(\.\.\/)+theme\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });
});

describe('T-U0 Step 13: ui/vfs-file-manager 纯组件层', () => {
    it("ui/vfs-file-manager/ 下文件不 import services/、features/、shell/、navigation/、runtime/、useRuntime", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui/vfs-file-manager'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(features|shell|navigation|runtime)\//.test(content) || /@\/services\//.test(content) || /useRuntime/.test(content) || /from '(\.\.\/)+(features|shell|navigation|runtime|services)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    it('useVfsBackNavigation 与 features/chat 不再 import features/files/ 内部文件', () => {
        const offenders: string[] = [];
        const files = [join(SRC, 'lib/hooks/useVfsBackNavigation.ts'), ...collectFiles(join(SRC, 'features/chat'))];
        for (const full of files) {
            const content = readFileSync(full, 'utf8');
            if (content.includes('features/files/') && !content.includes('features/files/service/')) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });
});

describe('T-U0: features/ 新增文件不引 src/components/ 界面层', () => {
    it('features/chat、features/files 下非 Step 0 迁入的文件不 import components/', () => {
        const offenders: string[] = [];
        for (const dir of ['chat', 'files']) {
            for (const full of collectFiles(join(SRC, 'features', dir))) {
                const rel = toRepoRel(full).replace(/^src\/features\//, '');
                if (STEP0_MIGRATED.has(rel)) continue;
                const content = readFileSync(full, 'utf8');
                if (content.includes('@/components/') || /from '(\.\.\/)+components\//.test(content)) {
                    offenders.push(rel);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});

// T-M1（mobile-03 Step 6）：lib/ 是基础设施层，依赖方向只有
// screens/hooks → service → lib，lib/ 反向引 features/ 即断。
describe('T-M1: lib/ 基础设施层禁引功能层', () => {
    it('lib/ 下文件不 import features/', () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'lib'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/features\//.test(content) || /from '(\.\.\/)+features\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // 守卫有牙：lib/ 里一旦出现 @/features/ 引用（含注释字符串）就点名。
    it('守卫有牙（扫描范围覆盖 lib/）', () => {
        const scanned = collectFiles(join(SRC, 'lib')).map(toRepoRel);
        expect(scanned.length).toBeGreaterThan(0);
        expect(scanned.some(p => p.startsWith('src/lib/io/'))).toBe(true);
        expect(scanned.some(p => p.startsWith('src/lib/vfs-file-manager/'))).toBe(true);
    });
});

describe('T-U0: features/ 无 index.ts 且功能之间只经 service 引用', () => {
    it('src/features/ 下没有 index.ts', () => {
        const indexFiles = collectFiles(join(SRC, 'features')).filter(p => /(^|[\\/])index\.tsx?$/.test(p));
        expect(indexFiles).toEqual([]);
    });

    it('跨功能 import 只指向 @/features/<name>/service/', () => {
        const offenders: string[] = [];
        const crossRef = /@\/features\/([a-z0-9-]+)\/([a-z0-9-/.]+)/g;
        for (const full of collectFiles(join(SRC, 'features'))) {
            const normalized = full.split('\\').join('/');
            const ownFeature = normalized.slice(normalized.indexOf('/features/') + '/features/'.length).split('/')[0];
            const content = readFileSync(full, 'utf8');
            for (const [, target, rest] of content.matchAll(crossRef)) {
                if (target === ownFeature) continue;
                if (!rest.startsWith('service/')) {
                    offenders.push(`${normalized} -> @/features/${target}/${rest}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });
});
