package dev.pelicancmdsuggest;

import com.mojang.brigadier.CommandDispatcher;
import com.google.gson.JsonObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.SecureRandom;
import java.util.concurrent.Executor;
import java.util.function.Consumer;
import java.util.logging.Logger;
import net.fabricmc.api.ModInitializer;
import net.fabricmc.loader.api.FabricLoader;

public final class PelicanCmdSuggestMod implements ModInitializer {
    static final Logger LOGGER = Logger.getLogger("pelicancmdsuggest");
    static volatile byte[] key;
    private static volatile Object server;

    @Override
    public void onInitialize() {
        Path file = FabricLoader.getInstance().getConfigDir().resolve("pelican-cmd-suggest.key");
        try {
            if (Files.notExists(file)) {
                byte[] secret = new byte[32];
                new SecureRandom().nextBytes(secret);
                Files.createDirectories(file.getParent());
                // Wings serves editable text files, so store the key as hexadecimal.
                StringBuilder hex = new StringBuilder(64);
                for (byte b : secret) hex.append(String.format("%02x", b));
                Files.write(file, hex.toString().getBytes(StandardCharsets.US_ASCII),
                    java.nio.file.StandardOpenOption.CREATE_NEW);
            }
            if (Files.size(file) != 64) throw new IOException("Expected a 64-character key");
            String hex = new String(Files.readAllBytes(file), StandardCharsets.US_ASCII);
            if (!hex.matches("[0-9a-f]{64}")) throw new IOException("Invalid hexadecimal key");
            byte[] secret = new byte[32];
            for (int i = 0; i < secret.length; i++) {
                secret[i] = (byte) Integer.parseInt(hex.substring(i * 2, i * 2 + 2), 16);
            }
            key = secret;
        } catch (IOException e) {
            LOGGER.warning("Suggestions disabled. Check " + file + " (" + e.getMessage() + ")");
        }
    }

    public static void attach(Object instance) {
        server = instance;
    }

    // Resolve the production names in the server's namespace. Always fetch the
    // current command tree on the game thread, since /reload replaces it.
    @SuppressWarnings("unchecked")
    static void suggest(JsonObject request, Consumer<JsonObject> reply, Runnable fail) throws Exception {
        Object instance = server;
        Runnable task = () -> {
            try {
                //? if >=26.1 {
                Object source = instance.getClass().getMethod("createCommandSourceStack").invoke(instance);
                Object commands = instance.getClass().getMethod("getCommands").invoke(instance);
                //?} else if >=1.14 {
                /*Object source = instance.getClass().getMethod("method_3739").invoke(instance);
                Object commands = instance.getClass().getMethod("method_3734").invoke(instance);
                *///?} else {
                /*Object source = instance.getClass().getMethod("m_19411233").invoke(instance);
                Object commands = instance.getClass().getMethod("m_27636421").invoke(instance);
                *///?}
                //? if >=26.4 {
                CommandDispatcher<Object> tree = ((DispatcherAccess) commands).pelican$getDispatcher();
                //?} else {
                /*//? if >=26.1 {
                String getter = "getDispatcher";
                //?} else if >=1.14 {
                /^String getter = "method_9235";
                ^///?} else {
                /^String getter = "m_64635145";
                ^///?}
                CommandDispatcher<Object> tree = (CommandDispatcher<Object>) commands.getClass().getMethod(getter).invoke(commands);
                *///?}
                CommandSuggestionService.request(tree, source, request, reply, fail);
            } catch (Exception e) {
                LOGGER.fine(e.toString());
                fail.run();
            }
        };
        //? if >=1.14 {
        ((Executor) instance).execute(task);
        //?} else {
        /*instance.getClass().getMethod("m_78135006", Runnable.class).invoke(instance, task);
        *///?}
    }
}
