/**
 * 对象构造静态守卫（对象装配方案 docs/Iterations/object-wiring/spec.md 守卫节）。
 *
 * 对象装配后，服务、管理器、仓储三层的对象只经登记表生产：手机端行表
 * lib/container/index.ts 的行体是 `() => new 类()`，依赖在类内部经取值属性现取。
 * 模块级单例、工厂函数、换名转发是旧行态，全量退役——本守卫扫 lib/service、
 * lib/manager、lib/repository 的生产代码，三种写法命中即红：
 * 1. 模块级 `export const X (: 类型)? = new …`——模块级导出实例；
 * 2. 值引用的换名转发 `export { a as b }` 与 `export * as ns from …`——名字污染
 *    （`export type { a as b }` 与子句级 `type A as B` 是类型转发，豁免）；
 * 3. `export function createXxx` 与 `export const createXxx =`——工厂函数造对象
 *    （红线「不许工厂函数造对象」按语义抓双形态，不只 function 形态）。
 *
 * namespace 体内的 `export function createXxx`（如 CloudSyncPlatformIo 的收口
 * namespace 形态）是成员导出不是模块级导出，不在禁令内——判定锚定行首（模块级
 * export 无缩进）。常量行 `export const X = {…}`（字面量登记行，spec §2.4）不含
 * `new`，不在禁令内。
 *
 * 手法同 chat-sessions-static-guard.test.ts：读源码字符串匹配，判定前剥注释与
 * 字符串字面量内容（守卫自身与注释里的示例文本不误伤）。豁免表为空：不加豁免，
 * 命中即改代码，不进账。
 */

import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
/** 扫描范围（相对 src）：对象装配方案的范围 = api 服务层 + container + lib 三层（服务、管理器、仓储）。 */
const SCAN_DIRS = ['api', 'lib/container', 'lib/service', 'lib/manager', 'lib/repository'];

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (name === '__tests__' || name === 'node_modules') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) collectFiles(full, acc);
        else if (/\.ts$/.test(name) && !/\.d\.ts$/.test(name)) acc.push(full);
    }
    return acc;
}

/** 绝对路径 → 相对 apps/mobile 的 POSIX 路径（win32 下 relative 产出反斜杠）。 */
function toMobileRel(full: string): string {
    return relative(MOBILE_ROOT, full).split('\\').join('/');
}

/** 扫描范围内生产源文件（相对 apps/mobile 的 POSIX 路径 + 全文）。 */
function layerSources(): Array<{rel: string; content: string}> {
    return SCAN_DIRS.flatMap(dir => collectFiles(join(MOBILE_ROOT, 'src', dir))).map(full => ({rel: toMobileRel(full), content: readFileSync(full, 'utf8')}));
}

/** 按字节剥注释与字符串字面量内容（转义感知）：判定只在真实代码文本上做，
 *  注释示例与字符串里的形态字面量不误伤。行注释保留换行（行首锚定依赖它）。 */
function codeOnly(source: string): string {
    let out = '';
    for (let i = 0; i < source.length; i++) {
        const c = source[i];
        if (c === '"' || c === "'" || c === '`') {
            for (i++; i < source.length; i++) {
                if (source[i] === '\\') { i++; continue; }
                if (source[i] === c) break;
            }
            out += ' ';
            continue;
        }
        if (c === '/' && source[i + 1] === '/') { const nl = source.indexOf('\n', i); if (nl < 0) break; i = nl; out += '\n'; continue; }
        if (c === '/' && source[i + 1] === '*') { const end = source.indexOf('*/', i); i = end < 0 ? source.length : end + 1; out += ' '; continue; }
        out += c;
    }
    return out;
}

/** 一条禁用写法：名字（报错可读）+ 判定。全部锚定行首（(^|\n)）——缩进的 export
 *  （namespace 体内成员导出）不是模块级导出，不在禁令内。 */
const FORBIDDEN_CONSTRUCTIONS: readonly {label: string; test: (code: string) => boolean}[] = [
    {label: '模块级 export const X = new', test: code => /(^|\n)export\s+const\s+[A-Za-z][A-Za-z0-9]*\s*(:[^=;\n]+)?=\s*new\b/.test(code)},
    {label: '值引用换名转发 export {a as b}', test: code => exportAsViolations(code)},
    {label: 'namespace 转发 export * as ns', test: code => /(^|\n)export\s*\*\s*as\s+[A-Za-z][A-Za-z0-9]*\b/.test(code)},
    {label: '工厂函数 export function createXxx', test: code => /(^|\n)export\s+(?:async\s+)?function\s+create[A-Za-z0-9]*\b/.test(code)},
    {label: '箭头工厂 export const createXxx =', test: code => /(^|\n)export\s+const\s+create[A-Za-z0-9]*\s*[=:]/.test(code)},
];

/** export {…} 的子句级判定：剥 type 子句后仍含 ` as ` 的换名子句回 true（值引用转发）。 */
function hasValueRenameClause(clauses: string): boolean {
    const pieces = clauses.split(',').map(piece => piece.trim()).filter(Boolean);
    return pieces.some(piece => !/^type\s/.test(piece) && /\bas\b/.test(piece));
}

/** 值引用换名转发 `export {a as b}` 的独立判定（牙口反例单独引用）。 */
function exportAsViolations(code: string): boolean {
    for (const m of code.matchAll(/(^|\n)export\s*\{([^}]*)\}/g)) {
        if (hasValueRenameClause(m[2])) return true;
    }
    return false;
}

/** 一个源文件的命中清单（空 = 合规）。 */
function constructionHits(content: string): string[] {
    const code = codeOnly(content);
    return FORBIDDEN_CONSTRUCTIONS.filter(({test}) => test(code)).map(({label}) => label);
}

describe('对象构造静态守卫（对象装配方案 spec 守卫节）', () => {
    it('守卫有牙：扫描范围覆盖三层且含代表文件（目录被改名/清空时报警，不静默空扫）', () => {
        const rels = layerSources().map(({rel}) => rel);
        expect(rels.length).toBeGreaterThan(0);
        expect(rels).toContain('src/lib/container/index.ts');
        expect(rels).toContain('src/api/project/project.service.ts');
        expect(rels).toContain('src/lib/manager/agent-run.manager.ts');
        expect(rels).toContain('src/lib/repository/agents/impl/agent-activity.repository.ts');
    });

    it('真实树：三层生产代码零模块级实例导出、零换名转发、零工厂函数（违规清单见 console.error）', () => {
        const offenders: string[] = [];
        for (const {rel, content} of layerSources()) {
            for (const label of constructionHits(content)) offenders.push(`${rel} :: ${label}`);
        }
        if (offenders.length > 0) console.error(`对象构造守卫命中 ${offenders.length} 处：\n${offenders.map(line => `  ${line}`).join('\n')}`);
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（反例）：三种写法的合成形态全红，namespace 成员导出、类型转发、注释与字符串示例绿', () => {
        const probe = (content: string): string[] => constructionHits(content);
        // ① 模块级 export const X = new（带与不带类型注解）。
        expect(probe("export const X = new Foo();\n")).toContain('模块级 export const X = new');
        expect(probe("export const X: Foo = new Foo();\n")).toContain('模块级 export const X = new');
        // ② 换名转发：子句形态与 namespace 形态。
        expect(probe("export {a as b};\n")).toContain('值引用换名转发 export {a as b}');
        expect(probe("export {a as b} from './x';\n")).toContain('值引用换名转发 export {a as b}');
        expect(probe("export * as ns from './x';\n")).toContain('namespace 转发 export * as ns');
        // ③ 工厂函数：function 形态与箭头 const 形态。
        expect(probe("export function createFoo(): Foo { return new Foo(); }\n")).toContain('工厂函数 export function createXxx');
        expect(probe("export async function createFoo(): Promise<Foo> { return new Foo(); }\n")).toContain('工厂函数 export function createXxx');
        expect(probe("export const createFoo = (): Foo => new Foo();\n")).toContain('箭头工厂 export const createXxx =');
        // 放行面：类型转发（顶层与子句级）、非换名转发、namespace 体内成员导出（有缩进）、
        // 常量对象字面量、private 常量。
        expect(probe("export type {a as b};\n")).toEqual([]);
        expect(probe("export {type A as B};\n")).toEqual([]);
        expect(probe("export {a} from './x';\n")).toEqual([]);
        expect(probe("export namespace Foo {\n    export function createBar(): Bar { return new Bar(); }\n}\n")).toEqual([]);
        expect(probe("export const ROWS = {a: 1} as const;\n")).toEqual([]);
        // 注释与字符串里的形态字面量不误伤（剥注释与字符串内容后判定）。
        expect(probe("// export const X = new Foo();\n/* export {a as b} */\nexport const ROWS = 'export function createFoo()';\n")).toEqual([]);
    });
});
