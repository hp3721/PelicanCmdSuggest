"""Start one real Fabric server in isolation and exercise the Panel's PHP client."""
from concurrent.futures import ThreadPoolExecutor
import json
import os
from pathlib import Path
import shutil
import socket
import subprocess
import sys
import tempfile
import time

ROOT = Path(__file__).resolve().parents[1]
RELEASES = (ROOT / 'fabric-mod/releases.txt').read_text().split()
LOADER = '0.20.1'


def java_version(version):
    mc = tuple(map(int, version.split('.')))
    if mc >= (26, 1):
        return 25
    if mc >= (1, 20, 5):
        return 21
    if mc >= (1, 17):
        return 17
    return 8


def download(url, dest=None):
    cmd = ['curl', '-fsSL', '--retry', '3', '--max-time', '180', url]
    if dest:
        subprocess.run([*cmd, '-o', dest], check=True)
    else:
        return json.loads(subprocess.check_output(cmd))


def launcher(version, folder):
    if not version.startswith('1.13'):
        download(f'https://meta.fabricmc.net/v2/versions/loader/{version}/{LOADER}/1.1.2/server/jar',
                 folder / 'launcher.jar')
        return ['-jar', 'launcher.jar']

    # 1.13.x needs Ornithe's Calamus namespace with Fabric's loader libraries.
    profile = download(f'https://meta.fabricmc.net/v2/versions/loader/1.14/{LOADER}/server/json')
    for library in profile['libraries']:
        group, name, release = library['name'].split(':')
        if name == 'intermediary':
            continue
        path = f"{group.replace('.', '/')}/{name}/{release}/{name}-{release}.jar"
        download(library['url'] + path, folder / (name + '.jar'))
    download('https://maven.ornithemc.net/releases/net/ornithemc/calamus-intermediary-gen2/'
             f'{version}/calamus-intermediary-gen2-{version}-v2.jar', folder / 'calamus.jar')
    manifest = download('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')
    info = download(next(v['url'] for v in manifest['versions'] if v['id'] == version))
    download(info['downloads']['server']['url'], folder / 'server.jar')
    return ['-cp', '*', profile['mainClass']]


def wait_for_status(port):
    # The server can log Done before its first status snapshot is available.
    # Only retry an empty connection during startup. A partial reply is a failure.
    deadline = time.monotonic() + 15
    while time.monotonic() < deadline:
        status = b''
        try:
            with socket.create_connection(('127.0.0.1', port), timeout=5) as conn:
                conn.sendall(b'\x0f\x00\x7f\x09localhost' + port.to_bytes(2, 'big') + b'\x01\x01\x00')
                while len(status) <= 65536:
                    part = conn.recv(4096)
                    if not part:
                        break
                    status += part
                    if b'"description"' in status:
                        return
        except (ConnectionRefusedError, ConnectionResetError):
            if status:
                raise
        if status:
            raise RuntimeError('Invalid Minecraft status response')
        time.sleep(0.5)
    raise TimeoutError('Minecraft did not respond to status requests after startup')


def check(version, folder):
    jar, = (ROOT / 'fabric-mod/build/libs').glob(f'pelican-cmd-suggest-{version}-*.jar')
    (folder / 'mods').mkdir()
    shutil.copy(jar, folder / 'mods')
    (folder / 'eula.txt').write_text('eula=true\n')
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        port = sock.getsockname()[1]
    # A flat test world avoids expensive terrain generation during parallel starts.
    world = 'flat' if tuple(map(int, version.split('.'))) < (1, 19) else 'minecraft:flat'
    (folder / 'server.properties').write_text(
        f'server-ip=127.0.0.1\nserver-port={port}\nlevel-type={world}\nview-distance=3\nsimulation-distance=3\n')
    log = folder / 'server.log'
    local_home = os.getenv(f'JAVA{java_version(version)}_HOME')
    java = str(Path(local_home) / 'bin' / 'java') if local_home else 'java'
    cmd = [java, '-Xmx2G', *launcher(version, folder), 'nogui']
    with log.open('wb') as out:
        proc = subprocess.Popen(cmd, cwd=folder, stdin=subprocess.PIPE, stdout=out, stderr=subprocess.STDOUT)
        try:
            for _ in range(240):
                if proc.poll() is not None:
                    raise RuntimeError(f'Minecraft exited with {proc.returncode}')
                if b'Done (' in log.read_bytes():
                    break
                time.sleep(1)
            else:
                raise TimeoutError('Minecraft did not start')

            wait_for_status(port)

            plugin = ROOT / 'pelican-cmd-suggest'
            if shutil.which('php'):
                client = ['php', plugin / 'tests/socket.php', '127.0.0.1', str(port),
                          folder / 'config/pelican-cmd-suggest.key']
            elif os.name == 'nt':
                client = ['docker', 'run', '--rm', '-v', f'{plugin}:/plugin:ro',
                          '-v', f'{folder / "config"}:/config:ro', '--entrypoint', 'php',
                          'ghcr.io/pelican-dev/panel:latest', '/plugin/tests/socket.php',
                          'host.docker.internal', str(port), '/config/pelican-cmd-suggest.key']
            else:
                raise RuntimeError('PHP CLI with OpenSSL is required')
            subprocess.run(client, check=True, timeout=30)
        except Exception:
            print(log.read_text(errors='replace')[-4000:])
            raise
        finally:
            if proc.poll() is None:
                try:
                    proc.communicate(b'stop\n', timeout=45)
                except subprocess.TimeoutExpired:
                    proc.kill()
                    proc.wait()


def check_all():
    """Use the same per-release command as CI and report all failures together."""
    homes = {}
    for major in sorted({java_version(v) for v in RELEASES}):
        value = os.getenv(f'JAVA{major}_HOME') or os.getenv(f'JAVA_HOME_{major}_X64')
        executable = 'java.exe' if os.name == 'nt' else 'java'
        if not value or not (Path(value) / 'bin' / executable).is_file():
            raise SystemExit(f'Set JAVA{major}_HOME to a JDK {major} installation.')
        homes[major] = value

    def run(mc):
        home = homes[java_version(mc)]
        env = dict(os.environ, JAVA_HOME=home, PATH=str(Path(home) / 'bin') + os.pathsep + os.environ['PATH'])
        result = subprocess.run([sys.executable, __file__, mc], env=env, stdout=subprocess.PIPE,
                                stderr=subprocess.STDOUT, text=True, errors='replace')
        print(f'{mc} passed' if result.returncode == 0 else f'{mc} failed\n{result.stdout}', flush=True)
        return result.returncode

    with ThreadPoolExecutor(max_workers=int(os.getenv('PCS_JOBS', '2'))) as pool:
        failures = [v for v, code in zip(RELEASES, pool.map(run, RELEASES)) if code]
    if failures:
        raise SystemExit('Failed releases: ' + ', '.join(failures))
    print(f'All {len(RELEASES)} releases passed')


if __name__ == '__main__':
    version, = sys.argv[1:]
    if version in ('--matrix', '--github-output'):
        rows = [{'mc': v, 'java': java_version(v)} for v in RELEASES]
        if version == '--github-output':
            with open(os.environ['GITHUB_OUTPUT'], 'a', encoding='utf-8') as output:
                print('matrix=' + json.dumps({'include': rows}), file=output)
        else:
            print(json.dumps(rows))
    elif version == '--all' and os.getenv('MINECRAFT_EULA') == 'true':
        check_all()
    elif version not in RELEASES or os.getenv('MINECRAFT_EULA') != 'true':
        raise SystemExit('Choose a release and set MINECRAFT_EULA=true only if you accept the Minecraft EULA.')
    else:
        with tempfile.TemporaryDirectory(prefix='pcs-') as tmp:
            check(version, Path(tmp))
