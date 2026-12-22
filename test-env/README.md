# Local Pelican integration environment

This stack is intentionally disposable. It removes Traefik, TLS, OAuth, and
production bind mounts while retaining the parts exercised by the integration:
MariaDB, Redis, Panel plugin installation, Wings, Docker-created game servers,
and the authenticated server-console WebSocket.

## Start

Docker Desktop must be using Linux containers. From the repository root:

```powershell
.\test-env\bootstrap.ps1
```

Then open <http://localhost:8088> and sign in with:

- Email: `admin@example.test`
- Password: `pelican-test-password`

These credentials and every secret in this directory are for local testing
only. The script creates the Panel user, installs the local plugin, creates a
Wings node and allocation, generates `config.yml`, and starts Wings.

The node advertises `pelican-wings.localhost:8089`. Wings shares Panel's network
namespace and listens on that same port, so both Panel and the host browser use
loopback without public wildcard DNS or a hosts-file edit. The generated Wings
configuration explicitly trusts the local Panel origin for WebSockets.

Wings' server data, runtime identity files, and installer temporary directory
use explicitly named volumes mounted at their Docker Desktop daemon paths. This
is required because game and install containers are siblings of Wings rather
than children that can see its private filesystem paths.

## Stop or reset

```powershell
.\test-env\stop.ps1
.\test-env\stop.ps1 -DeleteData
```

The second form deletes all test databases, Panel state, Wings configuration,
and game-server data.

## Docker Desktop path note

Wings launches game servers as sibling containers through the Docker socket.
On native Linux, `/var/lib/pelican/volumes` can be bind-mounted normally. This
Windows test stack instead places Wings data in a named volume and configures
the node with that volume's absolute path inside Docker Desktop's Linux VM.
That keeps the path valid from both Wings and the Docker daemon.

## Automated integration tests

[The GitHub Actions workflow](../.github/workflows/integration.yml) runs only on manual dispatch. Start it from **Actions / Minecraft integration / Run workflow**. CI sets `MINECRAFT_EULA=true` for the disposable servers to accept the [Minecraft EULA](https://www.minecraft.net/eula) without prompting. No production login or server credentials are needed. The workflow builds the jars once and runs two kinds of tests.

* **Console** boots Pelican 1.0.0, MariaDB, Redis and Wings. It creates a Minecraft egg, allocation and Fabric 26.2 server. The Panel writes the launcher and mod through Wings. Chromium signs in, waits for the authenticated Wings WebSocket, checks the live suggestions, rejects a request with an unexpected field, verifies automatic pairing after node cache eviction, presses Tab and Escape, and verifies that only the explicit `list` command is sent over Wings and that Minecraft replies.
* **Minecraft** reads [releases.txt](../fabric-mod/releases.txt). Each matrix job starts one real server on loopback with the corresponding jar. It checks an ordinary status ping and uses the same PHP TCP client as the Panel for `tim`, `/tim` and `time `. The tests rotate the node identity while the server runs and verify rejection of old and unrelated keys. The matrix includes 53 Fabric releases (Ornithe on 1.13.x) and representative Forge, NeoForge and Quilt servers. The matrix continues after individual failures and limits concurrency to four jobs.

### Run the workflow locally with act on Windows

With Docker Desktop, Git Bash, PowerShell 7, Node, Python 3, PHP CLI with OpenSSL and `act` on PATH, set the four JDK variables described below. Use a trusted checkout because `-self-hosted` executes steps on your machine. This runs the same manual workflow, including the local artifact upload and download. It starts real servers and sets the EULA flag as described above.

```powershell
$artifacts = Join-Path $env:TEMP ("pcs-artifacts-" + [guid]::NewGuid())
act workflow_dispatch -W .github/workflows/integration.yml `
    -P ubuntu-latest=-self-hosted --artifact-server-addr 127.0.0.1 `
    --artifact-server-path $artifacts --concurrent-jobs 5 `
    --env "JAVA8_HOME=$env:JAVA8_HOME" --env "JAVA17_HOME=$env:JAVA17_HOME" `
    --env "JAVA21_HOME=$env:JAVA21_HOME" --env "JAVA25_HOME=$env:JAVA25_HOME"
```

If using a local Panel image, append `--env PANEL_IMAGE=pcs-panel:v1.0.0`. The local run keeps the test volumes for reuse. The artifact server writes the jar archive under `$artifacts`.

### Run individual tests locally

Use a disposable Docker host with Linux containers, the standard Docker volume directory, PowerShell, Node 22, Python 3, curl and JDK 25. The integration stack mounts the Docker socket. It requires access to the Pelican container images on GHCR. Stop the normal test stack first because both use the same Panel ports. On Windows Docker Desktop the game port 26561 is published on all host interfaces while the fixture runs. Use a trusted network.

From the repository root, after accepting the Minecraft EULA, run the following in PowerShell.

```powershell
$env:MINECRAFT_EULA = 'true'
$env:PCS_PROJECT = 'pcs-e2e'
.\fabric-mod\gradlew.bat -p fabric-mod :26.2:build
npm ci --prefix test-env
Push-Location test-env
npx playwright install chromium --only-shell
Pop-Location
.\test-env\bootstrap.ps1
python test-env/e2e.py
```

The default Panel base image is `ghcr.io/pelican-dev/panel:v1.0.0`. If the registry is unavailable and you have the locally built tagged image, set `$env:PANEL_IMAGE = 'pcs-panel:v1.0.0'` before bootstrap. The Wings image is pinned to `v1.0.0-beta26`.

The fixture stops Minecraft after the run. Repeat `python test-env/e2e.py` to retest a newly built mod. Rebuild the Panel with the bootstrap script after plugin changes. Keep `PCS_PROJECT=pcs-e2e` set when running `.\test-env\stop.ps1`. Use `-DeleteData` only to discard the test volumes. The fixture uses a separate project from the original local stack.

For a single version, build the matching jar with the wrapper, then select the server Java runtime shown by `python test-env/smoke.py --matrix` on PATH. Run `python test-env/smoke.py 1.21.11` with the same EULA variable. This needs PHP CLI with OpenSSL, or Docker Desktop on Windows if PHP isn't available. Each invocation uses a temporary world and stops the server on exit.

For a loader-specific run, use `python test-env/smoke.py 1.20.1 forge`, `python test-env/smoke.py 1.21.1 neoforge` or `python test-env/smoke.py 26.2 quilt`. The script installs the selected loader in a temporary directory.

For all Fabric releases, run the full Gradle build first. Set `JAVA8_HOME`, `JAVA17_HOME`, `JAVA21_HOME` and `JAVA25_HOME` to their respective JDK directories. With `MINECRAFT_EULA=true`, run `python test-env/smoke.py --all`. It starts two servers at a time by default. Set `PCS_JOBS` to adjust concurrency. Each server has a 2 GiB Java heap limit. Expect several gigabytes of downloads for the full run.
