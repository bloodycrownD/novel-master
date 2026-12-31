/**
 * 通用判断工具（type guards / predicates）。
 *
 * 只放「输入 unknown、输出类型收窄或布尔」的小函数；序列化、格式化等
 * 其他类别各开同层模块（如 `json.ts`、`encoding.ts`），不往这里堆。
 *
 * @module api/common/util/guards
 */

const IMAGE_EXTENSIONS = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "ico", "tif", "tiff", "heic", "avif"]);

/** 常见二进制扩展名（小写、无点）；图片扩展名是它的子集（IMAGE ⊆ BINARY）。 */
const BINARY_EXTENSIONS = new Set([
    ...IMAGE_EXTENSIONS,
    "pdf",
    "zip",
    "gz",
    "tgz",
    "7z",
    "rar",
    "tar",
    "xz",
    "bz2",
    "mp3",
    "mp4",
    "m4a",
    "wav",
    "ogg",
    "webm",
    "mov",
    "avi",
    "mkv",
    "woff",
    "woff2",
    "ttf",
    "otf",
    "eot",
    "exe",
    "dll",
    "so",
    "dylib",
    "bin",
    "dat",
    "wasm",
    "class",
    "o",
    "obj",
    "sqlite",
    "db",
    "psd",
    "ai",
    "sketch",
]);

function extensionOf(path: string): string {
    const base = path.slice(Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1);
    const dot = base.lastIndexOf(".");
    if (dot <= 0 || dot === base.length - 1) {
        return "";
    }
    return base.slice(dot + 1).toLowerCase();
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const Guards = {
    /** 判断值是不是非数组的普通对象（JSON object）。只排除 `null` 与数组，不校验原型。 */
    isRecord: (value: unknown): value is Record<string, unknown> =>
        typeof value === "object" && value !== null && !Array.isArray(value),

    /** 按路径从嵌套对象里逐层取值；中途某一层不是对象就返回 `undefined`。 */
    readPath: (root: Record<string, unknown>, path: readonly string[]): unknown => {
        let current: unknown = root;
        for (const key of path) {
            if (!Guards.isRecord(current)) {
                return undefined;
            }
            current = current[key];
        }
        return current;
    },

    /**
     * 非空字符串判定：只判 UTF-16 长度 > 0（空白串算非空）。
     * 「trim 后非空」的取值口径走 `Coerce.nonEmptyText`。
     */
    isNonEmptyString: (value: unknown): value is string => typeof value === "string" && value.length > 0,

    /** 值是不是 UUID 文本（8-4-4-4-12 位十六进制，大小写都算）。 */
    isUuid: (value: unknown): value is string => typeof value === "string" && UUID_PATTERN.test(value),

    /** 值是否符合 JSON 类型名（`string` / `number` / `integer` / `boolean` / `object` / `array` / `null`，即 JSON Schema `type` 关键字的取值）；`NaN` / `Infinity` 不算 number。 */
    isJsonType: (type: string, value: unknown): boolean => {
        if (type === "string") return typeof value === "string";
        if (type === "number") return typeof value === "number" && Number.isFinite(value);
        if (type === "integer") return typeof value === "number" && Number.isInteger(value);
        if (type === "boolean") return typeof value === "boolean";
        if (type === "object") return Guards.isRecord(value);
        if (type === "array") return Array.isArray(value);
        return type === "null" && value === null;
    },

    /** 值的 JSON 类型名（给错误文案用；`null` 与数组单独说，其余同 `typeof`）。 */
    jsonTypeName: (value: unknown): string => {
        if (value === null) {
            return "null";
        }
        return Array.isArray(value) ? "array" : typeof value;
    },

    /** path 是否按扩展名视为二进制。 */
    isBinaryFilePath: (path: string): boolean => {
        const ext = extensionOf(path);
        return ext !== "" && BINARY_EXTENSIONS.has(ext);
    },

    /** path 是否按扩展名视为图片。 */
    isImageFilePath: (path: string): boolean => {
        const ext = extensionOf(path);
        return ext !== "" && IMAGE_EXTENSIONS.has(ext);
    },
} as const;
