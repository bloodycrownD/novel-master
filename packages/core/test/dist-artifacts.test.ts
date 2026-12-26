import assert from "node:assert/strict";
import {  existsSync  } from "node:fs";
import {  join  } from "node:path";
import {  fileURLToPath  } from "node:url";
import {  describe, it  } from "node:test";

const distRoot = join(fileURLToPath(new URL("..", import.meta.url)), "dist");

/** Paths re-exported from dist for event-bus iteration (Metro / CLI). */
const REQUIRED_DIST_FILES = [
    "internal/domain/model/compaction-conditions/compaction-conditions.schema.js",
    // events 随 core-common-merge 归位后又目录化：现居 src/api/common/events/simple-event-bus.ts
    // （common 出口转出 SimpleEventBus / EventSubscription），dist 落点相应为
    // api/common/events/simple-event-bus.js（2026-12-26 对账重建后的 dist 现状）。
    "api/common/events/simple-event-bus.js",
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
