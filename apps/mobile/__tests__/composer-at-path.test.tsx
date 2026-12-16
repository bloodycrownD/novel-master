/**
 * T-ATD2/3/4 / T-AT3：Mobile `@路径` token 口径（纯函数域）。
 *
 * ## Step 8 后的测试面收缩
 *
 * 本文件原先还有一段「组件层」用例（挂 `ComposerAtPathInput`，断 `init.theme`
 * 带 `tokens.selection`、打字不回写、5 行封顶 metrics、`replaceCommittedText`
 * → `setText{text, selection}`）。`ComposerAtPathInput.tsx` 随 legacy RN 转录
 * 引擎退役删除，组件没有了，这些断言全部迁到统一宿主
 * `ChatConversationWebView` 的等价用例（见 `chat-conversation-webview.test.tsx`）：
 *
 * | 原用例 | 现落点 |
 * | --- | --- |
 * | T-SC1 `init.theme.selection` | T-CU2 恢复链载荷（init 聚合 theme，含 selection 键） |
 * | 带 token 打字不丢 token（v1.5.9 回归） | M1/M6 web change 先推进基线再上抛 |
 * | 打字回流不被当成外部写入 | M4 setSelection 回声抑制 / M6 |
 * | 5 行封顶 metrics（maxHeight 122） | T-CU2 恢复链载荷的 metrics 六值 |
 * | `replaceCommittedText` → setText 带选区 | M7 命令式 `setComposerText` 带选区 |
 *
 * 留在本文件的是**纯函数域**：chat 零件成员的 token 生成 / 扫描 /
 * 候选过滤 / 活动查询（composer-at-path/composer-chips 零件已收进核心 ChatParts
 * 单例，成员名逐字——web 侧 typeahead 与 RN 侧 Picker 仍在用）。
 */
import {describe, expect, it} from '@jest/globals';
import {CoreServices} from '@novel-master/core/registry';

// composer-at-path/composer-chips 零件已收进核心 chatParts / chatAttachmentScan
// 行（成员名逐字），测试经登记表行取同一真源。
const chatParts = CoreServices.get('chatPartsService');
const chatAttachmentScan = CoreServices.get('chatAttachmentScanService');

describe('composer-at-path 纯函数域 (T-ATD* / T-AT*)', () => {
    it('T-ATD2: Picker token 为 @path；目录尾 /；扫描落库带前导 /', () => {
        const tokensResult = chatParts.tokensFromPickerSelection(['/notes'], ['/a.md']);
        if (!tokensResult.ok) throw tokensResult.error;
        const tokens = tokensResult.value;
        expect(tokens).toEqual(['@/notes/', '@/a.md']);
        const scanned = chatAttachmentScan.scanAttachments(tokens.join(' '));
        expect(scanned).toHaveLength(2);
        expect(scanned[0]!.path).toBe('/notes/');
        expect(scanned[0]!.type).toBe('dir');
        expect(scanned[1]!.path).toBe('/a.md');
        expect(scanned.every(a => a.path!.startsWith('/'))).toBe(true);
    });

    it('T-ATD3: 点选插入完整 @path', () => {
        const active = chatParts.detectQuery('见 @ab', 5);
        expect(active).not.toBeNull();
        expect(active!.query).toBe('ab');
        const tokenResult = chatParts.formatToken('/ab.md', false);
        if (!tokenResult.ok) throw tokenResult.error;
        const next = chatParts.replaceToken('见 @ab', 5, active!.start, tokenResult.value);
        expect(next.text).toBe('见 @/ab.md ');
    });

    it('findActiveAtQuery: @/a.md 无尾空格为活跃；带尾空格则关闭', () => {
        const bare = '@/a.md';
        expect(chatParts.detectQuery(bare, bare.length)).not.toBeNull();
        expect(chatParts.detectQuery(bare, bare.length)!.query).toBe('/a.md');
        expect(chatParts.detectQuery(`${bare} `, `${bare} `.length)).toBeNull();
    });

    it('T-ATD4: 删除正文 @path 后扫描为空', () => {
        expect(chatAttachmentScan.scanAttachments('看 @/a.md')).toHaveLength(1);
        expect(chatAttachmentScan.scanAttachments('看')).toHaveLength(0);
    });

    it('T-AT3: 仅 @path 扫描为 source:attach，不进状态 chip', () => {
        const scanned = chatAttachmentScan.scanAttachments('请看 @/a.md');
        expect(scanned.length).toBeGreaterThan(0);
        expect(scanned.every(a => a.source === 'attach')).toBe(true);
        const {status, attach} = chatParts.partition(scanned);
        expect(status).toHaveLength(0);
        expect(attach).toHaveLength(scanned.length);
    });
});
