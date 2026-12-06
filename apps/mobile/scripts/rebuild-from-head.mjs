/**
 * 一次性重建脚本（chore/mobile-layout）：把 migrate-layout.mjs 前几轮带病运行
 * 碰过的文件从 HEAD 原始字节重建，再原位重放「子串替换 + 修正后的相对 import
 * 重算」，得到与「一次性正确运行」等价的结果。
 *
 * 重建集合 = git status 列出的已修改跟踪文件 ∪ 移动表的新位置（从 HEAD 旧路径
 * 取原始字节）∪ 仓库根两个写死路径的文档/基线。git show 是只读操作；四个守卫
 * 文件与 SKILL.md 未被脚本碰过，保持原状留给手工 Edit。
 */
import {existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync} from 'node:fs';
import {dirname, join, relative, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const MOBILE = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(MOBILE, '..', '..');
const rel = (p) => p.split('\\').join('/');

/** 与 migrate-layout.mjs 相同的显式移动表（整目录对由 git status 的 D 条目补全）。 */
const EXPLICIT = [
    ['src/lib/components/agents/prompt-collapse.ts', 'src/lib/logic/agents/prompt-collapse.ts'],
    ['src/lib/components/agents/prompt-macro-input.ts', 'src/lib/logic/agents/prompt-macro-input.ts'],
    ...['chat-conversation-update-plan.ts', 'chat-transcript-selection-menu.ts', 'composer-at-path.ts',
        'composer-highlight.ts', 'composer-send-scan.ts', 'composer-send-state.ts', 'composer-token-insert.ts',
        'message-blocks.ts', 'message-edit.ts', 'prepare-stream-tail-html.ts', 'snapshot-chunk-bounds.ts',
        'transcript-labels.ts', 'transcript-stream-projection.ts'].map(n => [`src/lib/components/chat/${n}`, `src/lib/logic/chat/${n}`]),
    ['src/lib/components/chat/native-composer/send-button.ts', 'src/lib/logic/chat/send-button.ts'],
    ['src/lib/components/chat/native-composer/token-ranges.ts', 'src/lib/logic/chat/token-ranges.ts'],
    ['src/lib/components/mcp/mcp-status-label.ts', 'src/lib/logic/mcp/mcp-status-label.ts'],
    ['src/lib/components/provider/ui-labels.ts', 'src/lib/logic/provider/ui-labels.ts'],
    ['src/lib/components/skills/skill-ui.ts', 'src/lib/logic/skills/skill-ui.ts'],
    ['src/lib/components/usage-stats/format.ts', 'src/lib/logic/usage-stats/format.ts'],
    ['src/lib/components/vfs/build-front-matter-document-html.ts', 'src/lib/logic/vfs/build-front-matter-document-html.ts'],
    ['src/lib/components/vfs/file-annotate-gate.ts', 'src/lib/logic/vfs/file-annotate-gate.ts'],
    ...['create-mobile-runtime.ts', 'setup-llm-fetch.ts', 'reboot-waiter.ts', 'mcp-slice.ts', 'mobile-sksp.ts'].map(n => [`src/lib/components/app/${n}`, `src/bootstrap/${n}`]),
    ['src/lib/hooks/chat/ChatTabNavContext.tsx', 'src/components/context/ChatTabNavContext.tsx'],
    ['src/lib/hooks/common/HeaderContext.tsx', 'src/components/context/HeaderContext.tsx'],
    ...['vfs-inclusion-cycle.ts', 'vfs-direct-children-order.ts', 'vfs-import-copy.ts'].map(n => [`src/lib/manager/${n}`, `src/lib/logic/vfs/${n}`]),
    ...['connection.ts', 'constants.ts', 'db-file-path.ts'].map(n => [`src/db/${n}`, `src/lib/infra/db/${n}`]),
    ['src/shims/node-fs.js', 'shims/node-fs.js'],
    ['src/shims/aws-xml-parser.js', 'shims/aws-xml-parser.js'],
    ...['aws-rn-fetch-handler.js', 'aws-rn-stream-collector.js', 'aws-rn-s3-client.ts'].map(n => [`src/shims/${n}`, `src/lib/infra/aws/${n}`]),
];

/** git status --porcelain 的原始行。 */
const status = spawnSync('git', ['status', '--porcelain', '-z'], {cwd: REPO, maxBuffer: 64 * 1024 * 1024}).stdout.toString('utf8');
const entries = [];
for (const record of status.split('\0')) {
    if (record.length < 4) continue;
    entries.push([record.slice(0, 2), record.slice(3)]);
}
const deleted = new Set(entries.filter(([xy]) => xy.trim() === 'D').map(([, p]) => rel(p).replace(/^apps\/mobile\//, '')));
const modified = entries.filter(([xy]) => xy.includes('M')).map(([, p]) => rel(p));

/** 整目录移动对：D 条目里不属于显式表的，按目录规则推导新位置。 */
const explicitOld = new Set(EXPLICIT.map(([from]) => from));
const moves = [...EXPLICIT];
for (const oldPath of deleted) {
    if (explicitOld.has(oldPath)) continue;
    if (oldPath.startsWith('src/lib/screens/')) moves.push([oldPath, oldPath.replace('src/lib/', 'src/')]);
    else if (oldPath.startsWith('src/lib/components/')) moves.push([oldPath, oldPath.replace('src/lib/', 'src/')]);
    else throw new Error(`未识别的删除条目: ${oldPath}`);
}
const oldToNew = new Map(moves);
const newToOld = new Map(moves.map(([from, to]) => [to, from]));
const newPaths = moves.map(([, to]) => to);

/** HEAD 原始字节。 */
function headBuffer(repoRel) {
    const r = spawnSync('git', ['show', `HEAD:${repoRel}`], {cwd: REPO, maxBuffer: 64 * 1024 * 1024});
    if (r.status !== 0) throw new Error(`git show 失败: ${repoRel}`);
    return r.stdout;
}

/** 路径子串替换对（与 migrate-layout.mjs 完全一致）。 */
const PAIRS = (() => {
    const out = [];
    for (const name of ['create-mobile-runtime', 'setup-llm-fetch', 'reboot-waiter', 'mcp-slice', 'mobile-sksp']) {
        out.push([`lib/components/app/${name}`, `bootstrap/${name}`]);
    }
    for (const stem of [
        'chat-conversation-update-plan', 'chat-transcript-selection-menu', 'composer-at-path', 'composer-highlight',
        'composer-send-scan', 'composer-send-state', 'composer-token-insert', 'message-blocks', 'message-edit',
        'prepare-stream-tail-html', 'snapshot-chunk-bounds', 'transcript-labels', 'transcript-stream-projection',
    ]) {
        out.push([`lib/components/chat/${stem}`, `lib/logic/chat/${stem}`]);
    }
    out.push(['lib/components/chat/native-composer/send-button', 'lib/logic/chat/send-button']);
    out.push(['lib/components/chat/native-composer/token-ranges', 'lib/logic/chat/token-ranges']);
    for (const [frag, to] of [
        ['lib/components/agents/prompt-collapse', 'lib/logic/agents/prompt-collapse'],
        ['lib/components/agents/prompt-macro-input', 'lib/logic/agents/prompt-macro-input'],
        ['lib/components/mcp/mcp-status-label', 'lib/logic/mcp/mcp-status-label'],
        ['lib/components/provider/ui-labels', 'lib/logic/provider/ui-labels'],
        ['lib/components/skills/skill-ui', 'lib/logic/skills/skill-ui'],
        ['lib/components/usage-stats/format', 'lib/logic/usage-stats/format'],
        ['lib/components/vfs/build-front-matter-document-html', 'lib/logic/vfs/build-front-matter-document-html'],
        ['lib/components/vfs/file-annotate-gate', 'lib/logic/vfs/file-annotate-gate'],
        ['lib/manager/vfs-inclusion-cycle', 'lib/logic/vfs/vfs-inclusion-cycle'],
        ['lib/manager/vfs-direct-children-order', 'lib/logic/vfs/vfs-direct-children-order'],
        ['lib/manager/vfs-import-copy', 'lib/logic/vfs/vfs-import-copy'],
        ['lib/hooks/chat/ChatTabNavContext', 'components/context/ChatTabNavContext'],
        ['lib/hooks/common/HeaderContext', 'components/context/HeaderContext'],
    ]) {
        out.push([frag, to]);
    }
    out.push(['lib/components/', 'components/']);
    out.push(['lib/screens/', 'screens/']);
    out.push(['@/db/', '@/lib/infra/db/']);
    out.push(['src/db/', 'src/lib/infra/db/']);
    out.push(['@/shims/aws-rn-s3-client', '@/lib/infra/aws/aws-rn-s3-client']);
    out.push(['@/shims/aws-rn-stream-collector', '@/lib/infra/aws/aws-rn-stream-collector']);
    out.push(['@/shims/aws-rn-fetch-handler', '@/lib/infra/aws/aws-rn-fetch-handler']);
    out.push(['src/shims/aws-xml-parser.js', 'shims/aws-xml-parser.js']);
    out.push(['src/shims/node-fs.js', 'shims/node-fs.js']);
    out.push(['apps/mobile/src/components/chat/message-blocks.ts', 'apps/mobile/src/lib/logic/chat/message-blocks.ts']);
    out.push(['apps/mobile/src/lib/components/', 'apps/mobile/src/components/']);
    out.push(['apps/mobile/src/lib/screens/', 'apps/mobile/src/screens/']);
    out.push(['apps/mobile/src/db/', 'apps/mobile/src/lib/infra/db/']);
    return out;
})();

const EXTS = ['.ts', '.tsx', '.js', '.jsx', '/index.ts', '/index.tsx', '/index.js'];
const SOURCE_EXT = /\.(ts|tsx|js|jsx)$/;
function resolveSpec(baseDir, spec) {
    // 目录引用（'..' / '../..' / '../..'带尾斜杠）不是模块说明符，禁止按 index.*
    // 探测成文件——否则 '../../' 会被改写成 '../../index'。
    const base = spec.split('/').pop();
    if (base === '..' || base === '.' || base === '') return null;
    const target = resolve(baseDir, spec);
    for (const ext of EXTS) {
        if (existsSync(target + ext) && statSync(target + ext).isFile()) return target + ext;
    }
    if (existsSync(target) && statSync(target).isFile()) return target;
    return null;
}

/** 对一份 HEAD 原始内容做全部内容变换，返回 (buffer, 是否有变化)。 */
function transform(headBuf, fileAbs) {
    const relPath = rel(relative(MOBILE, fileAbs));
    if (process.env.REBUILD_TRACE === relPath) console.error(`TRACE called: ${relPath}`);
    let text = headBuf.toString('utf8');
    for (const [from, to] of PAIRS) {
        if (text.includes(from)) text = text.split(from).join(to);
    }
    const substringChanged = text !== headBuf.toString('utf8');
    const fileDir = dirname(fileAbs);
    const oldSelf = [...oldToNew.entries()].find(([, n]) => n === relPath)?.[0];
    const oldDir = oldSelf != null ? join(MOBILE, dirname(oldSelf)) : fileDir;
    let out = '';
    let last = 0;
    let rewrites = 0;
    const lit = /['"](\.\.?\/[^'"]+)['"]/g;
    let m;
    while ((m = lit.exec(text)) != null) {
        const spec = m[1];
        const quote = m[0][0];
        const hadExt = /\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(spec);
        let target = resolveSpec(fileDir, spec);
        if (target == null && oldDir !== fileDir) target = resolveSpec(oldDir, spec);
        if (target == null) {
            // 目标已被移走：按移动表反查旧绝对路径（新旧两个基准位置都试——
            // 本文件可能搬过、邻居也可能搬过）。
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
        let newSpec = rel(relative(fileDir, newAbs));
        if (!newSpec.startsWith('.')) newSpec = `./${newSpec}`;
        if (!hadExt) newSpec = newSpec.replace(SOURCE_EXT, '');
        if (newSpec === spec) continue;
        out += text.slice(last, m.index) + `${quote}${newSpec}${quote}`;
        last = m.index + m[0].length;
        rewrites += 1;
    }
    if (!substringChanged && rewrites === 0) return [headBuf, false];
    if (rewrites === 0) return [Buffer.from(text, 'utf8'), true];
    out += text.slice(last);
    return [Buffer.from(out, 'utf8'), true];
}

/** 重建集合：全部在扫描面内的跟踪文件 + 移动新位置 + 仓库根两件。
 * 未被此前任何一轮碰过的文件磁盘内容就是 HEAD，直接读盘；改动过的走 git show。 */
const TRACKED = spawnSync('git', ['ls-files', '-z', 'apps/mobile'], {cwd: REPO, maxBuffer: 64 * 1024 * 1024}).stdout.toString('utf8').split('\0').filter(Boolean).map(p => rel(p).replace(/^apps\/mobile\//, ''));
const GUARD_HAND_EDIT = new Set([
    '__tests__/chat-sessions-static-guard.test.ts',
    '__tests__/lib/placement-rules.test.ts',
    '__tests__/settings-copy-static-guard.test.ts',
    '__tests__/vfs-path-usage-static-guard.test.ts',
]);
const modifiedSet = new Set(modified);
const rebuild = new Map();
for (const to of newPaths) rebuild.set(to, 'head');
for (const relPath of TRACKED) {
    if (relPath.endsWith('.snap') || GUARD_HAND_EDIT.has(relPath)) continue;
    if (oldToNew.has(relPath)) continue;
    rebuild.set(relPath, modifiedSet.has(`apps/mobile/${relPath}`) ? 'head' : 'disk');
}
for (const p of ['tools/nm-style/known-false-positives.json', 'docs/apm/RULE.md']) {
    if (modified.includes(p)) rebuild.set(`::REPO::${p}`, 'repo');
}

let count = 0;
for (const [key, source] of rebuild) {
    if (source === 'repo') {
        const repoPath = key.slice(8);
        const [buf, changed] = transform(headBuffer(repoPath), join(REPO, repoPath));
        if (changed) writeFileSync(join(REPO, repoPath), buf);
        count += 1;
        continue;
    }
    const oldPath = newToOld.get(key) ?? key;
    const head = source === 'head' ? headBuffer(`apps/mobile/${oldPath}`) : readFileSync(join(MOBILE, key));
    const [buf, changed] = transform(head, join(MOBILE, key));
    // head 源 = 此前带病运行改过的文件：磁盘内容不可信，一律以 HEAD 重放结果为准写盘；
    // disk 源 = 从未被碰过的干净文件，仅在变换确实产生变化时写。
    if (source === 'head' || changed) writeFileSync(join(MOBILE, key), buf);
    count += 1;
    if (key !== oldPath && existsSync(join(MOBILE, oldPath))) rmSync(join(MOBILE, oldPath));
}
console.log(`重建 ${count} 个文件（内容有变化者已重写，移动残留已清）`);
