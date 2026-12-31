import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AppError } from "../../src/api/common/errors/app-error.js";
import type { Result } from "../../src/api/common/errors/result.js";
import { ModelIdFormat } from "../../src/api/model/provider/model-id-format.js";
import { SkillFrontMatterParser } from "../../src/api/model/skills/skill-front-matter.js";
import { skillFrontMatterSchema } from "../../src/api/model/skills/skill.schema.js";
import { CloudSyncStatusParser } from "../../src/internal/domain/component/cloud-sync/cloud-sync-status-parser.js";
import { VfsRuleCodec } from "../../src/internal/domain/component/vfs/vfs-rule-codec.js";
import { compactionConditionsSchema } from "../../src/internal/domain/model/compaction-conditions/compaction-conditions.schema.js";
import { ModelSettingsJson } from "../../src/internal/domain/model/provider/model-settings-from-json.js";
import { savedModelSettingsSchema, thinkingLevelSchema } from "../../src/internal/domain/model/provider/model-settings.schema.js";
import { modelSamplingParamsSchema } from "../../src/internal/domain/model/provider/model-sampling-params.schema.js";

/** 解码成功时的产物；失败时把错误带进断言。 */
function valueOf<T>(decoded: Result<T, AppError>): T {
    if (!decoded.ok) {
        assert.fail(`${decoded.error.key}: ${decoded.error.message}`);
    }
    return decoded.value;
}

/** 解码失败时的错误；成功时让测试直接红掉。 */
function failureOf<T>(decoded: Result<T, AppError>): AppError {
    assert.equal(decoded.ok, false);
    if (decoded.ok) {
        assert.fail(`expected decode failure, got ${JSON.stringify(decoded.value)}`);
    }
    return decoded.error;
}

describe("skillFrontMatterSchema.decode", () => {
    it("ignores unknown keys", () => {
        const value = valueOf(skillFrontMatterSchema.decode({ name: "demo", description: "desc", displayName: "Demo", status: "disabled", extra: 1 }));
        assert.deepEqual(value, { name: "demo", description: "desc", displayName: "Demo" });
    });

    it("reports path for invalid known fields", () => {
        assert.equal(failureOf(skillFrontMatterSchema.decode({ description: "desc" })).message, "name: expected non-empty string");
        assert.equal(failureOf(skillFrontMatterSchema.decode({ name: "demo", description: "desc", displayName: "" })).message, "displayName: expected non-empty string");
        assert.equal(failureOf(skillFrontMatterSchema.decode("nope")).message, "expected object");
    });

    it("parser accepts unknown front matter keys and still reads the weak status field", () => {
        const parsed = SkillFrontMatterParser.parse(["---", "name: demo", "description: desc", "unknown: 1", "status: disabled", "---"].join("\n"));
        assert.equal(parsed.valid, true);
        assert.equal(parsed.disabled, true);
    });
});

describe("ModelIdFormat.isFormat", () => {
    it("accepts UUID text and rejects other strings", () => {
        assert.equal(ModelIdFormat.isFormat("3f2504e0-4f89-41d3-9a0c-0305e82c3301"), true);
        assert.equal(ModelIdFormat.isFormat("not-a-uuid"), false);
    });
});

describe("modelSamplingParamsSchema.decode", () => {
    it("ignores unknown keys and keeps only known fields", () => {
        const value = valueOf(modelSamplingParamsSchema.decode({ protocol: "openai", openai: { temperature: 0.5, max_tokens: 100, legacy: true }, extra: "x" }));
        assert.deepEqual(value, { protocol: "openai", openai: { temperature: 0.5, max_tokens: 100 } });
    });

    it("reports path when a known field has wrong type", () => {
        assert.equal(failureOf(modelSamplingParamsSchema.decode({ protocol: "openai", openai: { max_tokens: 0 } })).message, "openai.max_tokens: expected positive integer");
        assert.equal(failureOf(modelSamplingParamsSchema.decode({ protocol: "anthropic", anthropic: { top_k: "2" } })).message, "anthropic.top_k: expected positive integer");
        assert.equal(failureOf(modelSamplingParamsSchema.decode({ protocol: "gemini", gemini: { temperature: "warm" } })).message, "gemini.temperature: expected number");
        assert.equal(failureOf(modelSamplingParamsSchema.decode({ protocol: "other" })).message, 'protocol: expected "openai" | "anthropic" | "gemini"');
    });

    it("prefixes the location when decoded as part of a larger document", () => {
        const error = failureOf(modelSamplingParamsSchema.decode({ protocol: "openai", openai: { max_tokens: 0 } }, "sampling.params"));
        assert.equal(error.message, "sampling.params.openai.max_tokens: expected positive integer");
    });
});

describe("savedModelSettingsSchema.decode", () => {
    it("ignores unknown keys", () => {
        const value = valueOf(
            savedModelSettingsSchema.decode({
                contextWindowTokens: 128_000,
                sampling: { enabled: true, params: { protocol: "openai", openai: { temperature: 0.2, top_p: 0.9, extra: 1 } }, legacy: true },
                thinkingLevel: "high",
                tokenCounterMode: "tiktoken",
                extra: { nested: true },
            }),
        );
        assert.deepEqual(value, {
            contextWindowTokens: 128_000,
            sampling: { enabled: true, params: { protocol: "openai", openai: { temperature: 0.2, top_p: 0.9 } } },
            thinkingLevel: "high",
        });
    });

    it("reports nested paths for invalid known fields", () => {
        assert.equal(failureOf(savedModelSettingsSchema.decode({ contextWindowTokens: 0, sampling: { enabled: false }, thinkingLevel: "off" })).message, "contextWindowTokens: expected positive integer");
        assert.equal(failureOf(savedModelSettingsSchema.decode({ contextWindowTokens: 100, sampling: { enabled: "yes" }, thinkingLevel: "off" })).message, "sampling.enabled: expected boolean");
        assert.equal(failureOf(savedModelSettingsSchema.decode({ contextWindowTokens: 100, sampling: { enabled: true, params: { protocol: "openai", openai: { max_tokens: -1 } } }, thinkingLevel: "off" })).message, "sampling.params.openai.max_tokens: expected positive integer");
        assert.equal(failureOf(savedModelSettingsSchema.decode({ contextWindowTokens: 100, sampling: { enabled: false }, thinkingLevel: "ultra" })).message, 'thinkingLevel: expected "off" | "low" | "medium" | "high"');
    });

    it("thinkingLevelSchema decodes a standalone value", () => {
        assert.equal(valueOf(thinkingLevelSchema.decode("low")), "low");
        assert.equal(failureOf(thinkingLevelSchema.decode("max")).message, 'expected "off" | "low" | "medium" | "high"');
    });

    it("ModelSettingsJson.fromJson exposes the readable error in detail and issues", () => {
        const decoded = ModelSettingsJson.fromJson({ contextWindowTokens: 0, sampling: { enabled: false }, thinkingLevel: "off" });
        const error = failureOf(decoded);
        assert.equal(error.key, "PROVIDER_INVALID_ARGUMENT");
        assert.equal(error.message, "contextWindowTokens: expected positive integer");
        assert.deepEqual(error.details?.issues, [{ message: "contextWindowTokens: expected positive integer" }]);
    });
});

describe("compactionConditionsSchema.decode", () => {
    it("ignores unknown keys and still maps legacy kebab keys", () => {
        const value = valueOf(compactionConditionsSchema.decode({ schemaVersion: 4, enabled: false, "visible-floor": 20, "hide-start-depth": 6, legacyField: 1 }));
        assert.deepEqual(value, { schemaVersion: 4, enabled: false, visibleFloor: 20, hideStartDepth: 6 });
    });

    it("reports path for invalid known fields and missing triggers", () => {
        assert.equal(failureOf(compactionConditionsSchema.decode({ schemaVersion: 3, enabled: false })).message, "schemaVersion: expected 4");
        assert.equal(failureOf(compactionConditionsSchema.decode({ schemaVersion: 4, enabled: false, tokenRatio: 1.5 })).message, "tokenRatio: expected number in (0, 1]");
        assert.equal(failureOf(compactionConditionsSchema.decode({ schemaVersion: 4, enabled: false, visibleFloor: -1 })).message, "visibleFloor: expected non-negative integer");
        assert.equal(failureOf(compactionConditionsSchema.decode({ schemaVersion: 4, enabled: true })).message, "enabled: expected tokenRatio or visible-floor when true");
    });
});

describe("CloudSyncStatusParser.parse", () => {
    it("ignores unknown keys", () => {
        const value = valueOf(
            CloudSyncStatusParser.parse({
                schemaVersion: 1,
                rev: 3,
                snapshotKey: "snap",
                lock: { holderDeviceId: "d1", acquiredAt: "t1", expiresAt: "t2", extra: 1 },
                extra: { anything: true },
            }),
        );
        assert.deepEqual(value, { schemaVersion: 1, rev: 3, snapshotKey: "snap", lock: { holderDeviceId: "d1", acquiredAt: "t1", expiresAt: "t2" } });
    });

    it("keeps the dedicated error and reports the field path in the cause", () => {
        const decoded = CloudSyncStatusParser.parse({ schemaVersion: 1, rev: -1, lock: null });
        const error = failureOf(decoded);
        assert.equal(error.key, "CLOUD_SYNC_INVALID_STATUS");
        assert.equal(error.message, "remote status.json invalid");
        assert.equal(error.messageKey, "error.cloud_sync.invalid_status.schema_invalid");
        assert.ok(error.cause instanceof AppError);
        assert.equal(error.cause.message, "rev: expected non-negative integer");
        const locked = failureOf(CloudSyncStatusParser.parse({ schemaVersion: 1, rev: 0, lock: { holderDeviceId: "", acquiredAt: "a", expiresAt: "b" } }));
        assert.ok(locked.cause instanceof AppError);
        assert.equal(locked.cause.message, "lock.holderDeviceId: expected non-empty string");
    });
});

describe("VfsRuleCodec.parse", () => {
    it("ignores unknown keys for directory and file rules", () => {
        const directory = valueOf(
            VfsRuleCodec.parse("directory", JSON.stringify({ enabled: true, sort: { field: "updated", order: "desc", extra: 1 }, take: { head: 0, tail: 20, extra: 1 }, fill: "filename", extra: 1 })),
        );
        assert.deepEqual(directory, { kind: "directory", enabled: true, sortField: "updated", sortOrder: "desc", headCount: 0, tailCount: 20, fillPolicy: "filename" });
        const file = valueOf(VfsRuleCodec.parse("file", JSON.stringify({ inclusion: "hide", extra: 1 })));
        assert.deepEqual(file, { kind: "file", inclusionMode: "hide" });
    });

    it("reports path for invalid structure", () => {
        const error = failureOf(VfsRuleCodec.parse("directory", JSON.stringify({ enabled: true, sort: { field: "sideways", order: "asc" }, take: { head: 0, tail: 0 }, fill: "full" })));
        assert.equal(error.key, "CONFIG_DECODE_INVALID_SCHEMA");
        assert.equal(error.message, 'sort.field: expected "name" | "created" | "updated" | "smart"');
    });

    it("keeps VFS_CONTENT_CORRUPT for broken JSON", () => {
        const error = failureOf(VfsRuleCodec.parse("file", "{not json"));
        assert.equal(error.key, "VFS_CONTENT_CORRUPT");
        assert.equal(error.message, "entry rule is not valid json");
    });
});
