# Pelican Command Suggestions

Get Minecraft Java command completions in the Pelican Panel console. Suggestions come from the running server's Brigadier command tree, including commands registered by mods.

## Downloads

Open [GitHub Releases](https://github.com/hp3721/PelicanCmdSuggest/releases) and select **v2.0.0**. Install the Panel plugin once and one matching mod per Minecraft server.

| Download | Where it goes |
| --- | --- |
| `pelican-cmd-suggest-panel-2.0.0.zip` | Pelican Panel 1.0.0, under **Admin / Plugins** |
| `pelican-cmd-suggest-<minecraft>-2.0.0.jar` | The dedicated server's `mods/` directory |
| `pelican-cmd-suggest-mods-2.0.0.zip` | Optional collection of all 53 jars for [Minecraft 1.13 through 26.4.1](fabric-mod/releases.txt) |
| `SHA256SUMS.txt` | Optional integrity checks for the downloads |

For example, a Minecraft **1.21.11** server needs `pelican-cmd-suggest-1.21.11-2.0.0.jar`. If you download the collection, extract only the matching jar. Players need no client mod.

## Install

### 1. Prepare the Minecraft server

1. Stop the server. Install Fabric Loader 0.19.3 or newer with the Java runtime for your Minecraft version. Minecraft 1.13.x requires [Ornithe Calamus mappings](fabric-mod/README.md#ornithe-setup-for-113x). Fabric API is optional.
2. Remove any previous copy of this mod. Put the matching jar in `mods/` and keep its filename prefix.
3. In Pelican, check that the server's egg has the `minecraft` tag. Start the server and wait for `Done`. The mod creates `config/pelican-cmd-suggest.key` automatically.

### 2. Install the Panel plugin

Import the Panel ZIP from the Plugins page, then install and enable **Pelican Command Suggestions**. When upgrading from 1.x, update both the plugin and the mod together. Their communication protocol changed in 2.0.0.

For a manual installation, extract the ZIP into the Panel's `plugins/` directory. Check that `plugins/pelican-cmd-suggest/plugin.json` exists, then run this command from the Panel root.

```sh
php artisan p:plugin:install pelican-cmd-suggest
```

The installer builds the frontend assets. If you replace an existing installation manually, preserve the installation state in the manifest, run `php artisan optimize:clear`, then run `yarn install && yarn build`.

### 3. Verify completion

Open the console with permission to send commands. Type `tim` and press **Tab** to complete `time`. Add a space to see subcommands such as `set` and `query`.

Use **Up** and **Down** to change the selection, **Tab** or a click to apply it, and **Escape** to close the list. When the list is closed, the arrow keys navigate Pelican's command history. **Enter** sends the command.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| No suggestion list | Check the egg tag, console permission, enabled plugin, built assets and jar filename. Refresh the console after starting the server. |
| Requests return 503 | The Panel needs PHP OpenSSL, Wings access to the key file, and a direct TCP route to the server's primary allocation. A wildcard allocation uses the node hostname. A Minecraft proxy may reject the custom handshake. |
| Requests fail after moving a server | Check that the Panel and server clocks differ by less than 30 seconds and that Wings reads the same key the server loaded. |

Suggestions use the existing Minecraft TCP port. Ordinary commands and logs continue over Wings. The browser never receives the server key. Anyone with the key and network access can query console-level completions, so restrict file and backup access. To rotate the key, stop the server, remove the key file and restart.

## Build and test

From `fabric-mod/`, use JDK 25 and run `sh gradlew build` on Linux or `.\gradlew.bat build` on Windows. Stonecutter writes the jars to `fabric-mod/build/libs/`. For one version, use a task such as `:1.21.11:build`. Run `node --test` from `pelican-cmd-suggest/` for the frontend tests.

The [integration guide](test-env/README.md#automated-integration-tests) covers the Playwright console test, the live Minecraft matrix and local runs with `act`. GitHub Actions runs only on manual dispatch.

[Mod architecture and wire format](fabric-mod/README.md) | [MIT license](LICENSE)
