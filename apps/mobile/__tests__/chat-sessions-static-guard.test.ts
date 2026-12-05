/**
 * T-U0：目录迁移静态守卫（phase-mobile-move 系列 + 2026-11 目录倒置收口）。
 *
 * 历次迁移：对话页功能迁入 features/chat/、文件浏览器相关七文件暂放
 * features/files/、顶栏迁入 shell/navigation/、mobile-scope / useMobileScope /
 * useVfsBackNavigation 落位 lib/、三个 vfs IO service 三合一为
 * lib/repository/impl/vfs-io.repository.ts；mobile-03 Step 6 起十件套迁入 ui/
 * 与 lib/。2026-11 目录倒置后 features/ 整体退役，落位为
 * lib/{screens,components,hooks,service}/<功能>/、lib/{manager,repository}/、
 * ui/、shell/。
 * 守卫按读源码字符串匹配的手法（同 chat-tab-provider-static-guard.test.ts）：
 * 老位置文件必须不存在、全仓（src / __tests__ / e2e，含 jest.mock、require
 * 字符串与静态守卫里的源码路径）不得再出现旧路径；lib/ 各层按
 * screens → components → hooks → service → manager → repository 单向依赖
 * 逐层收口；ui/ 是纯组件层不依赖业务层。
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

/** 历次迁移腾出的老路径片段（相对 src，带边界防止命中新路径的子串）。 */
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
    // 新家含「hooks/」子串，token 带边界防误伤。
    'components/sheet/BottomSheetMenu',
    'components/sheet/DirectoryRuleSheet',
    'components/ui/ModalShell',
    'components/ui/PickerListModal',
    'components/ui/AppModal',
    'services/rn-file-io.repository',
    'services/document-io.repository',
    'services/app-toast',
    '@/hooks/useDismissOverlaysOnBlur',
    'src/hooks/useDismissOverlaysOnBlur',
    '@/hooks/useBatchSelection',
    'src/hooks/useBatchSelection',
    'lib/hooks/useVfsFileManager',
    // Step 6 迁移债补完：document-pick 三件套（选文件封装 + 两个 MIME 表）并入
    // lib/repository/impl 的 document-io，老 services 位置退役。
    'services/document-pick',
    'services/vfs-single-file-document-pick',
    'services/character-card-document-pick',
    // 2026-11 目录倒置（phase-mobile-invert）：features/ 整体退役，lib/ 各功能
    // 落位 <层>/<功能>/，toast 迁入 ui/toast。
    '@/features/',
    'src/features/',
    'lib/vfs-file-manager',
    'lib/app-images/',
    'components/chrome/ToastHost',
    'lib/io/',
    // mobile-refactor-settings-service §1：手机本地偏好并入 lib/repository，更新检查
    // 编排并入 lib/service/updates，storage 的 app-ui / update-prefs 与 update-check/ 退役。
    'services/update-check-flow',
    'storage/app-ui',
    'storage/update-prefs',
    '@/update-check/',
    'src/update-check/',
    // mobile-refactor-settings-service §2：各设置域并入 lib/service/<域>、MCP 切片进 runtime/ 后退役的老位置。
    'services/search-config.store',
    'services/agent-create',
    'services/agent-picker',
    'services/agent-display-label',
    'services/agent-yaml.service',
    'services/model-display-label',
    'services/yaml-shared',
    'services/yaml-document-pick',
    'services/mcp-oauth.service',
    'services/mcp-config.store',
    'services/cloud-sync-',
    'services/map-cloud-sync-sdk-error',
    'services/snapshot-file-hash',
    'services/db-backup.service',
    'services/db-maintenance.service',
    'services/db-maintenance-busy',
    'services/log-export',
    // vfs-unified-path-rework Step 15（phase-surface-mobile）：scope 维度整体退役。
    // 五域工厂调用面（runtime.sessionVfs(...) 等）、scope 枚举与 physicalVfs 拼接树
    // 不再存在，全库只有一棵单树服务（runtime.vfs()）。
    'scopeKind',
    'VfsScope',
    'PhysicalVfsService',
    'VfsServiceFactory',
    'runtime.sessionVfs(',
    'runtime.projectVfs(',
    'runtime.globalVfs(',
    'runtime.physicalVfs(',
    'runtime.globalMetaVfs',
    'runtime.projectMetaVfs',
    // general 哨兵合成行与删除选项 ruleScope 随同批退役（变更点 38/40）。
    'GENERAL_ROW',
    'ruleScope',
] as const;

/** 历次迁移后必须不存在的老位置。 */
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
    'src/services/rn-file-io.repository.ts',
    'src/services/document-io.repository.ts',
    'src/services/app-toast.ts',
    'src/hooks/useDismissOverlaysOnBlur.ts',
    'src/hooks/useBatchSelection.ts',
    'src/lib/hooks/useVfsFileManager.ts',
    // Step 6 迁移债补完：document-pick 三件套并入 document-io。
    'src/services/document-pick.ts',
    'src/services/vfs-single-file-document-pick.ts',
    'src/services/character-card-document-pick.ts',
    // 2026-11 目录倒置（phase-mobile-invert）：features/ 与 lib/ 老落位退役。
    'src/features',
    'src/lib/io',
    'src/lib/toast',
    'src/lib/vfs-file-manager',
    'src/lib/app-images',
    'src/lib/chat-link-nav.ts',
    'src/lib/hooks/use-batch-selection.ts',
    'src/lib/hooks/useVfsBackNavigation.ts',
    'src/lib/hooks/useMobileScope.ts',
    'src/lib/hooks/useDismissOverlaysOnBlur.ts',
    'src/components/chrome/ToastHost.tsx',
    'src/lib/repository/appearance-pref.repository.ts',
    'src/lib/repository/project.repository.ts',
    'src/lib/repository/session.repository.ts',
    'src/lib/repository/vfs-io.repository.ts',
    'src/lib/repository/vfs.repository.ts',
    // mobile-refactor-settings-service §1：并入 ui-pref 仓储与 updates 服务后退役的老位置。
    'src/services/update-check-flow.ts',
    'src/storage/app-ui-keys.ts',
    'src/storage/app-ui-prefs.ts',
    'src/storage/app-ui-pref-io.ts',
    'src/storage/update-prefs.ts',
    'src/storage/app-version-guard.ts',
    'src/update-check',
    // 收尾：agentActivity 与通知单例下沉到 lib/manager，不再住在 runtime/ 与旧 services/。
    'src/runtime/agent-activity.ts',
    'src/services/agent-finished-notification.ts',
    // mobile-refactor-settings-service §2：并入 lib/service/<域> 后退役的老位置。
    'src/services/search-config.store.ts',
    'src/services/agent-create.ts',
    'src/services/agent-picker.ts',
    'src/services/agent-display-label.ts',
    'src/services/agent-yaml.service.ts',
    'src/services/model-display-label.ts',
    'src/services/yaml-shared.ts',
    'src/services/yaml-document-pick.ts',
    'src/services/mcp-oauth.service.ts',
    'src/services/mcp-config.store.ts',
    'src/services/cloud-sync.service.ts',
    'src/services/cloud-sync-config.store.ts',
    'src/services/cloud-sync-progress-ui.ts',
    'src/services/cloud-sync-progress-log.ts',
    'src/services/map-cloud-sync-sdk-error.ts',
    'src/services/snapshot-file-hash.ts',
    'src/services/db-backup.service.ts',
    'src/services/db-maintenance.service.ts',
    'src/services/db-maintenance-busy.ts',
    'src/services/log-export.ts',
] as const;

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

/** 一条 import 语句是否纯类型导入（import type … / import {type A, type B} …）。 */
function isTypeOnlyImport(statement: string): boolean {
    if (/^\s*import\s+type\b/.test(statement)) return true;
    const braces = statement.match(/\{([^}]*)\}/);
    if (braces == null) return false;
    const specs = braces[1].split(',').map(spec => spec.trim()).filter(Boolean);
    return specs.length > 0 && specs.every(spec => /^type\s/.test(spec));
}

// 迁移债（清掉一项删一项）：ui/dialog/ModalShell.tsx 还引老 hooks/ 的键盘避让两条
// （useAndroidModalKeyboardAvoid / useAdaptiveKeyboardSheetStyle），搬走后从这里删掉。
const MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS = new Set(['ui/dialog/ModalShell.tsx']);
// 迁移债：useChatTabController 读组件层 ChatTabProvider 的 context，收口后从这里删掉。
const MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT = new Set(['src/lib/hooks/chat/useChatTabController.ts']);
/** import 语句里出现 repository/impl 的路径（别名与相对路径两种形态）。 */
const IMPL_IMPORT_PATH = /(?:@\/lib\/repository\/impl\/|(?:\.\.\/)+repository\/impl\/)/;

// 迁移债登记（清掉一处删一行）：db/、services/、webview-host/ 老目录直引
// repository/impl 的非 type import（文件 → 处数），详见 lib/repository/README.md「守卫」一节。
const MIGRATION_DEBT_OLD_DIR_IMPL: Record<string, number> = {
    'src/db/db-file-path.ts': 1,
    'src/services/log-sink.mobile.ts': 1,
    'src/webview-host/webview-asset-uri.ts': 1,
};

describe('T-U0: 目录迁移静态守卫', () => {
    it.each(GONE_PATHS)('%s 不存在', rel => {
        expect(existsSync(join(REPO_ROOT, rel))).toBe(false);
    });

    it('src/shell/navigation/ 只有 AppHeader.tsx、MainTabBar.tsx 与 header-config.ts', () => {
        expect(readdirSync(join(SRC, 'shell/navigation')).sort()).toEqual(['AppHeader.tsx', 'MainTabBar.tsx', 'header-config.ts']);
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
        expect(sources).toContain('src/lib/screens/chat/ChatTabScreen.tsx');
        expect(sources).toContain('src/lib/repository/impl/vfs.repository.ts');
        expect(sources).toContain('src/ui/vfs-file-manager/VfsFileManager.tsx');
        expect(sources).toContain('src/shell/navigation/AppHeader.tsx');
        expect(sources.some(p => p.startsWith('__tests__/'))).toBe(true);
    });
});

describe('T-U0: src/ui/ 纯组件层', () => {
    it("ui/ 下文件不 import navigation/、services/、shell/", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(?!shell\/providers\/ToastHost)(?:navigation|services|shell)\//.test(content) || /from '(\.\.\/)+(navigation|services|shell)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    // mobile-03 Step 6（phase-mobile-move）扩展：ui/ 是纯组件层，manager 与
    // repository 是业务装配，依赖方向 ui ← lib，不许反向（含类型导入）。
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

    // 2026-11 目录倒置收口：ui/ 不依赖业务六层的运行时值；纯类型导入豁免——
    // vfs 纯组件消费 hooks/service 的控制器与行类型是登记过的用法。
    it("ui/ 下文件不 import lib/ 业务层的运行时值（type-only 导入豁免）", () => {
        const BIZ_PATH = /(?:@\/|(?:\.\.\/)+)lib\/(?:screens|components|hooks|service|manager|repository)\//;
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const statements = readFileSync(full, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
            const hasValueImport = statements.some(stmt => BIZ_PATH.test(stmt) && !isTypeOnlyImport(stmt));
            if (hasValueImport) offenders.push(toRepoRel(full));
        }
        expect(offenders).toEqual([]);
    });

    // 老 hooks/（src/hooks/）是未迁移目录，ui/ 不许新增依赖。
    it('ui/ 下文件不 import 老 hooks/（迁移债见 MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS）', () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui'))) {
            const rel = toRepoRel(full).replace(/^src\//, '');
            if (MIGRATION_DEBT_UI_KEYBOARD_AVOID_HOOKS.has(rel)) continue;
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

describe('T-U0: ui/vfs-file-manager 纯组件层', () => {
    it("ui/vfs-file-manager/ 下文件不 import shell/、navigation/、runtime/、services/、useRuntime", () => {
        const offenders: string[] = [];
        for (const full of collectFiles(join(SRC, 'ui/vfs-file-manager'))) {
            const content = readFileSync(full, 'utf8');
            if (/@\/(?!shell\/providers\/ToastHost)(?:shell|navigation|runtime)\//.test(content) || /@\/services\//.test(content) || /useRuntime/.test(content) || /from '(\.\.\/)+(shell|navigation|runtime|services)\//.test(content)) {
                offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });
});

// T-U1（2026-11 目录倒置）：lib/ 层方向只有一条——screens → components →
// hooks → service → manager → repository → core，逐层只准向下引用；
// lib/screens 是组合顶，不被 lib 其它层引用。反向 import 即断。
describe('T-U1: lib/ 层方向守卫（screens→components→hooks→service→manager→repository）', () => {
    /** 匹配「import … from <layer>」的别名与相对路径两种形式。 */
    function importing(layer: string): RegExp {
        return new RegExp(`from\\s+['"](?:@/lib/${layer}/|(?:\\.\\./)+${layer}/)`);
    }

    function layerOffenders(layerDirs: readonly string[], forbidden: RegExp): string[] {
        const offenders: string[] = [];
        for (const dir of layerDirs) {
            for (const full of collectFiles(join(SRC, 'lib', dir))) {
                if (forbidden.test(readFileSync(full, 'utf8'))) offenders.push(toRepoRel(full));
            }
        }
        return offenders;
    }

    it('lib/screens 不被 lib 其它层引用', () => {
        expect(layerOffenders(['components', 'hooks', 'service', 'manager', 'repository'], importing('screens'))).toEqual([]);
    });

    it('lib/components 不 import lib/screens', () => {
        expect(layerOffenders(['components'], importing('screens'))).toEqual([]);
    });

    // T-U2：仓储分 port / impl。port 只有类型（零运行时导出、零值 import）；manager 对 impl
    // 只许 import type（依赖声明落在 port 上）。无状态函数包（VfsRepository）直接引值是迁移债。
    it('lib/repository/port 只有类型导出，且不产生任何值 import', () => {
        for (const full of collectFiles(join(SRC, 'lib/repository/port'))) {
            const content = readFileSync(full, 'utf8');
            expect(content).not.toMatch(/export\s+(?:const|let|function|class|enum|async)\b/);
            expect(content).not.toMatch(/^import\s+(?!type\b)/m);
        }
    });

    // 使用仓储只经两处：RepositoryFactory（repository-factory.ts）与运行时注册表 Repositories（repositories.ts）。
    // lib 的其它层与 shell 对 impl 只许 import type（依赖声明落在 port 上）。
    it('lib 各层与 shell 不直接 import lib/repository/impl（仓储只经 RepositoryFactory / Repositories 取）', () => {
        // 抽 import 语句再判 type-only：多行 import 与相对路径形式（../../repository/impl/）同样不漏。
        const offenders: string[] = [];
        for (const dir of ['screens', 'components', 'hooks', 'service', 'manager', 'shell']) {
            const base = dir === 'shell' ? join(SRC, 'shell') : join(SRC, 'lib', dir);
            for (const full of collectFiles(base)) {
                const statements = readFileSync(full, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
                if (statements.some(stmt => IMPL_IMPORT_PATH.test(stmt) && !isTypeOnlyImport(stmt))) offenders.push(toRepoRel(full));
            }
        }
        expect(offenders).toEqual([]);
    });

    it('lib/hooks 不 import lib/screens、lib/components（迁移债见 MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT）', () => {
        expect(layerOffenders(['hooks'], importing('(?:screens|components)')).filter((file) => !MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT.has(file))).toEqual([]);
    });

    it('lib/service 不 import screens、components、hooks 三层', () => {
        expect(layerOffenders(['service'], importing('(?:screens|components|hooks)'))).toEqual([]);
    });

    it('lib/manager 不 import screens、components、hooks、service 四层', () => {
        expect(layerOffenders(['manager'], importing('(?:screens|components|hooks|service)'))).toEqual([]);
    });

    it('lib/repository 不 import screens、components、hooks、service、manager 五层', () => {
        expect(layerOffenders(['repository'], importing('(?:screens|components|hooks|service|manager)'))).toEqual([]);
    });

    // 守卫有牙：扫描范围必须真的盖住 lib/ 全部六层，目录再倒置也不会静默缩水。
    it('守卫有牙（扫描范围覆盖 lib/ 六层）', () => {
        for (const dir of ['screens', 'components', 'hooks', 'service', 'manager', 'repository']) {
            expect(collectFiles(join(SRC, 'lib', dir)).map(toRepoRel).length).toBeGreaterThan(0);
        }
    });
});

// T-U2 收尾（老目录侧）：db/、services/、webview-host/ 还有直引 repository/impl 的
// 迁移债（详见 lib/repository/README.md「守卫」一节），随各自功能重构清掉；
// 实际违规集合必须与登记完全相等——老目录多出直引、或清掉一处没同步删登记，都红。
describe('T-U2: 老目录直引 repository/impl 的迁移债登记', () => {
    it('db/ services/ webview-host/ 对 impl 的非 type import 与 MIGRATION_DEBT_OLD_DIR_IMPL 完全相等', () => {
        const actual: Record<string, number> = {};
        for (const dir of ['db', 'services', 'webview-host']) {
            for (const full of collectFiles(join(SRC, dir))) {
                const statements = readFileSync(full, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
                const hits = statements.filter(stmt => IMPL_IMPORT_PATH.test(stmt) && !isTypeOnlyImport(stmt)).length;
                if (hits > 0) actual[toRepoRel(full)] = hits;
            }
        }
        expect(actual).toEqual(MIGRATION_DEBT_OLD_DIR_IMPL);
    });
});

// mobile-refactor-settings-service §3.2：设置页只经服务注册表 `Services.get().<域>` 出去，
// 不直接碰 runtime，也不 import 老 hooks/useRuntime 与旧服务目录；允许的例外为零。
describe('设置页不直接碰 runtime / 旧服务目录', () => {
    const SETTINGS_SOURCES = [
        'screens/tabs/ProfileTabScreen.tsx',
        'screens/stack/AboutScreen.tsx', 'screens/stack/AgentsSettingsScreen.tsx', 'screens/stack/ChatConfigScreen.tsx',
        'screens/stack/CloudSyncConfigScreen.tsx', 'screens/stack/CloudSyncProgressScreen.tsx', 'screens/stack/CloudSyncStorageScreen.tsx',
        'screens/stack/McpServerDetailScreen.tsx', 'screens/stack/McpServersScreen.tsx', 'screens/stack/ModelSamplingScreen.tsx',
        'screens/stack/ProviderCreateScreen.tsx', 'screens/stack/ProviderDetailScreen.tsx', 'screens/stack/ProvidersScreen.tsx',
        'screens/stack/ProviderFetchModelsScreen.tsx',
        'screens/stack/SearchEngineDetailScreen.tsx', 'screens/stack/SearchEnginesScreen.tsx', 'screens/stack/SkillDetailScreen.tsx',
        'screens/stack/SkillPanelScreen.tsx', 'screens/stack/SkillsSettingsScreen.tsx', 'screens/stack/SmartSortRuleEditorScreen.tsx',
        'screens/stack/SmartSortRulesScreen.tsx', 'screens/stack/StorageConfigScreen.tsx', 'screens/stack/TokenUsageStatsScreen.tsx',
        'components/agent/AgentEditorForm.tsx', 'components/agent/AgentList.tsx',
        'components/agent/AgentPickerModal.tsx', 'components/provider/ModelPickerModal.tsx',
        'components/sheet/MetricDetailSheet.tsx', 'components/skills/NewSkillModal.tsx', 'components/skills/SkillInfoEditModal.tsx',
        'components/skills/SkillPicker.tsx',
    ];
    // 注册表在 lib/service 与装配处（runtime/）之外的全部消费方：新增消费方而没登记进清单时，下面的反向断言会红。
    const REGISTRY_CONSUMERS = ['hooks/useAutoUpdateCheck.ts', 'shell/providers/ThemeProvider.tsx', 'lib/components/provider/KeyValueListScreen.tsx', ...SETTINGS_SOURCES];
    // 成员访问 `runtime.x` / 可选链 `runtime?.x`、整对象解构 `const {a} = runtime`、改名 `const r = runtime;`、直接 import useRuntime 都算碰 runtime；
    // 前面不是点号或标识符字符才算 runtime 对象：core 的 AgentDefinition.runtime 字段（`def.runtime?.x`）不误伤。
    const RUNTIME_TOKEN = /(?<![.\w])runtime\??\.|\}\s*=\s*runtime\s*[,;)\n]|=\s*runtime\s*;|\buseRuntime\b/;
    const OLD_SOURCE_IMPORT = /from\s+['"](?:@\/|\.\.\/)+(?:hooks\/useRuntime|services\/|storage\/|update-check\/)/;
    // 注册表之外的类型入口只有 service-set.port：页面 / 组件不直接引单域服务文件（常量走服务成员，类型走 port）。
    // files / chat / projects 是聊天树的老式服务（依赖当首参、未进注册表），随聊天页重构收口，这里先不拦。
    const PORT_CONSUMERS = [...REGISTRY_CONSUMERS, 'components/update/UpdateCheckResultModal.tsx'];
    const DOMAIN_SERVICE_IMPORT = /from\s+['"]@\/lib\/service\/(?!(?:services|service-set\.port|files\/|chat\/|projects\/))/;

    it('注册表的消费方全部在守卫清单内', () => {
        const consumers = collectFiles(SRC)
            .filter(full => !/^src\/(lib\/service|runtime)\//.test(toRepoRel(full)))
            .filter(full => /Services\.get\(/.test(readFileSync(full, 'utf8')))
            .map(full => toRepoRel(full).replace(/^src\//, ''))
            .sort();
        expect(consumers).toEqual([...REGISTRY_CONSUMERS].sort());
    });

    it.each(SETTINGS_SOURCES)('%s 存在', rel => {
        expect(existsSync(join(SRC, rel))).toBe(true);
    });

    it.each(REGISTRY_CONSUMERS)('%s 不出现 runtime. 成员访问', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(RUNTIME_TOKEN);
    });

    it.each(REGISTRY_CONSUMERS)('%s 不 import useRuntime / 旧服务目录', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(OLD_SOURCE_IMPORT);
    });

    it.each(PORT_CONSUMERS)('%s 不直接 import 单域服务文件', rel => {
        expect(readFileSync(join(SRC, rel), 'utf8')).not.toMatch(DOMAIN_SERVICE_IMPORT);
    });
});
