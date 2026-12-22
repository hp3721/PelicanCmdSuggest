# Minecraft mod

Use the plain version jar for Fabric or compatible Quilt servers. Forge and NeoForge jars include the loader name. Minecraft 1.13.x requires Ornithe Calamus mappings.

Build from the repository root with JDK 25 and Python 3.9+.

```sh
sh mc-mod/gradlew -p mc-mod build
python3 test-env/package_release.py
```

On Windows, use `.\mc-mod\gradlew.bat -p mc-mod build` and `python test-env/package_release.py`. Find jars in `mc-mod/build/libs/` and ZIPs in `mc-mod/build/distributions/`.
