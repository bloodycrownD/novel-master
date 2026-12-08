/**
 * React context: desktop runtime bootstrap via IPC (loading / error / retry).
 * Mirrors mobile NovelMasterProvider; domain services live in main process.
 */
import {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
    type ReactNode,
} from "react";
import { coreT } from "@shared/logic/core-i18n";
import { AutoUpdateCheckHost } from "../hooks/useAutoUpdateCheck";
import { getBootstrapStatus, rebootstrap } from "../ipc/client";
import type { BootstrapStatusResponse } from "@shared/ipc-types";

type RuntimeStatus = "loading" | "ready" | "error";

interface NovelMasterContextValue {
    status: RuntimeStatus;
    dbPath: string | undefined;
    error: string | undefined;
    /** 默认重新 bootstrap；主进程已 rebootstrap 时传 skipRebootstrap 仅刷新 UI。 */
    retry: (options?: { skipRebootstrap?: boolean }) => void;
}

const NovelMasterContext = createContext<NovelMasterContextValue | undefined>( undefined );

function formatBootstrapError(response: BootstrapStatusResponse): string {
    if (response.ok) {
        return "Unexpected ready response during error handling";
    }
    return response.error.message;
}

function formatThrownError(err: unknown): string {
    if (err instanceof Error) {
        return err.message;
    }
    return String(err);
}

export function NovelMasterProvider({ children }: { children: ReactNode }) {
    const [status, setStatus] = useState<RuntimeStatus>("loading");
    const [dbPath, setDbPath] = useState<string | undefined>();
    const [error, setError] = useState<string | undefined>();
    const [bootToken, setBootToken] = useState(0);
    const [skipRebootstrap, setSkipRebootstrap] = useState(false);

    const retry = useCallback((options?: { skipRebootstrap?: boolean }) => {
        setSkipRebootstrap(options?.skipRebootstrap ?? false);
        setBootToken((t) => t + 1);
    }, []);

    // 引导运行时：ready 后记 dbPath，失败落 error 态（rethrow 经调用方 catch 收口）
    const bootstrapRuntime = useCallback(async (isCancelled: () => boolean): Promise<void> => {
        const response = bootToken > 0 && !skipRebootstrap ? await rebootstrap() : await getBootstrapStatus();
        if (isCancelled()) {
            return;
        }
        if (response.ok) {
            setDbPath(response.dbPath);
            setStatus("ready");
            return;
        }
        setDbPath(undefined);
        setError(formatBootstrapError(response));
        setStatus("error");
    }, [bootToken, skipRebootstrap]);

    useEffect(() => {
        let cancelled = false;
        setStatus("loading");
        setError(undefined);

        void bootstrapRuntime(() => cancelled).catch((err) => {
            if (!cancelled) {
                setDbPath(undefined);
                setError(formatThrownError(err));
                setStatus("error");
            }
        });

        return () => {
            cancelled = true;
        };
    }, [bootToken, skipRebootstrap, bootstrapRuntime]);

    const value = useMemo<NovelMasterContextValue>(
        () => ({
            status,
            dbPath,
            error,
            retry,
        }),
        [status, dbPath, error, retry],
    );

    if (status === "loading") {
        return (
            <div
                style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "100vh",
                    fontFamily: "system-ui, sans-serif",
                    gap: "0.75rem",
                }}
            >
                <p>Runtime loading...</p>
            </div>
        );
    }

    if (status === "error") {
        return (
            <div
                style={{
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: "100vh",
                    fontFamily: "system-ui, sans-serif",
                    gap: "0.75rem",
                    padding: "1.5rem",
                    textAlign: "center",
                }}
            >
                <h1 style={{ fontSize: "1.125rem", margin: 0 }}>{coreT({key: "ui.runtime.boot_failed"})}</h1>
                <p style={{ color: "#666", margin: 0 }}>{error}</p>
                <button type="button" onClick={() => retry()}>
                    {coreT({key: "ui.common.retry"})}
                </button>
            </div>
        );
    }

    return (
        <NovelMasterContext.Provider value={value}>
            <AutoUpdateCheckHost />
            {children}
        </NovelMasterContext.Provider>
    );
}

export function useNovelMaster(): NovelMasterContextValue {
    const ctx = useContext(NovelMasterContext);
    if (!ctx) {
        // nm-throw: keep — 与 React ErrorBoundary 机制的真边界：Context hook 缺 Provider 属渲染期编程错误，React 组件没有失败返回值可走、ErrorBoundary 只以 throw 报错；依赖它的是组件树上层的 ErrorBoundary（接住后展示可读文案而非白屏）
        throw new Error("useNovelMaster must be used within NovelMasterProvider");
    }
    return ctx;
}
