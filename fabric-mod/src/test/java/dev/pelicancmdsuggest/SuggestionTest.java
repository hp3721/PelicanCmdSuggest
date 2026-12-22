package dev.pelicancmdsuggest;

import com.google.gson.JsonObject;
import com.mojang.brigadier.CommandDispatcher;
import com.mojang.brigadier.builder.LiteralArgumentBuilder;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.embedded.EmbeddedChannel;
import java.util.concurrent.CompletableFuture;
import org.junit.Test;
import static org.junit.Assert.*;

public class SuggestionTest {
    @Test
    public void forwardsHandshakeAndRemovesDecoder() {
        EmbeddedChannel channel = new EmbeddedChannel(new SuggestionDecoder());
        channel.writeInbound(Unpooled.wrappedBuffer(new byte[] { 15, 0, 127 }));
        ByteBuf packet = channel.readInbound();
        assertEquals(3, packet.readableBytes());
        assertEquals(15, packet.readByte());
        packet.release();
        assertNull(channel.pipeline().get(SuggestionDecoder.class));
        channel.finishAndReleaseAll();
    }

    @Test
    public void fragmentedOversizedRequestClosesWithoutForwarding() {
        EmbeddedChannel channel = new EmbeddedChannel(new SuggestionDecoder());
        channel.writeInbound(Unpooled.wrappedBuffer(new byte[] { 0, 'P' }));
        assertTrue(channel.isActive());
        channel.writeInbound(Unpooled.wrappedBuffer(new byte[] { 'C', 'S', '2', 1, 0, 0, 0 }));
        assertFalse(channel.isActive());
        assertFalse(channel.finishAndReleaseAll());
    }

    @Test
    public void consoleRangeAndSlash() {
        CommandDispatcher<Object> tree = new CommandDispatcher<>();
        tree.register(LiteralArgumentBuilder.literal("time"));
        for (String value : new String[] {"tim", "/tim"}) {
            JsonObject query = new JsonObject();
            query.addProperty("value", value);
            query.addProperty("cursor", value.length());
            query.addProperty("requestId", "lookup");
            CompletableFuture<JsonObject> result = new CompletableFuture<>();
            CommandSuggestionService.request(tree, new Object(), query, result::complete, () -> fail("lookup failed"));
            assertTrue(result.isDone());
            JsonObject reply = result.join();
            assertEquals(value.length() - 3, reply.get("start").getAsInt());
            assertEquals(3, reply.get("length").getAsInt());
            assertEquals("time", reply.getAsJsonArray("suggestions").get(0).getAsJsonObject().get("text").getAsString());
        }
    }
}
