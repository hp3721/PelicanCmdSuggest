package dev.pelicancmdsuggest;

import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.nio.file.Paths;
import java.nio.file.StandardCopyOption;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;
import static java.nio.charset.StandardCharsets.US_ASCII;

// No filesystem access or public-key operations on the network or game thread.
final class ServerKeys {
    private static final Path CONFIG = Paths.get("config");
    private static final Path PANEL = CONFIG.resolve("pelican-cmd-suggest.panel.pub");
    private static final Path SERVER = CONFIG.resolve("pelican-cmd-suggest.server.pub");
    private final KeyPair pair;
    private String acknowledged;
    static volatile byte[] session;

    private ServerKeys() throws Exception {
        Files.createDirectories(CONFIG);
        KeyPairGenerator generator = KeyPairGenerator.getInstance("EC");
        generator.initialize(new ECGenParameterSpec("secp256r1"));
        pair = generator.generateKeyPair();
        publish("-");
    }

    static void start() {
        try {
            ServerKeys keys = new ServerKeys();
            Executors.newSingleThreadScheduledExecutor(task -> {
                Thread thread = new Thread(task, "Pelican key refresh");
                thread.setDaemon(true);
                return thread;
            }).scheduleWithFixedDelay(keys::refresh, 0, 250, TimeUnit.MILLISECONDS);
        } catch (Exception e) {
            PelicanCmdSuggestMod.LOGGER.warning("Suggestions disabled. Cannot initialize server identity.");
        }
    }

    private void refresh() {
        try {
            if (!Files.isRegularFile(PANEL, LinkOption.NOFOLLOW_LINKS) || Files.size(PANEL) > 256) {
                disable();
                return;
            }
            byte[] pem = new byte[257];
            int length = 0;
            try (InputStream input = Files.newInputStream(PANEL, LinkOption.NOFOLLOW_LINKS)) {
                int n;
                while (length < pem.length && (n = input.read(pem, length, pem.length - length)) > 0) length += n;
            }
            String value = new String(pem, 0, length, US_ASCII);
            if (value.equals(acknowledged) && Files.isRegularFile(SERVER)) return;
            session = null;
            String der = value.replace("-----BEGIN PUBLIC KEY-----", "")
                .replace("-----END PUBLIC KEY-----", "").replace("\n", "").replace("\r", "");
            PublicKey peer = KeyFactory.getInstance("EC").generatePublic(
                new X509EncodedKeySpec(Base64.getDecoder().decode(der)));
            KeyAgreement agreement = KeyAgreement.getInstance("ECDH");
            agreement.init(pair.getPrivate());
            agreement.doPhase(peer, true);
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(new byte[32], "HmacSHA256"));
            mac.init(new SecretKeySpec(mac.doFinal(agreement.generateSecret()), "HmacSHA256"));
            session = mac.doFinal("PCS3/session\001".getBytes(US_ASCII));
            publish(Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256")
                .digest(value.getBytes(US_ASCII))));
            acknowledged = value;
        } catch (Exception invalid) {
            disable();
        }
    }

    private void disable() {
        session = null;
        if (acknowledged != null) {
            try {
                publish("-");
                acknowledged = null;
            } catch (Exception ignored) { /* Retry on next refresh. */ }
        }
    }

    private void publish(String fingerprint) throws Exception {
        String state = fingerprint + "\n" + Base64.getEncoder().encodeToString(pair.getPublic().getEncoded());
        Path temp = Files.createTempFile(CONFIG, "pcs", ".tmp");
        try {
            Files.write(temp, state.getBytes(US_ASCII));
            Files.move(temp, SERVER, StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING);
        } finally {
            Files.deleteIfExists(temp);
        }
    }
}
