package dev.pelicancmdsuggest;

import com.mojang.brigadier.CommandDispatcher;
import com.google.gson.JsonObject;
import java.util.concurrent.Executor;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.logging.Logger;

public final class PelicanCmdSuggestMod {
    static final Logger LOGGER = Logger.getLogger("pelicancmdsuggest");
    private static volatile Object server;
    static java.util.Properties vanilla;
    private static final boolean DEBUG = Boolean.getBoolean("pelicancmdsuggest.debug");

    static void failed(Throwable error, Runnable fail) {
        LOGGER.log(DEBUG ? java.util.logging.Level.WARNING : java.util.logging.Level.FINE,
            "Command suggestion lookup failed", error);
        fail.run();
    }

    public static synchronized void attach(Object instance) {
        if (server == null) ServerKeys.start();
        server = instance;
    }

    // Older Forge servers expose SRG names. These are fixed bindings, never request data.
    private static Object lookup(Object owner, String name, String srg) throws ReflectiveOperationException {
        try {
            return owner.getClass().getMethod(name).invoke(owner);
        } catch (NoSuchMethodException missing) {
            return owner.getClass().getMethod(srg).invoke(owner);
        }
    }

    // Resolve the production names in the server's namespace. Always fetch the
    // current command tree on the game thread, since /reload replaces it.
    @SuppressWarnings("unchecked")
    static void suggest(JsonObject request, BooleanSupplier active, Consumer<JsonObject> reply, Runnable fail) throws Exception {
        Object instance = server;
        Runnable task = () -> {
            if (!active.getAsBoolean()) return;
            try {
                //? if >=26.4 {
                ConsoleSuggestions.request((net.minecraft.server.MinecraftServer) instance, request, reply, fail);
                //?} else {
                /*Object source;
                CommandDispatcher<Object> tree;
                if (vanilla != null) {
                    source = instance.getClass().getMethod(vanilla.getProperty("source")).invoke(instance);
                    Object commands = instance.getClass().getMethod(vanilla.getProperty("tree")).invoke(instance);
                    tree = (CommandDispatcher<Object>) commands.getClass().getMethod(vanilla.getProperty("dispatcher")).invoke(commands);
                } else {
                    //? if mcp {
                    /^source = instance.getClass().getMethod("func_195573_aM").invoke(instance);
                    Object commands = instance.getClass().getMethod("func_195571_aL").invoke(instance);
                    ^///?} else if named {
                    source = lookup(instance, "createCommandSourceStack", "m_129893_");
                    Object commands = lookup(instance, "getCommands", "m_129892_");
                    //?} else if >=1.14 {
                    /^source = instance.getClass().getMethod("method_3739").invoke(instance);
                    Object commands = instance.getClass().getMethod("method_3734").invoke(instance);
                    ^///?} else {
                    /^source = instance.getClass().getMethod("m_19411233").invoke(instance);
                    Object commands = instance.getClass().getMethod("m_27636421").invoke(instance);
                    ^///?}
                    //? if mcp {
                    /^String getter = "func_197054_a";
                    ^///?} else if named {
                    String getter = "getDispatcher";
                    //?} else if >=1.14 {
                    /^String getter = "method_9235";
                    ^///?} else {
                    /^String getter = "m_64635145";
                    ^///?}
                    tree = (CommandDispatcher<Object>) lookup(commands, getter, "m_82094_");
                }
                CommandSuggestionService.request(tree, source, request, reply, fail);
                *///?}
            } catch (Exception | StackOverflowError | LinkageError e) {
                failed(e, fail);
            }
        };
        //? if >=1.14 {
        ((Executor) instance).execute(task);
        //?} else {
        /*instance.getClass().getMethod(vanilla == null ? "m_78135006" : vanilla.getProperty("execute"), Runnable.class).invoke(instance, task);
        *///?}
    }
}
