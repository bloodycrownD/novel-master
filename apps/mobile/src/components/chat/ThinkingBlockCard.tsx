/**
 * Collapsible model reasoning (thinking block), embedded in assistant bubbles by default.
 */
import React, {useState} from 'react';
import {Text} from 'react-native';
import {CollapsibleCard} from '@/ui/card/CollapsibleCard';
import {coreT} from '@/lib/infra/i18n/core';
import {RichContentBody} from '@/ui/rich-content/RichContentBody';
import {RichContentLimits} from '@/lib/logic/rich-content/rich-content-limits';
import {useTheme} from '@/ui/theme/ThemeContext';
import {thinkingBlockCardStyles} from '@/styles/components/chat/thinking-block-card.styles';

type Props = {
    text: string;
    /** When true, card starts expanded (e.g. live streaming). */
    defaultExpanded?: boolean;
    /** Grey out when parent message is hidden from prompt. */
    dimmed?: boolean;
    /** Same pref as assistant bubbles; uses RichContentBody when on. */
    richTextEnabled?: boolean;
    richRenderEpoch?: number;
    contentId?: string;
    /** Inside assistant bubble (no standalone card chrome). */
    embedded?: boolean;
    /** Divider below expanded thinking when reply text follows. */
    showDividerBelow?: boolean;
};

export function ThinkingBlockCard({
    text,
    defaultExpanded = false,
    dimmed = false,
    richTextEnabled = false,
    richRenderEpoch = 0,
    contentId = 'thinking',
    embedded = true,
    showDividerBelow = false,
}: Props) {
    const {tokens} = useTheme();
    const [expanded, setExpanded] = useState(defaultExpanded);
    const trimmed = text.trim();
    if (!trimmed) {
        return null;
    }

    const useRich = expanded && richTextEnabled && !RichContentLimits.isOverLimit(trimmed);

    return (
        <CollapsibleCard
            expanded={expanded}
            onToggle={setExpanded}
            title={<Text style={thinkingBlockCardStyles.title}>{coreT({key: "label.transcript.thinking_header"})}</Text>}
            style={[
                embedded ? thinkingBlockCardStyles.embedded : thinkingBlockCardStyles.card,
                {opacity: dimmed ? 0.55 : 1},
            ]}
            showDividerBelow={showDividerBelow}
        >
            {useRich ? <RichContentBody content={trimmed} fallbackTextColor={tokens.textSecondary} /> : <Text style={thinkingBlockCardStyles.body}>{trimmed}</Text>}
        </CollapsibleCard>
    );
}

