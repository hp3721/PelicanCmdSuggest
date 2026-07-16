import assert from 'node:assert/strict';
import test from 'node:test';
import {
    decodeBase64Url,
    encodeBase64Url,
    requestKey,
    ResponseAssembler,
} from '../resources/js/suggestion-protocol.js';

test('base64url preserves Unicode without padding or standard alphabet characters', () => {
    const encoded = encodeBase64Url('summon café 🦜');

    assert.doesNotMatch(encoded, /[+/=]/);
    assert.equal(decodeBase64Url(encoded), 'summon café 🦜');
});

test('request keys distinguish values and caret positions', () => {
    assert.notEqual(requestKey('/summon', 3), requestKey('/summon', 7));
    assert.notEqual(requestKey('/summon', 7), requestKey('/trigger', 7));
});

test('response frames assemble in any order', () => {
    const assembler = new ResponseAssembler();

    assert.equal(assembler.accept({ requestId: 'one', part: 2, total: 2, payload: 'bar' }, 'one'), null);
    assert.equal(assembler.accept({ requestId: 'one', part: 1, total: 2, payload: 'foo' }, 'one'), 'foobar');
});

test('response assembler rejects unrelated and invalid frames', () => {
    const assembler = new ResponseAssembler();

    assert.equal(assembler.accept({ requestId: 'other', part: 1, total: 1, payload: 'x' }, 'one'), null);
    assert.equal(assembler.accept({ requestId: 'one', part: 0, total: 1, payload: 'x' }, 'one'), null);
    assert.equal(assembler.accept({ requestId: 'one', part: 2, total: 1, payload: 'x' }, 'one'), null);
});

test('clearing an assembler discards an incomplete response', () => {
    const assembler = new ResponseAssembler();

    assembler.accept({ requestId: 'one', part: 1, total: 2, payload: 'old' }, 'one');
    assembler.clear();

    assert.equal(assembler.accept({ requestId: 'one', part: 2, total: 2, payload: 'new' }, 'one'), null);
});
