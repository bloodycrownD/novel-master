/**
 * 快照分片边界计算（无宿主纯模块）。
 *
 * 为什么独立成文件：这段逻辑原先住在 `ChatTranscriptWebView.tsx` 里，而统一宿主
 * `ChatConversationWebView.tsx` 也要用——新链挂在旧链宿主组件上，等于把新链的
 * 快照分片正确性绑死在旧组件的重构/删除上（r6-C4）。本模块不 import 任何宿主
 * 组件，两个宿主任意 import；旧组件保留 re-export 保兼容。
 */
import {type ChatMessageData} from '@novel-master/core/model/chat';
import {Encoding} from '@novel-master/core/common';
import type {TranscriptRow} from '../../../lib/logic/chat/ChatTranscriptBridge';

/**
 * 快照分片大小（init-busy-yield Step 6）：每片最多承载的消息数。行由消息
 * 一对一派生（一条消息至多产出一行，tool_results-only 与空消息被跳过），
 * 故「按消息分片」与「按行分片」同界——单片行数 ≤ 本常量。
 */
const SNAPSHOT_CHUNK_SIZE = 50;

/**
 * 快照分片字节预算（rollback-large-jank Step 3）：单桶累计源 content JSON
 * 尺寸上限。大消息场景即使条数未到 {@link SNAPSHOT_CHUNK_SIZE} 也切多片，
 * 避免「40 条大消息挤单片 → 单次 rows 编码大包 → web 全量重建长任务」。
 * 度量口径（C-02）：源消息 content 的 JSON 序列化串的 **UTF-8 真实字节**
 * （`TextEncoder`，全仓字节惯例同 packages/core 的 tool-output-limits），
 * 即此处的 256KB 与线上真实字节预算同尺度。注意它与 rollback.plan.messages
 * 打点的 contentBytes **不同源**——core 侧那处是 `.length`（UTF-16 code unit）
 * 口径，中文正文下约为真字节的 1/3，两者不可直接对齐读数。
 */
const SNAPSHOT_CHUNK_BYTES = 256 * 1024;

type Bounds = Array<readonly [number, number]>;
type BytesAt = (index: number) => number;
type Messages = readonly ChatMessageData[];

export namespace SnapshotChunkBounds {
    /**
   * 按源尺寸贪心分桶（rollback-large-jank Step 3）：一遍量测一遍定桶边界
   * ——逐条累计源 content JSON 的 UTF-8 真实字节，条数到上限或累计字节超预算
   * 即封桶；单条自身超预算时独占一桶（无法再细分）。返回每桶 [start, end)
   * 边界；空列表返回单空桶（chunkTotal=1，与旧单包空快照逐字节等价）。
   */
    export function planSnapshotChunkBounds(messages: Messages): Bounds {
        return planChunkBounds(messages.length, index =>
            Encoding.utf8ByteLength(JSON.stringify(messages[index]!.content)),
        );
    }

    /**
   * 流式行的分片边界（spec §2.2.2）：与 DB 行同一套 50 行 / 256KB 预算，
   * 度量口径为**整行 wire JSON** 的 UTF-8 字节（含 text/thinking/textHtml/tools），
   * 因为流式片就是这些行原样上行。空列表返回空数组（无流式行时不发空片）。
   */
    export function planRowChunkBounds(rows: readonly TranscriptRow[]): Bounds {
        if (rows.length === 0) {
            return [];
        }
        return planChunkBounds(rows.length, index =>
            Encoding.utf8ByteLength(JSON.stringify(rows[index])),
        );
    }

    function planChunkBounds(count: number, bytesAt: BytesAt): Bounds {
        const bounds: Bounds = [];
        let start = 0;
        let bytes = 0;
        for (let i = 0; i < count; i += 1) {
            const itemBytes = bytesAt(i);
            const countInBucket = i - start + 1;
            if (
                countInBucket > SNAPSHOT_CHUNK_SIZE ||
                (bytes + itemBytes > SNAPSHOT_CHUNK_BYTES && countInBucket > 1)
            ) {
                bounds.push([start, i]);
                start = i;
                bytes = 0;
            }
            bytes += itemBytes;
        }
        bounds.push([start, count]);
        return bounds;
    }
}
