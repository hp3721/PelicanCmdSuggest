# Integration tests

Run **Minecraft integration** manually in GitHub Actions, or use the commands below from the repository root after [building the jars](../mc-mod/README.md).

Use a trusted Docker host with Linux containers, Python 3.9+ and Node 22. Set `MINECRAFT_EULA=true` after accepting the [Minecraft EULA](https://www.minecraft.net/eula).

```sh
(cd test-env && npm ci && npx playwright install --with-deps chromium --only-shell)
python3 test-env/stack.py up --ci
python3 test-env/e2e.py
python3 test-env/stack.py down --ci
```

Omit `--ci` on startup and shutdown for the local Panel at <http://localhost:8088>. Shutdown preserves volumes unless you add `--delete-data`.

For the full server matrix, run `python3 test-env/smoke.py --ci` with curl, PHP OpenSSL and `JAVA8_HOME`, `JAVA17_HOME`, `JAVA21_HOME` and `JAVA25_HOME` set.
