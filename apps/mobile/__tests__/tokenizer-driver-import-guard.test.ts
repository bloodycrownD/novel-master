/**
 * T-T10（tokenizer-convergence Step 6，mobile 半边）：service 层模块图守卫——
 * lib/service 与 lib/logic 不得引驱动包内部子路径，计数与取消一律只面对
 * manager / service 契约（runtime.tokenCounters）。desktop 半边在
 * apps/desktop/test/chat-prompt-tokens.test.ts（desktop services 现状零驱动包
 * 引用，整目录禁掉）；mobile 的 stream-token-estimator（2026-12-08 布局搬迁：
 * service/chat → logic/chat，扫描范围跟随搬家）经 `/encoding` 子路径
 * 消费 EncodingCache / Encoding.resolveWithFallback（spec 最终结构明示保留），
 * 所以走白名单式：注册入口（主入口与 Metro 侧 `/native`）+ `/android-native-bridge`
 * + `/encoding` 放行，其余子路径（impl 深引等）全禁。
 *
 * 手法同 chat-sessions-static-guard.test.ts：读源码字符串匹配（注释里的出现
 * 同样算数，比 import 语句锚定更严）。三层自检保证守卫自身有牙：
 * ① 夹具自检——lib/service 与 lib/logic 必须扫到源文件（目录写错不会静默绿）；
 * ② 检测器自检——现状必须检出 stream-token-estimator 的 `/encoding` 引用
 *    （包名/正则写错导致零命中时这里先红）；
 * ③ 判定自检——白名单条目的超串（`/encoding/xxx` 深引）必须判禁。
 */
import {readdirSync, readFileSync, statSync} from 'fs';
import {join, relative} from 'path';
import {describe, expect, it} from '@jest/globals';

const DRIVER_PKG = '@novel-master/tokenizer-driver-rn';
/** 源码文本里驱动包说明符的完整形态（含子路径段；`-node` 包不匹配）。 */
const DRIVER_SPECIFIER_RE = /@novel-master\/tokenizer-driver-rn[A-Za-z0-9_\-./]*/g;
/** 白名单：spec.md:377「注册入口与 android-native-bridge/encoding 白名单除外」。 */
const ALLOWED_SPECIFIERS: readonly string[] = [
    DRIVER_PKG,
    `${DRIVER_PKG}/native`,
    `${DRIVER_PKG}/android-native-bridge`,
    `${DRIVER_PKG}/encoding`,
];

/** 扫描范围：service 层 + logic 层——T-T10 锚点 stream-token-estimator 已随布局从 service/chat 搬到 logic/chat，范围跟随搬家只换路径。 */
const SERVICE_DIRS: readonly string[] = [
    join(__dirname, '..', 'src', 'lib', 'service'),
    join(__dirname, '..', 'src', 'lib', 'logic'),
];
const LIB_ROOT = join(__dirname, '..', 'src', 'lib');

/** 白名单判定：说明符与条目全等才放行（前缀匹配会把 `/encoding/xxx` 深引误放行）。 */
function isAllowedDriverSpecifier(specifier: string): boolean {
    return ALLOWED_SPECIFIERS.includes(specifier);
}

/** 递归收集 service / logic 层全部 .ts/.tsx 源文件。 */
function collectServiceFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        const full = join(dir, entry);
        if (statSync(full).isDirectory()) {
            out.push(...collectServiceFiles(full));
        } else if (/\.(ts|tsx)$/.test(entry)) {
            out.push(full);
        }
    }
    return out;
}

describe('tokenizer-driver import guard（T-T10 mobile）', () => {
    it('判定自检：白名单条目的超串必须判禁（守卫有牙）', () => {
        for (const specifier of ALLOWED_SPECIFIERS) {
            expect(isAllowedDriverSpecifier(specifier)).toBe(true);
        }
        for (const deep of [
            `${DRIVER_PKG}/impl/counter-shared`,
            `${DRIVER_PKG}/encoding/encoding-cache`,
            `${DRIVER_PKG}/register`,
        ]) {
            expect(isAllowedDriverSpecifier(deep)).toBe(false);
        }
    });

    it('lib/service 与 lib/logic 层模块图不含驱动包内部子路径（注册入口与 android-native-bridge/encoding 白名单除外）', () => {
        const files = SERVICE_DIRS.flatMap(collectServiceFiles);
        // 夹具自检①：service/logic 层挪位导致扫空时，守卫必须红而不是静默绿。
        expect(files.length).toBeGreaterThan(0);

        const violations: string[] = [];
        let whitelistHits = 0;
        for (const file of files) {
            const src = readFileSync(file, 'utf8');
            for (const match of src.matchAll(DRIVER_SPECIFIER_RE)) {
                if (isAllowedDriverSpecifier(match[0])) {
                    // 检测器自检②的锚点：现状恰是 stream-token-estimator 的
                    // `/encoding` 引用；零命中说明正则或包名写错。
                    whitelistHits += 1;
                } else {
                    violations.push(
                        `${relative(LIB_ROOT, file)} 引了 ${match[0]}（service/logic 层只面对 manager / service 契约；白名单 = 注册入口 + /android-native-bridge + /encoding）`,
                    );
                }
            }
        }
        expect(whitelistHits).toBeGreaterThan(0);
        expect(violations).toEqual([]);
    });
});
