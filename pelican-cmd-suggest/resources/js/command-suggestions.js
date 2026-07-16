const REQUEST_MARKER = '@@PELICAN_CMD_SUGGEST_REQ_V1@@';
const REQUEST_DELAY_MS = 90;
const RESPONSE_TIMEOUT_MS = 10_000;
const MAX_VISIBLE_SUGGESTIONS = 10;

window.__pelicanCmdSuggestRuntime?.destroy?.();

const bridge = window.__pelicanCmdSuggestBridge;
let controller = null;
let currentSocket = bridge?.sockets?.findLast((socket) => socket.readyState === WebSocket.OPEN) ?? null;
let requestSequence = 0;

function encodeBase64Url(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') || '-';
}

function decodeBase64Url(value) {
    const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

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

function clamp(value, minimum, maximum) {
    return Math.max(minimum, Math.min(value, maximum));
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
        this.parts = new Map();
        this.totalParts = 0;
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
        this.scrollDrag = null;
        this.destroyed = false;
        this.measureContext = document.createElement('canvas').getContext('2d');

        this.list = document.createElement('div');
        this.list.className = 'pelican-cmd-suggest-list';
        this.list.setAttribute('role', 'listbox');
        this.list.dataset.visible = 'false';

        this.options = document.createElement('div');
        this.options.className = 'pelican-cmd-suggest-options';

        this.scrollbar = document.createElement('div');
        this.scrollbar.className = 'pelican-cmd-suggest-scrollbar';
        this.scrollbar.dataset.visible = 'false';
        this.scrollbar.dataset.dragging = 'false';
        this.scrollbar.setAttribute('aria-hidden', 'true');

        this.scrollbarThumb = document.createElement('div');
        this.scrollbarThumb.className = 'pelican-cmd-suggest-scrollbar-thumb';
        this.scrollbar.append(this.scrollbarThumb);
        this.list.append(this.options, this.scrollbar);

        this.usageBox = document.createElement('div');
        this.usageBox.className = 'pelican-cmd-suggest-usage';
        this.usageBox.dataset.visible = 'false';

        this.inline = document.createElement('div');
        this.inline.className = 'pelican-cmd-suggest-inline';
        this.inline.dataset.visible = 'false';
        this.inline.innerHTML = '<span class="pelican-cmd-suggest-inline-content"><span class="pelican-cmd-suggest-inline-prefix"></span><span class="pelican-cmd-suggest-inline-suffix"></span></span>';
        this.inlineContent = this.inline.querySelector('.pelican-cmd-suggest-inline-content');
        this.inlinePrefix = this.inline.querySelector('.pelican-cmd-suggest-inline-prefix');
        this.inlineSuffix = this.inline.querySelector('.pelican-cmd-suggest-inline-suffix');

        document.body.append(this.list, this.usageBox, this.inline);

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
        this.onInputScroll = () => this.renderInline();
        this.onListWheel = (event) => this.handleWheel(event);
        this.onListPointerMove = (event) => this.handlePointerMove(event);
        this.onScrollbarPointerDown = (event) => this.beginScrollbarDrag(event);
        this.onScrollbarPointerMove = (event) => this.dragScrollbar(event);
        this.onScrollbarPointerUp = (event) => this.endScrollbarDrag(event);
        this.onScrollbarLostPointerCapture = (event) => this.clearScrollbarDrag(event);
        this.onDocumentPointerDown = (event) => {
            if (event.target !== this.input && !this.list.contains(event.target)) {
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
        this.onViewportChange = () => this.position();

        input.addEventListener('input', this.onInput);
        input.addEventListener('click', this.onCaretChange);
        input.addEventListener('focus', this.onFocus);
        input.addEventListener('pointerup', this.onPointerUp);
        input.addEventListener('keyup', this.onKeyUp);
        input.addEventListener('scroll', this.onInputScroll);
        input.addEventListener('blur', this.onBlur);
        input.addEventListener('keydown', this.onKeyDown, true);
        this.list.addEventListener('wheel', this.onListWheel, { passive: false });
        this.list.addEventListener('pointermove', this.onListPointerMove);
        this.scrollbarThumb.addEventListener('pointerdown', this.onScrollbarPointerDown);
        this.scrollbarThumb.addEventListener('lostpointercapture', this.onScrollbarLostPointerCapture);
        document.addEventListener('pointermove', this.onScrollbarPointerMove, true);
        document.addEventListener('pointerup', this.onScrollbarPointerUp, true);
        document.addEventListener('pointercancel', this.onScrollbarPointerUp, true);
        document.addEventListener('pointerdown', this.onDocumentPointerDown, true);
        window.addEventListener('resize', this.onViewportChange);
        window.addEventListener('scroll', this.onViewportChange, true);

        input.dataset.pelicanCmdSuggest = 'attached';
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

        const requestKey = `${this.input.value}\u0000${cursor}`;
        clearTimeout(this.requestTimer);

        if (!force && requestKey === this.resultKey) {
            this.render();
            return;
        }

        if (!force && requestKey === this.lastRequestKey && this.requestId !== null) {
            this.keepCurrentResultsVisible();
            return;
        }

        if (!this.keepCurrentResultsVisible()) {
            this.hide();
        }
        this.requestTimer = setTimeout(() => this.request(requestKey, { force }), REQUEST_DELAY_MS);
    }

    request(requestKey, { force = false } = {}) {
        const socket = findSocket();
        if (!socket || this.input.value.trim() === '') {
            return;
        }

        const cursor = this.input.selectionStart ?? this.input.value.length;
        const currentKey = `${this.input.value}\u0000${cursor}`;
        if (
            currentKey !== requestKey
            || (!force && currentKey === this.lastRequestKey && this.requestId !== null)
        ) {
            return;
        }

        this.lastRequestKey = requestKey;
        this.requestId = nextRequestId();
        this.requestValue = this.input.value;
        this.requestCursor = cursor;
        this.parts.clear();
        this.totalParts = 0;
        clearTimeout(this.responseTimer);

        const payload = encodeBase64Url(JSON.stringify({
            value: this.requestValue,
            cursor: this.requestCursor,
        }));

        socket.send(JSON.stringify({
            event: 'send command',
            args: [`${REQUEST_MARKER}${this.requestId}:${payload}`],
        }));

        this.responseTimer = setTimeout(() => {
            this.parts.clear();
            this.requestId = null;
            this.lastRequestKey = null;
        }, RESPONSE_TIMEOUT_MS);
    }

    acceptFrame(frame) {
        if (frame.requestId !== this.requestId || frame.part < 1 || frame.total < 1 || frame.part > frame.total) {
            return;
        }

        this.totalParts = frame.total;
        this.parts.set(frame.part, frame.payload);

        if (this.parts.size !== this.totalParts) {
            return;
        }

        let encoded = '';
        for (let part = 1; part <= this.totalParts; part += 1) {
            if (!this.parts.has(part)) {
                return;
            }
            encoded += this.parts.get(part);
        }

        clearTimeout(this.responseTimer);
        this.parts.clear();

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

            this.resultKey = `${this.requestValue}\u0000${this.requestCursor}`;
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
            this.allSuggestions = this.sortSuggestions(Array.isArray(response.suggestions) ? response.suggestions : []);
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

    sortSuggestions(suggestions) {
        const cursor = this.input.selectionStart ?? this.input.value.length;
        const beforeCursor = this.input.value.slice(0, cursor);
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

    hasVisibleResults() {
        return this.list.dataset.visible === 'true' || this.usageBox.dataset.visible === 'true';
    }

    commandRoot(value) {
        return value.trimStart().split(/\s/, 1)[0] ?? '';
    }

    keepCurrentResultsVisible() {
        if (this.keepCompatibleSuggestionsVisible()) {
            return true;
        }

        if (
            this.usageBox.dataset.visible === 'true'
            && this.usage.length > 0
            && this.commandRoot(this.input.value) === this.commandRoot(this.resultValue)
        ) {
            this.position();
            return true;
        }

        return false;
    }

    keepCompatibleSuggestionsVisible() {
        if (
            this.list.dataset.visible !== 'true'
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
        this.options.replaceChildren();
        this.usageBox.replaceChildren();

        if (document.activeElement !== this.input || this.input.value.trim() === '') {
            this.hide();
            return;
        }

        for (const line of this.usage) {
            const usageLine = document.createElement('div');
            usageLine.className = 'pelican-cmd-suggest-usage-line';
            usageLine.textContent = line;
            this.usageBox.append(usageLine);
        }
        this.usageBox.dataset.visible = String(this.suggestions.length === 0 && this.usage.length > 0);

        if (this.suggestions.length === 0) {
            this.list.dataset.visible = 'false';
            this.scrollbar.dataset.visible = 'false';
            this.inline.dataset.visible = 'false';
            this.position();
            return;
        }

        this.offset = clamp(
            this.offset,
            0,
            Math.max(this.suggestions.length - MAX_VISIBLE_SUGGESTIONS, 0),
        );
        const visible = this.suggestions.slice(this.offset, this.offset + MAX_VISIBLE_SUGGESTIONS);

        visible.forEach((suggestion, visibleIndex) => {
            const index = this.offset + visibleIndex;
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'pelican-cmd-suggest-option';
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', String(index === this.selected));
            option.dataset.index = String(index);
            option.textContent = suggestion.text;

            if (suggestion.tooltip) {
                option.title = suggestion.tooltip;
            }

            option.addEventListener('mousedown', (event) => event.preventDefault());
            option.addEventListener('click', () => {
                this.selected = index;
                this.useSuggestion();
            });
            this.options.append(option);
        });

        const scrollable = this.suggestions.length > MAX_VISIBLE_SUGGESTIONS;
        this.scrollbar.dataset.visible = String(scrollable);

        this.list.dataset.visible = 'true';
        if (scrollable) {
            const trackHeight = this.scrollbar.clientHeight;
            const visibleFraction = MAX_VISIBLE_SUGGESTIONS / this.suggestions.length;
            const thumbHeight = Math.max(12, trackHeight * visibleFraction);
            const progress = this.offset / (this.suggestions.length - MAX_VISIBLE_SUGGESTIONS);
            this.scrollbarThumb.style.height = `${thumbHeight}px`;
            this.scrollbarThumb.style.top = `${progress * (trackHeight - thumbHeight)}px`;
        }
        this.position();
        this.renderInline();
    }

    textWidth(text, element = this.input) {
        const style = getComputedStyle(element);
        this.measureContext.font = `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        if ('fontKerning' in this.measureContext) {
            this.measureContext.fontKerning = style.fontKerning;
        }
        if ('letterSpacing' in this.measureContext) {
            this.measureContext.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
        }
        return this.measureContext.measureText(text).width;
    }

    contentWidth(lines, element, horizontalPadding = 24) {
        const widest = Math.max(0, ...lines.map((line) => this.textWidth(line, element)));
        return Math.ceil(widest + horizontalPadding);
    }

    suggestionListWidth(lines) {
        const option = this.options.querySelector('.pelican-cmd-suggest-option');
        const optionStyle = option ? getComputedStyle(option) : null;
        const listStyle = getComputedStyle(this.list);
        const chrome = (
            (Number.parseFloat(optionStyle?.paddingLeft) || 0)
            + (Number.parseFloat(optionStyle?.paddingRight) || 0)
            + (Number.parseFloat(listStyle.borderLeftWidth) || 0)
            + (Number.parseFloat(listStyle.borderRightWidth) || 0)
            + (this.scrollbar.dataset.visible === 'true' ? this.scrollbar.offsetWidth : 0)
        );
        return this.contentWidth(lines, this.list, chrome);
    }

    usageBoxWidth(lines) {
        const usageLine = this.usageBox.querySelector('.pelican-cmd-suggest-usage-line');
        const lineStyle = usageLine ? getComputedStyle(usageLine) : null;
        const boxStyle = getComputedStyle(this.usageBox);
        const chrome = (
            (Number.parseFloat(lineStyle?.paddingLeft) || 0)
            + (Number.parseFloat(lineStyle?.paddingRight) || 0)
            + (Number.parseFloat(boxStyle.borderLeftWidth) || 0)
            + (Number.parseFloat(boxStyle.borderRightWidth) || 0)
        );
        return this.contentWidth(lines, this.usageBox, chrome);
    }

    position() {
        if (!this.input.isConnected) {
            return;
        }

        const rectangle = this.input.getBoundingClientRect();
        const style = getComputedStyle(this.input);
        const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
        const baseBottom = window.innerHeight - rectangle.top + 4;

        if (this.list.dataset.visible === 'true') {
            const suggestionPrefix = this.input.value.slice(0, clamp(this.range.start, 0, this.input.value.length));
            const requestedLeft = rectangle.left + paddingLeft + this.textWidth(suggestionPrefix) - this.input.scrollLeft;
            const left = clamp(requestedLeft, 4, window.innerWidth - 8);
            const maximumWidth = Math.max(0, window.innerWidth - left - 8);
            const width = Math.min(
                this.suggestionListWidth(this.suggestions.map((suggestion) => suggestion.text)),
                maximumWidth,
            );
            this.list.style.left = `${left}px`;
            this.list.style.bottom = `${baseBottom}px`;
            this.list.style.width = `${width}px`;
        }

        if (this.usageBox.dataset.visible === 'true') {
            const usagePrefix = this.input.value.slice(0, clamp(this.usageStart, 0, this.input.value.length));
            const requestedLeft = rectangle.left + paddingLeft + this.textWidth(usagePrefix) - this.input.scrollLeft;
            const left = clamp(requestedLeft, 4, window.innerWidth - 8);
            const width = Math.min(this.usageBoxWidth(this.usage), Math.max(0, window.innerWidth - left - 8));
            this.usageBox.style.left = `${left}px`;
            this.usageBox.style.bottom = `${baseBottom}px`;
            this.usageBox.style.width = `${width}px`;
        }

        this.renderInline();
    }

    renderInline() {
        const suggestion = this.suggestions[this.selected];
        const cursor = this.input.selectionStart ?? this.input.value.length;
        const applied = suggestion ? this.apply(suggestion) : '';

        if (
            this.input.value === ''
            || !suggestion
            || this.resultCursor !== this.resultValue.length
            || cursor !== this.input.value.length
            || !applied.startsWith(this.input.value)
        ) {
            this.inline.dataset.visible = 'false';
            return;
        }

        const suffix = applied.slice(this.input.value.length);
        if (!suffix) {
            this.inline.dataset.visible = 'false';
            return;
        }

        const rectangle = this.input.getBoundingClientRect();
        const style = getComputedStyle(this.input);
        const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
        const paddingRight = Number.parseFloat(style.paddingRight) || 0;
        const paddingTop = Number.parseFloat(style.paddingTop) || 0;

        this.inline.style.left = `${rectangle.left + paddingLeft}px`;
        this.inline.style.top = `${rectangle.top + paddingTop}px`;
        this.inline.style.width = `${Math.max(0, rectangle.width - paddingLeft - paddingRight)}px`;
        this.inline.style.height = style.lineHeight;
        this.inline.style.font = style.font;
        this.inline.style.letterSpacing = style.letterSpacing;
        this.inline.style.lineHeight = style.lineHeight;
        this.inlineContent.style.display = 'inline-block';
        this.inlineContent.style.transform = `translateX(${-this.input.scrollLeft}px)`;
        this.inlinePrefix.textContent = this.input.value;
        this.inlineSuffix.textContent = suffix;
        this.inline.dataset.visible = 'true';
    }

    apply(suggestion) {
        const start = clamp(this.range.start, 0, this.originalValue.length);
        const end = clamp(start + this.range.length, start, this.originalValue.length);
        return this.originalValue.slice(0, start) + suggestion.text + this.originalValue.slice(end);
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

    handleWheel(event) {
        if (this.list.dataset.visible !== 'true' || this.suggestions.length <= MAX_VISIBLE_SUGGESTIONS) {
            return;
        }

        event.preventDefault();
        const direction = event.deltaY > 0 ? 1 : -1;
        this.offset = clamp(
            this.offset + direction,
            0,
            this.suggestions.length - MAX_VISIBLE_SUGGESTIONS,
        );
        this.render();
    }

    beginScrollbarDrag(event) {
        if (
            event.button !== 0
            || this.list.dataset.visible !== 'true'
            || this.suggestions.length <= MAX_VISIBLE_SUGGESTIONS
        ) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.tabCycles = false;

        const maximumOffset = this.suggestions.length - MAX_VISIBLE_SUGGESTIONS;
        const trackTravel = Math.max(
            this.scrollbar.clientHeight - this.scrollbarThumb.offsetHeight,
            1,
        );
        this.scrollDrag = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startOffset: this.offset,
            maximumOffset,
            trackTravel,
        };
        this.scrollbar.dataset.dragging = 'true';
        this.scrollbarThumb.setPointerCapture(event.pointerId);
    }

    dragScrollbar(event) {
        if (!this.scrollDrag || event.pointerId !== this.scrollDrag.pointerId) {
            return;
        }

        event.preventDefault();
        const offset = clamp(
            Math.round(
                this.scrollDrag.startOffset
                + ((event.clientY - this.scrollDrag.startY) / this.scrollDrag.trackTravel)
                * this.scrollDrag.maximumOffset,
            ),
            0,
            this.scrollDrag.maximumOffset,
        );
        if (offset !== this.offset) {
            this.offset = offset;
            this.render();
        }
    }

    endScrollbarDrag(event) {
        if (!this.scrollDrag || event.pointerId !== this.scrollDrag.pointerId) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        if (this.scrollbarThumb.hasPointerCapture(event.pointerId)) {
            this.scrollbarThumb.releasePointerCapture(event.pointerId);
        }
        this.clearScrollbarDrag(event);
    }

    clearScrollbarDrag(event) {
        if (this.scrollDrag && event.pointerId === this.scrollDrag.pointerId) {
            this.scrollDrag = null;
            this.scrollbar.dataset.dragging = 'false';
        }
    }

    handlePointerMove(event) {
        const option = event.target instanceof Element
            ? event.target.closest('.pelican-cmd-suggest-option')
            : null;
        if (!(option instanceof HTMLButtonElement) || !this.options.contains(option)) {
            return;
        }

        const index = Number(option.dataset.index);
        if (Number.isInteger(index) && index >= 0 && index < this.suggestions.length && index !== this.selected) {
            this.selected = index;
            this.render();
        }
    }

    handleKeyDown(event) {
        if (event.key === 'Enter') {
            this.cancelPending();
            this.hide();
            return;
        }

        if (this.list.dataset.visible !== 'true' || this.suggestions.length === 0) {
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
        this.parts.clear();
        this.requestId = null;
        this.lastRequestKey = null;
    }

    hide() {
        this.list.dataset.visible = 'false';
        this.usageBox.dataset.visible = 'false';
        this.inline.dataset.visible = 'false';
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
        this.list.removeEventListener('wheel', this.onListWheel);
        this.list.removeEventListener('pointermove', this.onListPointerMove);
        this.scrollbarThumb.removeEventListener('pointerdown', this.onScrollbarPointerDown);
        this.scrollbarThumb.removeEventListener('lostpointercapture', this.onScrollbarLostPointerCapture);
        document.removeEventListener('pointermove', this.onScrollbarPointerMove, true);
        document.removeEventListener('pointerup', this.onScrollbarPointerUp, true);
        document.removeEventListener('pointercancel', this.onScrollbarPointerUp, true);
        document.removeEventListener('pointerdown', this.onDocumentPointerDown, true);
        window.removeEventListener('resize', this.onViewportChange);
        window.removeEventListener('scroll', this.onViewportChange, true);
        delete this.input.dataset.pelicanCmdSuggest;
        this.list.remove();
        this.usageBox.remove();
        this.inline.remove();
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
