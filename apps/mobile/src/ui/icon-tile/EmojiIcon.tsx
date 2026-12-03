/**
 * 表情图标：给沿用 emoji 的设置入口放进 IconTile 的图标块里（作为 icon 节点传入）。
 * emoji 自带颜色，不跟随强调色；只定字号。
 */
import React from 'react';
import {StyleSheet, Text} from 'react-native';

export function EmojiIcon({glyph}: {glyph: string}) {
    return <Text style={styles.emoji}>{glyph}</Text>;
}

const styles = StyleSheet.create({
    emoji: {fontSize: 24},
});
