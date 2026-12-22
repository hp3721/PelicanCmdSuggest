import assert from 'node:assert/strict';
import test from 'node:test';
import { requestKey } from '../resources/js/suggestion-protocol.js';

test('request keys distinguish values and caret positions', () => {
    assert.notEqual(requestKey('/summon', 3), requestKey('/summon', 7));
    assert.notEqual(requestKey('/summon', 7), requestKey('/trigger', 7));
});
