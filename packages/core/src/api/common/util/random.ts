/**
 * Cross-platform time-ordered UUID generation (Node, RN Hermes, browsers).
 *
 * 放在 `common/` 而不是 `infra/`：它只认识 `globalThis.crypto`（标准 Web API），
 * 不认识任何基础设施（DB / fetch / fs / 平台分支）。
 *
 * @module api/common/util/random
 */

/** 生成时钟：上次用到的毫秒与同一毫秒内的序号，保证一次运行里后生成的 UUID 排在前面的之后。 */
const clock = { ms: 0, seq: 0 };

export const Random = {
    /**
     * RFC 9562 version 7 UUID：按字符串排序即按生成先后排序，分叉 / 复制时原样抄走顺序也不变。
     *
     * 前 48 位是生成的毫秒时间戳；紧跟着的 12 位是同一毫秒内的递增序号，所以一次运行里严格递增
     * （「某一刻之前生成的」和「之后生成的」之间有一条干净的界线）。其余位取自
     * `crypto.getRandomValues`，缺失时退回 `Math.random`（旧运行时，**非密码学强度**）。
     */
    uuid: (): string => {
        const ms = Math.max(Date.now(), clock.ms);
        clock.seq = ms > clock.ms ? 0 : (clock.seq + 1) & 0xfff;
        clock.ms = ms;
        const msHex = ms.toString(16).padStart(12, "0");
        const rand = new Uint8Array(8);
        if (globalThis.crypto?.getRandomValues != null) {
            globalThis.crypto.getRandomValues(rand);
        } else {
            // Last resort for legacy runtimes — IDs are not cryptographically strong.
            for (let i = 0; i < rand.length; i++) {
                rand[i] = Math.floor(Math.random() * 256);
            }
        }
        rand[0] = (rand[0]! & 0x3f) | 0x80;
        const randHex = [...rand].map((b) => b.toString(16).padStart(2, "0")).join("");
        return `${msHex.slice(0, 8)}-${msHex.slice(8)}-7${clock.seq.toString(16).padStart(3, "0")}-${randHex.slice(0, 4)}-${randHex.slice(4)}`;
    },
} as const;
