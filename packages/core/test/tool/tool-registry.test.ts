import assert from "node:assert/strict";
import { Result } from "../../src/api/common/errors/result.js";
import {  describe, it  } from "node:test";
import { mountToolRegistry } from "../helpers/split-tool-registry.js";

describe("ToolRegistry", () => {
    it("registers and resolves tools", () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "test.echo",
            description: () => "echo",
            inputSchema: { type: "object", properties: { x: { type: "number" } }, required: ["x"] },
            outputSchema: { type: "object", properties: { x: { type: "number" } }, required: ["x"] },
            async run(input: { x: number }) {
                return Result.ok(input);
            },
        });

        assert.deepEqual(registry.list(), ["test.echo"]);
        assert.ok(registry.get("test.echo"));
    });

    it("same-name registration overwrites in place: the tool is replaced, list order unchanged", () => {
        const registry = mountToolRegistry();
        registry.register({ name: "first", description: () => "first", inputSchema: { type: "object", properties: {} }, async run() { return Result.ok(null); } });
        registry.register({ name: "dup", description: () => "dup", inputSchema: { type: "object", properties: {} }, async run() { return Result.ok(null); } });
        registry.register({ name: "dup", description: () => "dup2", inputSchema: { type: "object", properties: {} }, async run() { return Result.ok("replaced"); } });
        assert.deepEqual(registry.list(), ["first", "dup"]);
        assert.equal(registry.get("dup")?.description({} as never), "dup2");
    });

    it("getByNames keeps name order and skips names no longer registered (MCP tools come and go)", () => {
        const registry = mountToolRegistry();
        registry.register({ name: "a", description: () => "a", inputSchema: { type: "object", properties: {} }, async run() { return Result.ok(null); } });
        registry.register({ name: "b", description: () => "b", inputSchema: { type: "object", properties: {} }, async run() { return Result.ok(null); } });
        assert.deepEqual(registry.getByNames(["b", "gone", "a"]).map((tool) => tool.name), ["b", "a"]);
        assert.deepEqual(registry.getByNames([]), []);
    });

    it("unregisters tools", () => {
        const registry = mountToolRegistry();
        registry.register({
            name: "x",
            description: () => "x",
            inputSchema: { type: "object", properties: {} },
            async run() {
                return Result.ok(null);
            },
        });
        assert.equal(registry.unregister("x"), true);
        assert.equal(registry.get("x"), undefined);
    });
});

