package dev.pelicancmdsuggest;

import com.google.gson.JsonObject;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;

final class WingsTransport {
    private static final int CHUNK_SIZE = 3_000;
    private static final FileOutputStream OUTPUT = new FileOutputStream(FileDescriptor.out);
    private static final Object OUTPUT_LOCK = new Object();

    private WingsTransport() {}

    static void emit(String requestId, JsonObject response) {
        String payload = SuggestionProtocol.encodeResponse(response);
        int total = Math.max(1, (payload.length() + CHUNK_SIZE - 1) / CHUNK_SIZE);

        for (int index = 0; index < total; index++) {
            int start = index * CHUNK_SIZE;
            int end = Math.min(start + CHUNK_SIZE, payload.length());
            String frame = SuggestionProtocol.RESPONSE_MARKER
                + requestId + ':' + (index + 1) + '/' + total + ':'
                + payload.substring(start, end);
            write(frame);
        }
    }

    /** Writes to Wings' stdout pipe without adding transport frames to latest.log. */
    private static void write(String frame) {
        byte[] bytes = (frame + '\n').getBytes(StandardCharsets.UTF_8);

        synchronized (OUTPUT_LOCK) {
            try {
                OUTPUT.write(bytes);
                OUTPUT.flush();
            } catch (IOException exception) {
                PelicanCmdSuggestMod.LOGGER.warn(
                    "Unable to write Pelican suggestion response {}",
                    frame.substring(0, SuggestionProtocol.RESPONSE_MARKER.length()),
                    exception
                );
            }
        }
    }
}
