# Pelican Command Suggestions server mod

Use JDK 25 to run the wrapper. Stonecutter 0.10.1 generates a project for each stable Java Edition release in [releases.txt](releases.txt). The source in Git targets 26.4.1. `./gradlew build` compiles and tests all targets, and `./gradlew :1.13:build` selects a single target. Distributable jars go to `build/libs`.

Use the plain jar for [53 Fabric releases](releases.txt), including the special 1.13.x setup below. Quilt Loader can load the same jar on compatible releases. See [loaders.json](loaders.json) for Forge and NeoForge targets and pinned installer versions. For example, run `./gradlew :forge-1.20.1:build :neoforge-1.21.1:build`. Run a smoke test against your actual loader before deployment.

The Forge 1.16.3 and 1.16.4 launchers failed before loading mods on Java 8u402. They passed in isolated tests on 8u312. Prefer a maintained server and Java runtime for deployment. Forge 1.16.5 passed with 8u402.

Stonecutter selects the game version and production namespace. Fabric uses intermediary before 26.1, except for Calamus on 1.13.x. Forge 1.16.x uses MCP class names. Later Forge and NeoForge builds use named classes, with SRG method names on older Forge. From 26.4 the mixin captures the dispatcher when Commands builds its suggestion box.

## Ornithe setup for 1.13.x

Use a Fabric server with [Ornithe Calamus generation 2 mappings](https://meta.ornithemc.net/v3/versions/intermediary/1.13) matching the exact game release. The standard Fabric game list starts later. Legacy Fabric mappings use different names.

The tested setup uses Java 8, Fabric Loader 0.20.1, its ASM and Sponge Mixin libraries, the matching vanilla server jar, and exactly one intermediary jar. The mapping artifact is available at `https://maven.ornithemc.net/releases/net/ornithemc/calamus-intermediary-gen2/VERSION/calamus-intermediary-gen2-VERSION-v2.jar`. Replace both VERSION fields with the Minecraft release.

For a manual launch, put Loader, its ASM and Mixin libraries, and the Calamus jar in a dedicated `libraries` directory as immediate children. Keep the vanilla jar as `server.jar` and the mod in `mods`. Launch with `java -cp "libraries/*:server.jar" net.fabricmc.loader.impl.launch.knot.KnotServer nogui` on Linux. On Windows use `;` as the classpath separator.

## Automatic pairing

Pelican checks console permission, server state and the Minecraft egg tag before pairing. The Panel generates one P-256 private key per Wings node and stores it encrypted in the Panel cache for 30 days. On cache expiry or eviction the next authorized lookup creates a replacement. Each server adopts it on its next lookup without restarting. Panel replicas must share their cache and application key.

The mod creates a fresh in-memory key pair on startup. Wings exchanges public keys through `config/pelican-cmd-suggest.{panel,server}.pub`. The mod acknowledges the Panel key fingerprint before the first lookup. Both sides derive a session key with ECDH and HKDF-SHA256. Legacy key files are ignored. Treat write access to these files as privileged because replacing the trusted public key changes who can request suggestions.

Only authenticated, typed lookups reach Brigadier. The mod parses and suggests without dispatching commands. Modded parsers and suggestion providers still run server code, so install trusted mods. The browser receives completions only.

## Wire format

Each connection carries one lookup. Integers are big-endian. The request starts with a zero byte and ASCII PCS3, followed by a four-byte frame length. The response starts with its four-byte frame length. Both frames contain a random 12-byte nonce, AES-256-GCM ciphertext and a 16-byte tag. The request plaintext contains a four-byte Unix timestamp and UTF-8 JSON. Its authenticated data is `PCS3/request`. The response contains UTF-8 JSON with authenticated data `PCS3/response` followed by the request nonce. The server rejects stale timestamps and repeated nonces. Request JSON is limited to 16 KiB and response frames to 4 MiB.
