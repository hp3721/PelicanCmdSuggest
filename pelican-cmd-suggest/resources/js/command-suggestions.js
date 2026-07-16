import {
    decodeBase64Url,
    encodeBase64Url,
    requestKey,
    ResponseAssembler,
} from './suggestion-protocol.js';
import {
    applySuggestion,
    clamp,
    commandRoot,
    sortSuggestions,
} from './suggestion-model.js';
import { MAX_VISIBLE_SUGGESTIONS, SuggestionView } from './suggestion-view.js';

const REQUEST_DELAY_MS = 90;
const RESPONSE_TIMEOUT_MS = 10_000;

window.__pelicanCmdSuggestRuntime?.destroy?.();

const bridge = window.__pelicanCmdSuggestBridge;
let controller = null;
let currentSocket = bridge?.sockets?.findLast((socket) => socket.readyState === WebSocket.OPEN) ?? null;
let requestSequence = 0;

function nextRequestId() {
    requestSequence = (requestSequence + 1) % Number.MAX_SAFE_INTEGER;
    return `${Date.now().toString(36)}_${requestSequence.toString(36)}`;
}

function findSocket() {
    if (currentSocket?.readyState === WebSocket.OPEN) {
        return currentSocket;
    }

    currentSocket = bridge?.sockets?.findLast((socket) => socket.readyState === WebSocket.OPEN) ?? null;
    return currentSocket;
}

class SuggestionController {
    constructor(input) {
        this.input = input;
        this.requestId = null;
        this.requestTimer = null;
        this.responseTimer = null;
        this.blurTimer = null;
        this.caretFrame = null;
        this.lastRequestKey = null;
        this.resultKey = null;
        this.resultValue = '';
        this.resultCursor = 0;
        this.responseAssembler = new ResponseAssembler();
        this.allSuggestions = [];
        this.suggestions = [];
        this.usage = [];
        this.range = { start: 0, length: 0 };
        this.usageStart = 0;
        this.selected = 0;
        this.offset = 0;
        this.originalValue = '';
        this.requestValue = '';
        this.requestCursor = 0;
        this.tabCycles = false;
        this.suppressInputRequest = false;
        this.destroyed = false;
        this.view = new SuggestionView(input, {
            beginScrollbarDrag: () => {
                this.tabCycles = false;
            },
            selectSuggestion: (index) => {
                this.selected = index;
                this.render();
            },
            setOffset: (offset) => {
                this.offset = offset;
                this.render();
            },
            useSuggestion: (index) => {
                this.selected = index;
                this.useSuggestion();
            },
        });

        this.onInput = () => {
            if (this.suppressInputRequest) {
                return;
            }
            this.tabCycles = false;
            this.scheduleRequest();
        };
        this.onCaretChange = () => {
            this.tabCycles = false;
            this.scheduleRequest();
        };
        this.onFocus = () => {
            this.tabCycles = false;
            clearTimeout(this.blurTimer);
            cancelAnimationFrame(this.caretFrame);
            this.caretFrame = requestAnimationFrame(() => this.scheduleRequest({ force: true }));
        };
        this.onPointerUp = () => {
            this.tabCycles = false;
            clearTimeout(this.blurTimer);
            cancelAnimationFrame(this.caretFrame);
            this.caretFrame = requestAnimationFrame(() => this.scheduleRequest({
                force: !this.hasVisibleResults(),
            }));
        };
        this.onKeyUp = (event) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                this.tabCycles = false;
                this.scheduleRequest();
            }
        };
        this.onInputScroll = () => this.view.renderInline();
        this.onDocumentPointerDown = (event) => {
            if (event.target !== this.input && !this.view.list.contains(event.target)) {
                this.hide();
            }
        };
        this.onBlur = () => {
            clearTimeout(this.blurTimer);
            this.blurTimer = setTimeout(() => {
                this.hide();
            }, 100);
        };
        this.onKeyDown = (event) => this.handleKeyDown(event);

        input.addEventListener('input', this.onInput);
        input.addEventListener('click', this.onCaretChange);
        input.addEventListener('focus', this.onFocus);
        input.addEventListener('pointerup', this.onPointerUp);
        input.addEventListener('keyup', this.onKeyUp);
        input.addEventListener('scroll', this.onInputScroll);
        input.addEventListener('blur', this.onBlur);
        input.addEventListener('keydown', this.onKeyDown, true);
        document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
    }

    scheduleRequest({ force = false } = {}) {
        if (
            this.input.readOnly
            || this.input.disabled
            || !this.input.isConnected
            || this.input.value.trim() === ''
        ) {
            clearTimeout(this.requestTimer);
            this.hide();
            this.lastRequestKey = null;
            return;
        }

        const cursor = this.input.selectionStart ?? this.input.value.length;
        if (this.input.value.startsWith('/') && cursor < 1) {
            clearTimeout(this.requestTimer);
            this.hide();
            this.lastRequestKey = null;
            return;
        }

        const currentRequestKey = requestKey(this.input.value, cursor);
        clearTimeout(this.requestTimer);

        if (!force && currentRequestKey === this.resultKey) {
            this.render();
            return;
        }

        if (!force && currentRequestKey === this.lastRequestKey && this.requestId !== null) {
            this.keepCurrentResultsVisible();
            return;
        }

        if (!this.keepCurrentResultsVisible()) {
            this.hide();
        }
        this.requestTimer = setTimeout(() => this.request(currentRequestKey, { force }), REQUEST_DELAY_MS);
    }

    request(expectedRequestKey, { force = false } = {}) {
        const socket = findSocket();
        if (!socket || this.input.value.trim() === '') {
            return;
        }

        const cursor = this.input.selectionStart ?? this.input.value.length;
        const currentKey = requestKey(this.input.value, cursor);
        if (
            currentKey !== expectedRequestKey
            || (!force && currentKey === this.lastRequestKey && this.requestId !== null)
        ) {
            return;
        }

        this.lastRequestKey = expectedRequestKey;
        this.requestId = nextRequestId();
        this.requestValue = this.input.value;
        this.requestCursor = cursor;
        this.responseAssembler.clear();
        clearTimeout(this.responseTimer);

        const payload = encodeBase64Url(JSON.stringify({
            value: this.requestValue,
            cursor: this.requestCursor,
        }));

        socket.send(JSON.stringify({
            event: 'send command',
            args: [`${bridge.requestMarker}${this.requestId}:${payload}`],
        }));

        this.responseTimer = setTimeout(() => {
            this.responseAssembler.clear();
            this.requestId = null;
            this.lastRequestKey = null;
        }, RESPONSE_TIMEOUT_MS);
    }

    acceptFrame(frame) {
        const encoded = this.responseAssembler.accept(frame, this.requestId);

        if (encoded === null) {
            return;
        }

        clearTimeout(this.responseTimer);
        try {
            const response = JSON.parse(decodeBase64Url(encoded));
            if (
                response.requestId !== this.requestId
                || this.input.value !== this.requestValue
                || (this.input.selectionStart ?? this.input.value.length) !== this.requestCursor
            ) {
                this.requestId = null;
                this.lastRequestKey = null;
                return;
            }

            this.resultKey = requestKey(this.requestValue, this.requestCursor);
            this.resultValue = this.requestValue;
            this.resultCursor = this.requestCursor;
            this.requestId = null;
            this.lastRequestKey = null;
            this.originalValue = this.requestValue;
            this.range = {
                start: Number(response.start) || 0,
                length: Number(response.length) || 0,
            };
            this.usageStart = Number(response.usageStart) || 0;
            this.usage = Array.isArray(response.usage)
                ? response.usage.filter((line) => typeof line === 'string' && line !== '')
                : [];
            this.allSuggestions = sortSuggestions(
                Array.isArray(response.suggestions) ? response.suggestions : [],
                this.input.value,
                this.input.selectionStart ?? this.input.value.length,
            );
            this.suggestions = this.allSuggestions;
            this.selected = 0;
            this.offset = 0;
            this.tabCycles = false;
            this.render();
        } catch {
            this.requestId = null;
            this.lastRequestKey = null;
            this.hide();
        }
    }

    hasVisibleResults() {
        return this.view.hasVisibleResults();
    }

    keepCurrentResultsVisible() {
        if (this.keepCompatibleSuggestionsVisible()) {
            return true;
        }

        if (
            this.view.isUsageVisible()
            && this.usage.length > 0
            && commandRoot(this.input.value) === commandRoot(this.resultValue)
        ) {
            this.view.position();
            return true;
        }

        return false;
    }

    keepCompatibleSuggestionsVisible() {
        if (
            !this.view.isListVisible()
            || this.allSuggestions.length === 0
            || this.resultCursor !== this.resultValue.length
            || (this.input.selectionStart ?? this.input.value.length) !== this.input.value.length
        ) {
            return false;
        }

        const selectedSuggestion = this.suggestions[this.selected];
        const compatible = this.allSuggestions.filter((suggestion) => this.apply(suggestion).startsWith(this.input.value));
        if (compatible.length === 0) {
            return false;
        }

        this.suggestions = compatible;
        const selectedIndex = compatible.indexOf(selectedSuggestion);
        this.selected = selectedIndex >= 0 ? selectedIndex : 0;
        this.offset = clamp(
            this.offset,
            0,
            Math.max(compatible.length - MAX_VISIBLE_SUGGESTIONS, 0),
        );
        this.render();
        return true;
    }

    render() {
        this.offset = clamp(
            this.offset,
            0,
            Math.max(this.suggestions.length - MAX_VISIBLE_SUGGESTIONS, 0),
        );
        this.view.render({
            offset: this.offset,
            originalValue: this.originalValue,
            range: this.range,
            resultCursor: this.resultCursor,
            resultValue: this.resultValue,
            selected: this.selected,
            suggestions: this.suggestions,
            usage: this.usage,
            usageStart: this.usageStart,
        });
    }

    apply(suggestion) {
        return applySuggestion(this.originalValue, this.range, suggestion);
    }

    useSuggestion() {
        const suggestion = this.suggestions[this.selected];
        if (!suggestion) {
            return;
        }

        const value = this.apply(suggestion);
        const caret = Math.min(this.range.start + suggestion.text.length, value.length);
        this.suppressInputRequest = true;
        try {
            this.input.value = value;
            this.input.setSelectionRange(caret, caret);
            this.input.dispatchEvent(new Event('input', { bubbles: true }));
        } finally {
            this.suppressInputRequest = false;
        }
        this.tabCycles = true;
        this.render();
    }

    cycle(direction) {
        this.selected = (this.selected + direction + this.suggestions.length) % this.suggestions.length;
        if (this.selected < this.offset) {
            this.offset = this.selected;
        } else if (this.selected >= this.offset + MAX_VISIBLE_SUGGESTIONS) {
            this.offset = clamp(
                this.selected - MAX_VISIBLE_SUGGESTIONS + 1,
                0,
                Math.max(this.suggestions.length - MAX_VISIBLE_SUGGESTIONS, 0),
            );
        }
        this.render();
    }

    handleKeyDown(event) {
        if (event.key === 'Enter') {
            this.cancelPending();
            this.hide();
            return;
        }

        if (!this.view.isListVisible() || this.suggestions.length === 0) {
            return;
        }

        if (event.key === 'ArrowUp') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.tabCycles = false;
            this.cycle(-1);
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.tabCycles = false;
            this.cycle(1);
        } else if (event.key === 'Tab') {
            event.preventDefault();
            event.stopImmediatePropagation();
            if (this.tabCycles) {
                this.cycle(event.shiftKey ? -1 : 1);
            }
            this.useSuggestion();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.tabCycles = false;
            this.hide();
        }
    }

    cancelPending() {
        clearTimeout(this.requestTimer);
        clearTimeout(this.responseTimer);
        clearTimeout(this.blurTimer);
        cancelAnimationFrame(this.caretFrame);
        this.responseAssembler.clear();
        this.requestId = null;
        this.lastRequestKey = null;
    }

    hide() {
        this.view.hide();
    }

    destroy() {
        if (this.destroyed) {
            return;
        }
        this.destroyed = true;
        this.cancelPending();
        this.input.removeEventListener('input', this.onInput);
        this.input.removeEventListener('click', this.onCaretChange);
        this.input.removeEventListener('focus', this.onFocus);
        this.input.removeEventListener('pointerup', this.onPointerUp);
        this.input.removeEventListener('keyup', this.onKeyUp);
        this.input.removeEventListener('scroll', this.onInputScroll);
        this.input.removeEventListener('blur', this.onBlur);
        this.input.removeEventListener('keydown', this.onKeyDown, true);
        document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
        this.view.destroy();
    }
}

function scan() {
    const input = document.querySelector('#send-command');

    if (controller && (!controller.input.isConnected || controller.input !== input)) {
        controller.destroy();
        controller = null;
    }

    if (!controller && input instanceof HTMLInputElement) {
        controller = new SuggestionController(input);
    }
}

function handleSocket({ detail }) {
    currentSocket = detail.socket;
    if (controller && document.activeElement === controller.input) {
        controller.lastRequestKey = null;
        controller.scheduleRequest({ force: true });
    }
}

function handleFrames({ detail }) {
    if (!controller) {
        return;
    }

    for (const frame of detail.frames) {
        controller.acceptFrame(frame);
    }
}

document.addEventListener('livewire:navigated', scan);
window.addEventListener('pelican-cmd-suggest:socket', handleSocket);
window.addEventListener('pelican-cmd-suggest:frames', handleFrames);
const observer = new MutationObserver(scan);
observer.observe(document.documentElement, { childList: true, subtree: true });

window.__pelicanCmdSuggestRuntime = {
    destroy() {
        document.removeEventListener('livewire:navigated', scan);
        window.removeEventListener('pelican-cmd-suggest:socket', handleSocket);
        window.removeEventListener('pelican-cmd-suggest:frames', handleFrames);
        observer.disconnect();
        controller?.destroy();
        controller = null;
    },
};

scan();
