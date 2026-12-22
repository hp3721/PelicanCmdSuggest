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
        channel.writeInbound(Unpooled.wrappedBuffer(new byte[] { 'C', 'S', '3', 1, 0, 0, 0 }));
        assertFalse(channel.isActive());
        assertFalse(channel.finishAndReleaseAll());
    }

    @Test
    public void rejectsStaleAndReplayedRequests() {
        long now = System.currentTimeMillis() / 1000;
        byte[] nonce = new byte[12];
        assertFalse(SuggestionDecoder.accept(nonce, now - 60));
        assertFalse(SuggestionDecoder.accept(nonce, now + 60));
        assertTrue(SuggestionDecoder.accept(nonce, now));
        assertFalse(SuggestionDecoder.accept(nonce.clone(), now));
    }

    @Test
    public void requiresFlatTypedLookup() throws Exception {
        String start = "{\"requestId\":\"test\",\"cursor\":1,\"value\":";
        assertNotNull(SuggestionDecoder.parse(start + "\"t\"}"));
        for (String ending : new String[] {"1}", "[]}", "null}", "\"\"}", "\"a\\nb\"}",
                "\"a\",\"value\":\"b\"}", "\"t\",\"command\":\"list\"}"}) {
            assertNull(SuggestionDecoder.parse(start + ending));
        }
    }

    @Test
    public void exactCommandNeverRuns() {
        CommandDispatcher<Object> tree = new CommandDispatcher<>();
        tree.register(LiteralArgumentBuilder.literal("list").executes(context -> {
            throw new AssertionError("Completion executed a command");
        }));
        JsonObject request = new JsonObject();
        request.addProperty("requestId", "test");
        request.addProperty("cursor", 4);
        request.addProperty("value", "list");
        CompletableFuture<JsonObject> reply = new CompletableFuture<>();
        CommandSuggestionService.request(tree, new Object(), request, reply::complete, () -> fail("lookup failed"));
        assertTrue(reply.isDone());
        assertTrue(reply.join().get("start").getAsInt() >= 0);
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
