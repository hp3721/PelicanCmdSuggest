package dev.pelicancmdsuggest;

import com.google.gson.Gson;
import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.ParseResults;
import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.context.ParsedCommandNode;
import com.mojang.brigadier.context.SuggestionContext;
import com.mojang.brigadier.suggestion.Suggestion;
import com.mojang.brigadier.suggestion.Suggestions;
import com.mojang.brigadier.tree.CommandNode;
import com.mojang.brigadier.tree.LiteralCommandNode;
import java.io.FileDescriptor;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletionException;
import net.fabricmc.api.ModInitializer;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.server.dedicated.DedicatedServer;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;

public final class PelicanCmdSuggestMod implements ModInitializer {
    public static final String MOD_ID = "pelicancmdsuggest";
    public static final String REQUEST_MARKER = "@@PELICAN_CMD_SUGGEST_REQ_V1@@";
    private static final String RESPONSE_MARKER = "@@PELICAN_CMD_SUGGEST_V1@@";
    private static final int CHUNK_SIZE = 3_000;
    private static final int MAX_REQUEST_LENGTH = 32_768;
    private static final boolean DEBUG_PROTOCOL = Boolean.getBoolean("pelicancmdsuggest.debug");
    private static final Gson GSON = new Gson();
    private static final Logger LOGGER = LoggerFactory.getLogger(MOD_ID);
    private static final FileOutputStream TRANSPORT_OUTPUT = new FileOutputStream(FileDescriptor.out);
    private static final Object TRANSPORT_OUTPUT_LOCK = new Object();

    @Override
    public void onInitialize() {
        LOGGER.info("Pelican command suggestion bridge initialized");
    }

    /**
     * Consumes a tagged transport frame before DedicatedServer adds it to the
     * vanilla console command queue. Ordinary console input is left untouched.
     */
    public static boolean handleConsoleInput(DedicatedServer server, CommandSourceStack source, String input) {
        if (!input.startsWith(REQUEST_MARKER)) {
            return false;
        }

        String frame = input.substring(REQUEST_MARKER.length());
        int separator = frame.indexOf(':');
        if (separator < 1 || separator == frame.length() - 1 || frame.length() > MAX_REQUEST_LENGTH) {
            LOGGER.debug("Ignoring malformed Pelican suggestion request frame");
            return true;
        }

        String requestId = frame.substring(0, separator);
        String encodedRequest = frame.substring(separator + 1);
        if (!requestId.matches("[A-Za-z0-9_-]{1,64}")) {
            LOGGER.debug("Ignoring Pelican suggestion request with invalid ID");
            return true;
        }

        server.execute(() -> {
            try {
                requestSuggestions(source, requestId, encodedRequest);
            } catch (RuntimeException exception) {
                LOGGER.warn("Unable to process Pelican suggestion request {}", requestId, exception);
                emitError(requestId, unwrapMessage(exception));
            }
        });
        return true;
    }

    private static void requestSuggestions(CommandSourceStack source, String requestId, String encodedRequest) {
        final SuggestionRequest request;
        try {
            String json = new String(Base64.getUrlDecoder().decode(encodedRequest), StandardCharsets.UTF_8);
            request = GSON.fromJson(json, SuggestionRequest.class);
        } catch (RuntimeException exception) {
            emitError(requestId, "Invalid suggestion request");
            return;
        }

        if (request == null || request.value() == null) {
            emitError(requestId, "Invalid suggestion request");
            return;
        }

        String input = request.value();
        int inputCursor = Math.max(0, Math.min(request.cursor(), input.length()));
        boolean hasSlash = input.startsWith("/");

        // Minecraft 26.2 keeps the slash in the StringReader and advances past
        // it before parsing. Console input normally omits it, so add a virtual
        // slash to retain the same suggestion-context boundary and translate
        // response ranges back to console-input coordinates.
        String parseInput = hasSlash ? input : '/' + input;
        int parseCursor = inputCursor + (hasSlash ? 0 : 1);
        int responseOffset = hasSlash ? 0 : -1;

        // Vanilla 26.2 does not ask Brigadier for suggestions until the caret
        // reaches the command reader's parse start. A quick selection change
        // can transiently report cursor 0 for slash-prefixed input; Brigadier's
        // context begins at 1 and throws if queried before that boundary.
        if (parseCursor < 1) {
            emitEmpty(requestId, inputCursor);
            return;
        }

        StringReader reader = new StringReader(parseInput);
        reader.setCursor(1);

        CommandDispatcher<CommandSourceStack> dispatcher = source.getServer().getCommands().getDispatcher();
        ParseResults<CommandSourceStack> parse = dispatcher.parse(reader, source);
        SuggestionContext<CommandSourceStack> context = parse.getContext().findSuggestionContext(parseCursor);
        JsonArray usage = collectUsage(dispatcher, context.parent, source);
        int usageStart = context.startPos;

        // At an exact literal boundary Brigadier can return the root as the
        // suggestion context. Minecraft still shows the literal's child
        // argument usage, e.g. `trigger` -> `<objective> [add|set]`.
        if (usage.isEmpty()) {
            List<ParsedCommandNode<CommandSourceStack>> nodes = parse.getContext().getLastChild().getNodes();
            if (!nodes.isEmpty()) {
                ParsedCommandNode<CommandSourceStack> lastNode = nodes.getLast();
                if (lastNode.getRange().getEnd() == parseCursor) {
                    JsonArray childUsage = collectUsage(dispatcher, lastNode.getNode(), source);
                    if (!childUsage.isEmpty()) {
                        usage = childUsage;
                        usageStart = lastNode.getRange().getEnd();
                    }
                }
            }
        }

        final JsonArray responseUsage = usage;
        final int translatedUsageStart = Math.max(0, usageStart + responseOffset);

        logProtocol(
            "Suggestion request {} input={} cursor={} usage={}",
            requestId,
            request.value(),
            request.cursor(),
            responseUsage
        );

        dispatcher.getCompletionSuggestions(parse, parseCursor).whenComplete((suggestions, throwable) ->
            source.getServer().execute(() -> {
                if (throwable != null) {
                    LOGGER.debug("Unable to create command suggestions", throwable);
                    emitError(requestId, unwrapMessage(throwable));
                    return;
                }

                emitSuggestions(requestId, suggestions, responseOffset, translatedUsageStart, responseUsage);
            })
        );
    }

    private static JsonArray collectUsage(
        CommandDispatcher<CommandSourceStack> dispatcher,
        CommandNode<CommandSourceStack> parent,
        CommandSourceStack source
    ) {
        JsonArray usage = new JsonArray();
        for (Map.Entry<CommandNode<CommandSourceStack>, String> entry : dispatcher.getSmartUsage(parent, source).entrySet()) {
            // This mirrors Minecraft 26.2's CommandSuggestions.fillNodeUsage:
            // literal children are suggestions; argument children are usage hints.
            if (!(entry.getKey() instanceof LiteralCommandNode<?>)) {
                usage.add(entry.getValue());
            }
        }
        return usage;
    }

    private static void emitSuggestions(
        String requestId,
        Suggestions suggestions,
        int offset,
        int usageStart,
        JsonArray usage
    ) {
        JsonObject response = new JsonObject();
        response.addProperty("requestId", requestId);
        response.addProperty("start", suggestions.getRange().getStart() + offset);
        response.addProperty("length", suggestions.getRange().getLength());
        response.addProperty("usageStart", usageStart);
        response.add("usage", usage);

        JsonArray entries = new JsonArray();
        for (Suggestion suggestion : suggestions.getList()) {
            JsonObject entry = new JsonObject();
            entry.addProperty("text", suggestion.getText());
            if (suggestion.getTooltip() != null) {
                entry.addProperty("tooltip", suggestion.getTooltip().getString());
            }
            entries.add(entry);
        }
        response.add("suggestions", entries);

        logProtocol(
            "Suggestion response {} range={}+{} suggestions={} usage={}",
            requestId,
            response.get("start"),
            response.get("length"),
            entries,
            usage
        );
        emit(requestId, response);
    }

    private static void emitError(String requestId, String message) {
        JsonObject response = new JsonObject();
        response.addProperty("requestId", requestId);
        response.addProperty("start", 0);
        response.addProperty("length", 0);
        response.addProperty("usageStart", 0);
        response.add("usage", new JsonArray());
        response.add("suggestions", new JsonArray());
        response.addProperty("error", message);
        emit(requestId, response);
    }

    private static void emitEmpty(String requestId, int cursor) {
        JsonObject response = new JsonObject();
        response.addProperty("requestId", requestId);
        response.addProperty("start", cursor);
        response.addProperty("length", 0);
        response.addProperty("usageStart", cursor);
        response.add("usage", new JsonArray());
        response.add("suggestions", new JsonArray());
        emit(requestId, response);
    }

    private static void emit(String requestId, JsonObject response) {
        String payload = Base64.getUrlEncoder()
            .withoutPadding()
            .encodeToString(GSON.toJson(response).getBytes(StandardCharsets.UTF_8));
        int total = Math.max(1, (payload.length() + CHUNK_SIZE - 1) / CHUNK_SIZE);

        for (int index = 0; index < total; index++) {
            int start = index * CHUNK_SIZE;
            int end = Math.min(start + CHUNK_SIZE, payload.length());
            String frame = RESPONSE_MARKER + requestId + ':' + (index + 1) + '/' + total + ':' + payload.substring(start, end);
            writeTransportFrame(frame);
        }
    }

    /**
     * Writes directly to the process stdout pipe captured by Wings. Using the
     * command source here would send every response through Log4j and permanently
     * add the transport payload to Minecraft's latest.log.
     */
    private static void writeTransportFrame(String frame) {
        byte[] bytes = (frame + '\n').getBytes(StandardCharsets.UTF_8);

        synchronized (TRANSPORT_OUTPUT_LOCK) {
            try {
                TRANSPORT_OUTPUT.write(bytes);
                TRANSPORT_OUTPUT.flush();
            } catch (IOException exception) {
                LOGGER.warn("Unable to write Pelican suggestion response {}", frame.substring(0, RESPONSE_MARKER.length()), exception);
            }
        }
    }

    private static String unwrapMessage(Throwable throwable) {
        Throwable current = throwable;
        while (current instanceof CompletionException && current.getCause() != null) {
            current = current.getCause();
        }
        return current.getMessage() == null ? current.getClass().getSimpleName() : current.getMessage();
    }

    private static void logProtocol(String message, Object... arguments) {
        if (DEBUG_PROTOCOL) {
            LOGGER.info(message, arguments);
        } else {
            LOGGER.debug(message, arguments);
        }
    }

    private record SuggestionRequest(String value, int cursor) {}
}
