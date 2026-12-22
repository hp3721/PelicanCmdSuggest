"""Provision a disposable Minecraft server through Pelican and run the real console test."""
import os
from pathlib import Path
import re
import subprocess
import tempfile

from smoke import download, download_server, fabric_url
from targets import CONFIG, jar_for

HERE = Path(__file__).resolve().parent
PANEL = 'pcs-e2e-panel-1'


def docker(*args):
    result = subprocess.run(['docker', *args], text=True, stdout=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f'Docker {args[0]} failed ({result.returncode}): {result.stdout}')
    return result.stdout.strip()


def run(loader):
    version = CONFIG['console']
    jar = jar_for(version, loader)
    if os.environ.get('MINECRAFT_EULA') != 'true':
        raise SystemExit('Set MINECRAFT_EULA=true only if you accept the Minecraft EULA.')

    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        (folder / 'eula.txt').write_text('eula=true\n')
        if loader == 'vanilla':
            download_server(version, folder)
            (folder / 'server.jar').rename(folder / 'launcher.jar')
        else:
            download(fabric_url(version), folder / 'launcher.jar')
        for src, name in [(HERE / 'fixture.php', 'fixture.php'),
                          (folder / 'eula.txt', 'eula.txt'), (folder / 'launcher.jar', 'launcher.jar')]:
            docker('cp', src, f'{PANEL}:/tmp/{name}')

    # Desktop can only publish ports on host addresses. Linux can bind the
    # Wings bridge gateway directly, keeping this fixture off public interfaces.
    ip = '0.0.0.0' if os.name == 'nt' else docker(
        'network', 'inspect', 'pelican_nw', '--format', '{{(index .IPAM.Config 0).Gateway}}')

    def fixture(action):
        return docker('exec', PANEL, 'php', '/tmp/fixture.php', action, loader, version, jar.name)

    # Always install the current jar, including on repeated local runs.
    fixture('stop')
    try:
        uuid = fixture(ip)
        if not re.fullmatch('[a-f0-9-]{36}', uuid):
            raise RuntimeError(uuid)
        if fixture('connections') != 'ok':
            raise RuntimeError('Node connection tests failed')
        command = 'npm.cmd' if os.name == 'nt' else 'npm'
        subprocess.run([command, 'test'], cwd=HERE, check=True,
                       env=dict(os.environ, PCS_SERVER=uuid[:8], PCS_SERVER_ID=fixture('id'), PCS_LOADER=loader,
                                PCS_VERSION=version))
    finally:
        fixture('stop')


if __name__ == '__main__':
    run('vanilla')
    run('fabric')
