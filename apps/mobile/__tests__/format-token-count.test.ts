import { TokenFormat } from '@novel-master/core/common';

describe('formatTokenCount', () => {
    it('formats small counts as integers', () => {
        expect(TokenFormat.count(0)).toBe('0');
        expect(TokenFormat.count(999)).toBe('999');
    });

    it('formats thousands with K suffix', () => {
        expect(TokenFormat.count(2500)).toBe('2.5K');
        expect(TokenFormat.count(12000)).toBe('12K');
    });
});

describe('formatContextUsageLabel（badge 参数，无 ~ / estimated）', () => {
    it('shows count and ratio with percent against max tokens（2026-09-29 格式）', () => {
        expect(TokenFormat.contextUsageLabel(327, 128_000)).toBe('327 / 128k (0%)');
    });

    it('falls back to count only without max', () => {
        expect(TokenFormat.contextUsageLabel(327)).toBe('327 tokens');
    });

    it('prepends badge mark and connector when provided', () => {
        expect(
            TokenFormat.contextUsageLabel(64_000, 128_000, {
                mark: '服务商',
                connector: '=',
            }),
        ).toBe('服务商 = 64k / 128k (50%)');
        expect(
            TokenFormat.contextUsageLabel(2_345, undefined, {
                mark: '启发式',
                connector: '≈',
            }),
        ).toBe('启发式 ≈ 2.3k tokens');
    });

    it('非法 count 显示 —（不再输出 ~ 或 tokens (est.)）', () => {
        expect(TokenFormat.contextUsageLabel(Number.NaN, 128_000)).toBe('—');
        expect(
            TokenFormat.contextUsageLabel(-1, undefined, {
                mark: '服务商',
                connector: '=',
            }),
        ).toBe('服务商 = —');
    });

    it('badge 由 sourceBadge 单源产出（两档：服务商 = / 启发式 ≈）', () => {
        expect(TokenFormat.sourceBadge('provider')).toEqual({
            mark: '服务商',
            connector: '=',
        });
        expect(TokenFormat.sourceBadge('heuristic')).toEqual({
            mark: '启发式',
            connector: '≈',
        });
    });
});
