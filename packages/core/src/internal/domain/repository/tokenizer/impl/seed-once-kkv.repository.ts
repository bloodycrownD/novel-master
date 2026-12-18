/**
 * seed-once 前半段单源：session KKV 行的「每会话每进程只真读一次 + 失败撤销
 * 登记」读法（2026-09-30 真机 12.5s 止血），prompt-whole-cache（L1 整串）与
 * token-chunk-cache（L2 分块）两条 `seedFromKkv` 的前半段逐行同构，抽到此单源。
 * 两层的 seed 后半段（灌 L1 / 灌三代环形）各自保留在调用方。
 *
 * @module domain/repo/tokenizer/impl/seed-once-kkv
 */

import { SESSION_KKV_DOMAIN_TOKEN_CHUNKS } from "@/api/model/session-kkv/session-kkv-domains.js";
import type { Logger } from "@/api/common/log/log-factory.js";
import type { SessionKkvService } from "@/api/model/session-kkv/session-kkv.js";

export const SeedOnceKkv = {
    /**
   * 读一行持久化 payload 并解析：返回解析出的条目数组；无种子可载入
   * （sessionKkv 缺省 / 已登记 / 读抛错 / 行存在但解析不出来）返回 `null`，
   * 由调用方按 0 条收口。
   *
   * **每会话每进程只真读一次**：已 seed 过的会话直接返回 `null`，连
   * `sessionKkv.get` 都不发；登记点**必须在 KKV get 之前**（先登记再
   * await），并发调用也只发一次读。登记表由调用方传入——L1/L2 是两份
   * 独立 Set（`clearForTests` 各自复位），不合并。
   *
   * **失败可重试**：读抛错、以及「行存在但解析不出来」两个失败分支都
   * **撤销登记**——登记只在「这次读确实成功，或库里确实没这一行」时才
   * 有资格留下，一次瞬时读错不该锁死整个进程内该会话的续命。「行存在
   * 但坏」时的调用方侧清理动作走 `onParseFailure` 钩子（在撤销登记**之前**
   * 调用，保持原副作用顺序）；行不存在不算失败，不撤销、不调钩子。
   *
   * warn 的 tag 与文案都由调用方传入（`log` + `warnText`），与抽取前
   * 逐字一致。
   */
    async read<T>(options: {readonly sessionKkv: SessionKkvService | null | undefined; readonly sessionId: string; readonly seededSessions: Set<string>; readonly cacheKey: string; readonly log: Logger; readonly warnText: string; readonly parse: (raw: string | null | undefined) => T[] | null; readonly onParseFailure?: () => void}): Promise<T[] | null> {
        const {sessionKkv, sessionId, seededSessions, cacheKey, log, warnText, parse} = options;
        if (sessionKkv == null) {
            return null;
        }
        if (seededSessions.has(sessionId)) {
            return null;
        }
        // 先登记再 await：并发调用也只发一次读（同一行读两遍没有意义）。
        seededSessions.add(sessionId);
        let raw: string | null;
        try {
            const read = await sessionKkv.get(sessionId, SESSION_KKV_DOMAIN_TOKEN_CHUNKS, cacheKey);
            if (!read.ok) {
                log.warn(warnText, { error: read.error });
                // 撤销登记：读失败是瞬时的，不撤销则本进程内该会话永远失去种子。
                seededSessions.delete(sessionId);
                return null;
            }
            raw = read.value;
        } catch (error) {
            log.warn(warnText, { error });
            // 撤销登记：读失败是瞬时的，不撤销则本进程内该会话永远失去种子。
            seededSessions.delete(sessionId);
            return null;
        }
        const items = parse(raw);
        if (items == null) {
            // 经 options 成员访问调用（不走解构局部名），钩子的注册位绑定对检查器可见。
            options.onParseFailure?.();
            // 只有「行存在但坏」才撤销登记：行不存在 = 该会话还没落过盘，本来就没
            // 东西可 seed，撤销等于把 seed-once 整个废掉（此后每轮都白读一次）。
            if (raw != null && raw.length > 0) {
                seededSessions.delete(sessionId);
            }
            return null;
        }
        return items;
    },
} as const;
