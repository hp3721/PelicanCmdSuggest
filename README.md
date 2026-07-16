# Pelican Command Suggestions

Command completion for a Fabric Minecraft server in the Pelican Panel console.

This repository contains two installable parts:

- [`fabric-mod`](fabric-mod) asks the running server's Brigadier command dispatcher for suggestions.
- [`pelican-cmd-suggest`](pelican-cmd-suggest) adds a Minecraft-style suggestion list and inline Tab completion to Pelican's existing console input.

The two parts communicate over the authenticated Wings console WebSocket that Pelican already opens. No extra port, browser-visible Minecraft management secret, or Wings patch is required.

## Compatibility

- Minecraft Java Edition 26.2
- Java 25
- Fabric Loader 0.19.3 or newer
- Fabric API 0.154.2+26.2
- Current Pelican Panel plugin system and console widget

## Build and install

### Fabric mod

```powershell
cd fabric-mod
.\gradlew.bat build
```

Copy the shortest JAR from `fabric-mod/build/libs` into the Minecraft server's `mods` directory. Keep its `pelican-cmd-suggest*.jar` filename so the Panel plugin can detect it. Fabric API must also be installed on the server.

### Pelican plugin

Copy the `pelican-cmd-suggest` directory into the panel's `plugins` directory. The directory name must remain `pelican-cmd-suggest`. Then install it normally:

```shell
cd /var/www/pelican
php artisan p:plugin:install
```

Select **Pelican Command Suggestions**. Pelican's installer rebuilds the Vite assets used by the plugin.

## Behavior

- The Panel assets load only on a Minecraft-tagged server console when a `pelican-cmd-suggest*.jar` file exists in `mods`.
- Suggestions refresh while typing and use the current caret position.
- Up/Down changes the selected completion while the list is open.
- Tab applies the selected completion.
- Escape closes the list.
- Clicking a completion applies it.
- The selected completion is shown as faint inline text when it extends the text at the end of the input.
- Pelican's existing Up/Down command history continues to work whenever suggestions are closed.

## Protocol overview

The panel sends a tagged, Base64URL-encoded request containing the console text and caret position over the authenticated Wings console WebSocket. A Minecraft 26.2 dedicated-server mixin consumes that frame before it reaches the vanilla command queue, so suggestion lookups are never registered or executed as console commands. The mod returns the Brigadier replacement range, completion text, optional tooltip, and smart-usage hints in tagged, chunked console feedback. A small early WebSocket interceptor consumes request echoes and response frames before Pelican's terminal renderer sees them. Duplicate and stale requests are ignored in the browser.

This design deliberately uses the server console command source. Suggestions therefore match what the panel operator can execute, rather than the permission set or position of an arbitrary online player.

The list follows the Minecraft client behavior: at most ten complete rows are rendered, wheel movement advances the row-aligned window, the box is sized to its longest completion, and Brigadier smart usage (for example `<objective> [add|set]`) is displayed separately.

For readable protocol diagnostics, add `-Dpelicancmdsuggest.debug=true` before `-jar` in the server startup command. The mod will then log each input/caret pair and the raw Brigadier suggestions and smart-usage strings at INFO. Leave it disabled for normal use because registry-backed arguments can return large lists.

## Local Pelican integration stack

The repository includes a disposable Docker Desktop test environment under
[`test-env`](test-env). It runs MariaDB, Redis, the Panel with this plugin baked
in, and Wings without Traefik, TLS, or OAuth:

```powershell
.\test-env\bootstrap.ps1
```

The bootstrap is repeatable and creates the local administrator, installs the
plugin, creates a Wings node and Minecraft allocation, generates Wings'
`config.yml`, and starts the daemon. See [`test-env/README.md`](test-env/README.md)
for credentials, teardown, and the Windows/Docker Desktop volume-path detail.

The stack intentionally stops before importing an egg and creating a game
server. That is the remaining boundary between the verified Panel/Wings setup
and the full Minecraft 26.2 console-suggestion test.
