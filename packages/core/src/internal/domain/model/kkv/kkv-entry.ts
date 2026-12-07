/**
 * KKV entry model.
 *
 * @module domain/model/kkv/kkv-entry
 */

/** A module-scoped key-value row. */
export interface KkvEntry {
    readonly module: string;
    readonly key: string;
    readonly value: string;
}
