# Pelican Command Suggestions plugin

This directory is the installable Pelican plugin. Keep its directory name as `pelican-cmd-suggest`; Pelican requires the folder name and `plugin.json` ID to match.

The plugin loads only for servers whose egg has the `minecraft` tag and whose `mods` directory contains a `pelican-cmd-suggest*.jar` file.

Install and enable the plugin in Pelican 1.0.0. Give the Panel direct TCP access to the primary game port and read/write access through Wings. Node keys are managed automatically. See the [project documentation](https://github.com/hp3721/PelicanCmdSuggest) for compatible server jars.
