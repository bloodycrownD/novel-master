import type {ComposerTokenRange} from './composer-highlight';

export type ComposerTokenInsertion = {
    readonly text: string;
    readonly cursor: number;
    /**
   * 插入段内每个 token 的完整区间（含触发符，下标针对返回值 `text`；
   * 2026-10-07 胶囊确认制：引用落文时随插入一并登记，手输永不登记）。
   * 多 token 直接拼接（无连接空格）时按出现顺序逐个给出，chip 贴邻时
   * 区间首尾相接（前一颗 end == 后一颗 start）。
   */
    readonly tokenRanges: readonly ComposerTokenRange[];
};
