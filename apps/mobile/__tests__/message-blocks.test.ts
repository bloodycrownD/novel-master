import {USER_VFS_TURN_ACK_TEXT} from '../test-utils/core-shim';
import { type ChatMessageData } from '@novel-master/core/model/message';
import {ToolSummary} from '@novel-master/core/model/chat/presentation/tool-summary';
import {ToolResultViews} from '@novel-master/core/model/chat/presentation/tool-result-view';
import {type BuildChatListItemsOptions, type ChatListItem, type ToolCallView, MessageBlocks} from '@/lib/logic/chat/message-blocks';
// 工具卡路径 / 技能跳转三元组经 chat 服务行同源成员直传（核心 chatParts 常驻行——
// 与仓储包装逐字同一真源）。
import {CoreServices} from '@novel-master/core/registry';

const chatParts = CoreServices.get('chatPartsService');
const vfsToolFilePath = (tool: ToolCallView): string | undefined => chatParts.toolCardPath(tool.name, tool.input);
const skillToolRef = (tool: ToolCallView, projectId?: string): ReturnType<typeof chatParts.fromInput> => chatParts.fromInput(tool.name, tool.input, projectId);

// 核心 api 出口已撤 userVfsTurnStorage（§4-31 生产零消费撤面，core-shim 随之断供）；
// 历史 UA fixture 改为内联撤面前的落库包裹（与原 core 实现逐字一致），断言面不变。
const legacyUaWrapActions = (actionsXml: string): string =>
    `<system-message>\n${actionsXml.trim()}\n</system-message>`;

function msg(
    id: string,
    role: string,
    blocks: ChatMessageData['content']['blocks'],
    seq: number,
    hidden = false,
    raw: ChatMessageData['raw'] = null,
): ChatMessageData {
    return {
        id,
        sessionId: 's1',
        seq,
        role,
        content: {blocks},
        provider: null,
        raw,
        createdAtMs: seq,
        hidden,
    };
}

describe('message-blocks', () => {
    it('does not mark success read as error when file body contains "terrors"', () => {
        const ravenSnippet =
            'Thrilled me—filled me with fantastic terrors never felt before;';
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'read',
                        input: {path: '/poem.txt'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {
                        type: 'tool_result',
                        toolUseId: 'tu1',
                        tool: 'read',
                        result: {
                            ok: true,
                            value: JSON.stringify({path: '/poem.txt', content: ravenSnippet, truncated: false}, null, 2),
                        },
                    },
                ],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('success');
        }
    });

    it('R5: ok true with terrors in content shows success card', () => {
        const ravenSnippet =
            'Thrilled me—filled me with fantastic terrors never felt before;';
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'read',
                        input: {path: '/poem.txt'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {
                        type: 'tool_result',
                        toolUseId: 'tu1',
                        tool: 'read',
                        result: {
                            ok: true,
                            value: JSON.stringify({path: '/poem.txt', content: ravenSnippet, truncated: false}, null, 2),
                        },
                    },
                ],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('success');
        }
    });

    it('T-UI2: 卡片成败来自 result.ok（ok=true 成功 / ok=false 失败）', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'read',
                        input: {path: '/ok.txt'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'file body'}}],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('success');
        }

        const errorMessages = [
            msg(
                'a2',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu2',
                        name: 'read',
                        input: {path: '/missing'},
                    },
                ],
                3,
            ),
            msg(
                'u2',
                'user',
                [
                    {
                        type: 'tool_result',
                        toolUseId: 'tu2',
                        tool: 'read',
                        result: {ok: false, error: {message: 'Path not found: /missing'}},
                    },
                ],
                4,
            ),
        ];
        const errorItems = MessageBlocks.buildChatListItems(errorMessages);
        if (errorItems[0]?.kind === 'message') {
            expect(errorItems[0].tools[0]?.status).toBe('error');
            expect(errorItems[0].tools[0]?.resultContent).toBe('Error: Path not found: /missing');
            expect(errorItems[0].tools[0]?.summary).toBe('Path not found: /missing');
        }
    });

    it('T-UI2: 正文以 Error: 开头但 result.ok=true 仍为 success', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'read',
                        input: {path: '/missing'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {
                        type: 'tool_result',
                        toolUseId: 'tu1',
                        tool: 'read',
                        result: {ok: true, value: 'Error: Path not found: /missing'},
                    },
                ],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('success');
            expect(items[0].tools[0]?.resultContent).toBe('Error: Path not found: /missing');
        }
    });

    it('pairs tool_result with tool_use id', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'read', input: {path: '/a'}}],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        const map = MessageBlocks.buildToolResultByUseId(messages);
        const view = MessageBlocks.toolCallViewFromUse(
            {type: 'tool_use', id: 'tu1', name: 'read', input: {path: '/a'}},
            map,
        );
        expect(view.status).toBe('success');
        expect(view.resultContent).toBe('ok');
    });

    it('orphan tool_use without result → error when agent inactive', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'list', input: {}}],
                1,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {agentRunning: false});
        expect(items).toHaveLength(1);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools).toHaveLength(1);
            expect(items[0].tools[0]?.status).toBe('error');
        }
    });

    it('T-ARP-U1: 两工具 tu1 有 result、tu2 无 result + runUiStopped → tu1 success tu2 error', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'read',
                        input: {path: '/a'},
                    },
                    {type: 'tool_use', id: 'tu2', name: 'list', input: {}},
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {runUiStopped: true});
        if (items[0]?.kind === 'message') {
            expect(items[0].tools).toHaveLength(2);
            expect(items[0].tools[0]?.status).toBe('success');
            expect(items[0].tools[1]?.status).toBe('error');
        }
    });

    it('T-ARP-U2: runUiStopped 时 unpaired 工具标 error（即使 agentRunning）', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'list', input: {}}],
                1,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {
            agentRunning: true,
            runUiStopped: true,
        });
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('error');
        }
    });

    it('tool executing → pending cards when agentRunning', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'list', input: {}}],
                1,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {agentRunning: true});
        if (items[0]?.kind === 'message') {
            expect(items[0].tools).toHaveLength(1);
            expect(items[0].tools[0]?.status).toBe('pending');
        }
    });

    it('tool complete → terminal tool cards', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'list', input: {}}],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {agentRunning: true});
        if (items[0]?.kind === 'message') {
            expect(items[0].tools).toHaveLength(1);
            expect(items[0].tools[0]?.status).toBe('success');
        }
    });

    it('incomplete turns: only last assistant pending when agentRunning', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'read', input: {}}],
                1,
            ),
            msg(
                'a2',
                'assistant',
                [{type: 'tool_use', id: 'tu2', name: 'list', input: {}}],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {agentRunning: true});
        const byId = new Map(
            items.filter(i => i.kind === 'message').map(i => [i.message.id, i]),
        );
        expect(byId.get('a1')?.tools[0]?.status).toBe('error');
        expect(byId.get('a2')?.tools[0]?.status).toBe('pending');
    });

    it('abort 后无 result 的工具卡不为执行中', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'read', input: {}}],
                1,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages, {agentRunning: false});
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('error');
            expect(items[0].tools[0]?.status).not.toBe('pending');
        }
    });

    it('turnToolResultsComplete detects paired results', () => {
        const assistant = msg(
            'a1',
            'assistant',
            [{type: 'tool_use', id: 'tu1', name: 'read', input: {}}],
            1,
        );
        const incomplete = [assistant];
        const complete = [
            assistant,
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        expect(MessageBlocks.turnToolResultsComplete(assistant, incomplete)).toBe(false);
        expect(MessageBlocks.turnToolResultsComplete(assistant, complete)).toBe(true);
    });

    it('isTurnToolExecuting requires agentRunning', () => {
        const assistant = msg(
            'a1',
            'assistant',
            [{type: 'tool_use', id: 'tu1', name: 'read', input: {}}],
            1,
        );
        expect(MessageBlocks.isTurnToolExecuting(assistant, [assistant], false)).toBe(false);
        expect(MessageBlocks.isTurnToolExecuting(assistant, [assistant], true)).toBe(true);
    });

    it('merges 3 tool_use into one assistant message item when complete', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu1',
                        name: 'vfs.read',
                        input: {path: '/a'},
                    },
                    {type: 'tool_use', id: 'tu2', name: 'vfs.list', input: {}},
                    {
                        type: 'tool_use',
                        id: 'tu3',
                        name: 'vfs.write',
                        input: {path: '/b'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {type: 'tool_result', toolUseId: 'tu1', tool: 'vfs.read', result: {ok: true, value: 'a'}},
                    {type: 'tool_result', toolUseId: 'tu2', tool: 'vfs.list', result: {ok: true, value: 'b'}},
                    {type: 'tool_result', toolUseId: 'tu3', tool: 'vfs.write', result: {ok: true, value: 'c'}},
                ],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(1);
        if (items[0]?.kind === 'message') {
            expect(items[0].tools).toHaveLength(3);
        }
    });

    it('emits text bubbles with embedded tools (no standalone tool rows)', () => {
        const messages = [
            msg('u1', 'user', [{type: 'text', text: 'hi'}], 1),
            msg(
                'a1',
                'assistant',
                [
                    {type: 'text', text: 'hello'},
                    {type: 'tool_use', id: 'tu1', name: 'read', input: {path: '/x'}},
                ],
                2,
            ),
            msg(
                'u2',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                3,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items.map(i => i.kind)).toEqual(['message', 'message']);
        if (items[1]?.kind === 'message') {
            expect(items[1].tools).toHaveLength(1);
        }
    });

    it('keeps hidden text messages in chat list items', () => {
        const messages = [
            msg('u1', 'user', [{type: 'text', text: 'visible'}], 1),
            msg('u2', 'user', [{type: 'text', text: 'hidden row'}], 2, true),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(2);
        expect(items.every(i => i.kind === 'message')).toBe(true);
        if (items[1]?.kind === 'message') {
            expect(items[1].message.hidden).toBe(true);
        }
    });

    it('pairs tool_result on hidden user messages for tool card status', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'read', input: {path: '/a'}}],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
                true,
            ),
        ];
        const map = MessageBlocks.buildToolResultByUseId(messages);
        const items = MessageBlocks.buildChatListItems(messages);
        expect(map.get('tu1')?.result).toEqual({ok: true, value: 'ok'});
        if (items[0]?.kind === 'message') {
            expect(items[0].tools[0]?.status).toBe('success');
        }
    });

    it('hidden assistant with incomplete tools shows error when agent inactive', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'vfs.list', input: {}}],
                1,
                true,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(1);
        if (items[0]?.kind === 'message') {
            expect(items[0].message.hidden).toBe(true);
            expect(items[0].tools).toHaveLength(1);
            expect(items[0].tools[0]?.status).toBe('error');
        }
    });

    it('T-SR3: 空正文 + attachments 仍进 buildChatListItems；仅遗留 user_ops 操作日志则丢弃', () => {
        const emptyBodyWithAttach: ChatMessageData = {
            ...msg('u-att', 'user', [{type: 'text', text: ''}], 1),
            attachments: [
                {
                    name: '/w.md',
                    source: 'workplace',
                    type: 'text',
                    content: null,
                    path: '/w.md',
                },
                {
                    name: 'mkdir:/notes',
                    source: 'user_ops',
                    type: 'text',
                    content: '<action name="mkdir">\n{"path":"/notes"}\n</action>',
                },
            ],
        };
        const items = MessageBlocks.buildChatListItems([emptyBodyWithAttach]);
        expect(items).toHaveLength(1);
        expect(items[0]?.kind).toBe('message');
        if (items[0]?.kind === 'message') {
            expect(items[0].textParts).toEqual([]);
            // 原始 message.attachments 不被篡改；丢弃只发生在展示层。
            expect(items[0].message.attachments).toHaveLength(2);
        }

        // 空正文且仅遗留 user_ops 操作日志（非 annotate）：不再生成空行。
        const opsOnly: ChatMessageData = {
            ...msg('u-ops2', 'user', [{type: 'text', text: ''}], 2),
            attachments: [
                {
                    name: 'mkdir:/notes',
                    source: 'user_ops',
                    type: 'text',
                    content: '<action name="mkdir">\n{"path":"/notes"}\n</action>',
                },
            ],
        };
        expect(MessageBlocks.buildChatListItems([opsOnly])).toHaveLength(0);
    });

    it('omits tool_results-only user messages from list', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'vfs.read', input: {}}],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(1);
        expect(items[0]?.message.id).toBe('a1');
    });

    it('resolveToolResultsMessageId pairs adjacent assistant and user', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {type: 'tool_use', id: 'tu1', name: 'vfs.read', input: {}},
                    {type: 'tool_use', id: 'tu2', name: 'vfs.list', input: {}},
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {type: 'tool_result', toolUseId: 'tu1', tool: 'vfs.read', result: {ok: true, value: 'a'}},
                    {type: 'tool_result', toolUseId: 'tu2', tool: 'vfs.list', result: {ok: true, value: 'b'}},
                ],
                2,
            ),
        ];
        const assistant = messages[0]!;
        expect(MessageBlocks.toolUseIdsFromMessage(assistant)).toEqual(['tu1', 'tu2']);
        expect(MessageBlocks.hasToolUse(assistant)).toBe(true);
        expect(MessageBlocks.resolveToolResultsMessageId(messages, assistant)).toBe('u1');
    });

    it('resolveToolResultsMessageId skips non-matching later user messages', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'vfs.read', input: {}}],
                1,
            ),
            msg('u1', 'user', [{type: 'text', text: 'hi'}], 2),
            msg(
                'u2',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                3,
            ),
        ];
        expect(MessageBlocks.resolveToolResultsMessageId(messages, messages[0]!)).toBe('u2');
    });

    it('buildChatListItems keeps thinking, text, then tools block order', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {type: 'thinking', text: 'hmm'},
                    {type: 'text', text: 'reply'},
                    {type: 'tool_use', id: 'tu1', name: 'read', input: {path: '/a'}},
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                2,
            ),
        ];
        const item = MessageBlocks.buildChatListItems(messages)[0];
        expect(item?.kind).toBe('message');
        if (item?.kind === 'message') {
            expect(item.thinkingParts).toEqual(['hmm']);
            expect(item.textParts).toEqual(['reply']);
            expect(item.tools).toHaveLength(1);
        }
    });

    it('vfsToolFilePath returns path for vfs read/write/edit only', () => {
        expect(
            vfsToolFilePath({
                toolUseId: 't1',
                name: 'edit',
                input: {path: '/续写/a.md'},
                status: 'success',
            }),
        ).toBe('/续写/a.md');
        expect(
            vfsToolFilePath({
                toolUseId: 't2',
                name: 'fs',
                input: {action: 'ls', path: '/'},
                status: 'success',
            }),
        ).toBeUndefined();
    });

    it('vfsToolFilePath 相对路径不再宽容补 /（spec §3.6 文件工具只收绝对路径）', () => {
        expect(
            vfsToolFilePath({
                toolUseId: 't3',
                name: 'write',
                input: {path: 'chapter.md'},
                status: 'success',
            }),
        ).toBeUndefined();
        expect(
            vfsToolFilePath({
                toolUseId: 't4',
                name: 'read',
                input: {path: 'notes/a.md'},
                status: 'success',
            }),
        ).toBeUndefined();
    });

    it('Bug1: vfsToolFilePath 兼容 file_path 字段名（透传到 core 兑底）', () => {
        // 某些 LLM 会用 file_path 而非标准的 path，core VfsToolFilePath.resolve 已加兼容。
        // 相对值同样不宽容（VFS 工具口径只收绝对路径）。
        expect(
            vfsToolFilePath({
                toolUseId: 't5',
                name: 'write',
                input: {file_path: 'chapter.md'},
                status: 'success',
            }),
        ).toBeUndefined();
        expect(
            vfsToolFilePath({
                toolUseId: 't6',
                name: 'edit',
                input: {file_path: '/续写/a.md'},
                status: 'success',
            }),
        ).toBe('/续写/a.md');
        // path 优先于 file_path
        expect(
            vfsToolFilePath({
                toolUseId: 't7',
                name: 'write',
                input: {path: '/a.md', file_path: '/b.md'},
                status: 'success',
            }),
        ).toBe('/a.md');
    });

    it('T-TR6: skill 工具卡跳转从结果 value 取 skillRef（真实输入只有技能名）', () => {
        const messages = [
            msg(
                'a1',
                'assistant',
                [
                    {
                        type: 'tool_use',
                        id: 'tu-skill',
                        name: 'skill',
                        input: {name: 'demo'},
                    },
                ],
                1,
            ),
            msg(
                'u1',
                'user',
                [
                    {
                        type: 'tool_result',
                        toolUseId: 'tu-skill',
                        tool: 'skill',
                        result: {
                            ok: true,
                            value: {
                                action: 'load',
                                domain: 'project',
                                projectId: 'p1',
                                name: 'demo',
                                path: 'SKILL.md',
                                content: '# 技能正文',
                                version: 1,
                                truncated: false,
                            },
                        },
                    },
                ],
                2,
                true,
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(1);
        if (items[0]?.kind === 'message') {
            const view = items[0].tools[0];
            expect(view?.status).toBe('success');
            expect(view?.skillRef).toEqual({domain: 'project', projectId: 'p1', name: 'demo'});
        }
        const rows = MessageBlocks.buildTranscriptRows(messages);
        expect(rows[0]).toMatchObject({
            tools: [expect.objectContaining({skillRef: {domain: 'project', projectId: 'p1', name: 'demo'}})],
        });
    });

    it('T-SK8: skillToolRef 输入侧解析 write 缺省 project 域并携带 projectId', () => {
        expect(
            skillToolRef(
                {
                    toolUseId: 't-w',
                    name: 'skill',
                    input: {action: 'write', name: 'demo', content: 'x'},
                    status: 'pending',
                },
                'proj-1',
            ),
        ).toEqual({domain: 'project', projectId: 'proj-1', name: 'demo'});
        // read 缺省域：解析不出
        expect(
            skillToolRef({
                toolUseId: 't-r',
                name: 'skill',
                input: {action: 'read', name: 'demo'},
                status: 'pending',
            }),
        ).toBeUndefined();
    });

    it('T-UO2x: 历史 UA 两段按普通 message，无 user_vfs_turn', () => {
        const actionXml = '<action name="delete">\n{"path":"/a.md"}\n</action>';
        const messages = [
            msg(
                'u1',
                'user',
                [{type: 'text', text: legacyUaWrapActions(actionXml)}],
                1,
                false,
                {
                    metadata: {
                        kind: 'user_vfs_action',
                        source: 'user',
                        synthetic: true,
                    },
                },
            ),
            msg(
                'a1',
                'assistant',
                [{type: 'text', text: USER_VFS_TURN_ACK_TEXT}],
                2,
                false,
                {metadata: {kind: 'user_vfs_ack', synthetic: true}},
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(2);
        expect(items.every(i => i.kind === 'message')).toBe(true);
        expect(items[0]?.kind === 'message' && items[0].message.id).toBe('u1');
        expect(items[1]?.kind === 'message' && items[1].message.id).toBe('a1');
    });

    it('T-UO2x: hidden 历史 UA 两段仍为普通 message', () => {
        const actionXml = '<action name="delete">\n{"path":"/a.md"}\n</action>';
        const messages = [
            msg(
                'u1',
                'user',
                [{type: 'text', text: legacyUaWrapActions(actionXml)}],
                1,
                true,
                {
                    metadata: {
                        kind: 'user_vfs_action',
                        source: 'user',
                        synthetic: true,
                    },
                },
            ),
            msg(
                'a1',
                'assistant',
                [{type: 'text', text: USER_VFS_TURN_ACK_TEXT}],
                2,
                true,
                {metadata: {kind: 'user_vfs_ack', synthetic: true}},
            ),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(2);
        expect(items.every(i => i.kind === 'message')).toBe(true);
        expect(items[0]?.kind === 'message' && items[0].message.hidden).toBe(true);
    });

    it('B2-5: 旧四段 fixture 不产出 user_vfs_turn', () => {
        const messages = [
            msg(
                'u1',
                'user',
                [
                    {
                        type: 'text',
                        text: '<action name="delete">\n{"path":"/a.md"}\n</action>',
                    },
                ],
                1,
                false,
                {
                    metadata: {
                        kind: 'user_vfs_action',
                        source: 'user',
                        synthetic: true,
                    },
                },
            ),
            msg(
                'a1',
                'assistant',
                [{type: 'tool_use', id: 'tu1', name: 'fs', input: {action: 'ls'}}],
                2,
                false,
                {
                    metadata: {
                        synthetic: true,
                        actor: 'user',
                        toolInputCompressed: true,
                    },
                },
            ),
            msg(
                'u2',
                'user',
                [{type: 'tool_result', toolUseId: 'tu1', tool: 'read', result: {ok: true, value: 'ok'}}],
                3,
                false,
                {metadata: {source: 'user', synthetic: true}},
            ),
            msg('a2', 'assistant', [{type: 'text', text: '【done】'}], 4, false, {
                metadata: {kind: 'tool_turn_bridge', synthetic: true},
            }),
        ];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items.every(i => i.kind === 'message')).toBe(true);
        expect(items.length).toBeGreaterThan(1);
    });
});

// ---------------------------------------------------------------------------
// T-R1（init-busy-yield Step 5）：长列表（500+ 消息、密集 tool）预扫等价对拍。
// legacy* 系列复刻预扫改造前「每条消息现场全量重算」的旧算法，仅作对拍 oracle：
// 断言新实现（开头一次构建 toolUseId→result map + lastIncompleteToolAssistant，
// 循环内只读）输出与旧实现完全一致。
// ---------------------------------------------------------------------------

type Block = ChatMessageData['content']['blocks'][number];
type ToolUseBlockOnly = Extract<Block, {type: 'tool_use'}>;

function legacyTurnToolResultsComplete(
    assistant: ChatMessageData,
    messages: readonly ChatMessageData[],
): boolean {
    const required = MessageBlocks.toolUseIdsFromMessage(assistant);
    if (required.length === 0) {
        return true;
    }
    // 旧实现：每次现场重建全量 map（O(n)）。
    const results = MessageBlocks.buildToolResultByUseId(messages);
    return required.every(id => results.has(id));
}

function legacyLastIncompleteToolAssistant(
    messages: readonly ChatMessageData[],
): ChatMessageData | undefined {
    let last: ChatMessageData | undefined;
    for (const message of messages) {
        if (
            message.role === 'assistant' &&
            MessageBlocks.hasToolUse(message) &&
            !legacyTurnToolResultsComplete(message, messages)
        ) {
            last = message;
        }
    }
    return last;
}

function legacyIsTurnToolExecuting(
    assistant: ChatMessageData,
    messages: readonly ChatMessageData[],
    agentRunning: boolean,
): boolean {
    if (!agentRunning || !MessageBlocks.hasToolUse(assistant)) {
        return false;
    }
    if (legacyTurnToolResultsComplete(assistant, messages)) {
        return false;
    }
    return legacyLastIncompleteToolAssistant(messages)?.id === assistant.id;
}

/** 复刻旧 buildChatListItems 的完整循环体（unpaired 判定走 legacy 现场重算）。 */
function legacyBuildChatListItems(
    messages: readonly ChatMessageData[],
    options: BuildChatListItemsOptions = {},
): ChatListItem[] {
    const agentRunning = options.agentRunning ?? false;
    const runUiStopped = options.runUiStopped ?? false;
    const results = MessageBlocks.buildToolResultByUseId(messages);
    const items: ChatListItem[] = [];
    for (const message of messages) {
        const blocks = message.content.blocks ?? [];
        const textParts: string[] = [];
        const thinkingParts: string[] = [];
        const toolUses: ToolUseBlockOnly[] = [];
        let hasToolResult = false;
        for (const block of blocks) {
            switch (block.type) {
                case 'text':
                    if (block.text.trim()) {
                        textParts.push(block.text);
                    }
                    break;
                case 'thinking':
                    if (block.text.trim()) {
                        thinkingParts.push(block.text);
                    }
                    break;
                case 'redacted_thinking':
                    thinkingParts.push('思考（已脱敏）');
                    break;
                case 'tool_use':
                    toolUses.push(block);
                    break;
                case 'tool_result':
                    hasToolResult = true;
                    break;
                default:
                    break;
            }
        }
        if (hasToolResult && textParts.length === 0 && thinkingParts.length === 0) {
            continue;
        }
        const hasToolUse = toolUses.length > 0;
        const displayAttachments = (message.attachments ?? []).filter(
            MessageBlocks.isDisplayableAttachment,
        );
        const hasAttachments = displayAttachments.length > 0;
        const unpairedStatus: ToolCallView['status'] | undefined = hasToolUse
            ? runUiStopped
                ? 'error'
                : legacyIsTurnToolExecuting(message, messages, agentRunning)
                ? 'pending'
                : 'error'
            : undefined;
        const tools = toolUses.map(use => {
            const view = MessageBlocks.toolCallViewFromUse(use, results, options);
            if (view.status === 'pending' && unpairedStatus != null) {
                return {...view, status: unpairedStatus};
            }
            return view;
        });
        if (
            textParts.length > 0 ||
            thinkingParts.length > 0 ||
            hasToolUse ||
            hasAttachments
        ) {
            items.push({
                kind: 'message',
                message,
                textParts,
                thinkingParts,
                tools,
            });
        }
    }
    return items;
}

interface DenseToolPlan {
    readonly rounds: number;
    /** 指定轮次只回 list 工具结果、read 悬空（部分配对 assistant）。 */
    readonly partialRounds?: ReadonlySet<number>;
    /** 最后一轮不回任何工具结果（整轮 pending）。 */
    readonly dropLastResults?: boolean;
}

/** 密集 tool 长会话生成器：每轮「user 提问 + assistant(thinking/text/read/list) + hidden user 工具结果」。 */
function buildDenseToolMessages(plan: DenseToolPlan): ChatMessageData[] {
    const messages: ChatMessageData[] = [];
    let seq = 1;
    let toolSeq = 0;
    for (let round = 0; round < plan.rounds; round += 1) {
        messages.push(
            msg(
                `q-${round}`,
                'user',
                [{type: 'text', text: `第 ${round} 轮提问`}],
                seq++,
            ),
        );
        const readId = `read-${toolSeq++}`;
        const listId = `list-${toolSeq++}`;
        messages.push(
            msg(
                `a-${round}`,
                'assistant',
                [
                    {type: 'thinking', text: `想一下第 ${round} 轮`},
                    {type: 'text', text: `第 ${round} 轮回答`},
                    {
                        type: 'tool_use',
                        id: readId,
                        name: 'read',
                        input: {path: `/f${round}.md`},
                    },
                    {type: 'tool_use', id: listId, name: 'list', input: {dir: '/'}},
                ],
                seq++,
            ),
        );
        const isLast = round === plan.rounds - 1;
        if (isLast && plan.dropLastResults) {
            continue;
        }
        // read 恒 success；list 按轮次交替 success / error；partial 轮 list 悬空。
        const resultBlocks: Block[] = [
            {
                type: 'tool_result',
                toolUseId: readId,
                tool: 'read',
                result: {ok: true, value: `ok ${round}`},
            },
        ];
        if (!plan.partialRounds?.has(round)) {
            resultBlocks.push(
                round % 2 === 0
                    ? {
                            type: 'tool_result',
                            toolUseId: listId,
                            tool: 'list',
                            result: {ok: true, value: `目录 ${round}`},
                        }
                    : {
                            type: 'tool_result',
                            toolUseId: listId,
                            tool: 'list',
                            result: {ok: false, error: {message: `失败 ${round}`}},
                        },
            );
        }
        messages.push(msg(`r-${round}`, 'user', resultBlocks, seq++, true));
    }
    return messages;
}

describe('T-R1 长列表预扫等价（init-busy-yield Step 5）', () => {
    const optionVariants: readonly BuildChatListItemsOptions[] = [
        {},
        {agentRunning: false},
        {agentRunning: true},
        {agentRunning: true, runUiStopped: true},
        {runUiStopped: true},
    ];

    it.each(optionVariants)(
        '尾轮结果缺失场景：预扫实现与旧算法输出全等（options=%j）',
        options => {
            // 180 轮 × 3 条 − 尾轮结果行 = 539 条消息（>500）；
            // 每 9 轮一轮部分配对，尾轮整轮悬空。
            const messages = buildDenseToolMessages({
                rounds: 180,
                partialRounds: new Set(Array.from({length: 20}, (_, i) => 4 + i * 9)),
                dropLastResults: true,
            });
            expect(messages).toHaveLength(539);
            expect(MessageBlocks.buildChatListItems(messages, options)).toEqual(legacyBuildChatListItems(messages, options));
        },
        20000,
    );

    it.each(optionVariants)(
        '尾部轮齐备、中间轮部分配对场景：预扫实现与旧算法输出全等（options=%j）',
        options => {
            // lastIncompleteToolAssistant 边界：最后一条不齐备 assistant 在中间轮，
            // 不是尾部消息——旧算法取「最后一条 incomplete」，新预扫须同口径。
            const messages = buildDenseToolMessages({
                rounds: 180,
                partialRounds: new Set(Array.from({length: 20}, (_, i) => 4 + i * 9)),
            });
            expect(messages).toHaveLength(540);
            expect(MessageBlocks.buildChatListItems(messages, options)).toEqual(legacyBuildChatListItems(messages, options));
        },
        20000,
    );

    it('关键状态直接断言（防 legacy 与新实现一起偏移）：pending/success/error 落点正确', () => {
        const partialRounds = new Set(
            Array.from({length: 20}, (_, i) => 4 + i * 9),
        );
        // 变体一：尾轮整轮悬空（lastIncomplete = 尾轮）。
        const withDroppedLast = buildDenseToolMessages({
            rounds: 180,
            partialRounds,
            dropLastResults: true,
        });
        const running = MessageBlocks.buildChatListItems(withDroppedLast, {agentRunning: true});
        const lastAssistant = running.find(item => item.message.id === 'a-179');
        expect(lastAssistant?.tools.map(t => t.status)).toEqual([
            'pending',
            'pending',
        ]);
        // agentRunning=false 时同一轮直接 error。
        const stopped = MessageBlocks.buildChatListItems(withDroppedLast, {agentRunning: false});
        expect(
            stopped
                .find(item => item.message.id === 'a-179')
                ?.tools.map(t => t.status),
        ).toEqual(['error', 'error']);
        // 普通配对轮：read success、list 按轮次 success / error。
        expect(
            running.find(item => item.message.id === 'a-2')?.tools.map(t => t.status),
        ).toEqual(['success', 'success']);
        expect(
            running.find(item => item.message.id === 'a-3')?.tools.map(t => t.status),
        ).toEqual(['success', 'error']);

        // 变体二：尾轮齐备、中间轮部分配对（lastIncomplete = 最后一个 partial 轮 a-175）。
        const midIncomplete = buildDenseToolMessages({
            rounds: 180,
            partialRounds,
        });
        const midRunning = MessageBlocks.buildChatListItems(midIncomplete, {agentRunning: true});
        const lastPartial = midRunning.find(item => item.message.id === 'a-175');
        // 4 + i*9 的最后一个 ≤ 179 是 4 + 19*9 = 175。partial 轮 read 已配对
        //（success）、list 悬空且该轮正是 lastIncomplete + agentRunning → pending。
        expect(lastPartial?.tools.map(t => t.status)).toEqual([
            'success',
            'pending',
        ]);
        // 更早的 partial 轮（a-166）不是 lastIncomplete → 悬空的 list 显示 error。
        const earlierPartial = midRunning.find(item => item.message.id === 'a-166');
        expect(earlierPartial?.tools.map(t => t.status)).toEqual([
            'success',
            'error',
        ]);
        // 尾轮（a-179）齐备：状态与执行态无关——read success；179 为奇数轮 list 结果 error。
        expect(
            midRunning
                .find(item => item.message.id === 'a-179')
                ?.tools.map(t => t.status),
        ).toEqual(['success', 'error']);
    });

    it('isTurnToolExecuting 导出签名在长列表上行为不变', () => {
        const partialRounds = new Set(
            Array.from({length: 20}, (_, i) => 4 + i * 9),
        );
        const messages = buildDenseToolMessages({
            rounds: 180,
            partialRounds,
            dropLastResults: true,
        });
        const lastIncomplete = messages.find(m => m.id === 'a-179')!;
        const earlierPartial = messages.find(m => m.id === 'a-175')!;
        const completeRound = messages.find(m => m.id === 'a-2')!;
        expect(MessageBlocks.isTurnToolExecuting(lastIncomplete, messages, true)).toBe(true);
        expect(MessageBlocks.isTurnToolExecuting(earlierPartial, messages, true)).toBe(false);
        expect(MessageBlocks.isTurnToolExecuting(completeRound, messages, true)).toBe(false);
        expect(MessageBlocks.isTurnToolExecuting(lastIncomplete, messages, false)).toBe(false);
        expect(MessageBlocks.turnToolResultsComplete(lastIncomplete, messages)).toBe(false);
        expect(MessageBlocks.turnToolResultsComplete(completeRound, messages)).toBe(true);
    });
});

describe('pending task 卡片可点（复用子会话）', () => {
    const pendingTask = (input: Record<string, unknown>) =>
        MessageBlocks.toolCallViewFromUse(
            {type: 'tool_use', id: 'tu-task', name: 'task', input},
            new Map(),
        );

    it('F-B1: 不传 pendingSubagentSessions 也能从 input.sessionId 得到可点 id', () => {
        const view = pendingTask({description: '复用第二次', sessionId: 'kid-1'});
        expect(view.status).toBe('pending');
        expect(view.subagentSessionId).toBe('kid-1');
    });

    it('F-B2: 无 sessionId 时回退 title 映射（新建路径的 pending 卡仍可点）', () => {
        const view = MessageBlocks.toolCallViewFromUse(
            {
                type: 'tool_use',
                id: 'tu-task',
                name: 'task',
                input: {description: '新建任务'},
            },
            new Map(),
            {pendingSubagentSessions: new Map([['新建任务', 'kid-new']])},
        );
        expect(view.subagentSessionId).toBe('kid-new');
    });

    it('无 sessionId 且未传映射时不注入 subagentSessionId', () => {
        expect(pendingTask({description: 'x'}).subagentSessionId).toBeUndefined();
    });

    it('T-UI2: 已完成的 task 工具从 result.value.subagentSessionId 得到跳转 id', () => {
        const results = new Map([
            [
                'tu-task',
                {
                    type: 'tool_result',
                    toolUseId: 'tu-task',
                    tool: 'task',
                    result: {ok: true, value: {text: 'ok', subagentSessionId: 'kid-done'}},
                },
            ],
        ]);
        const view = MessageBlocks.toolCallViewFromUse({type: 'tool_use', id: 'tu-task', name: 'task', input: {description: '跑完了'}}, results);
        expect(view.status).toBe('success');
        expect(view.subagentSessionId).toBe('kid-done');
    });
});

describe('T-TR4/T-TR6 工具结果真实形状（失败短话 / 取消 / 用户停掉 task）', () => {
    it('T-TR4: TOOL_FAILED 带 details.cause → 视图短话是去掉 Error: 前缀的原因', () => {
        const toolUse = {type: 'tool_use' as const, id: 'tu-fail', name: 'read', input: {path: '/missing'}};
        const toolResult = {
            type: 'tool_result' as const,
            toolUseId: 'tu-fail',
            tool: 'read',
            result: {
                ok: false,
                error: {
                    name: 'TOOL_FAILED',
                    key: 'TOOL_FAILED',
                    code: 104007,
                    desc: 'tool execution failed',
                    message: 'Tool failed: read',
                    details: {toolName: 'read', cause: {name: 'Error', message: '磁盘读取失败'}, detail: 'Tool failed: read'},
                },
            },
        };
        const messages = [msg('a1', 'assistant', [toolUse], 1), msg('u1', 'user', [toolResult], 2)];
        const items = MessageBlocks.buildChatListItems(messages);
        expect(items).toHaveLength(1);
        if (items[0]?.kind === 'message') {
            const view = items[0].tools[0];
            expect(view?.status).toBe('error');
            expect(view?.summary).toBe('磁盘读取失败');
            expect(view?.resultContent).toBe('Error: 磁盘读取失败');
        }
    });

    it('T-TR4: TOOL_CANCELLED → ok=false 且无短话，界面回落输入摘要', () => {
        const toolUse = {type: 'tool_use' as const, id: 'tu-cancel', name: 'read', input: {path: '/a.md'}};
        const toolResult = {
            type: 'tool_result' as const,
            toolUseId: 'tu-cancel',
            tool: 'read',
            result: {
                ok: false,
                error: {
                    name: 'TOOL_CANCELLED',
                    key: 'TOOL_CANCELLED',
                    code: 104009,
                    desc: 'tool execution cancelled',
                    message: 'tool execution cancelled',
                    details: {toolName: 'read'},
                },
            },
        };
        const messages = [msg('a1', 'assistant', [toolUse], 1), msg('u1', 'user', [toolResult], 2)];
        const results = MessageBlocks.buildToolResultByUseId(messages);
        const block = results.get('tu-cancel')!;
        const resultView = ToolResultViews.from(block);
        expect(resultView.ok).toBe(false);
        expect(resultView.summary).toBeUndefined();
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            const view = items[0].tools[0]!;
            expect(view.status).toBe('error');
            expect(view.summary).toBeUndefined();
            expect(view.resultContent).toBe('工具调用已取消');
            expect(ToolSummary.callSummary(view)).toBe('/a.md');
        }
    });

    it('T-TR6: 被用户停掉的 task → 视图失败、短话是「用户停止」、仍保留 subagentSessionId', () => {
        const value = {text: '[用户停止，无已生成文本]', subagentSessionId: 's1', stopped: true, failureReason: '用户停止'};
        const toolUse = {type: 'tool_use' as const, id: 'tu-task', name: 'task', input: {description: '查一下'}};
        const toolResult = {type: 'tool_result' as const, toolUseId: 'tu-task', tool: 'task', result: {ok: true as const, value}};
        const messages = [msg('a1', 'assistant', [toolUse], 1), msg('u1', 'user', [toolResult], 2)];
        const results = MessageBlocks.buildToolResultByUseId(messages);
        const resultView = ToolResultViews.from(results.get('tu-task')!);
        expect(resultView.ok).toBe(false);
        expect(resultView.summary).toBe('用户停止');
        expect(resultView.subagentSessionId).toBe('s1');
        const items = MessageBlocks.buildChatListItems(messages);
        if (items[0]?.kind === 'message') {
            const view = items[0].tools[0]!;
            expect(view.status).toBe('error');
            expect(view.summary).toBe('用户停止');
            expect(view.subagentSessionId).toBe('s1');
            expect(view.resultContent).toBe(JSON.stringify(value, null, 2));
        }
    });
});
