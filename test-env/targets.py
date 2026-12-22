"""Build outputs and integration targets shared with Stonecutter."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
MOD = ROOT / 'mc-mod'
PLUGIN = ROOT / 'pelican-cmd-suggest'
VERSION = json.loads((PLUGIN / 'plugin.json').read_text())['version']
RELEASES = (MOD / 'releases.txt').read_text().split()
CONFIG = json.loads((MOD / 'loaders.json').read_text())
LOADERS = CONFIG['targets']


def jar_for(mc, loader='fabric'):
    prefix = '' if loader in ('fabric', 'quilt') else loader + '-'
    if mc not in RELEASES or (loader not in ('fabric', 'quilt', 'vanilla') and mc not in LOADERS.get(loader, {})):
        raise ValueError(f'Unsupported target {loader} {mc}')
    return MOD / 'build/libs' / f'pelican-cmd-suggest-{prefix}{mc}-{VERSION}.jar'


def jars():
    for mc in RELEASES:
        yield jar_for(mc)
    for loader, releases in LOADERS.items():
        for mc in releases:
            yield jar_for(mc, loader)
    for mc in RELEASES:
        yield jar_for(mc, 'vanilla')


def ci_targets():
    for mc in RELEASES:
        yield mc, 'fabric'
    for loader, releases in CONFIG['ci'].items():
        for mc in releases:
            jar_for(mc, loader)
            yield mc, loader
    for mc in RELEASES:
        yield mc, 'vanilla'
