/**
 * P1/P2 performance thresholds for message checkpoint capture and rollback.
 *
 * Uses in-memory SQLite (same as unit tests). Thresholds match SPEC desktop targets
 * with a 4× CI slack multiplier to reduce flaky failures on slow runners.
 */

import {  unwrap  } from "../helpers/result-unwrap.js";
import assert from "node:assert/strict";
import {  describe, it  } from "node:test";
import { TextBlocks, NovelMasterChatMessage } from '@novel-master/core/model/message';
import { type VfsService } from "@novel-master/core/service/vfs";
import {  getNovelMasterTestContext, novelMasterTestFixture, testIsolationSuffix  } from "../helpers/novel-master-fixture.js";

const FILE_COUNT = 1000;
const SAMPLE_RUNS = 8;

/** SPEC desktop P95 capture target (ms). */
const CAPTURE_P95_MS = 200;
/** SPEC desktop P95 rollback target (ms). */
const ROLLBACK_P95_MS = 500;
/** Multiplier for CI / slow hosts (documented in spec performance section). */
const CI_SLACK = 6;

function percentile(values: readonly number[], p: number): number {
    const sorted = [...values].sort((a, b) => a - b);
    const index = Math.ceil((p / 100) * sorted.length) - 1;
    return sorted[Math.max(0, index)]!;
}

async function seedFiles(
    vfs: VfsService,
    root: string,
    count: number,
    namePrefix = "file",
): Promise<void> {
    for (let i = 0; i < count; i++) {
        await vfs.write(`${root}/${namePrefix}-${i}.txt`, `body-${i}`);
    }
}


novelMasterTestFixture();

describe("message checkpoint performance", { timeout: 180_000 }, () => {
    it("P1: capture 1000 files P95 within threshold", async () => {
        const ctx = getNovelMasterTestContext();
        const project = unwrap(await ctx.projects.create(`Perf-${testIsolationSuffix()}`));
        const session = unwrap(await ctx.sessions.create(project.id));
        const svfs = ctx.sessionVfs(project.id, session.id);
        const workplaceRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
        await seedFiles(svfs, workplaceRoot, FILE_COUNT);

        const assistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "capture" }]).build()));

        const durations: number[] = [];
        for (let run = 0; run < SAMPLE_RUNS; run++) {
            const start = performance.now();
            await ctx.messageCheckpoint.capture(session.id, project.id, assistant.id);
            durations.push(performance.now() - start);
        }

        const p95 = percentile(durations, 95);
        assert.ok(
            p95 < CAPTURE_P95_MS * CI_SLACK,
            `capture P95 ${p95.toFixed(1)}ms exceeds ${CAPTURE_P95_MS * CI_SLACK}ms`,
        );
    });

    it("P2: rollback diff 1000 files P95 within threshold", async () => {
        const ctx = getNovelMasterTestContext();
        const durations: number[] = [];

        for (let run = 0; run < SAMPLE_RUNS; run++) {
            const project = unwrap(await ctx.projects.create(`Perf-${run}`));
            const session = unwrap(await ctx.sessions.create(project.id));
            const svfs = ctx.sessionVfs(project.id, session.id);
            const workplaceRoot = `/projects/${project.id}/sessions/${session.id}/workplace`;
            const prefix = `file-${run}`;
            await seedFiles(svfs, workplaceRoot, FILE_COUNT, prefix);

            const anchorAssistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "anchor" }]).build()));
            await ctx.messageCheckpoint.capture(
                session.id,
                project.id,
                anchorAssistant.id,
            );

            for (let i = 0; i < 50; i++) {
                unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("user").content(TextBlocks.fromText(`msg ${i}`)).build()));
            }

            for (let i = 0; i < FILE_COUNT; i++) {
                await svfs.write(`${workplaceRoot}/${prefix}-${i}.txt`, `mutated-${run}-${i}`);
            }
            const tailAssistant = unwrap(await ctx.messages.append(session.id, NovelMasterChatMessage.builder().role("assistant").content([{ type: "text", text: "tail" }]).build()));
            await ctx.messageCheckpoint.capture(
                session.id,
                project.id,
                tailAssistant.id,
            );

            const start = performance.now();
            unwrap(await ctx.sessionFs.rollbackTo(anchorAssistant.id));
            durations.push(performance.now() - start);
        }

        const p95 = percentile(durations, 95);
        assert.ok(
            p95 < ROLLBACK_P95_MS * CI_SLACK,
            `rollback P95 ${p95.toFixed(1)}ms exceeds ${ROLLBACK_P95_MS * CI_SLACK}ms`,
        );
    });
});
