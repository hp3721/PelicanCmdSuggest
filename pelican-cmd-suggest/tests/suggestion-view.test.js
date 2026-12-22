import assert from 'node:assert/strict';
import test from 'node:test';
import { SuggestionView } from '../resources/js/suggestion-view.js';

test('width cache follows results and font, with fresh padding on every layout', () => {
    let calls = 0;
    const view = Object.create(SuggestionView.prototype);
    view.measureContext = {
        measureText(text) {
            calls++;
            return { width: text.length * 1.5 };
        },
    };
    view.configureMeasurement = (font) => { view.measureContext.font = font; };
    const lines = [{ text: 'one' }, { text: 'three' }];
    assert.equal(view.contentWidth(lines, '12px serif', 2), 10);
    assert.equal(view.contentWidth(lines, '12px serif', 4), 12);
    assert.equal(calls, 2);
    assert.equal(view.contentWidth(lines, '13px serif', 4), 12);
    assert.equal(calls, 4);
    assert.equal(view.contentWidth(['a'], '13px serif', 1), 3);
    assert.equal(calls, 5);
});
