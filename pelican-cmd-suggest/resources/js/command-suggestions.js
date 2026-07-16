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
        this.parts = new Map();
        this.totalParts = 0;
        this.suggestions = [];
        this.usage = [];
        this.range = { start: 0, length: 0 };
        this.usageStart = 0;
        this.selected = 0;
        this.offset = 0;
        this.originalValue = '';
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

        this.onInput = () => this.scheduleRequest();
        this.onCaretChange = () => this.scheduleRequest();
        this.onFocus = () => {
            clearTimeout(this.blurTimer);
            cancelAnimationFrame(this.caretFrame);
            this.caretFrame = requestAnimationFrame(() => this.scheduleRequest({ force: true }));
        };
        this.onPointerUp = () => {
            clearTimeout(this.blurTimer);
            cancelAnimationFrame(this.caretFrame);
            this.caretFrame = requestAnimationFrame(() => this.scheduleRequest({ force: true }));
        };
        this.onKeyUp = (event) => {
            if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
                this.scheduleRequest();
            }
        };
        this.onInputScroll = () => this.renderInline();
        this.onListWheel = (event) => this.handleWheel(event);
        this.onBlur = () => {
            clearTimeout(this.blurTimer);
            this.blurTimer = setTimeout(() => {
            if (!this.list.matches(':hover')) {
                this.hide();
            }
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
        const requestKey = `${this.input.value}\u0000${cursor}`;
        if (!force && requestKey === this.lastRequestKey) {
            return;
        }

        clearTimeout(this.requestTimer);
        this.hide();
        this.requestTimer = setTimeout(() => this.request(requestKey, { force }), REQUEST_DELAY_MS);
    }

    request(requestKey, { force = false } = {}) {
        const socket = findSocket();
        if (!socket || this.input.value.trim() === '') {
            return;
        }

        const cursor = this.input.selectionStart ?? this.input.value.length;
        const currentKey = `${this.input.value}\u0000${cursor}`;
        if (currentKey !== requestKey || (!force && currentKey === this.lastRequestKey)) {
            return;
        }

        this.lastRequestKey = requestKey;
        this.requestId = nextRequestId();
        this.originalValue = this.input.value;
        this.parts.clear();
        this.totalParts = 0;
        clearTimeout(this.responseTimer);

        const payload = encodeBase64Url(JSON.stringify({
            value: this.originalValue,
            cursor,
        }));

        socket.send(JSON.stringify({
            event: 'send command',
            args: [`${REQUEST_MARKER}${this.requestId}:${payload}`],
        }));

        this.responseTimer = setTimeout(() => {
            this.parts.clear();
            this.requestId = null;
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
            if (response.requestId !== this.requestId || this.input.value !== this.originalValue) {
                return;
            }

            this.range = {
                start: Number(response.start) || 0,
                length: Number(response.length) || 0,
            };
            this.usageStart = Number(response.usageStart) || 0;
            this.usage = Array.isArray(response.usage)
                ? response.usage.filter((line) => typeof line === 'string' && line !== '')
                : [];
            this.suggestions = this.sortSuggestions(Array.isArray(response.suggestions) ? response.suggestions : []);
            this.selected = 0;
            this.offset = 0;
            this.render();
        } catch {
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
            option.textContent = suggestion.text;

            if (suggestion.tooltip) {
                option.title = suggestion.tooltip;
            }

            option.addEventListener('mouseenter', () => {
                if (this.selected !== index) {
                    this.selected = index;
                    this.render();
                }
            });
            option.addEventListener('mousedown', (event) => event.preventDefault());
            option.addEventListener('click', () => this.useSuggestion());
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
                this.contentWidth(this.suggestions.map((suggestion) => suggestion.text), this.list),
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
            const width = Math.min(this.contentWidth(this.usage, this.usageBox), Math.max(0, window.innerWidth - left - 8));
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
        this.input.value = value;
        this.input.setSelectionRange(caret, caret);
        this.input.dispatchEvent(new Event('input', { bubbles: true }));
        this.input.focus();
        this.lastRequestKey = null;
        this.hide();
        this.scheduleRequest();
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
            this.cycle(-1);
        } else if (event.key === 'ArrowDown') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.cycle(1);
        } else if (event.key === 'Tab') {
            event.preventDefault();
            event.stopImmediatePropagation();
            this.useSuggestion();
        } else if (event.key === 'Escape') {
            event.preventDefault();
            event.stopImmediatePropagation();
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
