/**
 * Message checkpoint domain models.
 *
 * @module domain/model/message-checkpoint/message-checkpoint
 */

/** Live file head for capture input（树内绝对路径 + head 版本号）。 */
export interface SessionFileHead {
    readonly path: string;
    readonly headVersion: number;
}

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
