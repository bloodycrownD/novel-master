/**
 * Message checkpoint domain models.
 *
 * @module domain/model/message/message-checkpoint
 */

/** Live file head for capture input（树内绝对路径 + head 版本号；无版本为 null）。 */
export interface SessionFileHead {
    readonly path: string;
    readonly headVersion: string | null;
}

/** encode / decode 的条目：workplace 相对路径 + 该路径当时的 head 版本号（不透明字符串）。 */
export type CheckpointPayloadEntry = {
    readonly path: string;
    readonly version: string;
};
