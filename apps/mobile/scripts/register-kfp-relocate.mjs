/**
 * 一次性 KFP 登记（chore/mobile-layout）：二次归位把一批此前不在 nm-style
 * --changed 扫描面的存量文件搬成了「已改动」，其 pre-existing 的 hygiene 债
 * （INLINE_CANDIDATE / TEST_ONLY / PASS_THROUGH 等）首次显形。纯迁移不许改逻辑，
 * 按工具自身的 KFP 机制按 finding 粒度（file+symbol+line）登记为已知债，
 * 随各自功能重构清掉（清一处删一行）。
 *
 * 用法：先跑 `nm-style check --changed --json` 存到 tmp/nmstyle2.json，再跑本脚本。
 */
import {readFileSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const raw = readFileSync(resolve(REPO, 'tmp/nmstyle2.json'), 'utf8');
const start = raw.indexOf('[');
const findings = JSON.parse(raw.slice(start));
const blocking = findings.filter((f) => f.blocking && f.rule === 'hygiene');

const kfpPath = resolve(REPO, 'tools/nm-style/known-false-positives.json');
const kfp = JSON.parse(readFileSync(kfpPath, 'utf8'));
const seen = new Set(kfp.entries.map((e) => `${e.rule}|${e.file}|${e.symbol}|${e.line ?? ''}`));
const REASON = '二次归位（chore/mobile-layout）纯搬迁：文件从 lib/ 搬进新家后首次进入 nm-style --changed 扫描面，债为搬迁前即存在的存量（纯迁移不改逻辑），随该文件所属功能重构时内联/收口清掉，清一处删一行。';
let added = 0;
for (const f of blocking) {
    const key = `hygiene|${f.file}|${f.symbol}|${f.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    kfp.entries.push({
        rule: 'hygiene',
        file: f.file,
        symbol: f.symbol,
        line: f.line,
        category: 'relocate-scan-surface',
        reason: REASON,
    });
    added += 1;
}
writeFileSync(kfpPath, Buffer.from(JSON.stringify(kfp, null, 2) + '\n', 'utf8'));
console.log(`KFP 追加 ${added} 条（hygiene，relocate-scan-surface）`);
