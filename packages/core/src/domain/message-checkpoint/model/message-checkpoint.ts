/**
 * Message checkpoint domain models.
 *
 * @module domain/message-checkpoint/model/message-checkpoint
 */

/** Live file head for capture input（树内绝对路径 + head 版本号）。 */
export interface SessionFileHead {
    readonly path: string;
    readonly headVersion: number;
}
