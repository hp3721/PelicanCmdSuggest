# Manual installation

Use one jar matching your Minecraft version. Restart after changes.

- For **Fabric or Quilt**, put the plain version jar in `mods/`. Minecraft 1.13.x requires Ornithe Calamus mappings.
- For **Forge or NeoForge**, put the corresponding loader jar in `mods/`.
- For **vanilla**, put the vanilla agent beside the server jar and add `-javaagent:pelican-cmd-suggest-vanilla-26.2-2.0.3.jar` before `-jar`, using the matching filename.

For debug logging, add `-Dpelicancmdsuggest.debug=true` before `-jar` and restart.

## Build

From the repository root with JDK 25 and Python 3.9+, run the following commands.

```sh
sh mc-mod/gradlew -p mc-mod build
python3 test-env/package_release.py
```

On Windows use `.\mc-mod\gradlew.bat -p mc-mod build` and `python test-env/package_release.py`. Both ZIPs go to `mc-mod/build/distributions/`.
