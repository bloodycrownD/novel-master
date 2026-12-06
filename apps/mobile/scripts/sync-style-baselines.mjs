/**
 * 一次性基线路径同步（chore/mobile-layout）：nm-style 的
 * scripts/dup-signatures-baseline.json 与 tools/nm-style/known-false-positives.json
 * 里按旧路径登记的手机端条目，跟随目录归位改到新路径。只做路径子串替换，
 * 行号与裁决文本不动（文件内容纯搬迁，行号不变）。
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const FILES = [
    resolve(REPO, 'scripts/dup-signatures-baseline.json'),
    resolve(REPO, 'tools/nm-style/known-false-positives.json'),
];
const PAIRS = [
    ['apps/mobile/src/lib/components/app/create-mobile-runtime', 'apps/mobile/src/bootstrap/create-mobile-runtime'],
    ['apps/mobile/src/lib/components/app/setup-llm-fetch', 'apps/mobile/src/bootstrap/setup-llm-fetch'],
    ['apps/mobile/src/lib/components/app/reboot-waiter', 'apps/mobile/src/bootstrap/reboot-waiter'],
    ['apps/mobile/src/lib/components/app/mcp-slice', 'apps/mobile/src/bootstrap/mcp-slice'],
    ['apps/mobile/src/lib/components/app/mobile-sksp', 'apps/mobile/src/bootstrap/mobile-sksp'],
    ['apps/mobile/src/lib/components/chat/native-composer/send-button', 'apps/mobile/src/lib/logic/chat/send-button'],
    ['apps/mobile/src/lib/components/chat/native-composer/token-ranges', 'apps/mobile/src/lib/logic/chat/token-ranges'],
    ['apps/mobile/src/components/chat/message-blocks', 'apps/mobile/src/lib/logic/chat/message-blocks'],
    ...[
        'chat-conversation-update-plan', 'chat-transcript-selection-menu', 'composer-at-path', 'composer-highlight',
        'composer-send-scan', 'composer-send-state', 'composer-token-insert', 'message-edit',
        'prepare-stream-tail-html', 'snapshot-chunk-bounds', 'transcript-labels', 'transcript-stream-projection',
    ].map(stem => [`apps/mobile/src/lib/components/chat/${stem}`, `apps/mobile/src/lib/logic/chat/${stem}`]),
    ['apps/mobile/src/lib/components/agents/prompt-collapse', 'apps/mobile/src/lib/logic/agents/prompt-collapse'],
    ['apps/mobile/src/lib/components/agents/prompt-macro-input', 'apps/mobile/src/lib/logic/agents/prompt-macro-input'],
    ['apps/mobile/src/lib/components/mcp/mcp-status-label', 'apps/mobile/src/lib/logic/mcp/mcp-status-label'],
    ['apps/mobile/src/lib/components/provider/ui-labels', 'apps/mobile/src/lib/logic/provider/ui-labels'],
    ['apps/mobile/src/lib/components/skills/skill-ui', 'apps/mobile/src/lib/logic/skills/skill-ui'],
    ['apps/mobile/src/lib/components/usage-stats/format', 'apps/mobile/src/lib/logic/usage-stats/format'],
    ['apps/mobile/src/lib/components/vfs/build-front-matter-document-html', 'apps/mobile/src/lib/logic/vfs/build-front-matter-document-html'],
    ['apps/mobile/src/lib/components/vfs/file-annotate-gate', 'apps/mobile/src/lib/logic/vfs/file-annotate-gate'],
    ['apps/mobile/src/lib/manager/vfs-inclusion-cycle', 'apps/mobile/src/lib/logic/vfs/vfs-inclusion-cycle'],
    ['apps/mobile/src/lib/manager/vfs-direct-children-order', 'apps/mobile/src/lib/logic/vfs/vfs-direct-children-order'],
    ['apps/mobile/src/lib/manager/vfs-import-copy', 'apps/mobile/src/lib/logic/vfs/vfs-import-copy'],
    ['apps/mobile/src/lib/hooks/chat/ChatTabNavContext', 'apps/mobile/src/components/context/ChatTabNavContext'],
    ['apps/mobile/src/lib/hooks/common/HeaderContext', 'apps/mobile/src/components/context/HeaderContext'],
    ['apps/mobile/src/lib/components/', 'apps/mobile/src/components/'],
    ['apps/mobile/src/lib/screens/', 'apps/mobile/src/screens/'],
    ['apps/mobile/src/db/', 'apps/mobile/src/lib/infra/db/'],
    ['apps/mobile/src/shims/aws-rn-s3-client', 'apps/mobile/src/lib/infra/aws/aws-rn-s3-client'],
    ['apps/mobile/src/shims/aws-rn-stream-collector', 'apps/mobile/src/lib/infra/aws/aws-rn-stream-collector'],
    ['apps/mobile/src/shims/aws-rn-fetch-handler', 'apps/mobile/src/lib/infra/aws/aws-rn-fetch-handler'],
    ['apps/mobile/src/shims/node-fs', 'apps/mobile/shims/node-fs'],
    ['apps/mobile/src/shims/aws-xml-parser', 'apps/mobile/shims/aws-xml-parser'],
];

let touched = 0;
for (const file of FILES) {
    const before = readFileSync(file);
    let text = before.toString('utf8');
    let count = 0;
    for (const [from, to] of PAIRS) {
        if (!text.includes(from)) continue;
        count += text.split(from).length - 1;
        text = text.split(from).join(to);
    }
    if (count === 0) continue;
    writeFileSync(file, Buffer.from(text, 'utf8'));
    touched += 1;
    console.log(`  ${file.slice(REPO.length + 1)} :: ${count} 处`);
}
console.log(`同步 ${touched} 个基线文件`);
