export function encodeBase64Url(value) {
    const bytes = new TextEncoder().encode(value);
    let binary = '';

    for (const byte of bytes) {
        binary += String.fromCharCode(byte);
    }

    return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '') || '-';
}

export function decodeBase64Url(value) {
    const normalized = value.replaceAll('-', '+').replaceAll('_', '/');
    const padded = normalized.padEnd(Math.ceil(normalized.length / 4) * 4, '=');
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    return new TextDecoder().decode(bytes);
}

export function requestKey(value, cursor) {
    return `${value}\u0000${cursor}`;
}

export class ResponseAssembler {
    constructor() {
        this.clear();
    }

    clear() {
        this.parts = new Map();
        this.totalParts = 0;
    }

    accept(frame, requestId) {
        if (frame.requestId !== requestId || frame.part < 1 || frame.total < 1 || frame.part > frame.total) {
            return null;
        }

        this.totalParts = frame.total;
        this.parts.set(frame.part, frame.payload);

        if (this.parts.size !== this.totalParts) {
            return null;
        }

        let encoded = '';
        for (let part = 1; part <= this.totalParts; part += 1) {
            if (!this.parts.has(part)) {
                return null;
            }
            encoded += this.parts.get(part);
        }

        this.clear();
        return encoded;
    }
}
