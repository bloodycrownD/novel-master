import {type ChatMessageData} from '@novel-master/core/model/chat';
import {ChatRepository} from '@/lib/repository/chat/impl/chat.repository';
import {Services} from '@/lib/service/registry';

// R18：message-edit 删除（合并规则收核心 ChatParts.applyTextEdit），断言对象搬
// chat 服务行合并后形态（真装配：行逐字转调核心行，规则本体仍由核心测试锁）。
// 对象装配改道（原 new DefaultChatService({chatRepo: new ChatRepository({agentRegistry})})）：
// 两行都零参直造，chatRepo 登记进登记表后取 chat 行。
Services.register('chatRepo', new ChatRepository());
const chat = Services.get('chat');

function msg(
    role: string,
    blocks: ChatMessageData['content']['blocks'],
): ChatMessageData {
    return {
        id: 'm1',
        sessionId: 's1',
        seq: 1,
        role,
        content: {blocks},
        provider: null,
        raw: null,
        createdAtMs: 1,
        hidden: false,
    };
}

describe('message-edit', () => {
    it('allows editing plain text user and assistant messages', () => {
        expect(
            chat.editableText(msg('user', [{type: 'text', text: 'hello'}])),
        ).toBe('hello');
        expect(
            chat.editableText(
                msg('assistant', [{type: 'text', text: 'reply'}]),
            ),
        ).toBe('reply');
    });

    it('allows editing text when tool_use blocks are present', () => {
        expect(
            chat.editableText(
                msg('assistant', [
                    {type: 'text', text: 'before tools'},
                    {type: 'tool_use', id: 't1', name: 'vfs.read', input: {}},
                ]),
            ),
        ).toBe('before tools');
    });

    it('returns null for pure tool_use assistant messages', () => {
        expect(
            chat.editableText(
                msg('assistant', [
                    {type: 'tool_use', id: 't1', name: 'vfs.read', input: {}},
                ]),
            ),
        ).toBeNull();
    });

    it('applyTextEdit preserves tool_use and thinking block order', () => {
        const original = msg('assistant', [
            {type: 'thinking', text: 'hmm'},
            {type: 'text', text: 'old'},
            {type: 'tool_use', id: 't1', name: 'vfs.read', input: {path: '/a'}},
            {type: 'text', text: 'tail'},
        ]);
        const merged = chat.applyTextEdit(original, 'new body');
        expect(merged.ok).toBe(true);
        if (merged.ok) {
            expect(merged.value.content.blocks).toEqual([
                {type: 'thinking', text: 'hmm'},
                {type: 'text', text: 'new body'},
                {type: 'tool_use', id: 't1', name: 'vfs.read', input: {path: '/a'}},
            ]);
        }
    });
});
