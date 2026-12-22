# Pelican Command Suggestions

Complete Minecraft commands in the Pelican 1.0.0 console using the running server's Brigadier tree, including modded commands.

## Install

1. From [Releases](https://github.com/hp3721/PelicanCmdSuggest/releases), import the **Panel ZIP** under **Admin / Plugins**. Install and enable it once.
2. Put **one matching jar** in each server's `mods/` folder and restart. Use the plain Minecraft version for Fabric or Quilt, or the jar marked `forge` or `neoforge`. The **mods ZIP** contains every build. Players need nothing.
3. Check that the egg has the `minecraft` tag. In the console, type `tim` and press **Tab**. Add a space to see subcommands. **Enter** sends the command.

Keys are automatic. The Panel needs PHP OpenSSL, Wings file access and a direct TCP route to the primary Minecraft port. Use matching plugin and mod releases.

[Supported versions and builds](fabric-mod/README.md) | [Integration tests](test-env/README.md#automated-integration-tests)
