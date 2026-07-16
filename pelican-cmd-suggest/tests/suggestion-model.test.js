import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applySuggestion,
    clamp,
    commandRoot,
    sortSuggestions,
} from '../resources/js/suggestion-model.js';

test('clamp confines values to an inclusive range', () => {
    assert.equal(clamp(-1, 0, 10), 0);
    assert.equal(clamp(5, 0, 10), 5);
    assert.equal(clamp(11, 0, 10), 10);
});

test('command roots ignore leading whitespace but preserve the slash', () => {
    assert.equal(commandRoot('  /trigger objective'), '/trigger');
    assert.equal(commandRoot('summon minecraft:pig'), 'summon');
});

test('sorting prioritizes the typed word and its Minecraft namespace form', () => {
    const suggestions = [
        { text: 'minecraft:acacia_boat' },
        { text: 'minecraft:magma_cube' },
        { text: 'marker' },
    ];

    assert.deepEqual(
        sortSuggestions(suggestions, '/summon ma', 10).map(({ text }) => text),
        ['minecraft:magma_cube', 'marker', 'minecraft:acacia_boat'],
    );
});

test('applying a suggestion replaces only the Brigadier range', () => {
    assert.equal(
        applySuggestion('/summon mi tail', { start: 8, length: 2 }, { text: 'minecraft:pig' }),
        '/summon minecraft:pig tail',
    );
});

test('applying a suggestion at an interior caret does not duplicate trailing text', () => {
    assert.equal(
        applySuggestion('/forceload', { start: 1, length: 9 }, { text: 'forceload' }),
        '/forceload',
    );
});

test('suggestion ranges are clamped to the current original value', () => {
    assert.equal(
        applySuggestion('/say', { start: -20, length: 100 }, { text: 'help' }),
        'help',
    );
});
