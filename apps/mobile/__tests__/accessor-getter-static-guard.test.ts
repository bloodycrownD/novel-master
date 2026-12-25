/**
 * 取值属性只许取件静态守卫（对象装配方案 docs/Iterations/object-wiring/spec.md 守卫节；
 * spec「取值属性只许取件」拍板）。
 *
 * 对象装配后，服务、管理器、仓储三层的类没有依赖构造参数，每个依赖是一个取值属性，
 * 方法体必须正好是一行取件：`return Container.get('行名');`（手机端形态；核心行直取
 * 用 `CoreServices.get('行名')`，spec「带业务的零件」节明文允许手机端仓储、服务层经
 * CoreServices.get 取核心零件行，同为取件放行）。里面不许 new、不许调函数、不许拼
 * 参数、不许取成员、不许对象字面量组装——藏了逻辑的 getter 命中即红。
 *
 * 本守卫扫 src/lib 的 service、manager、repository 三层生产代码的全部 `get x() …`
 * 取值属性（class 取值属性；单行与跨行格式都判——「一行」指方法体唯一语句是一行
 * 取件，不是物理行数）。
 *
 * 手法同 chat-sessions-static-guard.test.ts：读源码字符串匹配，体剥注释后判定
 * （取件参数是字符串字面量，字符串内容保留参与匹配）。豁免表为空：不加豁免，
 * 命中即改代码（LogExport 这类现造对象改方法或补登记行），不进账。
 */

import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
const LIB = join(MOBILE_ROOT, 'src/lib');
const LAYER_DIRS = ['container', 'service', 'manager', 'repository'];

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

/** 跳过字符串字面量（含转义），回结束引号的下标（registry-rows.test.ts 同款）。 */
function skipString(text: string, open: number): number {
    const quote = text[open];
    for (let i = open + 1; i < text.length; i++) {
        if (text[i] === '\\') { i++; continue; }
        if (text[i] === quote) return i;
    }
    return text.length;
}

/** 字符串与注释感知的花括号配平：回与 open 配对的 `}` 下标（找不到回文长）。 */
function blockClose(text: string, open: number): number {
    let depth = 0;
    for (let i = open; i < text.length; i++) {
        const c = text[i];
        if (c === '"' || c === "'" || c === '`') { i = skipString(text, i); continue; }
        if (c === '/' && text[i + 1] === '/') { const nl = text.indexOf('\n', i); if (nl < 0) return text.length; i = nl; continue; }
        if (c === '/' && text[i + 1] === '*') { const end = text.indexOf('*/', i); i = end < 0 ? text.length : end + 1; continue; }
        if (c === '{') depth++;
        else if (c === '}') { depth--; if (depth === 0) return i; }
    }
    return text.length;
}

/** 剥注释（字符串保留——取件参数是字符串字面量，内容参与匹配）。 */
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

/** 取值属性声明行（缩进的 class getter；修饰符可选，返回类型注解不含对象字面量形态——
 *  三层现状注解只有简单类型与函数类型）。 */
const GETTER_DECL = /^\s+(?:(?:private|public|protected|readonly|static)\s+)*get\s+([A-Za-z][A-Za-z0-9]*)\s*\([^)]*\)\s*(:\s*[^{]+)?\{/;

/** 合规取件体的唯一形态：一行 `return Container.get('行名');` 或 `return CoreServices.get('行名');`。 */
const FETCH_ONLY_BODY = /^return\s+(Container|CoreServices)\.get\((['"])([A-Za-z][A-Za-z0-9]*)\2\);$/;

/** 一个源文件的违规取值属性清单（空 = 合规）。 */
function getterViolations(content: string): string[] {
    const lines = content.split('\n');
    const hits: string[] = [];
    let lineOffset = 0;
    for (let i = 0; i < lines.length; i++) {
        const m = lines[i].match(GETTER_DECL);
        if (m != null) {
            const open = lines[i].indexOf('{');
            const close = blockClose(content, lineOffset + open);
            const body = withoutComments(content.slice(lineOffset + open + 1, close)).replace(/\s+/g, ' ').trim();
            if (!FETCH_ONLY_BODY.test(body)) hits.push(`第 ${i + 1} 行 get ${m[1]}：方法体不是一行取件 ——「${body.slice(0, 160)}」`);
        }
        lineOffset += lines[i].length + 1; // +1 = '\n'（CRLF 行尾的 '\r' 已含在 length 里）
    }
    return hits;
}

describe('取值属性只许取件静态守卫（对象装配方案 spec 守卫节）', () => {
    it('守卫有牙：扫描范围覆盖三层且含代表文件（目录被改名/清空时报警，不静默空扫）', () => {
        const files = LAYER_DIRS.flatMap(dir => collectFiles(join(LIB, dir))).map(toMobileRel);
        expect(files.length).toBeGreaterThan(0);
        expect(files).toContain('src/lib/container/index.ts');
        expect(files).toContain('src/lib/manager/agent-run.manager.ts');
        expect(files).toContain('src/lib/repository/agents/impl/agent-activity.repository.ts');
    });

    it('真实树：三层全部取值属性的方法体都是一行取件（违规清单见 console.error）', () => {
        const offenders: string[] = [];
        for (const dir of LAYER_DIRS) {
            for (const full of collectFiles(join(LIB, dir))) {
                for (const hit of getterViolations(readFileSync(full, 'utf8'))) offenders.push(`${toMobileRel(full)} :: ${hit}`);
            }
        }
        if (offenders.length > 0) console.error(`取值属性只许取件守卫命中 ${offenders.length} 处：\n${offenders.map(line => `  ${line}`).join('\n')}`);
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（反例）：取件后取成员、new、调函数、对象字面量、拼参数全红，单行/跨行/带注解取件绿', () => {
        const probe = (cls: string): string[] => getterViolations(cls);
        // 合规形态：单行、跨行、CoreServices 直取、带返回类型注解、修饰符组合。
        expect(probe("class A {\n    private get x() { return Container.get('x'); }\n}\n")).toEqual([]);
        expect(probe("class A {\n    private get x() {\n        return Container.get('x');\n    }\n}\n")).toEqual([]);
        expect(probe("class A {\n    private get x() { return CoreServices.get('coreRow'); }\n}\n")).toEqual([]);
        expect(probe("class A {\n    private get x(): SomeType { return Container.get('x'); }\n}\n")).toEqual([]);
        expect(probe("class A {\n    public static get x() { return Container.get('x'); }\n}\n")).toEqual([]);
        // 违规形态：取件后取成员 / new / 调函数 / 对象字面量 / 拼参数 / as 断言 / 空体。
        expect(probe("class A {\n    private get x() { return Container.get('x').run; }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return CoreServices.get('row').member; }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return new LogExport(); }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return buildX(); }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return {list: () => this.core.list()}; }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return id => CoreServices.get('row').resolve(this.dep, id); }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return Container.get('x') as SomeType; }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { this.lazy(); return Container.get('x'); }\n}\n").length).toBe(1);
        // 体剥注释后判定：注释里的形态字面量不误伤；字符串参数内容参与匹配。
        expect(probe("class A {\n    // return Container.get('x');\n    private get x() { return new X(); }\n}\n").length).toBe(1);
        expect(probe("class A {\n    private get x() { return Container.get('x'); /* 一行取件 */ }\n}\n")).toEqual([]);
    });
});
