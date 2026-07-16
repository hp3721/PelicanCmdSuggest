package dev.pelicancmdsuggest;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.concurrent.CompletionException;

final class SuggestionProtocol {
    static final String REQUEST_MARKER = "@@PELICAN_CMD_SUGGEST_REQ_V1@@";
    static final String RESPONSE_MARKER = "@@PELICAN_CMD_SUGGEST_V1@@";
    private static final Gson GSON = new Gson();

    private SuggestionProtocol() {}

    static SuggestionRequest decodeRequest(String encodedRequest) {
        String json = new String(Base64.getUrlDecoder().decode(encodedRequest), StandardCharsets.UTF_8);
        return GSON.fromJson(json, SuggestionRequest.class);
    }

    static JsonObject response(
        String requestId,
        int start,
        int length,
        int usageStart,
        JsonArray usage,
        JsonArray suggestions
    ) {
        JsonObject response = new JsonObject();
        response.addProperty("requestId", requestId);
        response.addProperty("start", start);
        response.addProperty("length", length);
        response.addProperty("usageStart", usageStart);
        response.add("usage", usage);
        response.add("suggestions", suggestions);
        return response;
    }

    static JsonObject empty(String requestId, int cursor) {
        return response(requestId, cursor, 0, cursor, new JsonArray(), new JsonArray());
    }

    static JsonObject error(String requestId, String message) {
        JsonObject response = empty(requestId, 0);
        response.addProperty("error", message);
        return response;
    }

    static String encodeResponse(JsonObject response) {
        return Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString(GSON.toJson(response).getBytes(StandardCharsets.UTF_8));
    }

    static String unwrapMessage(Throwable throwable) {
        Throwable current = throwable;
        while (current instanceof CompletionException && current.getCause() != null) {
            current = current.getCause();
        }
        return current.getMessage() == null ? current.getClass().getSimpleName() : current.getMessage();
    }

    record SuggestionRequest(String value, int cursor) {}
}
