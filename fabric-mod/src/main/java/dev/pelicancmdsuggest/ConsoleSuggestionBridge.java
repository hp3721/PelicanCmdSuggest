package dev.pelicancmdsuggest;

import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.dedicated.DedicatedServer;

public final class ConsoleSuggestionBridge {
    private static final int MAX_REQUEST_LENGTH = 32_768;

    private ConsoleSuggestionBridge() {}

    /**
     * Consumes suggestion transport frames before vanilla queues them as commands.
     */
    public static boolean handle(DedicatedServer server, CommandSourceStack source, String input) {
        if (!input.startsWith(SuggestionProtocol.REQUEST_MARKER)) {
            return false;
        }

        String frame = input.substring(SuggestionProtocol.REQUEST_MARKER.length());
        int separator = frame.indexOf(':');
        if (separator < 1 || separator == frame.length() - 1 || frame.length() > MAX_REQUEST_LENGTH) {
            PelicanCmdSuggestMod.LOGGER.debug("Ignoring malformed Pelican suggestion request frame");
            return true;
        }

        String requestId = frame.substring(0, separator);
        String encodedRequest = frame.substring(separator + 1);
        if (!requestId.matches("[A-Za-z0-9_-]{1,64}")) {
            PelicanCmdSuggestMod.LOGGER.debug("Ignoring Pelican suggestion request with invalid ID");
            return true;
        }

        server.execute(() -> {
            try {
                CommandSuggestionService.request(source, requestId, encodedRequest);
            } catch (RuntimeException exception) {
                PelicanCmdSuggestMod.LOGGER.warn(
                    "Unable to process Pelican suggestion request {}",
                    requestId,
                    exception
                );
                WingsTransport.emit(
                    requestId,
                    SuggestionProtocol.error(requestId, SuggestionProtocol.unwrapMessage(exception))
                );
            }
        });
        return true;
    }
}
