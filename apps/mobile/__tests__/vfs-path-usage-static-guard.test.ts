/**
 * VFS 路径使用静态守卫（vfs-path-interface spec §5.5）。
 *
 * 统一路径重构后，文件在库里住绝对路径（`/projects/<项目编号>/workplace/…`），
 * 「编号 ↔ 路径」的唯一来源是核心层 `VfsRoots`（`@novel-master/core/vfs`）。
 * 前端**可以**看到与回传绝对路径，但**不许**自己对绝对路径做拼接、截取、换算，
 * 也不许按内部目录约定自拼根路径——根按业务编号向核心层要。
 *
 * 本守卫按读源码字符串匹配（同 chat-sessions-static-guard.test.ts 的手法）拦
 * 「自拼根路径」的三类写法：
 * 1. 模板字符串按编号拼根（`/projects/${…}` 等）——改调 `VfsRoots.projectWorkplace`
 *    / `sessionWorkplace` / `skillRoot`，或 `runtime.workplace.forProject` / `forSession`；
 * 2. 带引号的根字面量——同上（布尔前缀判定用的前缀也必须来自 `VfsRoots` 等
 *    合法来源，不许为比较临时拼一条路径）；
 * 3. 正则字面量反推（从路径反解项目 / 会话编号）——改调
 *    `VfsRoots.sessionContextOfPath` / `projectIdOfPath`。
 *
 * 守卫管不到的（spec §5.5）：`slice` / `split` / `startsWith` / `lastIndexOf` /
 * `replace` 这类截取、换算无法用片段表可靠识别，靠 §8.3 清单验收与代码评审把关。
 *
 * 扫描范围：`apps/mobile/src`（收 `.ts` 与 `.tsx`）。测试目录不扫——写字面量
 * 绝对路径是测试夹具的合法用法。
 */

import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
const SRC = join(MOBILE_ROOT, 'src');
const SCAN_SKIP = new Set(['node_modules', 'webview-dist', 'android', 'ios', 'build', '.gradle']);
/** 守卫自身的 token 表与注释里含禁用片段字面量，扫描时排除自己。 */
const SELF_PATH = '__tests__/vfs-path-usage-static-guard.test.ts';

/**
 * 豁免表（清掉一处删一行；spec §5.5：清单全部清零后为空，新增站点必须先改代码，
 * 登记豁免需要 spec 级理由）。键 = 相对 `apps/mobile` 的 POSIX 源码路径，值 = 理由。
 */
const EXEMPT: Record<string, string> = {};

/** 一条禁用写法：名字（报错可读）+ 判定函数。 */
const FORBIDDEN_PATTERNS: readonly {label: string; test: (content: string) => boolean}[] = [
    // 模板字符串按编号自拼根路径。
    {label: '模板 `/projects/${…}`', test: c => c.includes('/projects/${')},
    {label: '模板 `/sessions/${…}`', test: c => c.includes('/sessions/${')},
    {label: '模板 `/meta/skills/${…}`', test: c => c.includes('/meta/skills/${')},
    // 带引号的根字面量（单双引号都拦：RN 源码两种引号并存）。
    {label: `字面量 '"/projects/"'`, test: c => /['"]\/projects\/['"]/.test(c)},
    {label: `字面量 '"/sessions/"'`, test: c => /['"]\/sessions\/['"]/.test(c)},
    {label: `字面量 '"/workplace"'`, test: c => /['"]\/workplace['"]/.test(c)},
    {label: `字面量 '"/meta/skills"'`, test: c => /['"]\/meta\/skills['"]/.test(c)},
    // 正则字面量从路径反推编号（转义斜杠形态）。
    {label: `正则 \\/projects\\/`, test: c => c.includes('\\/projects\\/')},
    {label: `正则 \\/sessions\\/`, test: c => c.includes('\\/sessions\\/')},
];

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

/** 绝对路径 → 相对 `apps/mobile` 的 POSIX 路径（win32 下 relative 产出反斜杠）。 */
function toMobileRel(full: string): string {
    return relative(MOBILE_ROOT, full).split('\\').join('/');
}

describe('VFS 路径使用静态守卫（vfs-path-interface §5.5）', () => {
    it('守卫有牙（扫描范围覆盖 src 且含 tsx 界面文件）', () => {
        const sources = collectFiles(SRC).map(toMobileRel);
        expect(sources.length).toBeGreaterThan(0);
        expect(sources).toContain('src/lib/manager/runtime.port.ts');
        expect(sources).toContain('src/lib/components/app/create-mobile-runtime.ts');
        expect(sources).toContain('src/lib/components/vfs/FileReferencePicker.tsx');
        expect(sources).toContain('src/lib/hooks/vfs/useVfsFileManager.ts');
        expect(sources).toContain('src/lib/service/chat/chat-link-nav.ts');
    });

    it('src 不含自拼根路径 / 根字面量 / 正则反推（豁免表为空，见文件头）', () => {
        const offenders: string[] = [];
        for (const full of collectFiles(SRC)) {
            const rel = toMobileRel(full);
            if (rel === SELF_PATH) continue;
            if (EXEMPT[rel] != null) continue;
            const content = readFileSync(full, 'utf8');
            for (const pattern of FORBIDDEN_PATTERNS) {
                if (pattern.test(content)) {
                    offenders.push(`${rel} :: ${pattern.label}`);
                }
            }
        }
        expect(offenders).toEqual([]);
    });

    it('登记的豁免文件必须真实存在（防搬迁后豁免表悬空）', () => {
        for (const rel of Object.keys(EXEMPT)) {
            expect(rel).toMatch(/^src\/.+\.(ts|tsx)$/);
            expect(() => statSync(join(MOBILE_ROOT, rel))).not.toThrow();
        }
    });
});
