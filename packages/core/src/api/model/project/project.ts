/**
 * Chat project model.
 *
 * @module api/model/project/project
 */

import { Random } from "@/api/common/util/random.js";

/** A novel/chat project container for sessions and template VFS. */
export class Project {
    readonly id: string;
    readonly name: string;
    readonly createdAtMs: number;
    readonly updatedAtMs: number;
    /** 软删除标记；null = 在用。 */
    readonly deletedAtMs?: number | null;

    /** 新建一行：id 现生成，创建与更新时间都取 now。 */
    constructor(name: string, now?: number);
    /** 已有的一行：库里的行，或由它改出来的行。 */
    constructor(id: string, name: string, createdAtMs: number, updatedAtMs: number, deletedAtMs?: number | null);
    constructor(idOrName: string, nameOrNow?: string | number, createdAtMs?: number, updatedAtMs?: number, deletedAtMs?: number | null) {
        if (typeof nameOrNow === "string") {
            this.id = idOrName;
            this.name = nameOrNow;
            this.createdAtMs = createdAtMs!;
            this.updatedAtMs = updatedAtMs!;
            this.deletedAtMs = deletedAtMs ?? null;
            return;
        }
        const now = nameOrNow ?? Date.now();
        this.id = Random.uuid();
        this.name = idOrName;
        this.createdAtMs = now;
        this.updatedAtMs = now;
        this.deletedAtMs = null;
    }
}
