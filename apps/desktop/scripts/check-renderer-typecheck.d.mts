/**
 * check-renderer-typecheck.mjs 的声明面：脚本是 node 直跑的 mjs，不经 tsc 编译，
 * 而 test/renderer-typecheck-ratchet-identity.test.ts 直接 import 它的 parseIdentities——
 * 没有这份声明时 import 处报 TS7016（隐式 any），连带调用点铸出 TS2345。
 */

/** parseIdentities 的 Map value：身份的原始四要素与「最后一次出现」的坐标（仅供打印定位）。 */
export interface ParsedIdentity {
    file: string;
    line: number;
    column: number;
    code: string;
    message: string;
}

/**
 * 把 tsc 输出解析成错误身份集合：Map<`file: code: message`, ParsedIdentity>。
 * 身份不含行列（CR-F13）；续行（缩进行）不匹配首行形态，天然跳过；
 * 同身份重复出现时 value 被后一次覆盖。
 */
export function parseIdentities(output: string): Map<string, ParsedIdentity>;
