export function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(value, maximum));
}

export function commandRoot(value) {
    return value.trimStart().split(/\s/, 1)[0] ?? '';
}

export function sortSuggestions(suggestions, value, cursor) {
    const beforeCursor = value.slice(0, cursor);
    const lastWord = beforeCursor.slice(Math.max(beforeCursor.lastIndexOf(' '), beforeCursor.lastIndexOf('\t')) + 1).toLocaleLowerCase();

    return suggestions
        .filter((suggestion) => suggestion && typeof suggestion.text === 'string')
        .sort((left, right) => {
            const leftText = left.text.toLocaleLowerCase();
            const rightText = right.text.toLocaleLowerCase();
            const leftExact = leftText.startsWith(lastWord) || leftText.startsWith(`minecraft:${lastWord}`);
            const rightExact = rightText.startsWith(lastWord) || rightText.startsWith(`minecraft:${lastWord}`);
            return Number(rightExact) - Number(leftExact);
        });
}

export function applySuggestion(originalValue, range, suggestion) {
    const start = clamp(range.start, 0, originalValue.length);
    const end = clamp(start + range.length, start, originalValue.length);
    return originalValue.slice(0, start) + suggestion.text + originalValue.slice(end);
}
