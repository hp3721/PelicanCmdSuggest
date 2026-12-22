package dev.pelicancmdsuggest;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;

final class SuggestionProtocol {
    private SuggestionProtocol() {}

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

}
