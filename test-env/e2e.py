"""Provision a disposable 26.2 server through Pelican and run the real console test."""
import os
from pathlib import Path
import re
import subprocess
import tempfile
import time

HERE = Path(__file__).resolve().parent
PANEL = 'pcs-e2e-panel-1'


def docker(*args):
    result = subprocess.run(['docker', *args], text=True, stdout=subprocess.PIPE)
    if result.returncode:
        raise RuntimeError(f'Docker {args[0]} failed ({result.returncode}): {result.stdout}')
    return result.stdout.strip()


def main():
    if os.environ.get('PCS_PROJECT') != 'pcs-e2e':
        raise SystemExit('Set PCS_PROJECT=pcs-e2e and run bootstrap.ps1 first.')
    jar, = (HERE.parent / 'fabric-mod/build/libs').glob('pelican-cmd-suggest-26.2-*.jar')
    if os.environ.get('MINECRAFT_EULA') != 'true':
        raise SystemExit('Set MINECRAFT_EULA=true only if you accept the Minecraft EULA.')

    for _ in range(60):
        if docker('exec', PANEL, 'php', '-r',
                  'echo (int) (bool) @fsockopen("127.0.0.1",8089);') == '1':
            break
        time.sleep(1)
    else:
        raise RuntimeError('Wings did not start')

    with tempfile.TemporaryDirectory() as temp:
        folder = Path(temp)
        (folder / 'eula.txt').write_text('eula=true\n')
        subprocess.run(['curl', '-fsSL', '--retry', '3',
                        'https://meta.fabricmc.net/v2/versions/loader/26.2/0.20.1/1.1.2/server/jar',
                        '-o', folder / 'launcher.jar'], check=True)
        for src, name in [(HERE / 'fixture.php', 'fixture.php'), (jar, 'mod.jar'),
                          (folder / 'eula.txt', 'eula.txt'), (folder / 'launcher.jar', 'launcher.jar')]:
            docker('cp', src, f'{PANEL}:/tmp/{name}')

    # Desktop can only publish ports on host addresses. Linux can bind the
    # Wings bridge gateway directly, keeping this fixture off public interfaces.
    ip = '0.0.0.0' if os.name == 'nt' else docker(
        'network', 'inspect', 'pelican_nw', '--format', '{{(index .IPAM.Config 0).Gateway}}')

    def fixture(action):
        return docker('exec', PANEL, 'php', '/tmp/fixture.php', action)

    # Always install the current jar, including on repeated local runs.
    fixture('stop')
    try:
        uuid = fixture(ip)
        if not re.fullmatch('[a-f0-9-]{36}', uuid):
            raise RuntimeError(uuid)
        command = 'npm.cmd' if os.name == 'nt' else 'npm'
        subprocess.run([command, 'test'], cwd=HERE, check=True,
                       env=dict(os.environ, PCS_SERVER=uuid[:8]))
    finally:
        fixture('stop')


if __name__ == '__main__':
    main()
