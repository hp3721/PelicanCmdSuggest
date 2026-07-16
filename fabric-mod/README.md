# Pelican Command Suggestions Fabric mod

Server-side Fabric mod for Minecraft 26.2. A dedicated-server mixin intercepts tagged suggestion frames before vanilla command dispatch and queries the running server's Brigadier dispatcher with the console command source. The response includes completions, replacement range, tooltips, and Minecraft-style smart usage hints.

Build with `./gradlew build` (`.\gradlew.bat build` on Windows), then copy the shortest JAR from `build/libs` into the server's `mods` directory alongside Fabric API.

Add `-Dpelicancmdsuggest.debug=true` before `-jar` to log raw request, completion, and smart-usage data at INFO while diagnosing a command tree.
