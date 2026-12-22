package dev.pelicancmdsuggest;

import com.mojang.brigadier.CommandDispatcher;
import io.netty.channel.ChannelHandlerContext;
import io.netty.channel.socket.SocketChannel;
import java.io.IOException;
import java.io.InputStream;
import java.util.Properties;

/** Loaded with the game's libraries, including on the isolated vanilla bundler. */
public final class VanillaRuntime {
    private VanillaRuntime() {}

    public static void attach(Object server) throws IOException {
        Properties names = new Properties();
        try (InputStream in = VanillaRuntime.class.getResourceAsStream("/vanilla.properties")) {
            names.load(in);
        }
        PelicanCmdSuggestMod.vanilla = names;
        PelicanCmdSuggestMod.attach(server);
    }

    public static void install(Object context) {
        ChannelHandlerContext ctx = (ChannelHandlerContext) context;
        if (ctx.channel() instanceof SocketChannel && ctx.channel().parent() != null
                && ctx.pipeline().get("pelican_suggestions") == null) {
            ctx.pipeline().addFirst("pelican_suggestions", new SuggestionDecoder());
        }
    }

    @SuppressWarnings("unchecked")
    public static void capture(Object commands, Object dispatcher) {
        PelicanCmdSuggestMod.captured.put(commands, (CommandDispatcher<Object>) dispatcher);
    }
}
