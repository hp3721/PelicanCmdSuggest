import { applySuggestion, clamp } from './suggestion-model.js';

export const MAX_VISIBLE_SUGGESTIONS = 10;

export class SuggestionView {
    constructor(input, callbacks) {
        this.input = input;
        this.callbacks = callbacks;
        this.model = null;
        this.scrollDrag = null;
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

        this.onListWheel = (event) => this.handleWheel(event);
        this.onListPointerMove = (event) => this.handlePointerMove(event);
        this.onScrollbarPointerDown = (event) => this.beginScrollbarDrag(event);
        this.onScrollbarPointerMove = (event) => this.dragScrollbar(event);
        this.onScrollbarPointerUp = (event) => this.endScrollbarDrag(event);
        this.onScrollbarLostPointerCapture = (event) => this.clearScrollbarDrag(event);
        this.onFontsChanged = () => {
            this.measured = null;
            this.position();
        };
        document.fonts?.addEventListener('loadingdone', this.onFontsChanged);
        this.onViewportChange = () => this.position();

        this.list.addEventListener('wheel', this.onListWheel, { passive: false });
        this.list.addEventListener('pointermove', this.onListPointerMove);
        this.scrollbarThumb.addEventListener('pointerdown', this.onScrollbarPointerDown);
        this.scrollbarThumb.addEventListener('lostpointercapture', this.onScrollbarLostPointerCapture);
        document.addEventListener('pointermove', this.onScrollbarPointerMove, true);
        document.addEventListener('pointerup', this.onScrollbarPointerUp, true);
        document.addEventListener('pointercancel', this.onScrollbarPointerUp, true);
        window.addEventListener('resize', this.onViewportChange);
        window.addEventListener('scroll', this.onViewportChange, true);
    }

    isListVisible() {
        return this.list.dataset.visible === 'true';
    }

    isUsageVisible() {
        return this.usageBox.dataset.visible === 'true';
    }

    hasVisibleResults() {
        return this.isListVisible() || this.isUsageVisible();
    }

    render(model) {
        this.model = model;
        this.options.replaceChildren();
        this.usageBox.replaceChildren();

        if (document.activeElement !== this.input || this.input.value.trim() === '') {
            this.hide();
            return;
        }

        this.usageBox.dataset.visible = String(model.suggestions.length === 0 && model.usage.length > 0);

        if (model.suggestions.length === 0) {
            for (const line of model.usage) {
                const usageLine = document.createElement('div');
                usageLine.className = 'pelican-cmd-suggest-usage-line';
                usageLine.textContent = line;
                this.usageBox.append(usageLine);
            }
            this.list.dataset.visible = 'false';
            this.scrollbar.dataset.visible = 'false';
            this.inline.dataset.visible = 'false';
            this.position();
            return;
        }

        const visible = model.suggestions.slice(model.offset, model.offset + MAX_VISIBLE_SUGGESTIONS);
        visible.forEach((suggestion, visibleIndex) => {
            const index = model.offset + visibleIndex;
            const option = document.createElement('button');
            option.type = 'button';
            option.className = 'pelican-cmd-suggest-option';
            option.setAttribute('role', 'option');
            option.setAttribute('aria-selected', String(index === model.selected));
            option.dataset.index = String(index);
            option.textContent = suggestion.text;

            if (suggestion.tooltip) {
                option.title = suggestion.tooltip;
            }

            option.addEventListener('mousedown', (event) => event.preventDefault());
            option.addEventListener('click', () => this.callbacks.useSuggestion(index));
            this.options.append(option);
        });

        const scrollable = model.suggestions.length > MAX_VISIBLE_SUGGESTIONS;
        this.scrollbar.dataset.visible = String(scrollable);
        this.list.dataset.visible = 'true';

        if (scrollable) {
            const trackHeight = this.scrollbar.clientHeight;
            const visibleFraction = MAX_VISIBLE_SUGGESTIONS / model.suggestions.length;
            const thumbHeight = Math.max(12, trackHeight * visibleFraction);
            const progress = model.offset / (model.suggestions.length - MAX_VISIBLE_SUGGESTIONS);
            this.scrollbarThumb.style.height = `${thumbHeight}px`;
            this.scrollbarThumb.style.top = `${progress * (trackHeight - thumbHeight)}px`;
        }

        this.position();
    }

    configureMeasurement(element) {
        const style = getComputedStyle(element);
        this.measureContext.font = `${style.fontStyle} ${style.fontVariant} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        if ('fontKerning' in this.measureContext) {
            this.measureContext.fontKerning = style.fontKerning;
        }
        if ('letterSpacing' in this.measureContext) {
            this.measureContext.letterSpacing = style.letterSpacing === 'normal' ? '0px' : style.letterSpacing;
        }
    }

    textWidth(text, element = this.input) {
        this.configureMeasurement(element);
        return this.measureContext.measureText(text).width;
    }

    contentWidth(lines, element, horizontalPadding) {
        this.configureMeasurement(element);
        const context = this.measureContext;
        const font = [context.font, context.fontKerning, context.letterSpacing].join('|');
        if (this.measured?.lines !== lines || this.measured.font !== font) {
            let widest = 0;
            for (const line of lines) {
                widest = Math.max(widest, context.measureText(typeof line === 'string' ? line : line.text).width);
            }
            this.measured = { lines, font, widest };
        }
        const { widest } = this.measured;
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
        if (!this.input.isConnected || !this.model) {
            return;
        }

        const rectangle = this.input.getBoundingClientRect();
        const style = getComputedStyle(this.input);
        const paddingLeft = Number.parseFloat(style.paddingLeft) || 0;
        const baseBottom = window.innerHeight - rectangle.top + 4;

        if (this.isListVisible()) {
            const suggestionPrefix = this.input.value.slice(0, clamp(this.model.range.start, 0, this.input.value.length));
            const requestedLeft = rectangle.left + paddingLeft + this.textWidth(suggestionPrefix) - this.input.scrollLeft;
            const left = clamp(requestedLeft, 4, window.innerWidth - 8);
            const maximumWidth = Math.max(0, window.innerWidth - left - 8);
            const width = Math.min(
                this.suggestionListWidth(this.model.suggestions),
                maximumWidth,
            );
            this.list.style.left = `${left}px`;
            this.list.style.bottom = `${baseBottom}px`;
            this.list.style.width = `${width}px`;
        }

        if (this.isUsageVisible()) {
            const usagePrefix = this.input.value.slice(0, clamp(this.model.usageStart, 0, this.input.value.length));
            const requestedLeft = rectangle.left + paddingLeft + this.textWidth(usagePrefix) - this.input.scrollLeft;
            const left = clamp(requestedLeft, 4, window.innerWidth - 8);
            const width = Math.min(this.usageBoxWidth(this.model.usage), Math.max(0, window.innerWidth - left - 8));
            this.usageBox.style.left = `${left}px`;
            this.usageBox.style.bottom = `${baseBottom}px`;
            this.usageBox.style.width = `${width}px`;
        }

        this.renderInline();
    }

    renderInline() {
        if (!this.model) {
            this.inline.dataset.visible = 'false';
            return;
        }

        const suggestion = this.model.suggestions[this.model.selected];
        const cursor = this.input.selectionStart ?? this.input.value.length;
        const applied = suggestion
            ? applySuggestion(this.model.resultValue, this.model.range, suggestion)
            : '';

        if (
            this.input.value === ''
            || !suggestion
            || this.model.resultCursor !== this.model.resultValue.length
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
        this.inlineContent.style.transform = `translateX(${-this.input.scrollLeft}px)`;
        this.inlinePrefix.textContent = this.input.value;
        this.inlineSuffix.textContent = suffix;
        this.inline.dataset.visible = 'true';
    }

    handleWheel(event) {
        if (!this.model || !this.isListVisible() || this.model.suggestions.length <= MAX_VISIBLE_SUGGESTIONS) {
            return;
        }

        event.preventDefault();
        const direction = event.deltaY > 0 ? 1 : -1;
        this.callbacks.setOffset(clamp(
            this.model.offset + direction,
            0,
            this.model.suggestions.length - MAX_VISIBLE_SUGGESTIONS,
        ));
    }

    beginScrollbarDrag(event) {
        if (
            !this.model
            || event.button !== 0
            || !this.isListVisible()
            || this.model.suggestions.length <= MAX_VISIBLE_SUGGESTIONS
        ) {
            return;
        }

        event.preventDefault();
        event.stopPropagation();
        this.callbacks.beginScrollbarDrag();

        const maximumOffset = this.model.suggestions.length - MAX_VISIBLE_SUGGESTIONS;
        const trackTravel = Math.max(
            this.scrollbar.clientHeight - this.scrollbarThumb.offsetHeight,
            1,
        );
        this.scrollDrag = {
            pointerId: event.pointerId,
            startY: event.clientY,
            startOffset: this.model.offset,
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
        if (offset !== this.model.offset) {
            this.callbacks.setOffset(offset);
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
        if (!(option instanceof HTMLButtonElement) || !this.options.contains(option) || !this.model) {
            return;
        }

        const index = Number(option.dataset.index);
        if (
            Number.isInteger(index)
            && index >= 0
            && index < this.model.suggestions.length
            && index !== this.model.selected
        ) {
            this.callbacks.selectSuggestion(index);
        }
    }

    hide() {
        this.list.dataset.visible = 'false';
        this.usageBox.dataset.visible = 'false';
        this.inline.dataset.visible = 'false';
    }

    destroy() {
        this.list.removeEventListener('wheel', this.onListWheel);
        this.list.removeEventListener('pointermove', this.onListPointerMove);
        this.scrollbarThumb.removeEventListener('pointerdown', this.onScrollbarPointerDown);
        this.scrollbarThumb.removeEventListener('lostpointercapture', this.onScrollbarLostPointerCapture);
        document.removeEventListener('pointermove', this.onScrollbarPointerMove, true);
        document.removeEventListener('pointerup', this.onScrollbarPointerUp, true);
        document.removeEventListener('pointercancel', this.onScrollbarPointerUp, true);
        document.fonts?.removeEventListener('loadingdone', this.onFontsChanged);
        window.removeEventListener('resize', this.onViewportChange);
        window.removeEventListener('scroll', this.onViewportChange, true);
        this.list.remove();
        this.usageBox.remove();
        this.inline.remove();
    }
}
