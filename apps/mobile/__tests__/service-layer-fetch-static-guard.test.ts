/**
 * 服务层只取下层静态守卫（对象装配方案 docs/Iterations/object-wiring/spec.md 同层
 * 依赖整改 + 守卫节）。
 *
 * 对象装配 + 同层依赖整改后，手机端服务实现（lib/service 各域的 impl 目录）不是
 * 服务之间的消费方：取件只许两种下层——
 * 1. 行名以 `Repo` / `Repository` 结尾的仓储行；
 * 2. 行名以 `Manager` 结尾的管理器行；
 * 3. 条目行（`conn`、`eventBus`、`notifications`、`cloudSyncSeams` 这类不是服务的
 *    底层条目/设施行）；
 * 4. 核心端口转发行：ServiceRows 里声明类型来自 `@/api/…` 的手机端单服务行
 *    （sessionService / projectService / vfsService / vfsIoService 等，手机端单服务
 *    收口后 lib/impl 服务调用这些行是既定方向，不算同层依赖）。
 *
 * 条目行名单不抄字面量：ServiceSet（lib/service/service-set.port.ts）里把条目行归成
 * `MobileEntryRows` 类型，本守卫从该文件的类型定义解析名字集合按类型判——名单真源
 * 住在 ServiceSet，条目增删时守卫自动跟上。类型未定义时真实树用例红出来（红因写明
 * 「MobileEntryRows 未定义」），不许回退成守卫内字面量名单。
 *
 * 取了名字不带 Repo/Manager、不是放行条目、也不是核心端口转发行的（服务取服务、直取
 * 核心条目）命中即红：手机端其它域自己的服务行（如 smartSortRule）仍不放行。
 *
 * 手法同 chat-sessions-static-guard.test.ts：剥注释后按调用点匹配（注释里的示例不误
 * 伤）。范围只含 impl（域 index.ts / port/*.ts 不是服务实现，不扫）。豁免表为空。
 */

import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const MOBILE_ROOT = join(__dirname, '..');
const SERVICE = join(MOBILE_ROOT, 'src/lib/service');
const SERVICE_SET_PATH = join(SERVICE, 'service-set.port.ts');
const SKIP_DIRS = new Set(['node_modules', '__tests__']);

function collectFiles(dir: string, acc: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
        if (SKIP_DIRS.has(name)) continue;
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

/** 服务实现源文件（lib/service/**\/impl，相对 apps/mobile 的 POSIX 路径 + 全文）。 */
function implSources(): Array<{rel: string; content: string}> {
    return collectFiles(SERVICE)
        .filter(full => /[\\/]impl[\\/]/.test(full))
        .map(full => ({rel: toMobileRel(full), content: readFileSync(full, 'utf8')}));
}

/** 剥注释（字符串保留——取件名字是字符串字面量，内容参与匹配）。 */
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

/** Container.get('名字') 调用点。 */
const CONTAINER_GET_CALL = /\bContainer\.get\(\s*(['"])([A-Za-z][A-Za-z0-9]*)\1\s*\)/g;

/**
 * 从 service-set.port.ts 解析 MobileEntryRows 类型定义里的行名字面量集合。
 * 类型未定义回 null（守卫据此红出，不许回退字面量名单）。
 */
function mobileEntryRows(): Set<string> | null {
    const source = readFileSync(SERVICE_SET_PATH, 'utf8');
    const m = source.match(/export\s+type\s+MobileEntryRows\s*=\s*([^;]+);/);
    if (m == null) return null;
    return new Set([...m[1].matchAll(/['"]([A-Za-z][A-Za-z0-9]*)['"]/g)].map(x => x[1]));
}

/**
 * 从 service-set.port.ts 解析核心端口转发行名字集合：行在 ServiceRows 里、且声明类型
 * 是一个从 '@/api/…' 导入的类（手机端 src/api/* 直接实现核心包端口的服务行）。
 */
function mobileApiPortRowNames(): Set<string> | null {
    const source = readFileSync(SERVICE_SET_PATH, 'utf8');
    const apiTypes = new Set<string>();
    for (const match of source.matchAll(/import\s+type\s*\{([^}]*)\}\s*from\s*'@\/api\/[^']*'/g)) {
        for (const part of match[1].split(',')) {
            const name = part.trim();
            if (name.length > 0) apiTypes.add(name);
        }
    }
    const block = source.match(/export interface ServiceRows \{[\s\S]*?\n\}/)?.[0];
    if (block == null) return null;
    const names = new Set<string>();
    for (const match of block.matchAll(/^\s*readonly\s+([a-zA-Z]+)\s*:\s*([a-zA-Z]+)\s*;/gm)) {
        if (apiTypes.has(match[2])) names.add(match[1]);
    }
    return names;
}

/** 一个取件名字是否合法：仓储行（Repo / Repository 结尾）、管理器行（Manager 结尾）、条目行（MobileEntryRows）、核心端口转发行。 */
function isLowerLayerFetch(name: string, entryRows: Set<string> | null, apiPortRows: Set<string> | null): boolean {
    return /(?:Repo|Repository|Manager)$/.test(name) || (entryRows?.has(name) ?? false) || (apiPortRows?.has(name) ?? false);
}

/** 一个 impl 源文件的违规取件清单（空 = 合规；entryRows 为 null 时逐调用点红出真因）。 */
function fetchViolations(content: string, entryRows: Set<string> | null, apiPortRows: Set<string> | null): string[] {
    const hits: string[] = [];
    for (const m of withoutComments(content).matchAll(CONTAINER_GET_CALL)) {
        if (entryRows == null) hits.push(`Container.get('${m[2]}')：MobileEntryRows 未在 service-set.port.ts 定义，条目行无法按类型判`);
        else if (!isLowerLayerFetch(m[2], entryRows, apiPortRows)) hits.push(`Container.get('${m[2]}') 不是下层（Repo/Manager 行、核心端口转发行或 MobileEntryRows 条目行）`);
    }
    return hits;
}

describe('服务层只取下层静态守卫（对象装配方案 spec 同层依赖整改 + 守卫节）', () => {
    it('守卫有牙：impl 扫描范围非空且含代表文件（目录被改名/清空时报警，不静默空扫）', () => {
        const rels = implSources().map(({rel}) => rel);
        expect(rels.length).toBeGreaterThan(0);
        expect(rels).toContain('src/lib/service/files/impl/files.service.ts');
        // 代表文件取 agents 域留守 impl 的 agent-run（agents.service 已随核心端口整改迁 api/agents）。
        expect(rels).toContain('src/lib/service/agents/impl/agent-run.service.ts');
        expect(rels).not.toContain('src/lib/container/index.ts'); // 行表不在 impl，不进扫描面
    });

    it('守卫有牙：MobileEntryRows 类型已定义且能解析出行名（名单真源住 ServiceSet，按类型判）', () => {
        const rows = mobileEntryRows();
        expect(rows).not.toBeNull();
        expect(rows!.size).toBeGreaterThan(0);
    });

    it('守卫有牙：核心端口转发行已定义且能解析出行名（ServiceRows 中类型来自 @/api 的行）', () => {
        const rows = mobileApiPortRowNames();
        expect(rows).not.toBeNull();
        expect(rows!.size).toBeGreaterThan(0);
    });

    it('真实树：服务实现里的 Container.get 只取下层行（违规清单见 console.error）', () => {
        const entryRows = mobileEntryRows();
        const apiPortRows = mobileApiPortRowNames();
        const offenders: string[] = [];
        for (const {rel, content} of implSources()) {
            for (const hit of fetchViolations(content, entryRows, apiPortRows)) offenders.push(`${rel} :: ${hit}`);
        }
        if (offenders.length > 0) console.error(`服务层只取下层守卫命中 ${offenders.length} 处${entryRows == null ? '（MobileEntryRows 未定义）' : ''}：\n${offenders.map(line => `  ${line}`).join('\n')}`);
        expect(offenders).toEqual([]);
    });

    it('守卫有牙（反例）：服务行/核心条目取件红，Repo/Manager 行、核心端口转发行与注释示例绿', () => {
        // 反例用合成条目名单：牙口钉判定逻辑本身，不随 service-set.port.ts 的真实名单内容漂移。
        const rows = new Set(['conn', 'eventBus', 'notifications', 'cloudSyncSeams']);
        const apiPorts = new Set(['sessionService', 'projectService', 'vfsService']);
        const probe = (content: string): string[] => fetchViolations(content, rows, apiPorts);
        // 合规：Repo 行、Manager 行、条目行（以解析出的类型为准——conn/eventBus 在名单里）、核心端口转发行。
        expect(probe("class A {\n    private get r() { return Container.get('sessionRepository'); }\n}\n")).toEqual([]);
        expect(probe("class A {\n    private get m() { return Container.get('manualCompactionManager'); }\n}\n")).toEqual([]);
        expect(probe("const x = Container.get('conn');\n")).toEqual([]);
        expect(probe("const x = Container.get('eventBus');\n")).toEqual([]);
        expect(probe("const x = Container.get('sessionService');\n")).toEqual([]);
        expect(probe("const x = Container.get('vfsService');\n")).toEqual([]);
        // 违规：手机端其它域自己服务行、未放行的核心条目/直通行。
        expect(probe("const x = Container.get('smartSortRule');\n").length).toBe(1);
        expect(probe("const x = Container.get('chatSessions');\n").length).toBe(1);
        expect(probe("const x = Container.get('sessions');\n").length).toBe(1);
        expect(probe("const x = Container.get('state');\n").length).toBe(1);
        expect(probe("const x = Container.get('agentTurn');\n").length).toBe(1);
        // 注释里的调用示例不误伤。
        expect(probe("// const x = Container.get('sessions');\n/* Container.get('vfs') */\nconst ok = Container.get('fileIoRepository');\n")).toEqual([]);
        // 名单真源：类型未定义时所有调用点都红（不许静默放行）。
        expect(fetchViolations("const x = Container.get('anything');\n", null, null).length).toBe(1);
    });
});
