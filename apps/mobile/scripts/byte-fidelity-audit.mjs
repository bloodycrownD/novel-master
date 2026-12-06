/**
 * 一次性字节保真核对（chore/mobile-layout）：
 * 对每个「重命名」与「改动」文件，把 HEAD 版本与工作区版本的每一行里的
 * 含斜杠引号串打码成 QPATH 后做多重集合比对。本次搬迁只允许改路径字符串
 * （都在引号串里），打码后仍不等的行即真内容差异，逐行点名。
 * 手工语义改写的守卫 / 文档 / 测试断言文件不参与机械核对。
 */
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';

const REPO = 'D:/worktree/migrate';
const run = (args, max = 256 * 1024 * 1024) => execFileSync('git', args, {cwd: REPO, maxBuffer: max}).toString('utf8');

/** 与 rebuild-from-head.mjs 同源的移动表（对旧路径施用得到新路径）。 */
const PATH_PAIRS = [
    ['src/lib/components/app/create-mobile-runtime', 'src/bootstrap/create-mobile-runtime'],
    ['src/lib/components/app/setup-llm-fetch', 'src/bootstrap/setup-llm-fetch'],
    ['src/lib/components/app/reboot-waiter', 'src/bootstrap/reboot-waiter'],
    ['src/lib/components/app/mcp-slice', 'src/bootstrap/mcp-slice'],
    ['src/lib/components/app/mobile-sksp', 'src/bootstrap/mobile-sksp'],
    ['src/lib/components/chat/native-composer/send-button', 'src/lib/logic/chat/send-button'],
    ['src/lib/components/chat/native-composer/token-ranges', 'src/lib/logic/chat/token-ranges'],
    ...[
        'chat-conversation-update-plan', 'chat-transcript-selection-menu', 'composer-at-path', 'composer-highlight',
        'composer-send-scan', 'composer-send-state', 'composer-token-insert', 'message-blocks', 'message-edit',
        'prepare-stream-tail-html', 'snapshot-chunk-bounds', 'transcript-labels', 'transcript-stream-projection',
    ].map(stem => [`src/lib/components/chat/${stem}`, `src/lib/logic/chat/${stem}`]),
    ['src/lib/components/agents/prompt-collapse', 'src/lib/logic/agents/prompt-collapse'],
    ['src/lib/components/agents/prompt-macro-input', 'src/lib/logic/agents/prompt-macro-input'],
    ['src/lib/components/mcp/mcp-status-label', 'src/lib/logic/mcp/mcp-status-label'],
    ['src/lib/components/provider/ui-labels', 'src/lib/logic/provider/ui-labels'],
    ['src/lib/components/skills/skill-ui', 'src/lib/logic/skills/skill-ui'],
    ['src/lib/components/usage-stats/format', 'src/lib/logic/usage-stats/format'],
    ['src/lib/components/vfs/build-front-matter-document-html', 'src/lib/logic/vfs/build-front-matter-document-html'],
    ['src/lib/components/vfs/file-annotate-gate', 'src/lib/logic/vfs/file-annotate-gate'],
    ['src/lib/manager/vfs-inclusion-cycle', 'src/lib/logic/vfs/vfs-inclusion-cycle'],
    ['src/lib/manager/vfs-direct-children-order', 'src/lib/logic/vfs/vfs-direct-children-order'],
    ['src/lib/manager/vfs-import-copy', 'src/lib/logic/vfs/vfs-import-copy'],
    ['src/lib/hooks/chat/ChatTabNavContext', 'src/components/context/ChatTabNavContext'],
    ['src/lib/hooks/common/HeaderContext', 'src/components/context/HeaderContext'],
    ['src/lib/screens/', 'src/screens/'],
    ['src/lib/components/', 'src/components/'],
    ['src/db/', 'src/lib/infra/db/'],
    ['src/shims/node-fs', 'shims/node-fs'],
    ['src/shims/aws-xml-parser', 'shims/aws-xml-parser'],
    ['src/shims/aws-rn-', 'src/lib/infra/aws/aws-rn-'],
];
const oldToNew = (p) => {
    for (const [from, to] of PATH_PAIRS) {
        if (p.startsWith(from)) return to + p.slice(from.length);
    }
    return null;
};

const HAND = /chat-sessions-static-guard\.test\.ts|lib\/placement-rules\.test\.ts|settings-copy-static-guard\.test\.ts|vfs-path-usage-static-guard\.test\.ts|new-skill-modal-contract\.test\.ts|SKILL\.md/;
const maskLine = (line) => line.replace(/(['"])[^'"\n]*\/[^'"\n]*\1/g, '$1QPATH$1');
const maskMultiset = (text) => {
    const counts = new Map();
    for (const line of text.split('\n')) {
        const masked = maskLine(line);
        if (masked.trim() === '') continue;
        counts.set(masked, (counts.get(masked) ?? 0) + 1);
    }
    return counts;
};
const headOf = (repoRel) => run(['show', `HEAD:${repoRel}`]);
const diskOf = (repoRel) => readFileSync(`${REPO}/${repoRel}`, 'utf8');
function diffMultiset(a, b) {
    const extra = [];
    const missing = [];
    for (const [line, n] of b) for (let i = 0; i < n - (a.get(line) ?? 0); i++) extra.push(line);
    for (const [line, n] of a) for (let i = 0; i < n - (b.get(line) ?? 0); i++) missing.push(line);
    return {extra, missing};
}

const status = run(['status', '--porcelain', '-z']);
const deleted = [];
const modified = [];
for (const record of status.split('\0')) {
    if (record.length < 4) continue;
    const xy = record.slice(0, 2).trim();
    const p = record.slice(3).replaceAll('\\', '/');
    if (!p.startsWith('apps/mobile/')) continue;
    if (xy === 'D') deleted.push(p.replace(/^apps\/mobile\//, ''));
    else if (xy !== '??') modified.push(p);
}

let checked = 0;
let clean = 0;
const findings = [];
for (const oldRel of deleted) {
    const newRel = oldToNew(oldRel);
    if (newRel == null) {
        findings.push([`未识别的移动对: ${oldRel}`, {extra: [], missing: []}]);
        continue;
    }
    const d = diffMultiset(maskMultiset(headOf(`apps/mobile/${oldRel}`)), maskMultiset(diskOf(`apps/mobile/${newRel}`)));
    checked += 1;
    if (d.extra.length === 0 && d.missing.length === 0) clean += 1;
    else findings.push([`${oldRel} → ${newRel}`, d]);
}
for (const p of modified) {
    if (HAND.test(p) || p.endsWith('.snap')) continue;
    const d = diffMultiset(maskMultiset(headOf(p)), maskMultiset(diskOf(p)));
    checked += 1;
    if (d.extra.length === 0 && d.missing.length === 0) clean += 1;
    else findings.push([p, d]);
}
console.log(`核对 ${checked} 个文件（移动对按 HEAD旧路径 vs 磁盘新路径），含斜杠引号串打码后逐行多重集合比对`);
console.log(`干净（仅路径 token 变化）: ${clean}`);
console.log(`有真内容差异的文件: ${findings.length}`);
for (const [file, d] of findings) {
    console.log(`--- ${file}`);
    for (const line of d.missing.slice(0, 3)) console.log(`  HEAD: ${line.trim().slice(0, 130)}`);
    for (const line of d.extra.slice(0, 3)) console.log(`  工作: ${line.trim().slice(0, 130)}`);
}
