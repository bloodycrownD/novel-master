/**
 * 金样值测试（T9 mobile 半件，service-rules §一表 25 / 边界①）：PatternInput 是
 * 手机端本地展示拷贝（lib/logic/smart-sort/parse-pattern-input.ts），没有核心
 * 单测兜底——固定输入断言固定输出，锁拷贝语义防漂移（bare / 字面量 / 转义斜杠 /
 * 各类劣化回退 / format→parse 往返无损）。
 */
import {PatternInput} from '@/lib/logic/smart-sort/parse-pattern-input';

describe('PatternInput.parse 金样', () => {
    test('不以 / 开头：整串当裸 pattern', () => {
        expect(PatternInput.parse('第(\\d+)章')).toEqual({pattern: '第(\\d+)章', flags: ''});
    });

    test('/pattern/flags 字面量：拆出 pattern 与 flags', () => {
        expect(PatternInput.parse('/第(\\d+)章/i')).toEqual({pattern: '第(\\d+)章', flags: 'i'});
        expect(PatternInput.parse('/abc/gi')).toEqual({pattern: 'abc', flags: 'gi'});
    });

    test('空 flags 字面量：flags 为空串', () => {
        expect(PatternInput.parse('/abc/')).toEqual({pattern: 'abc', flags: ''});
    });

    test('body 内转义斜杠（\\/）留在 pattern 里', () => {
        expect(PatternInput.parse('/a\\/b/i')).toEqual({pattern: 'a\\/b', flags: 'i'});
    });

    test('flags 非法（q 不在 gimsuy）：整串劣化为裸 pattern', () => {
        expect(PatternInput.parse('/x/q')).toEqual({pattern: '/x/q', flags: ''});
    });

    test('空 body（//）：劣化为裸 pattern', () => {
        expect(PatternInput.parse('//')).toEqual({pattern: '//', flags: ''});
    });

    test('未闭合（/x）：劣化为裸 pattern', () => {
        expect(PatternInput.parse('/x')).toEqual({pattern: '/x', flags: ''});
    });

    test('body 内未转义斜杠（/a/b/i）：劣化为裸 pattern', () => {
        expect(PatternInput.parse('/a/b/i')).toEqual({pattern: '/a/b/i', flags: ''});
    });

    test('flags 重复字符（gg）：劣化为裸 pattern', () => {
        expect(PatternInput.parse('/abc/gg')).toEqual({pattern: '/abc/gg', flags: ''});
    });
});

describe('PatternInput.format 金样', () => {
    test('无斜杠 pattern：原样包成字面量', () => {
        expect(PatternInput.format('第(\\d+)章', 'i')).toBe('/第(\\d+)章/i');
    });

    test('空 flags：仍渲染 /pattern/ 回显形态', () => {
        expect(PatternInput.format('第(\\d+)章', '')).toBe('/第(\\d+)章/');
    });

    test('pattern 内未转义斜杠：format 时补 \\/ 转义', () => {
        expect(PatternInput.format('a/b', '')).toBe('/a\\/b/');
    });

    test('format → parse 往返语义无损（斜杠 pattern 保留转义形态、无斜杠逐字还原）', () => {
        // 含斜杠 pattern：format 补的 \/ 在 parse 后保留（'a/b' 与 'a\\/b' 正则等价，字符串形态带转义）。
        expect(PatternInput.parse(PatternInput.format('a/b', 'i'))).toEqual({pattern: 'a\\/b', flags: 'i'});
        expect(PatternInput.parse(PatternInput.format('a\\/b', 'i'))).toEqual({pattern: 'a\\/b', flags: 'i'});
        expect(PatternInput.parse(PatternInput.format('第(\\d+)章', ''))).toEqual({pattern: '第(\\d+)章', flags: ''});
    });
});
