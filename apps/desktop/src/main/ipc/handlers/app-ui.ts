/**
 * App UI preference IPC — 核心服务 `PersistentPreferences.desktopUi` 段
 * （KKV module `nm-desktop-ui`，键面住核心 manager，service-rules §4.1 裸 KKV 行）。
 */
import type {
    AppUiGetRequest,
    AppUiGetResponse,
    AppUiSetRequest,
    IpcResult,
} from "../../../../shared/ipc-types.js";
import { DESKTOP_UI_KEY_THEME } from "../../../../shared/desktop-ui-keys.js";
import { DesktopRuntimeSingleton } from "../../runtime/desktop-runtime-singleton.js";
import { FormatIpcError } from "../format-ipc-error.js";

export const AppUi = {
    async get(req: AppUiGetRequest): Promise<AppUiGetResponse> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            const raw = await rt.preferences.desktopUi.get(req.key);
            if (!raw.ok) return { ok: false, error: FormatIpcError.format(raw.error) };
            return { ok: true, data: raw.value };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },

    async set(req: AppUiSetRequest): Promise<IpcResult<void>> {
        try {
            const built = await DesktopRuntimeSingleton.get();
            // runtime 装配的已知失败沿 Result 上行（错误通道迁移七期），就地短路。
            if (!built.ok) return { ok: false, error: FormatIpcError.format(built.error) };
            const rt = built.value;
            if (req.key === DESKTOP_UI_KEY_THEME && req.value !== "light" && req.value !== "dark") {
                return {
                    ok: false,
                    error: { code: "IPC_INVALID_ARGUMENT", message: "theme must be light or dark" },
                };
            }
            await rt.preferences.desktopUi.set(req.key, req.value);
            return { ok: true, data: undefined };
        } catch (err) {
            return { ok: false, error: FormatIpcError.format(err) };
        }
    },
} as const;
