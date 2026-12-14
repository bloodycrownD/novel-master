/**
 * 界面层禁引静态守卫（对象装配方案 docs/Iterations/object-wiring/spec.md 守卫节）。
 *
 * 对象装配后两端不再 import 核心包实例：手机端界面层只走手机端服务
 * （lib/container/index.ts 的 Container），核心包登记表与核心包服务出口对界面层封死。
 * 本守卫扫五个界面层目录（src/components、src/screens、src/ui、lib/hooks、lib/logic）
 * 的生产代码，两条禁令：
 *
 * 1. 不许引 `@novel-master/core/registry`——登记表取件口（CoreServices/CoreContainer）
 *    是装配与非界面层的通道，界面层连 type 引都没有合理场景（类型经手机端
 *    service-set.port 取）；值引与 type 引都红。
 * 2. 从核心包服务出口（`@novel-master/core/service` 及其子路径）只许 `import type`——
 *    端口与数据类型放行（import type / inline type 子句全部带 type），任何值引
 *    （默认导入、namespace 导入、混合子句里的裸符号）红。
 *
 * 与现有守卫的分工：chat-sessions-static-guard.test.ts 的 T-R9 管「registry 值引放行面
 * 只有装配文件」（覆盖 lib 全树 + 界面层，type 引豁免）、G-C 管 impl 的核心包说明符
 * 封口；本守卫按对象装配守卫节字面把界面层五目录单独封死（registry 连 type 引也不放行），
 * 与 service 出口的 type-only 口径成对。
 *
 * 手法同 T-R9：剥注释后按 import 语句匹配（isTypeOnlyImport 同款口径），豁免表为空。
 */

import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
const SRC = join(MOBILE_ROOT, 'src');
/** 界面层五目录（相对 src）：对象装配守卫节的禁引面。 */
const UI_AREA_DIRS = ['components', 'screens', 'ui', 'lib/hooks', 'lib/logic'];
const SKIP_DIRS = new Set(['node_modules', '__tests__', 'webview-dist']);

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SKIP_DIRS.has(name)) continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) collectFiles(full, acc);
        else if (/\.(ts|tsx)$/.test(name) && !/\.d\.ts$/.test(name)) acc.push(full);
    }
    return acc;
}

/** 绝对路径 → 相对 apps/mobile 的 POSIX 路径（win32 下 relative 产出反斜杠）。 */
function toMobileRel(full: string): string {
    return relative(MOBILE_ROOT, full).split('\\').join('/');
}

/** 界面层生产源文件（.ts/.tsx，相对 apps/mobile 的 POSIX 路径 + 全文）。 */
function uiSources(): Array<{rel: string; content: string}> {
    return UI_AREA_DIRS.flatMap(dir => collectFiles(join(SRC, dir))).map(full => ({rel: toMobileRel(full), content: readFileSync(full, 'utf8')}));
}

/** 按字节剥注释（字符串保留）：import 示例只出现在注释里的不误伤。 */
function withoutComments(source: string): string {
    let out = '';
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (c === '/' && source[i + 1] === '/') { const nl = source.indexOf('\n', i); if (nl < 0) break; i = nl; out += '\n'; continue; }
        if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i); i = end < 0 ? source.length : end + 1; out += ' '; continue; }
        out += c;
    }
    return out;
}

/** 锚定引号截出一条 import 语句的 from 说明符（多行 import 的 [^'";] 含换行，同样命中）。 */
const IMPORT_STATEMENT = /(^|\n)import\b[^'";]*from\s*['"]([^'"]+)['"]/g;

/** 一条 import 语句是否纯类型导入（import type … / import {type A, type B} …）——与
 *  chat-sessions-static-guard.test.ts 的 isTypeOnlyImport 同款口径。 */
function isTypeOnlyImport(statement: string): boolean {
    if (/^\s*import\s+type\b/.test(statement)) return true;
    const braces = statement.match(/\{([^}]*)\}/);
    if (braces == null) return false;
    const specs = braces[1].split(',').map(spec => spec.trim()).filter(Boolean);
    return specs.length > 0 && specs.every(spec => /^type\s/.test(spec));
}

/** registry 说明符（含子路径）：界面层任何 import 形态都红。 */
const CORE_REGISTRY_FROM = /^@novel-master\/core\/registry(\/.*)?$/;
/** 核心包服务出口说明符（service 域根与其子路径）：只许 import type。 */
const CORE_SERVICE_FROM = /^@novel-master\/core\/service(\/.*)?$/;

/** 一个界面层源文件的违规清单（空 = 合规）。 */
function coreImportViolations(content: string): string[] {
    const hits: string[] = [];
    for (const m of withoutComments(content).matchAll(IMPORT_STATEMENT)) {
        const statement = m[0];
        const spec = m[2];
        if (CORE_REGISTRY_FROM.test(spec)) hits.push(`引 @novel-master/core/registry（值/type 都不许）：${spec}`);
        else if (CORE_SERVICE_FROM.test(spec) && !isTypeOnlyImport(statement)) hits.push(`核心包服务出口值引（只许 import type）：${spec}`);
    }
    return hits;
}

describe('界面层禁引静态守卫（对象装配方案 spec 守卫节）', () => {
    it('守卫有牙：扫描范围覆盖界面层五目录且含代表文件（目录被改名/清空时报警，不静默空扫）', () => {
        const rels = uiSources().map(({rel}) => rel);
        expect(rels.length).toBeGreaterThan(0);
        expect(rels).toContain('src/components/vfs/FileReferencePicker.tsx');
        expect(rels).toContain('src/screens/providers/ProvidersScreen.tsx');
        expect(rels).toContain('src/ui/dialog/ModalShell.tsx');
        expect(rels).toContain('src/lib/hooks/vfs/useVfsFileManager.ts');
        expect(rels).toContain('src/lib/logic/chat/chat-link-nav.ts');
    });

    it('真实树：界面层零 registry 引用、核心包服务出口零值引（违规清单见 console.error）', () => {
        const offenders: string[] = [];
        for (const {rel, content} of uiSources()) {
            for (const hit of coreImportViolations(content)) offenders.push(`${rel} :: ${hit}`);
        }
        if (offenders.length > 0) console.error(`界面层禁引守卫命中 ${offenders.length} 处：\n${offenders.map(line => `  ${line}`).join('\n')}`);
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（反例）：registry 值/type 引全红，service 出口值引红、type 引与注释示例绿', () => {
        const probe = (content: string): string[] => coreImportViolations(content);
        // ① registry：值引、type 引、子路径引都红。
        expect(probe("import {CoreServices} from '@novel-master/core/registry';\n").length).toBe(1);
        expect(probe("import type {CoreSet} from '@novel-master/core/registry';\n").length).toBe(1);
        // ② service 出口：裸值引、混合子句、默认导入、namespace 导入红；type 引绿。
        expect(probe("import {AgentTurnService} from '@novel-master/core/service/agent';\n").length).toBe(1);
        expect(probe("import {type EditProviderPatch, SomethingValue} from '@novel-master/core/service/provider';\n").length).toBe(1);
        expect(probe("import AgentRegistryService from '@novel-master/core/service/agent';\n").length).toBe(1);
        expect(probe("import * as core from '@novel-master/core/service/chat';\n").length).toBe(1);
        expect(probe("import type {AgentTurnService} from '@novel-master/core/service/agent';\n")).toEqual([]);
        expect(probe("import {type EditProviderPatch} from '@novel-master/core/service/provider';\n")).toEqual([]);
        expect(probe("import type {AgentRegistryService} from '@novel-master/core/service/agent';\nimport {Result} from '@novel-master/core/common';\n")).toEqual([]);
        // ③ 注释里的 import 示例不误伤。
        expect(probe("// import {CoreServices} from '@novel-master/core/registry';\n/* import {X} from '@novel-master/core/service/chat'; */\nexport const x = 1;\n")).toEqual([]);
    });
});
