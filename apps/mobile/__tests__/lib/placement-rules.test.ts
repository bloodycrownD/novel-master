/**
 * 放置规则（2026-11 目录倒置后建立，2026-12 二次归位修订）。
 *
 * 依赖方向只有一条：shell → screens → components → hooks → service → manager →
 * repository → core；screens 与 components 现住 src 顶层，hooks 及以下留 lib/；
 * logic 是组件旁纯函数层，被 components / hooks / manager 引用，自己不碰界面与
 * 服务层；lib/utils 是手机侧平台工具层（mobile-boundary 片6 新建：让出事件
 * 循环、导航回调槽、开发期耗时打点、内嵌网页资源地址），不引
 * service/manager/repository；ui/ 是纯组件层。lib/ 从此是纯逻辑区：不允许出现 .tsx，也不允许
 * import React / react-native 的运行时值（hooks 层除外——它是 React 层本身；
 * 平台 API 的存量引用见下方 ALLOWED_RN_API_FILES，只减不增）。本文件守 lib/ 对
 * 界面层的边界 + toast 落位（ui/ 对业务层的边界由
 * chat-sessions-static-guard.test.ts 的 ui/ 纯组件层守卫承担）。
 * 读源文件扫 import 说明文，新增违规文件会直接点名。
 */
import fs from 'fs';
import path from 'path';
import {describe, expect, it} from '@jest/globals';

const SRC = path.resolve(__dirname, '../../src');
// 界面层引用：新家（@/components、@/screens）与相对路径上跳形态；
// 相对路径只认连退两级以上：lib/manager/ 下退两级才出 lib，退一级是 lib 自己
// 的相邻层（层方向合法，不算界面层耦合）。
const UI_IMPORT = /from\s+['"](?:@\/(?:components|screens)\/|(?:\.\.\/){2,}(?:components|screens)\/)/;
// shell/ 的老目录正则还含 navigation/、theme/：两个老目录已退役（context 与主题
// 入口各归 components/context、components/app、ui/theme），正则保留防复辟；
// components/、screens/ 已于二次归位成为合法新家，从禁区名单移除。
const SHELL_OLD_UI_IMPORT = /from\s+['"](?:@\/(?:navigation|theme)\/|(?:\.\.\/){2,}(?:navigation|theme)\/)/;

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

// 迁移债（已清账，2026-12 components 收口随桥类型下沉删除）：logic 层对界面桥接
// 类型的 type 引用（message-blocks / chat-conversation-update-plan / snapshot-chunk-
// bounds / transcript-labels / transcript-stream-projection 类型引 ChatTranscriptBridge；
// send-button 类型引 ChatConversationBridge）——桥文件搬进 lib/service|hooks 后
// type 引用全部合规，登记随之退役。
// 迁移债（清掉一项删一项）：hooks 层读组件层 context / 组件层 hook 的既有跨层引用
// （清单与 chat-sessions-static-guard 的 MIGRATION_DEBT_HOOKS_COMPONENT_CONTEXT 同源，
// 二次归位把 HeaderContext / ChatTabNavContext 搬进 components/context 后，
// useVfsBackNavigation 对 HeaderContext 的引用也加入登记）；service 层对组件层
// 桥类型的 type 引用（session-stream-webview-adapter）同批登记。
// （useChatTabScope / useChatTabScrollCache / useVfsFileManager 三条债已随 2026-12
// components 收口清掉：prompt-turn-callback、ChatTranscriptBridge 都搬进了 lib/；
// useRuntime「读 novel-master-context」一条已随 mobile-boundary 片1 收尾退役——
// hook 文件删除，从这里删行。）
const MIGRATION_DEBT_HOOKS_UI = new Set<string>([
    'lib/hooks/chat/useChatTabController.ts',
    'lib/hooks/common/useMobileScope.ts',
    'lib/hooks/updates/useAutoUpdateCheck.ts',
    'lib/hooks/vfs/useVfsBackNavigation.ts',
    'lib/logic/chat/session-stream-webview-adapter.ts',
]);

/**
 * lib/ 零 React 守卫的存量豁免（只减不增）：文件 → 引用的 react-native 平台 API。
 * 这些是 AppState / Platform / Linking 这类平台能力调用，不是界面组件；新文件
 * 不许再添（守卫只放行清单内的文件）。清掉一处删一行。
 */
const ALLOWED_RN_API_FILES: Record<string, readonly string[]> = {
    'lib/utils/webview-asset-uri.ts': ['Platform'],
    'lib/utils/mobile-sksp.ts': ['Platform'],
    'lib/utils/setup-llm-fetch.ts': ['NativeModules'],
    'lib/manager/agent-finished-notification.manager.ts': ['AppState', 'Platform'],
    'lib/infra/db/connection.ts': ['AppState'],
    'lib/service/chat/impl/session-stream-unit-manager.service.ts': ['AppState'],
    'lib/service/mcp/impl/mcp.service.ts': ['Linking'],
    'lib/service/storage/impl/db-backup.service.ts': ['Platform'],
};

describe('目录放置规则', () => {
    it('lib/ 任何层不引用界面层 components/、screens/（跨层 context / hook 的登记债见 MIGRATION_DEBT_HOOKS_UI；对桥类型的 type 引用债已随桥下沉清账）', () => {
        const offenders = listSourceFiles(path.join(SRC, 'lib'))
            .filter((file) => UI_IMPORT.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'))
            .filter((file) => !MIGRATION_DEBT_HOOKS_UI.has(file));
        expect(offenders).toEqual([]);
    });

    it('shell/ 不引用已退役的 navigation/、theme/（纯类型导入豁免）', () => {
        const offenders = listSourceFiles(path.join(SRC, 'shell'))
            .filter((file) => {
                const statements = fs.readFileSync(file, 'utf8').match(/import\b[^'";]*from\s*['"][^'"]+['"]/g) ?? [];
                return statements.some((stmt) => SHELL_OLD_UI_IMPORT.test(stmt) && !isTypeOnlyImport(stmt));
            })
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('toast 的 hook 住在 ui/toast，取色屏从那里引入', () => {
        expect(fs.readFileSync(path.join(SRC, 'ui/toast/toast-context.tsx'), 'utf8')).toMatch(/export function useToast\(/);
        expect(fs.readFileSync(path.join(SRC, 'screens/appearance/ThemePickerScreen.tsx'), 'utf8')).toContain("from '@/ui/toast/toast-context'");
    });
});

// 2026-12 二次归位：lib/ 是纯逻辑区——零 .tsx、零 React / react-native 运行时值。
// hooks 层是 React 层本身，整层豁免 react/react-native 检查；其余各层只放行
// ALLOWED_RN_API_FILES 里登记过的平台 API 存量。
describe('lib/ 纯逻辑区：零 tsx、零 React 运行时值', () => {
    const LIB = path.join(SRC, 'lib');
    const REACT_IMPORT = /from\s+['"]react['"]/;
    const RN_IMPORT = /from\s+['"]react-native['"]/;

    it('守卫有牙：logic 与 hooks 都扫得到文件，豁免文件真的含 react-native 引用', () => {
        expect(listSourceFiles(path.join(LIB, 'logic')).length).toBeGreaterThan(0);
        expect(listSourceFiles(path.join(LIB, 'hooks')).length).toBeGreaterThan(0);
        for (const rel of Object.keys(ALLOWED_RN_API_FILES)) {
            expect(RN_IMPORT.test(fs.readFileSync(path.join(SRC, rel), 'utf8'))).toBe(true);
        }
    });

    it('lib/ 下不允许出现 .tsx 文件（界面组件住 components/、screens/、ui/、shell/）', () => {
        const offenders = listSourceFiles(LIB).filter((file) => file.endsWith('.tsx')).map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('lib/（hooks 除外）不 import react', () => {
        const offenders = listSourceFiles(LIB)
            .filter((file) => !path.relative(LIB, file).split(path.sep).includes('hooks'))
            .filter((file) => REACT_IMPORT.test(fs.readFileSync(file, 'utf8')))
            .map((file) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('lib/（hooks 除外）不 import react-native 运行时值（平台 API 存量见 ALLOWED_RN_API_FILES，只减不增）', () => {
        const offenders = listSourceFiles(LIB)
            .filter((file) => !path.relative(LIB, file).split(path.sep).includes('hooks'))
            .map((file) => ({file, content: fs.readFileSync(file, 'utf8')}))
            .filter(({file, content}) => {
                const rel = path.relative(SRC, file).replace(/\\/g, '/');
                // 豁免名单内的文件放行（名单里的登记是否仍被真实引用由「守卫有牙」负责）。
                if (ALLOWED_RN_API_FILES[rel] != null) return false;
                return RN_IMPORT.test(content);
            })
            .map(({file}) => path.relative(SRC, file).replace(/\\/g, '/'));
        expect(offenders).toEqual([]);
    });

    it('豁免登记不悬空：ALLOWED_RN_API_FILES 里的文件必须真实存在', () => {
        for (const rel of Object.keys(ALLOWED_RN_API_FILES)) {
            expect(fs.existsSync(path.join(SRC, rel))).toBe(true);
        }
    });
});
