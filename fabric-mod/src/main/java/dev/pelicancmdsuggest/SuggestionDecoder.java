package dev.pelicancmdsuggest;

import com.google.gson.Gson;
import com.google.gson.JsonObject;
import io.netty.buffer.ByteBuf;
import io.netty.buffer.Unpooled;
import io.netty.channel.ChannelFutureListener;
import io.netty.channel.ChannelHandlerContext;
import io.netty.handler.codec.ByteToMessageDecoder;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.SecureRandom;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/** One authenticated lookup per connection. A zero-length packet cannot start a vanilla handshake. */
public final class SuggestionDecoder extends ByteToMessageDecoder {
    private static final byte[] MAGIC = {0, 'P', 'C', 'S', '2'};
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Gson GSON = new Gson();
    private static final Map<ByteBuffer, Long> SEEN = new HashMap<>();
    private boolean submitted;

    @Override
    protected void decode(ChannelHandlerContext ctx, ByteBuf in, List<Object> out) {
        if (submitted) {
            in.skipBytes(in.readableBytes());
            ctx.close();
            return;
        }
        int start = in.readerIndex();
        for (int i = 0; i < Math.min(MAGIC.length, in.readableBytes()); i++) {
            if (in.getByte(start + i) != MAGIC[i]) {
                // ByteToMessageDecoder forwards all unread bytes on removal.
                ctx.pipeline().remove(this);
                return;
            }
        }
        if (in.readableBytes() < 9) return;
        int size = in.getInt(start + 5);
        if (size < 32 || size > 16384 + 32 || in.readableBytes() > size + 9) {
            in.skipBytes(in.readableBytes());
            ctx.close();
            return;
        }
        if (in.readableBytes() < size + 9) return;
        submitted = true;
        in.skipBytes(9);
        byte[] nonce = new byte[12];
        byte[] encrypted = new byte[size - 12];
        in.readBytes(nonce).readBytes(encrypted);
        try {
            byte[] key = PelicanCmdSuggestMod.key;
            Cipher cipher = cipher(Cipher.DECRYPT_MODE, key, nonce, "PCS2/request");
            ByteBuffer plain = ByteBuffer.wrap(cipher.doFinal(encrypted));
            if (!accept(nonce, Integer.toUnsignedLong(plain.getInt()))) {
                ctx.close();
                return;
            }
            JsonObject data = GSON.fromJson(StandardCharsets.UTF_8.decode(plain).toString(), JsonObject.class);
            if (data.get("value").getAsString().length() > 4096) {
                ctx.close();
                return;
            }
            ctx.executor().schedule(() -> ctx.close(), 4, TimeUnit.SECONDS);
            PelicanCmdSuggestMod.suggest(data, json -> ctx.executor().execute(() -> {
                if (ctx.channel().isActive()) send(ctx, key, nonce, json);
            }), ctx::close);
        } catch (Exception invalid) {
            ctx.close();
        }
    }

    private static synchronized boolean accept(byte[] nonce, long timestamp) {
        long now = System.currentTimeMillis() / 1000;
        if (Math.abs(now - timestamp) > 30) return false;
        SEEN.values().removeIf(expiry -> expiry < now);
        return SEEN.size() < 8192 && SEEN.putIfAbsent(ByteBuffer.wrap(nonce), timestamp + 30) == null;
    }

    private static Cipher cipher(int mode, byte[] key, byte[] nonce, String label) throws GeneralSecurityException {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, nonce));
        cipher.updateAAD(label.getBytes(StandardCharsets.US_ASCII));
        return cipher;
    }

    private static void send(ChannelHandlerContext ctx, byte[] key, byte[] requestNonce, JsonObject json) {
        try {
            byte[] nonce = new byte[12];
            RANDOM.nextBytes(nonce);
            Cipher cipher = cipher(Cipher.ENCRYPT_MODE, key, nonce, "PCS2/response");
            cipher.updateAAD(requestNonce);
            byte[] encrypted = cipher.doFinal(GSON.toJson(json).getBytes(StandardCharsets.UTF_8));
            int size = nonce.length + encrypted.length;
            if (size > 4194304) {
                ctx.close();
                return;
            }
            ByteBuf frame = Unpooled.buffer(4 + size).writeInt(size).writeBytes(nonce).writeBytes(encrypted);
            ctx.writeAndFlush(frame).addListener(ChannelFutureListener.CLOSE);
        } catch (GeneralSecurityException error) {
            ctx.close();
        }
    }
}
