/**
 * T-MS3（启发式 token 估算重构）：service/logic/bootstrap 层模块图不含分词器
 * 驱动包——两个驱动包（tokenizer-driver-node / tokenizer-driver-rn）随分词器
 * 整体退役，实时估算改走 core 公共估算件（TokenFeatureBuckets.estimateRaw）
 * 与会话统计下发的 rates；注册链（create-mobile-runtime 的 TokenizerRnRegister）
 * 与 `/encoding` 子路径消费一并删除。
 *
 * 手法同旧守卫（tokenizer-convergence T-T10）：读源码字符串匹配（注释里的出现
 * 同样算数，比 import 语句锚定更严）。三层自检保证守卫自身有牙：
 * ① 夹具自检——lib/service、lib/logic、src/bootstrap 必须扫到源文件（目录写错
 *    不会静默绿）；
 * ② 检测器自检——把带驱动包说明符的合成文本喂给同一检测器必须命中（正则写错
 *    导致零命中时这里先红）；
 * ③ 判定自检——退役后真实源码零命中（任何残留都算违例）。
 */
import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

/** 驱动包说明符（两个包、含子路径段）。 */
const DRIVER_SPECIFIER_RE = /@novel-master\/tokenizer-driver-(?:rn|node)[A-Za-z0-9_\-./]*/g;

/** 扫描范围：service 层 + logic 层 + bootstrap（原驱动注册与 `/encoding` 消费点所在）。 */
const SCAN_DIRS: readonly string[] = [
    join(__dirname, '..', 'src', 'lib', 'service'),
    join(__dirname, '..', 'src', 'lib', 'logic'),
    join(__dirname, '..', 'src', 'bootstrap'),
];
const SRC_ROOT = join(__dirname, '..', 'src');

// nm-style: keep-local — 递归收集器需要名字才能自引用，无法内联进 flatMap。
/** 递归收集目录下全部 .ts/.tsx 源文件。 */
function collectSourceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            out.push(...collectSourceFiles(full));
        } else if (/\.(ts|tsx)$/.test(entry)) {
            out.push(full);
        }
    }
    return out;
}

/** 检测器本体（与扫描用例共用同一正则）：返回文本里的全部驱动包说明符。 */
function findDriverSpecifiers(src: string): string[] {
    return [...src.matchAll(DRIVER_SPECIFIER_RE)].map(match => match[0]);
}

describe('tokenizer-driver import guard（T-MS3：驱动包退役后零残留）', () => {
    it('检测器自检：带驱动包说明符的文本必须命中（守卫有牙）', () => {
        for (const specifier of [
            'import {TokenizerRnRegister} from \'@novel-master/tokenizer-driver-rn/native\';',
            'import {Encoding} from \'@novel-master/tokenizer-driver-rn/encoding\';',
            'from "@novel-master/tokenizer-driver-node"',
        ]) {
            expect(findDriverSpecifiers(specifier)).toHaveLength(1);
        }
        // 非驱动包说明符不误伤（core / 无关包名）。
        expect(findDriverSpecifiers('import {TokenFeatureBuckets} from \'@novel-master/core/common\';')).toEqual([]);
    });

    it('lib/service、lib/logic 与 bootstrap 层模块图不含分词器驱动包（任何子路径）', () => {
        const files = SCAN_DIRS.flatMap(collectSourceFiles);
        // 夹具自检①：目录挪位导致扫空时，守卫必须红而不是静默绿。
        expect(files.length).toBeGreaterThan(0);

        const violations: string[] = [];
        for (const file of files) {
            for (const specifier of findDriverSpecifiers(readFileSync(file, 'utf8'))) {
                violations.push(`${relative(SRC_ROOT, file)} 引了 ${specifier}（驱动包已随分词器退役；实时估算走 core TokenFeatureBuckets + 会话统计 rates）`);
            }
        }
        expect(violations).toEqual([]);
    });
});
