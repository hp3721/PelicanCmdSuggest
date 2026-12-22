"""Package the current Stonecutter build and the installable Panel plugin."""
from datetime import datetime, timezone
import hashlib
import json
import os
import time
from zipfile import ZipFile, ZipInfo

from targets import CONFIG, MOD, PLUGIN, ROOT, VERSION, ci_targets, jar_for, jars

OUTPUT = MOD / 'build/distributions'


def archive(kind, files):
    OUTPUT.mkdir(parents=True, exist_ok=True)
    path = OUTPUT / f'{PLUGIN.name}-{kind}-{VERSION}.zip'
    # Pelican preserves ZIP mtimes. OPcache needs a new timestamp on upgrade.
    # Reproducible builds can supply the release commit's Unix timestamp.
    epoch = int(os.environ.get('SOURCE_DATE_EPOCH', time.time()))
    timestamp = datetime.fromtimestamp(epoch, timezone.utc).timetuple()[:6]
    with ZipFile(path, 'w') as bundle:
        for name, source in files:
            entry = ZipInfo(name, timestamp) if kind == 'panel' else ZipInfo(name)
            entry.create_system = 3
            entry.external_attr = 0o100644 << 16
            data = source if isinstance(source, bytes) else source.read_bytes()
            # Panel sources are text and may have been checked out with CRLF.
            if name.endswith(('.md', '.js', '.css', '.php', '.json', '/LICENSE')):
                data = data.replace(b'\r\n', b'\n')
            bundle.writestr(entry, data)
    return path


def package_panel():
    """Require the complete jar set for both local installs and release builds."""
    builds = list(jars())
    if len(builds) != len(set(builds)):
        raise ValueError('Duplicate Stonecutter targets')
    missing = [path.name for path in builds if not path.is_file()]
    if missing:
        raise FileNotFoundError(f'Build all mc-mod jars first. Missing {len(missing)}, including {missing[0]}')
    files = [PLUGIN / 'plugin.json', PLUGIN / 'README.md']
    for folder in ('src', 'resources', 'database/migrations'):
        files.extend(sorted((PLUGIN / folder).rglob('*'), key=lambda p: p.as_posix()))
    entries = [(path.relative_to(ROOT).as_posix(), path) for path in files if path.is_file()]
    entries.append((f'{PLUGIN.name}/LICENSE', ROOT / 'LICENSE'))
    manifest = {}
    for path in builds:
        validate_jar(path)
        data = path.read_bytes()
        entries.append((f'{PLUGIN.name}/jars/{path.name}', data))
        manifest[path.name] = hashlib.sha256(data).hexdigest()
    entries.append((f'{PLUGIN.name}/jars/manifest.json', (json.dumps(manifest, sort_keys=True, indent=2) + '\n').encode()))
    return archive('panel', entries)


def validate_jar(path):
    target = path.name.removeprefix(f'{PLUGIN.name}-').removesuffix(f'-{VERSION}.jar')
    loader, _, mc = target.rpartition('-')
    with ZipFile(path) as jar:
        if jar.testzip():
            raise ValueError(f'Incomplete mod: {path}')
        if loader == 'vanilla':
            # Jar manifests can wrap attribute values onto continuation lines.
            manifest = jar.read('META-INF/MANIFEST.MF').replace(b'\r\n', b'\n').replace(b'\n ', b'')
            attrs = dict(line.split(': ', 1) for line in manifest.decode().splitlines() if ': ' in line)
            agent = attrs.get('Premain-Class', '').replace('.', '/') + '.class'
            valid = (agent in jar.namelist() and attrs.get('Minecraft-Version') == mc
                     and attrs.get('Implementation-Version') == VERSION)
        elif 'dev/pelicancmdsuggest/PelicanCmdSuggestMod.class' not in jar.namelist():
            raise ValueError(f'Incomplete mod: {path}')
        elif loader:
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
    for mc, loader in [*ci_targets(), (CONFIG['console'], 'fabric')]:
        if jar_for(mc, loader) not in builds:
            raise ValueError(f'Missing CI target: {loader} {mc}')
    package_panel()
    archive('mods', ((path.name, path) for path in builds))
    print(f'Packaged the Panel plugin and {len(builds)} jars in {OUTPUT}')


if __name__ == '__main__':
    main()
