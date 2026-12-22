# Pelican Command Suggestions server mod

Use JDK 25 to run the wrapper. Stonecutter 0.10.1 generates a project for each stable Java Edition release in [releases.txt](releases.txt). The source in Git targets 26.4.1. `./gradlew build` compiles and tests all targets, and `./gradlew :1.13:build` selects a single target. Distributable jars go to `build/libs`.

The mod uses Fabric Loader, Mixin, Netty, Gson and the game's Brigadier. The build compiles against library APIs and uses production Minecraft names directly. A successful compile does not check those names against a running game. Test new releases with the [PHP smoke test](../pelican-cmd-suggest/tests/socket.php) and a vanilla server-list ping.

| Minecraft | Runtime bindings |
| --- | --- |
| 1.13, 1.13.1, 1.13.2 | Ornithe Calamus generation 2. Early Brigadier completes the prefix ending at the caret. |
| 1.14 through 1.21.11 | Fabric intermediary |
| 26.1 through 26.3 | Unobfuscated server classes |
| 26.4 and 26.4.1 | Capture the dispatcher when Commands constructs its suggestion box |

## Ornithe setup for 1.13.x

Use a Fabric server with [Ornithe Calamus generation 2 mappings](https://meta.ornithemc.net/v3/versions/intermediary/1.13) matching the exact game release. The standard Fabric game list starts later. Legacy Fabric mappings use different names.

The tested setup uses Java 8, Fabric Loader 0.20.1, its ASM and Sponge Mixin libraries, the matching vanilla server jar, and exactly one intermediary jar. The mapping artifact is available at `https://maven.ornithemc.net/releases/net/ornithemc/calamus-intermediary-gen2/VERSION/calamus-intermediary-gen2-VERSION-v2.jar`. Replace both VERSION fields with the Minecraft release.

For a manual launch, put Loader, its ASM and Mixin libraries, and the Calamus jar in a dedicated `libraries` directory as immediate children. Keep the vanilla jar as `server.jar` and the mod in `mods`. Launch with `java -cp "libraries/*:server.jar" net.fabricmc.loader.impl.launch.knot.KnotServer nogui` on Linux. On Windows use `;` as the classpath separator.

## Wire format

Each connection carries one lookup. Integers are big-endian. The request starts with a zero byte and ASCII PCS2, followed by a four-byte frame length. The response starts with its four-byte frame length. Both frames contain a random 12-byte nonce, AES-256-GCM ciphertext and a 16-byte tag. The request plaintext contains a four-byte Unix timestamp and UTF-8 JSON. Its authenticated data is `PCS2/request`. The response contains UTF-8 JSON with authenticated data `PCS2/response` followed by the request nonce. The server rejects stale timestamps and repeated nonces. Request JSON is limited to 16 KiB and response frames to 4 MiB.
