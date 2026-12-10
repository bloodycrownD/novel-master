/**
 * 金样值测试（T9 mobile 半件，service-rules §一表 24 / 边界①）：SmartSortHighlight
 * 是手机端本地展示拷贝（lib/logic/smart-sort/split-smart-sort-highlight-segments.ts），
 * 固定输入断言固定输出，锁三条语义防漂移——原生偏移不漂移 / 零宽匹配不进段不推进 /
 * 尾段省略。
 */
import {SmartSortHighlight} from '@/lib/logic/smart-sort/split-smart-sort-highlight-segments';

describe('SmartSortHighlight.splitSegments 金样', () => {
    test('普通段/匹配段按原生偏移交替切分', () => {
        expect(SmartSortHighlight.splitSegments('abcXdefXgh', [
            {index: 3, text: 'X'},
            {index: 7, text: 'X'},
        ])).toEqual([
            {text: 'abc', matched: false},
            {text: 'X', matched: true},
            {text: 'def', matched: false},
            {text: 'X', matched: true},
            {text: 'gh', matched: false},
        ]);
    });

    test('重复匹配文本不漂移：按偏移不按 indexOf 重查', () => {
        expect(SmartSortHighlight.splitSegments('aaaa', [
            {index: 0, text: 'aa'},
            {index: 2, text: 'aa'},
        ])).toEqual([
            {text: 'aa', matched: true},
            {text: 'aa', matched: true},
        ]);
    });

    test('零宽匹配：不产生空匹配段、不推进游标', () => {
        expect(SmartSortHighlight.splitSegments('abc', [{index: 2, text: ''}])).toEqual([
            {text: 'ab', matched: false},
            {text: 'c', matched: false},
        ]);
    });

    test('匹配正好到文本末尾：不补尾段', () => {
        expect(SmartSortHighlight.splitSegments('abc', [{index: 1, text: 'bc'}])).toEqual([
            {text: 'a', matched: false},
            {text: 'bc', matched: true},
        ]);
    });

    test('无匹配：整段原文单段返回', () => {
        expect(SmartSortHighlight.splitSegments('abc', [])).toEqual([{text: 'abc', matched: false}]);
    });
});
