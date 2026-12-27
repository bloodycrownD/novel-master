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

/** 一份快照记录（checkpoint_record 行 + 消息行指针引用对）：payload 与其指纹，外加记快照时的截断点。 */
export type CheckpointPayloadRecord = {
    readonly recordHash: string;
    readonly payload: string;
    /** 记这份快照时工作区里最大的版本号；回滚到这份快照 = 删掉比它新的版本。 */
    readonly snapshotVersion: string;
};

/** 只由 payload 决定的部分：指纹与紧凑串（去重键）。 */
export type CheckpointPayloadDigest = Pick<CheckpointPayloadRecord, "recordHash" | "payload">;

/** encode / decode 的条目：workplace 相对路径 + 该路径当时的 head 版本号（不透明字符串）。 */
export type CheckpointPayloadEntry = {
    readonly path: string;
    readonly version: string;
};
