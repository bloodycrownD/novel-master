/**
 * 紧凑检查点记录的 payload 编解码与记录指纹。
 *
 * payload 是「一棵会话 workplace 树状态」的紧凑串：条目按路径排序、以 \x1E 分隔，
 * 每条目为 `version\x1F相对路径`。路径只含树内相对段，转义集 = 控制字符 ∪ `%`：
 * `%` → `%25`、`\x1E` → `%1E`、`\x1F` → `%1F`（`%` 是合法文件名字符且 zip 导入链
 * 不经过 EntryNameValidator，不转义它会让「%41」往返变成「A」）。读侧单遍从左到右
 * 扫描，只还原转义集内的三种形态、其余字符原样保留——编码与解码双向均有定义，
 * 字面 `%25xx` 还原为 `%25xx` 后不再二次解码（spec S-5）。
 *
 * record_hash 只对 payload 计算，不含任何会话标识：同一棵树只存一份
 * checkpoint_record 行，锚点行引用它（去重发生在 payload 完全相同的记录之间）。
 *
 * @module domain/message-checkpoint/logic/checkpoint-payload
 */

import { Hash } from "@/common/hash.js";

/** 条目分隔符（记录分隔符 RS）。 */
const ENTRY_SEP = "\x1E";
/** 条目内 version 与路径的分隔符（单元分隔符 US）。 */
const FIELD_SEP = "\x1F";

/** 路径转义集：控制字符 ∪ `%`。 */
// eslint-disable-next-line no-control-regex -- RS/US 控制字符是 payload 协议分隔符本身（转义集的核心成员，见模块头注）
const ESCAPE_RE = /%|\x1E|\x1F/g;
const ESCAPES: Readonly<Record<string, string>> = { "%": "%25", "\x1E": "%1E", "\x1F": "%1F" };

/** 解码只还原转义集内的三种形态；未登记的 `%XX` 原样保留。 */
const UNESCAPE_RE = /%(25|1E|1F)/g;
const UNESCAPES: Readonly<Record<string, string>> = { "%25": "%", "%1E": ENTRY_SEP, "%1F": FIELD_SEP };

/** encode 的产出：payload 与其指纹（checkpoint_record 行 + 锚点行引用对）。 */
export type CheckpointPayloadRecord = {
    readonly recordHash: string;
    readonly payload: string;
};

/** encode / decode 的条目：workplace 相对路径 + 该路径当时的 head 版本号。 */
export type CheckpointPayloadEntry = {
    readonly path: string;
    readonly version: number;
};

export const CheckpointPayload = {
    /**
   * 把树状态条目编码成 payload + record_hash。
   *
   * 条目按**转义后的存储串**排序——同树必同串、同串必同 hash（去重键的唯一性
   * 由编码的确定性保证，排序口径无所谓优劣、全库一致即可）。
   */
    encode(entries: ReadonlyArray<CheckpointPayloadEntry>): CheckpointPayloadRecord {
        const items = entries.map((entry) => `${entry.version}${FIELD_SEP}${entry.path.replace(ESCAPE_RE, (ch) => ESCAPES[ch] ?? ch)}`).sort();
        const payload = items.join(ENTRY_SEP);
        return { recordHash: Hash.sha256Hex(payload), payload };
    },

    /**
   * 单遍解码 payload：命中转义集内的 `%XX` 才还原对应字节，其余字符原样保留。
   *
   * 空串与缺 version 前缀的残缺条目按丢弃处理——锚点行指向的记录行由写入方在
   * 同一事务保证自洽，残缺只可能来自库外改动，不参与恢复。
   */
    decode(payload: string): ReadonlyArray<CheckpointPayloadEntry> {
        if (payload.length === 0) {
            return [];
        }
        const entries: CheckpointPayloadEntry[] = [];
        for (const item of payload.split(ENTRY_SEP)) {
            const sepAt = item.indexOf(FIELD_SEP);
            if (sepAt <= 0) {
                continue;
            }
            const version = Number.parseInt(item.slice(0, sepAt), 10);
            if (!Number.isInteger(version) || version < 0) {
                continue;
            }
            entries.push({ version, path: item.slice(sepAt + 1).replace(UNESCAPE_RE, (m) => UNESCAPES[m] ?? m) });
        }
        return entries;
    },
} as const;
