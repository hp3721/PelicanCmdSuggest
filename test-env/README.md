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
