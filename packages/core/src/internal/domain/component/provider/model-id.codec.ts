/**
 * Application model id: `{providerId}/{vendorModelId}` (first `/` only).
 *
 * @module domain/component/provider/model-id.codec
 */

import { AppError } from "@/api/common/errors/app-error.js";
import { Result } from "@/api/common/errors/result.js";

type ProviderLogicError = AppError<"PROVIDER_INVALID_ARGUMENT">;

export const ModelIdCodec = {
    /** Splits `providerId/vendorModelId` at the first `/`. */
    parse(modelId: string): Result<{ providerId: string; vendorModelId: string }, ProviderLogicError> {
        const slash = modelId.indexOf("/");
        if (slash <= 0 || slash === modelId.length - 1) {
            return Result.err(new AppError("PROVIDER_INVALID_ARGUMENT", { detail: `Invalid application model id: ${modelId}`, modelId }));
        }
        return Result.ok({ providerId: modelId.slice(0, slash), vendorModelId: modelId.slice(slash + 1) });
    },

    /** Formats provider id and vendor model id into application model id. */
    format(providerId: string, vendorModelId: string): string {
        return `${providerId}/${ModelIdCodec.normalize(providerId, vendorModelId)}`;
    },

    /**
   * Normalizes vendor model ids from remote APIs or pasted application ids.
   * Strips `{providerId}/` prefix and OpenAI-style `models/` path segments.
   */
    normalize(providerId: string, raw: string): string {
        let value = raw.trim();
        if (value) {
            const providerPrefix = `${providerId}/`;
            if (!value.startsWith(providerPrefix)) {
                const parsed = ModelIdCodec.parse(value);
                if (parsed.ok && parsed.value.providerId === providerId) {
                    value = parsed.value.vendorModelId;
                } else if (value.startsWith("models/")) {
                    value = value.slice("models/".length);
                }
            } else {
                value = value.slice(providerPrefix.length);
            }
        }
        return value;
    },
} as const;
