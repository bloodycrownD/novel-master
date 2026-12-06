/**
 * 一次性搬迁脚本（chore/mobile-layout）：apps/mobile 目录归位，纯移动不改逻辑。
 *
 * 做三件事：
 * 1. 按 MOVES 表移动文件（Buffer 原样读写，字节保真；源已不在而目标在 = 已完成，幂等跳过），
 *    清掉搬空的目录；
 * 2. 对扫描面内的文本文件做路径子串替换（PAIRS，具体文件在前、整目录在后；
 *    「lib/components/…」片段形态同时覆盖 '@/lib/…'、'src/lib/…' 两种前缀）；
 * 3. 重算指向被移动文件的相对 import（从文件旧位置解析旧目标，再按新位置
 *    重算相对路径；扩展名有无保持原样）。
 *
 * 字节保真约定：所有文件按 Buffer 读、按 Buffer 写，只在 utf8 字符串层面替换
 * ASCII 路径子串，不碰换行符与编码。守卫文件（HAND_EDIT）有语义改动，脚本不碰，
 * 由代理手工 Edit；本脚本自身不参与内容替换（否则会把自身的路径字面量改坏，
 * 第一次全量跑就吃过这个亏——脚本把自己的 MOVES 表改出了幽灵路径）。
 */
import {existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const rel = (p) => p.split('\\').join('/');

/** 移动表：apps/mobile 相对路径（POSIX）。 */
const MOVES = (() => {
    const pairs = [];
    const add = (from, to) => pairs.push([from, to]);
    // lib/components → lib/logic/<功能>：不带 JSX 的纯函数（23 件）。
    add('src/lib/components/agents/prompt-collapse.ts', 'src/lib/logic/agents/prompt-collapse.ts');
    add('src/lib/components/agents/prompt-macro-input.ts', 'src/lib/logic/agents/prompt-macro-input.ts');
    for (const name of [
        'chat-conversation-update-plan.ts', 'chat-transcript-selection-menu.ts', 'composer-at-path.ts',
        'composer-highlight.ts', 'composer-send-scan.ts', 'composer-send-state.ts', 'composer-token-insert.ts',
        'message-blocks.ts', 'message-edit.ts', 'prepare-stream-tail-html.ts', 'snapshot-chunk-bounds.ts',
        'transcript-labels.ts', 'transcript-stream-projection.ts',
    ]) {
        add(`src/lib/components/chat/${name}`, `src/lib/logic/chat/${name}`);
    }
    add('src/lib/components/chat/native-composer/send-button.ts', 'src/lib/logic/chat/send-button.ts');
    add('src/lib/components/chat/native-composer/token-ranges.ts', 'src/lib/logic/chat/token-ranges.ts');
    add('src/lib/components/mcp/mcp-status-label.ts', 'src/lib/logic/mcp/mcp-status-label.ts');
    add('src/lib/components/provider/ui-labels.ts', 'src/lib/logic/provider/ui-labels.ts');
    add('src/lib/components/skills/skill-ui.ts', 'src/lib/logic/skills/skill-ui.ts');
    add('src/lib/components/usage-stats/format.ts', 'src/lib/logic/usage-stats/format.ts');
    add('src/lib/components/vfs/build-front-matter-document-html.ts', 'src/lib/logic/vfs/build-front-matter-document-html.ts');
    add('src/lib/components/vfs/file-annotate-gate.ts', 'src/lib/logic/vfs/file-annotate-gate.ts');
    // lib/components/app → src/bootstrap：启动装配五件。
    for (const name of ['create-mobile-runtime.ts', 'setup-llm-fetch.ts', 'reboot-waiter.ts', 'mcp-slice.ts', 'mobile-sksp.ts']) {
        add(`src/lib/components/app/${name}`, `src/bootstrap/${name}`);
    }
    // lib/screens → src/screens 整目录；lib/components 其余 → src/components 整目录。
    // seen 去重：显式条目（logic / bootstrap）已在表里的文件不再按整目录收录。
    const seen = new Set(pairs.map(([from]) => from));
    for (const dir of ['src/lib/screens', 'src/lib/components']) {
        if (!existsSync(join(MOBILE, dir))) continue;
        const walk = (cur) => {
            for (const name of readdirSync(join(MOBILE, cur))) {
                const full = `${cur}/${name}`;
                if (statSync(join(MOBILE, full)).isDirectory()) walk(full);
                else if (!seen.has(full)) pairs.push([full, full.replace('src/lib/', 'src/')]);
            }
        };
        walk(dir);
    }
    // hooks 里两个带界面的 context → src/components/context。
    add('src/lib/hooks/chat/ChatTabNavContext.tsx', 'src/components/context/ChatTabNavContext.tsx');
    add('src/lib/hooks/common/HeaderContext.tsx', 'src/components/context/HeaderContext.tsx');
    // manager 三个纯函数 → lib/logic/vfs。
    for (const name of ['vfs-inclusion-cycle.ts', 'vfs-direct-children-order.ts', 'vfs-import-copy.ts']) {
        add(`src/lib/manager/${name}`, `src/lib/logic/vfs/${name}`);
    }
    // src/db → src/lib/infra/db。
    for (const name of ['connection.ts', 'constants.ts', 'db-file-path.ts']) {
        add(`src/db/${name}`, `src/lib/infra/db/${name}`);
    }
    // src/shims：打包替身出 src，运行时替身进 infra。
    add('src/shims/node-fs.js', 'shims/node-fs.js');
    add('src/shims/aws-xml-parser.js', 'shims/aws-xml-parser.js');
    for (const name of ['aws-rn-fetch-handler.js', 'aws-rn-stream-collector.js', 'aws-rn-s3-client.ts']) {
        add(`src/shims/${name}`, `src/lib/infra/aws/${name}`);
    }
    return pairs;
})();

/** 路径子串替换对（顺序敏感：具体文件在前，整目录兜底在后）。 */
const PAIRS = (() => {
    const out = [];
    // 具体：app 装配五件（@/、src/、裸片段三种前缀共用一个子串对）。
    for (const name of ['create-mobile-runtime', 'setup-llm-fetch', 'reboot-waiter', 'mcp-slice', 'mobile-sksp']) {
        out.push([`lib/components/app/${name}`, `bootstrap/${name}`]);
    }
    // 具体：chat 纯函数 13 + native-composer 2 → lib/logic/chat。
    for (const stem of [
        'chat-conversation-update-plan', 'chat-transcript-selection-menu', 'composer-at-path', 'composer-highlight',
        'composer-send-scan', 'composer-send-state', 'composer-token-insert', 'message-blocks', 'message-edit',
        'prepare-stream-tail-html', 'snapshot-chunk-bounds', 'transcript-labels', 'transcript-stream-projection',
    ]) {
        out.push([`lib/components/chat/${stem}`, `lib/logic/chat/${stem}`]);
    }
    out.push(['lib/components/chat/native-composer/send-button', 'lib/logic/chat/send-button']);
    out.push(['lib/components/chat/native-composer/token-ranges', 'lib/logic/chat/token-ranges']);
    // 具体：其余 logic 件。
    for (const [frag, to] of [
        ['agents/prompt-collapse', 'lib/logic/agents/prompt-collapse'],
        ['agents/prompt-macro-input', 'lib/logic/agents/prompt-macro-input'],
        ['mcp/mcp-status-label', 'lib/logic/mcp/mcp-status-label'],
        ['provider/ui-labels', 'lib/logic/provider/ui-labels'],
        ['skills/skill-ui', 'lib/logic/skills/skill-ui'],
        ['usage-stats/format', 'lib/logic/usage-stats/format'],
        ['vfs/build-front-matter-document-html', 'lib/logic/vfs/build-front-matter-document-html'],
        ['vfs/file-annotate-gate', 'lib/logic/vfs/file-annotate-gate'],
        ['manager/vfs-inclusion-cycle', 'lib/logic/vfs/vfs-inclusion-cycle'],
        ['manager/vfs-direct-children-order', 'lib/logic/vfs/vfs-direct-children-order'],
        ['manager/vfs-import-copy', 'lib/logic/vfs/vfs-import-copy'],
        ['hooks/chat/ChatTabNavContext', 'components/context/ChatTabNavContext'],
        ['hooks/common/HeaderContext', 'components/context/HeaderContext'],
    ]) {
        out.push([frag, to]);
    }
    // 兜底：整目录（必须放在具体对之后）。
    out.push(['lib/components/', 'components/']);
    out.push(['lib/screens/', 'screens/']);
    out.push(['@/db/', '@/lib/infra/db/']);
    out.push(['src/db/', 'src/lib/infra/db/']);
    out.push(['@/shims/aws-rn-s3-client', '@/lib/infra/aws/aws-rn-s3-client']);
    out.push(['@/shims/aws-rn-stream-collector', '@/lib/infra/aws/aws-rn-stream-collector']);
    out.push(['@/shims/aws-rn-fetch-handler', '@/lib/infra/aws/aws-rn-fetch-handler']);
    out.push(['src/shims/aws-xml-parser.js', 'shims/aws-xml-parser.js']);
    out.push(['src/shims/node-fs.js', 'shims/node-fs.js']);
    // 仓库根文档 / 工具基线的 repo 相对形态。
    out.push(['apps/mobile/src/components/chat/message-blocks.ts', 'apps/mobile/src/lib/logic/chat/message-blocks.ts']);
    out.push(['apps/mobile/src/lib/components/', 'apps/mobile/src/components/']);
    out.push(['apps/mobile/src/lib/screens/', 'apps/mobile/src/screens/']);
    out.push(['apps/mobile/src/db/', 'apps/mobile/src/lib/infra/db/']);
    return out;
})();

/** 守卫文件有语义改动，脚本不碰（代理手工 Edit）；本脚本自身同样排除。 */
const HAND_EDIT = new Set([
    '__tests__/chat-sessions-static-guard.test.ts',
    '__tests__/lib/placement-rules.test.ts',
    '__tests__/settings-copy-static-guard.test.ts',
    '__tests__/vfs-path-usage-static-guard.test.ts',
    'scripts/migrate-layout.mjs',
]);

/** 内容扫描面：apps/mobile 内的文本文件（含 src/web——它经 @/ 引 RN 侧共享纯函数）+ 仓库根两处写死路径的文档/基线。 */
const REPO = resolve(MOBILE, '..', '..');
const SCAN_FILES = ['tools/nm-style/known-false-positives.json', 'docs/apm/RULE.md'].map(p => join(REPO, p));
const TEXT_RE = /\.(ts|tsx|js|mjs|cjs|json|md)$/;

function walkText(dir, acc = []) {
    for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name === 'webview-dist' || name === 'android' || name === 'ios' || name === 'build' || name === '.gradle') continue;
        const full = join(dir, name);
        if (statSync(full).isDirectory()) walkText(full, acc);
        else if (TEXT_RE.test(name)) acc.push(full);
    }
    return acc;
}

const scopeDirs = ['src', '__tests__', 'test-utils', 'e2e', 'scripts'].map(d => join(MOBILE, d));
const scopeFiles = [
    join(MOBILE, 'index.js'), join(MOBILE, 'babel.config.js'), join(MOBILE, 'jest.config.js'),
    join(MOBILE, 'metro.config.js'), join(MOBILE, 'eslint.config.mjs'), join(MOBILE, 'tsconfig.json'),
    join(MOBILE, 'tsconfig.build.json'),
];

// —— 第 1 步：移动（Buffer 原样；源已不在而目标在 = 已完成，幂等跳过）。 ——
for (const [from, to] of MOVES) {
    const src = join(MOBILE, from);
    const dst = join(MOBILE, to);
    if (!existsSync(src)) {
        if (existsSync(dst)) continue;
        throw new Error(`移动源不存在: ${from}`);
    }
    mkdirSync(dirname(dst), {recursive: true});
    writeFileSync(dst, readFileSync(src));
    rmSync(src);
}

// —— 第 2/3 步的文件清单在移动之后采集，确保移动过的文件按新路径参与内容替换。 ——
const allFiles = [...scopeDirs.flatMap(d => walkText(d)), ...scopeFiles, ...SCAN_FILES];

// —— 第 2 步：子串替换（Buffer 进出，字符串层替换）。 ——
const oldToNew = new Map(MOVES);
const changed = [];
for (const file of allFiles) {
    const relPath = rel(relative(MOBILE, file));
    if (HAND_EDIT.has(relPath)) continue;
    const before = readFileSync(file);
    const text = before.toString('utf8');
    let out = text;
    let count = 0;
    for (const [from, to] of PAIRS) {
        if (!out.includes(from)) continue;
        count += out.split(from).length - 1;
        out = out.split(from).join(to);
    }
    if (count === 0) continue;
    writeFileSync(file, Buffer.from(out, 'utf8'));
    changed.push([relPath, count]);
}

// —— 第 3 步：相对 import 重算。 ——
const EXTS = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];
/** 解析相对说明符 → 实际存在的文件（无扩展名时按常见扩展名试探）。 */
function resolveSpec(baseDir, spec) {
    // 目录引用（'..' / '../..' / 带尾斜杠形态）不是模块说明符，禁止按 index.* 探测成文件。
    const base = spec.split('/').pop();
    if (base === '..' || base === '.' || base === '') return null;
    const target = resolve(baseDir, spec);
    for (const ext of EXTS) {
        if (existsSync(target + ext) && statSync(target + ext).isFile()) return target + ext;
    }
    if (existsSync(target) && statSync(target).isFile()) return target;
    return null;
}
const newToOld = new Map(MOVES.map(([from, to]) => [to, from]));
let relRewrites = 0;
for (const file of allFiles) {
    const relPath = rel(relative(MOBILE, file));
    if (HAND_EDIT.has(relPath) || !/\.(ts|tsx|js|mjs)$/.test(relPath)) continue;
    const text = readFileSync(file).toString('utf8');
    const fileDir = dirname(file);
    const oldSelf = newToOld.get(relPath);
    const oldDir = oldSelf != null ? join(MOBILE, dirname(oldSelf)) : fileDir;
    let out = '';
    let last = 0;
    let fileRewrites = 0;
    const lit = /['"](\.\.?\/[^'"]+)['"]/g;
    let m;
    while ((m = lit.exec(text)) != null) {
        const spec = m[1];
        const quote = m[0][0];
        const hadExt = /\.[a-z]+$/.test(spec);
        let target = resolveSpec(fileDir, spec);
        if (target == null && oldDir !== fileDir) target = resolveSpec(oldDir, spec);
        if (target == null) {
            // 目标已被移走（本文件没动、邻居动了）：按移动表反查旧绝对路径。
            for (const base of new Set([fileDir, oldDir])) {
                const cand = resolve(base, spec);
                for (const ext of EXTS) {
                    const oldRel = rel(relative(MOBILE, cand + ext));
                    if (oldToNew.has(oldRel)) {
                        target = join(MOBILE, oldRel);
                        break;
                    }
                }
                if (target != null) break;
            }
        }
        if (target == null) continue;
        const targetRel = rel(relative(MOBILE, target));
        const mapped = oldToNew.get(targetRel) ?? targetRel;
        const newAbs = join(MOBILE, mapped);
        let newSpec = rel(relative(fileDir, newAbs)).split('\\').join('/');
        if (!newSpec.startsWith('.')) newSpec = `./${newSpec}`;
        if (!hadExt) newSpec = newSpec.replace(/\.(ts|tsx|js|jsx)$/, '');
        if (newSpec === spec) continue;
        out += text.slice(last, m.index) + `${quote}${newSpec}${quote}`;
        last = m.index + m[0].length;
        fileRewrites += 1;
    }
    if (fileRewrites === 0) continue;
    out += text.slice(last);
    writeFileSync(file, Buffer.from(out, 'utf8'));
    relRewrites += fileRewrites;
    changed.push([`${relPath}（相对 import 重算）`, fileRewrites]);
}

// —— 第 4 步：清掉搬空的目录。 ——
const prune = (dir) => {
    if (!existsSync(dir)) return;
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) prune(full);
    }
    if (readdirSync(dir).length === 0) rmSync(dir, {recursive: true});
};
for (const d of ['src/lib/components', 'src/lib/screens', 'src/db', 'src/shims', 'src/lib/hooks', 'src/lib/manager']) prune(join(MOBILE, d));

// —— 报告。 ——
console.log(`移动表 ${MOVES.length} 对；本轮子串替换文件 ${changed.length} 个；相对 import 重算 ${relRewrites} 处`);
for (const [file, count] of changed) console.log(`  ${file} :: ${count}`);
