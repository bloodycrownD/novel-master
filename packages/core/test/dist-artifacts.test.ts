import assert from "node:assert/strict";
import {  existsSync  } from "node:fs";
import {  join  } from "node:path";
import {  fileURLToPath  } from "node:url";
import {  describe, it  } from "node:test";

const distRoot = join(fileURLToPath(new URL("..", import.meta.url)), "dist");

/** Paths re-exported from dist for event-bus iteration (Metro / CLI). */
const REQUIRED_DIST_FILES = [
    "internal/domain/model/compaction-conditions/compaction-conditions.schema.js",
    // events 随 core-common-merge 归位 src/api/common/events.ts（common 出口转出
    // SimpleEventBus / EventSubscription），dist 落点相应改 api/common/。
    "api/common/events.js",
] as const;

describe("core dist artifacts", () => {
    for (const rel of REQUIRED_DIST_FILES) {
        it(`dist contains ${rel}`, () => {
            assert.equal(
                existsSync(join(distRoot, rel)),
                true,
                `missing dist/${rel} — run: npm run build -w @novel-master/core`,
            );
        });
    }
});
