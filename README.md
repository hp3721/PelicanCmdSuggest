# Pelican Command Suggestions

Minecraft command completion for the Pelican 1.0.0 console. No client mod required.

1. Import the **Panel ZIP** under **Admin / Plugins**, then install and enable it. It includes the server jars.
2. Use an egg tagged `minecraft`. New servers default to enabled. For existing servers, open **Admin / Servers**, select the server and choose **Edit / Actions / Command Suggestions**.
3. If detection fails, select the server type and version. You can install while Minecraft is running. After restart, type `tim` and press **Tab**.

The **mods ZIP** is only for [manual installation](mc-mod/README.md).

For private networks, open **Admin / Nodes / Command Suggestions**. Choose **Docker** for server UUIDs on a shared network or **Custom host** for a hostname or IP. The default uses the allocation IP or node FQDN. All modes use the allocated game port.

If suggestions return HTTP 503 after upgrading from 2.0.0 to 2.0.1, reload PHP-FPM or restart the Panel container to clear stale OPcache entries.
