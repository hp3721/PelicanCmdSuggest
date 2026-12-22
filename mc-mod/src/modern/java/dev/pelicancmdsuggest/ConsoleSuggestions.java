package dev.pelicancmdsuggest;

import com.google.gson.JsonObject;
import com.mojang.brigadier.StringReader;
import com.mojang.brigadier.context.CommandContext;
import com.mojang.brigadier.suggestion.Suggestions;
import com.mojang.brigadier.suggestion.SuggestionsBuilder;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.function.Predicate;
import java.util.stream.Stream;
import net.minecraft.commands.CommandSourceStack;
import net.minecraft.commands.suggestions.SuggestionContext;
import net.minecraft.core.HolderLookup;
import net.minecraft.core.Registry;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.resources.Identifier;
import net.minecraft.resources.ResourceKey;
import net.minecraft.server.MinecraftServer;
import net.minecraft.server.permissions.PermissionSet;
import net.minecraft.world.entity.Entity;
import net.minecraft.world.flag.FeatureFlagSet;
import net.minecraft.world.level.Level;
import net.minecraft.world.phys.Vec3;

// Minecraft 26.4 separates command execution from completion. Use console
// permissions and world state without borrowing a connected player's identity.
record ConsoleSuggestions(CommandSourceStack source) implements SuggestionContext {
    static void request(MinecraftServer server, JsonObject request, Consumer<JsonObject> reply, Runnable fail) {
        var context = new ConsoleSuggestions(server.createCommandSourceStack());
        var box = server.getCommands().suggestionBox();
        String id = request.get("requestId").getAsString();
        String input = request.get("value").getAsString();
        int cursor = request.get("cursor").getAsInt();
        boolean slash = input.startsWith("/");
        if (slash && cursor == 0) {
            reply.accept(SuggestionProtocol.empty(id, 0));
            return;
        }
        var reader = new StringReader(slash ? input : "/" + input);
        reader.setCursor(1);
        var result = box.parse(reader, context);
        int prefix = slash ? 0 : 1;
        CommandSuggestionService.complete(id, cursor + prefix, -prefix, result.parseResults(),
            node -> box.getSmartUsage(node, context), result::computeSuggestions, reply, fail);
    }

    public PermissionSet permissions() { return source.permissions(); }
    public Vec3 position() { return source.getPosition(); }
    public Level level() { return source.getLevel(); }
    public FeatureFlagSet enabledFeatures() { return source.enabledFeatures(); }
    public Entity entity() { return source.getEntity(); }
    public MinecraftServer server() { return source.getServer(); }
    public Set<ResourceKey<Level>> levels() { return source.levels(); }
    public HolderLookup.Provider holderLookups() { return source.holderLookups(); }
    public Collection<String> onlinePlayerNames() { return List.of(server().getPlayerNames()); }
    public Collection<String> allTeams() { return server().getScoreboard().getTeamNames(); }
    public Stream<Identifier> availableSounds() { return BuiltInRegistries.SOUND_EVENT.keySet().stream(); }
    public Stream<Identifier> availablePostEffects() { return Stream.empty(); }

    public CompletableFuture<Suggestions> suggestObjectiveNames(CommandContext<?> command, SuggestionsBuilder builder) {
        return SuggestionContext.suggest(server().getScoreboard().getObjectiveNames(), builder);
    }

    public CompletableFuture<Suggestions> customSuggestion(CommandContext<?> command) {
        return Suggestions.empty();
    }

    public <E> CompletableFuture<Suggestions> suggestRegistryElements(CommandContext<?> command,
            ResourceKey<? extends Registry<? extends E>> key, ElementSuggestionType type,
            SuggestionsBuilder builder, Predicate<E> filter) {
        holderLookups().lookup(key).ifPresent(lookup -> suggestRegistryElements(lookup, type, builder, filter));
        return builder.buildFuture();
    }
}
