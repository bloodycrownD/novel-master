import assert from "node:assert/strict";
import {  readFileSync  } from "node:fs";
import {  describe, it  } from "node:test";
import * as core from "@novel-master/core";
import {  collectNamedExports  } from "./helpers/export-snapshot.js";

const snapshot = JSON.parse(readFileSync(new URL("./snapshots/main-entry-allowlist.json", import.meta.url), "utf8")) as string[];

describe("主入口 export allowlist 快照", () => {
    it("runtime named exports 与快照一致", () => {
        const actual = collectNamedExports(core as Record<string, unknown>);
        assert.deepEqual(actual, [...snapshot].sort());
    });
});
