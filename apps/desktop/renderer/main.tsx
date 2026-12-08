import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./styles/shell.css";

const root = document.getElementById("root");
if (!root) {
    // nm-throw: keep — 本项目约定：渲染入口 fail-fast 护栏，#root 缺失属打包/编程错误（index.html 与入口不匹配），此时 React 尚未接管、无 ErrorBoundary 可接，throw 中断启动并给出可读文案；无运行时依赖方（无人 catch，故意不静默）
    throw new Error("Missing #root element");
}

createRoot(root).render(
    <StrictMode>
        <App />
    </StrictMode>,
);
