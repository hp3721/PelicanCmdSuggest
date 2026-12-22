"""Manage the local Pelican stack and the separate console test project."""
import argparse
import os
from pathlib import Path
import subprocess

from package_release import package_panel

HERE = Path(__file__).resolve().parent
CI = 'pcs-e2e'
LOCAL = 'pelican-cmd-suggest-test'


def compose(*args, capture=False):
    result = subprocess.run(['docker', 'compose', '-f', HERE / 'compose.yml', *args],
                            text=True, stdout=subprocess.PIPE if capture else None, check=True)
    return result.stdout.strip() if capture else None


def artisan(*args):
    return compose('exec', '-T', 'panel', 'php', 'artisan', *args, capture=True)


def php(code):
    return artisan('tinker', '--execute=' + code)


def start(project):
    archive = package_panel()
    compose('--profile', 'wings', 'stop', 'wings')
    compose('up', '-d', '--wait', '--wait-timeout', '300', 'database', 'cache', 'panel')
    artisan('migrate', '--force', '--seed')
    if php(r"echo (int) \App\Models\User::where('email', 'admin@example.test')->exists();") == '0':
        artisan('p:user:make', '--email=admin@example.test', '--username=admin',
                '--password=pelican-test-password', '--admin=1')

    # Exercise the same archive importer as the Panel's Plugins page.
    compose('cp', archive, 'panel:/tmp/plugin.zip')
    imported = php(r"""
        $file = new \Illuminate\Http\UploadedFile('/tmp/plugin.zip', 'plugin.zip', null, null, true);
        echo app(\App\Services\Helpers\PluginService::class)
            ->downloadPluginFromFile($file, 'pelican-cmd-suggest');
    """)
    if imported != 'pelican-cmd-suggest':
        raise RuntimeError(f'Panel ZIP import failed: {imported}')
    # Use a fresh Laravel process so the imported plugin is discoverable.
    installed = php(r"""
        $plugins = app(\App\Services\Helpers\PluginService::class);
        $plugin = \App\Models\Plugin::findOrFail('pelican-cmd-suggest');
        $plugins->installPlugin($plugin);
        echo $plugins->isInstalled('pelican-cmd-suggest') ? 'installed' : 'missing';
    """)
    if not installed.endswith('installed'):
        raise RuntimeError('Panel plugin installation failed')

    node = r"\App\Models\Node::where('name', 'Local Docker Wings')"
    if php(f'echo (int) {node}->exists();') == '0':
        artisan('p:node:make', '--name=Local Docker Wings', '--description=Local integration node',
                '--fqdn=pelican-wings.localhost', '--public=1', '--scheme=http', '--proxy=0',
                '--maintenance=0', '--maxMemory=8192', '--overallocateMemory=0',
                '--maxDisk=20480', '--overallocateDisk=0', '--maxCpu=400', '--overallocateCpu=0',
                '--uploadSize=256', '--daemonListeningPort=8089', '--daemonConnectingPort=8089',
                '--daemonSFTPPort=2022', '--daemonSFTPAlias=',
                f'--daemonBase=/var/lib/docker/volumes/{project}-wings-data/_data')
    node_id = php(f"echo {node}->firstOrFail()->id;")
    if not node_id.isdigit():
        raise RuntimeError('Could not find the local Wings node')
    if project == LOCAL:
        php(r"\App\Models\Allocation::firstOrCreate(['node_id'=>" + node_id +
            ",'ip'=>'0.0.0.0','port'=>25565],['ip_alias'=>'127.0.0.1']);")

    compose('exec', '-T', '--user', 'root', 'panel', 'sh', '-c',
            f'php artisan p:node:configuration {node_id} --format=yaml > /wings-config/config.yml')
    compose('exec', '-T', '--user', 'root', 'panel', 'php', '/test-env/configure-wings.php')
    compose('--profile', 'wings', 'up', '-d', 'wings')
    compose('exec', '-T', 'panel', 'php', '-r', """
        for ($i = 0; $i < 60; $i++) {
            if (@fsockopen('127.0.0.1', 8089)) exit(0);
            sleep(1);
        }
        fwrite(STDERR, "Timed out waiting for Wings.");
        exit(1);
    """)
    print('Panel and Wings ready at http://localhost:8088')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('action', choices=['up', 'down'])
    parser.add_argument('--ci', action='store_true', help='Use the isolated console test project')
    parser.add_argument('--delete-data', action='store_true', help='Remove project volumes on shutdown')
    args = parser.parse_args()
    project = CI if args.ci else LOCAL
    os.environ['PCS_PROJECT'] = project
    if args.ci and os.name == 'nt':
        os.environ['PCS_WINGS_HOST'] = 'host-gateway'
    if args.action == 'down':
        compose('--profile', 'wings', 'down', *(['--volumes'] if args.delete_data else []))
    elif args.delete_data:
        parser.error('--delete-data is only valid with down')
    else:
        start(project)


if __name__ == '__main__':
    main()
