package dev.pelicancmdsuggest;

import com.google.gson.JsonArray;
import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.ParseResults;
//? if >=1.14 {
import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.context.ParsedCommandNode;
import com.mojang.brigadier.context.SuggestionContext;
//?}
import com.mojang.brigadier.suggestion.Suggestion;
import com.mojang.brigadier.suggestion.Suggestions;
import com.mojang.brigadier.tree.CommandNode;
import com.mojang.brigadier.tree.LiteralCommandNode;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Function;
import java.util.function.IntFunction;
import java.util.concurrent.CompletableFuture;

final class CommandSuggestionService {
    private CommandSuggestionService() {}

    static void request(CommandDispatcher<Object> dispatcher, Object source, JsonObject request,
                        Consumer<JsonObject> reply, Runnable fail) {
        String requestId = request.get("requestId").getAsString();
        String input = request.get("value").getAsString();
        int inputCursor = Math.max(0, Math.min(request.get("cursor").getAsInt(), input.length()));
        boolean hasSlash = input.startsWith("/");
        if (hasSlash && inputCursor == 0) {
            reply.accept(SuggestionProtocol.empty(requestId, 0));
            return;
        }

        //? if <1.14 {
        /*// Early Brigadier only completes at the end of the supplied string.
        int offset = hasSlash ? 1 : 0;
        ParseResults<Object> parse = dispatcher.parse(input.substring(offset, inputCursor), source);
        CommandNode<Object> parent = dispatcher.getRoot();
        int end = 0;
        for (Map.Entry<CommandNode<Object>, com.mojang.brigadier.context.StringRange> entry
                : parse.getContext().getLastChild().getNodes().entrySet()) {
            if (entry.getValue().getEnd() > end) {
                parent = entry.getKey();
                end = entry.getValue().getEnd();
            }
        }
        JsonArray usage = collectUsage(dispatcher.getSmartUsage(parent, source));
        int usageStart = Math.min(inputCursor, offset + end + (end > 0 ? 1 : 0));
        dispatcher.getCompletionSuggestions(parse).whenComplete((suggestions, error) -> {
            if (error != null) PelicanCmdSuggestMod.failed(error, fail);
            else reply.accept(response(requestId, suggestions, offset, usageStart, usage));
        });
        *///?} else {
        String parseInput = hasSlash ? input : '/' + input;
        int parseCursor = inputCursor + (hasSlash ? 0 : 1);
        int responseOffset = hasSlash ? 0 : -1;
        StringReader reader = new StringReader(parseInput);
        reader.setCursor(1);
        ParseResults<Object> parse = dispatcher.parse(reader, source);
        complete(requestId, parseCursor, responseOffset, parse, node -> dispatcher.getSmartUsage(node, source),
            cursor -> dispatcher.getCompletionSuggestions(parse, cursor), reply, fail);
        //?}
    }

    //? if >=1.14 {
    static <S> void complete(String requestId, int parseCursor, int responseOffset, ParseResults<S> parse,
            Function<CommandNode<S>, Map<CommandNode<S>, String>> smartUsage,
            IntFunction<CompletableFuture<Suggestions>> compute, Consumer<JsonObject> reply, Runnable fail) {
        SuggestionContext<S> context = parse.getContext().findSuggestionContext(parseCursor);
        JsonArray usage = collectUsage(smartUsage.apply(context.parent));
        int usageStart = context.startPos;

        // At an exact literal boundary Minecraft shows the literal's child usage.
        if (usage.size() == 0) {
            List<ParsedCommandNode<S>> nodes = parse.getContext().getLastChild().getNodes();
            if (!nodes.isEmpty()) {
                ParsedCommandNode<S> lastNode = nodes.get(nodes.size() - 1);
                if (lastNode.getRange().getEnd() == parseCursor) {
                    JsonArray childUsage = collectUsage(smartUsage.apply(lastNode.getNode()));
                    if (childUsage.size() > 0) {
                        usage = childUsage;
                        usageStart = lastNode.getRange().getEnd();
                    }
                }
            }
        }

        JsonArray responseUsage = usage;
        int translatedUsageStart = Math.max(0, usageStart + responseOffset);

        compute.apply(parseCursor).whenComplete((suggestions, error) -> {
            if (error != null) PelicanCmdSuggestMod.failed(error, fail);
            else reply.accept(response(requestId, suggestions, responseOffset, translatedUsageStart, responseUsage));
        });
    }
    //?}

    private static <S> JsonArray collectUsage(Map<CommandNode<S>, String> entries) {
        JsonArray usage = new JsonArray();
        for (Map.Entry<CommandNode<S>, String> entry : entries.entrySet()) {
            // Matches 26.2 CommandSuggestions: literals are suggestions;
            // argument nodes are smart-usage hints.
            if (!(entry.getKey() instanceof LiteralCommandNode<?>)) {
                usage.add(entry.getValue());
            }
        }
        return usage;
    }

    private static JsonObject response(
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

        return SuggestionProtocol.response(
            requestId,
            Math.max(0, suggestions.getRange().getStart() + offset),
            suggestions.getRange().getLength(),
            usageStart,
            usage,
            entries
        );
    }
}
