<script>
    (() => {
        if (window.__pelicanCmdSuggestBridge) {
            return;
        }

        const markerPrefix = String.fromCharCode(64).repeat(2);
        const responseMarker = `${markerPrefix}PELICAN_CMD_SUGGEST_V1${markerPrefix}`;
        const requestMarker = `${markerPrefix}PELICAN_CMD_SUGGEST_REQ_V1${markerPrefix}`;
        const nativeWebSocket = window.WebSocket;
        const state = window.__pelicanCmdSuggestBridge = {
            requestMarker,
            sockets: [],
        };

        function isConsoleSocket(socket) {
            return /\/api\/servers\/[^/]+\/ws(?:\?|$)/.test(socket.url);
        }

        function consumeTransportFrame(socket, event) {
            let message;

            try {
                message = JSON.parse(event.data);
            } catch {
                return;
            }

            if (message?.event !== 'console output' || typeof message?.args?.[0] !== 'string') {
                return;
            }

            const frames = [];
            const visibleLines = [];
            const expression = new RegExp(`${responseMarker}([A-Za-z0-9_-]+):(\\d+)\\/(\\d+):([A-Za-z0-9_-]*)`, 'g');
            const lines = message.args[0].split(/\r?\n/);

            for (const line of lines) {
                const matches = [...line.matchAll(expression)];
                for (const match of matches) {
                    frames.push({
                        requestId: match[1],
                        part: Number(match[2]),
                        total: Number(match[3]),
                        payload: match[4],
                    });
                }

                if (
                    matches.length === 0
                    && !line.includes(requestMarker)
                ) {
                    visibleLines.push(line);
                }
            }

            if (frames.length === 0 && visibleLines.length === lines.length) {
                return;
            }

            event.stopImmediatePropagation();

            if (frames.length > 0) {
                window.dispatchEvent(new CustomEvent('pelican-cmd-suggest:frames', {
                    detail: { frames },
                }));
            }

            const remainingOutput = visibleLines.join('\n');
            if (remainingOutput.trim() !== '' && typeof socket.onmessage === 'function') {
                message.args[0] = remainingOutput;
                socket.onmessage.call(socket, new MessageEvent('message', {
                    data: JSON.stringify(message),
                }));
            }
        }

        function CapturingWebSocket(...arguments_) {
            const socket = new nativeWebSocket(...arguments_);

            if (isConsoleSocket(socket)) {
                state.sockets.push(socket);
                socket.addEventListener('message', (event) => consumeTransportFrame(socket, event));
                socket.addEventListener('close', () => {
                    state.sockets = state.sockets.filter((candidate) => candidate !== socket);
                });

                queueMicrotask(() => window.dispatchEvent(new CustomEvent('pelican-cmd-suggest:socket', {
                    detail: { socket },
                })));
            }

            return socket;
        }

        CapturingWebSocket.prototype = nativeWebSocket.prototype;
        Object.setPrototypeOf(CapturingWebSocket, nativeWebSocket);
        window.WebSocket = CapturingWebSocket;
    })();
</script>

@vite([
    'plugins/pelican-cmd-suggest/resources/css/command-suggestions.css',
    'plugins/pelican-cmd-suggest/resources/js/command-suggestions.js',
])
