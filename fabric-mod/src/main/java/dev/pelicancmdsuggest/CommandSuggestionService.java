package dev.pelicancmdsuggest;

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
import java.util.List;
import java.util.Map;
import net.minecraft.commands.CommandSourceStack;

final class CommandSuggestionService {
    private static final boolean DEBUG_PROTOCOL = Boolean.getBoolean("pelicancmdsuggest.debug");

    private CommandSuggestionService() {}

    static void request(CommandSourceStack source, String requestId, String encodedRequest) {
        final SuggestionProtocol.SuggestionRequest request;
        try {
            request = SuggestionProtocol.decodeRequest(encodedRequest);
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

        // Minecraft 26.2 parses from a slash at cursor 1. Add one for console
        // input that omits it, then translate returned ranges back.
        String parseInput = hasSlash ? input : '/' + input;
        int parseCursor = inputCursor + (hasSlash ? 0 : 1);
        int responseOffset = hasSlash ? 0 : -1;

        // Transient cursor 0 events occur during fast selection changes, but
        // Brigadier cannot find a context before the reader's parse start.
        if (parseCursor < 1) {
            WingsTransport.emit(requestId, SuggestionProtocol.empty(requestId, inputCursor));
            return;
        }

        StringReader reader = new StringReader(parseInput);
        reader.setCursor(1);

        CommandDispatcher<CommandSourceStack> dispatcher = source.getServer().getCommands().getDispatcher();
        ParseResults<CommandSourceStack> parse = dispatcher.parse(reader, source);
        SuggestionContext<CommandSourceStack> context = parse.getContext().findSuggestionContext(parseCursor);
        JsonArray usage = collectUsage(dispatcher, context.parent, source);
        int usageStart = context.startPos;

        // At an exact literal boundary Minecraft shows the literal's child usage.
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

        JsonArray responseUsage = usage;
        int translatedUsageStart = Math.max(0, usageStart + responseOffset);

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
                    PelicanCmdSuggestMod.LOGGER.debug("Unable to create command suggestions", throwable);
                    emitError(requestId, SuggestionProtocol.unwrapMessage(throwable));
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
            // Matches 26.2 CommandSuggestions: literals are suggestions;
            // argument nodes are smart-usage hints.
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
        JsonArray entries = new JsonArray();
        for (Suggestion suggestion : suggestions.getList()) {
            JsonObject entry = new JsonObject();
            entry.addProperty("text", suggestion.getText());
            if (suggestion.getTooltip() != null) {
                entry.addProperty("tooltip", suggestion.getTooltip().getString());
            }
            entries.add(entry);
        }

        JsonObject response = SuggestionProtocol.response(
            requestId,
            suggestions.getRange().getStart() + offset,
            suggestions.getRange().getLength(),
            usageStart,
            usage,
            entries
        );

        logProtocol(
            "Suggestion response {} range={}+{} suggestions={} usage={}",
            requestId,
            response.get("start"),
            response.get("length"),
            entries,
            usage
        );
        WingsTransport.emit(requestId, response);
    }

    private static void emitError(String requestId, String message) {
        WingsTransport.emit(requestId, SuggestionProtocol.error(requestId, message));
    }

    private static void logProtocol(String message, Object... arguments) {
        if (DEBUG_PROTOCOL) {
            PelicanCmdSuggestMod.LOGGER.info(message, arguments);
        } else {
            PelicanCmdSuggestMod.LOGGER.debug(message, arguments);
        }
    }

}
