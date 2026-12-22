"""Package the current Stonecutter build and the installable Panel plugin."""
import hashlib
import json
from zipfile import ZipFile, ZipInfo

from targets import CONFIG, MOD, PLUGIN, ROOT, VERSION, ci_targets, jar_for, jars

OUTPUT = MOD / 'build/distributions'


def archive(kind, files):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    path = OUTPUT / f'{PLUGIN.name}-{kind}-{VERSION}.zip'
    with ZipFile(path, 'w') as bundle:
        for name, source in files:
            # Fixed timestamps and Unix permissions keep host metadata out of releases.
            entry = ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            data = source.read_bytes()
            # Panel sources are text and may have been checked out with CRLF.
            if source.suffix in ('.md', '.js', '.css', '.php', '.json') or source.name == 'LICENSE':
                data = data.replace(b'\r\n', b'\n')
            bundle.writestr(entry, data)
    return path


def package_panel():
    """Build just the Panel ZIP for local setup, even without Gradle or Java."""
    files = [PLUGIN / 'plugin.json', PLUGIN / 'README.md']
    for folder in ('src', 'resources'):
        files.extend(sorted((PLUGIN / folder).rglob('*'), key=lambda p: p.as_posix()))
    entries = [(path.relative_to(ROOT).as_posix(), path) for path in files if path.is_file()]
    entries.append((f'{PLUGIN.name}/LICENSE', ROOT / 'LICENSE'))
    return archive('panel', entries)


def validate_jar(path):
    target = path.name.removeprefix(f'{PLUGIN.name}-').removesuffix(f'-{VERSION}.jar')
    loader, _, mc = target.rpartition('-')
    with ZipFile(path) as jar:
        if jar.testzip() or 'dev/pelicancmdsuggest/PelicanCmdSuggestMod.class' not in jar.namelist():
            raise ValueError(f'Incomplete mod: {path}')
        if loader:
            metadata, = [name for name in jar.namelist() if name.endswith('mods.toml')]
            lines = jar.read(metadata).decode().splitlines()
            valid = (f'version="{VERSION}"' in lines and f'versionRange="[{mc}]"' in lines
                     and ('[[mixins]]' in lines) == (loader == 'neoforge'))
        else:
            data = json.loads(jar.read('fabric.mod.json'))
            valid = data['version'] == VERSION and data['depends']['minecraft'] == mc
        if not valid:
            raise ValueError(f'Incorrect loader, mod or Minecraft version in {path}')


def main():
    builds = list(jars())
    if len(builds) != len(set(builds)):
        raise ValueError('Duplicate Stonecutter targets')
    for mc, loader in [*ci_targets(), (CONFIG['console'], 'fabric')]:
        if jar_for(mc, loader) not in builds:
            raise ValueError(f'Missing CI target: {loader} {mc}')
    for path in builds:
        validate_jar(path)

    panel = package_panel()
    mods = archive('mods', ((path.name, path) for path in builds))
    checksums = ''.join(f'{hashlib.sha256(path.read_bytes()).hexdigest()}  {path.name}\n'
                        for path in [panel, mods, *builds])
    (OUTPUT / 'SHA256SUMS.txt').write_bytes(checksums.encode())
    print(f'Packaged the Panel plugin and {len(builds)} jars in {OUTPUT}')


if __name__ == '__main__':
    main()
