/**
 * 单元流式句柄 → ChatTranscriptWebView handle 的适配器（Step 6 屏幕接线）。
 *
 * ChatTabProvider（主会话屏）与 SubagentSessionScreen（子会话屏）共用的
 * 适配层：把单元的流式载荷/控制消息映射到 webview handle 的哑引擎契约——
 * - stream-batch → pushStream({streamId, segments, tools})（streamId 原样
 *   透传，禁止用「宿主当前 id」猜——步边界后旧批次的归属只能由单元给出）；
 * - reset-stream → resetStream(streamIds)（清掉的行 id 原样透传）；
 * - force-snapshot → forceSnapshot（直发全量快照）。
 *
 * SessionStreamWebviewHandle 的回调参数为 unknown（线上形状由单元模块
 * 定义），本适配器用显式类型判定收窄——不用 `as` 双重断言。
 */
import type {ChatTranscriptWebViewHandle} from '@/lib/model/chat/ChatTranscriptWebViewHandle';
import {Guards} from '@novel-master/core/common';
import type {StreamWireChunk} from './stream-wire-queue';
import type {
    SessionStreamUnitStreamPayload,
    SessionStreamWebviewHandle,
} from '../../service/chat/port/session-stream-unit-manager.port';

/** 载荷里的工具卡元素类型（经 SessionStreamUnitStreamPayload 派生，避免再导出内部类型）。 */
type ToolView = NonNullable<SessionStreamUnitStreamPayload['tools']>[number];

export const SessionStreamWebviewAdapter = {
    // prettier-ignore
    create: (handleId: string, web: ChatTranscriptWebViewHandle): SessionStreamWebviewHandle => {
        return {
            handleId,
            onStreamPayload: payload => {
                if (!Guards.isRecord(payload) || payload.type !== 'stream-batch') {
                    return;
                }
                const {streamId, segments, tools} = payload;
                if (typeof streamId !== 'string' || !Array.isArray(segments)) {
                    return;
                }
                const chunks: StreamWireChunk[] = [];
                for (const entry of segments) {
                    if (!Guards.isRecord(entry)) {
                        return;
                    }
                    const kind = entry.kind;
                    const delta = entry.delta;
                    if (kind !== 'text' && kind !== 'thinking') {
                        return;
                    }
                    if (typeof delta !== 'string') {
                        return;
                    }
                    chunks.push({kind, delta});
                }
                let toolViews: ToolView[] | undefined;
                if (tools != null) {
                    if (!Array.isArray(tools)) {
                        return;
                    }
                    toolViews = [];
                    for (const entry of tools) {
                        if (!Guards.isRecord(entry)) {
                            return;
                        }
                        const {toolUseId, name, status, input} = entry;
                        if (typeof toolUseId !== 'string' || typeof name !== 'string') {
                            return;
                        }
                        if (typeof status !== 'string' || !Guards.isRecord(input)) {
                            return;
                        }
                        toolViews.push({toolUseId, name, status, input});
                    }
                }
                web.pushStream({streamId, segments: chunks, tools: toolViews});
            },
            onControlMessage: message => {
                if (!Guards.isRecord(message)) {
                    return;
                }
                if (message.type === 'reset-stream') {
                    if (!Array.isArray(message.streamIds)) {
                        return;
                    }
                    const streamIds: string[] = [];
                    for (const entry of message.streamIds) {
                        if (typeof entry !== 'string') {
                            return;
                        }
                        streamIds.push(entry);
                    }
                    web.resetStream(streamIds);
                    return;
                }
                if (message.type === 'force-snapshot') {
                    web.forceSnapshot();
                }
            },
        };
    },
} as const;
