<?php

use App\Enums\ContainerStatus;
use App\Models\Allocation;
use App\Models\Egg;
use App\Models\Node;
use App\Models\Server;
use App\Models\User;
use App\Repositories\Daemon\DaemonFileRepository;
use App\Repositories\Daemon\DaemonServerRepository;
use App\Services\Servers\ServerCreationService;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Red\PelicanCmdSuggest\NodeConnection;
use Red\PelicanCmdSuggest\ServerInstaller;
use App\Services\Servers\ServerConfigurationStructureService;

require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if (getenv('PCS_PROJECT') !== 'pcs-e2e' || !app()->environment('local')) {
    throw new RuntimeException('Run only inside the disposable pcs-e2e project.');
}

$server = Server::where('name', 'PCS Fabric CI')->first();
if (in_array($argv[1], ['fingerprint', 'rotate'], true)) {
    $files = app(DaemonFileRepository::class)->setServer($server);
    echo hash('sha256', $files->getContent('config/pelican-cmd-suggest.panel.pub', 256));
    if ($argv[1] === 'rotate') {
        cache()->forget('pelican-cmd-suggest:node:' . $server->node_id . ':identity');
    }
    exit(0);
}
if (in_array($argv[1], ['session', 'identity'], true)) {
    // Redis returns -1 for an existing key without a timer and -2 for a missing key.
    $store = cache()->getStore();
    $key = $argv[1] === 'session' ? 'pelican-cmd-suggest:session:' . $server->uuid
        : 'pelican-cmd-suggest:node:' . $server->node_id . ':identity';
    echo $store->connection()->ttl($store->getPrefix() . $key);
    exit(0);
}
if ($argv[1] === 'connections') {
    DB::beginTransaction();
    try {
        $table = DB::table('pelican_cmd_suggest_nodes');
        $table->where('node_id', $server->node_id)->delete();
        foreach (['0.0.0.0', '::', '192.0.2.1'] as $ip) {
            $server->allocation->ip = $ip;
            $expected = $ip === '192.0.2.1' ? $ip : $server->node->fqdn;
            if (NodeConnection::host($server) !== $expected) {
                throw new RuntimeException("Wrong default route for $ip");
            }
        }
        foreach (['docker' => $server->uuid, 'custom' => 'backend.internal'] as $strategy => $expected) {
            $table->updateOrInsert(['node_id' => $server->node_id], ['strategy' => $strategy, 'host' => 'backend.internal']);
            if (NodeConnection::host($server) !== $expected) {
                throw new RuntimeException("Wrong route for $strategy");
            }
        }
        foreach (['backend.internal', '10.0.0.1', 'fd00::1'] as $host) {
            if (!NodeConnection::validHost($host)) throw new RuntimeException("Rejected $host");
        }
        foreach (['https://proxy', 'host:8080', 'host/path', ''] as $host) {
            if (NodeConnection::validHost($host)) throw new RuntimeException("Accepted $host");
        }
    } finally {
        DB::rollBack();
    }
    echo 'ok';
    exit(0);
}
if ($argv[1] === 'id') {
    echo $server->id;
    exit(0);
}
if ($argv[1] === 'node') {
    echo $server->node_id;
    exit(0);
}
if ($argv[1] === 'restart') {
    // Wings can report offline before it releases the stop action lock.
    app(DaemonServerRepository::class)->setServer($server)->power('restart')->throw();
    exit(0);
}
if ($argv[1] === 'stop') {
    if ($server) {
        $daemon = app(DaemonServerRepository::class)->setServer($server);
        if ($daemon->getState()?->isStartingOrRunning()) {
            $daemon->power('stop');
        }
        for ($i = 0; $i < 60; ++$i) {
            if (in_array($daemon->getState(), [ContainerStatus::Offline, ContainerStatus::Missing], true)) {
                exit(0);
            }
            sleep(1);
        }
        throw new RuntimeException('Timed out stopping the test server');
    }
    exit(0);
}
if (!$server) {
    $node = Node::where('name', 'Local Docker Wings')->firstOrFail();
    $egg = Egg::firstOrCreate(['name' => 'PCS Fabric CI'], [
        'author' => 'admin@example.test',
        'tags' => ['minecraft'],
        'docker_images' => ['Java 25' => 'ghcr.io/pelican-eggs/yolks:java_25'],
        'startup_commands' => ['Default' => 'java -Xms256M -Xmx1500M -jar launcher.jar nogui'],
        'config_startup' => json_encode(['done' => ')! For help, type ']),
        'config_stop' => 'stop',
        'config_logs' => '{}',
        'config_files' => '{}',
    ]);
    $allocation = Allocation::firstOrCreate([
        'node_id' => $node->id, 'ip' => $argv[1], 'port' => 26561,
    ]);
    $server = app(ServerCreationService::class)->handle([
        'name' => 'PCS Fabric CI',
        'owner_id' => User::where('email', 'admin@example.test')->firstOrFail()->id,
        'node_id' => $node->id, 'allocation_id' => $allocation->id, 'egg_id' => $egg->id,
        'memory' => 2560, 'swap' => 0, 'disk' => 4096, 'io' => 500, 'cpu' => 200,
        'skip_scripts' => true, 'start_on_completion' => false,
    ]);
}

for ($i = 0; $server->refresh()->status !== null && $i < 60; ++$i) {
    sleep(1);
}
if ($server->status !== null) {
    throw new RuntimeException('Wings installation did not complete');
}

$daemon = app(DaemonServerRepository::class)->setServer($server);
if (!$daemon->getState()?->isStartingOrRunning()) {
    $files = app(DaemonFileRepository::class)->setServer($server);
    $files->putContent('launcher.jar', file_get_contents('/tmp/launcher.jar'));
    $files->putContent('eula.txt', file_get_contents('/tmp/eula.txt'));
    $files->putContent('server.properties', "server-port=26561\nview-distance=3\nsimulation-distance=3\nlevel-type=minecraft:flat\n");
    // Reuse only the dedicated CI fixture. Remove its previous test artifacts.
    [$loader, $version, $name] = array_slice($argv, 2);
    $installer = app(ServerInstaller::class);
    foreach (['/', 'mods'] as $directory) {
        if ($directory === 'mods' && !collect($files->getDirectory('/'))->contains('name', 'mods')) {
            continue;
        }
        foreach ($files->getDirectory($directory) as $file) {
            if ($file['file'] && preg_match('/^pelican-cmd-suggest-(?:ci|(?:vanilla-)?[0-9.-]+)\.jar(?:\.disabled)?$/D', $file['name'])) {
                $files->deleteFiles($directory, [$file['name']])->throw();
            }
        }
    }
    // The same disposable server is reused for different loaders. Clear its previous selection.
    \Illuminate\Support\Facades\DB::table('pelican_cmd_suggest')->where('server_id', $server->id)->delete();
    $server->egg->variables()->updateOrCreate(['env_variable' => 'MINECRAFT_VERSION'], [
        'name' => 'Minecraft version', 'description' => 'Fixture version', 'default_value' => $version,
        'rules' => ['string'],
    ]);
    if ($loader === 'fabric') {
        // Install on a live game that has never loaded the integration this boot.
        $daemon->sync();
        $daemon->power('start');
        for ($i = 0; $i < 180 && $daemon->getState() !== ContainerStatus::Running; ++$i) {
            sleep(1);
        }
        if ($daemon->getState() !== ContainerStatus::Running) {
            throw new RuntimeException('Unmodified Fabric did not start');
        }
    }
    $message = $installer->setEnabled($server, true, $loader === 'vanilla' ? 'vanilla' : null);
    $directory = $loader === 'vanilla' ? '/' : 'mods';
    if (!$installer->enabled($server) || !collect($files->getDirectory($directory))->contains('name', $name)) {
        throw new RuntimeException('Missing managed jar. ' . $message);
    }
    $config = app(ServerConfigurationStructureService::class)->handle($server);
    if (str_contains($config['invocation'], '-javaagent:' . $name) !== ($loader === 'vanilla')) {
        throw new RuntimeException('Unexpected Java agent configuration');
    }
    $before = collect($files->getDirectory($directory))->firstWhere('name', $name);
    $installer->setEnabled($server, false);
    $parked = collect($files->getDirectory($directory))->firstWhere('name', $name . '.disabled');
    if (!$parked || $parked['modified'] !== $before['modified']) {
        throw new RuntimeException('Disabling did not preserve the jar');
    }
    if ($installer->enabled($server) || str_contains(app(ServerConfigurationStructureService::class)->handle($server)['invocation'], '-javaagent:')) {
        throw new RuntimeException('Disabling did not remove the integration');
    }
    // Wings reports modification times to the nearest second.
    sleep(1);
    $installer->setEnabled($server, true);
    $active = collect($files->getDirectory($directory))->firstWhere('name', $name);
    if (!$active || $active['modified'] !== $before['modified']) {
        throw new RuntimeException('Re-enabling replaced the jar');
    }
    $daemon->sync();
    if ($loader !== 'fabric') {
        $daemon->power('start');
    }
}
// Panel also allows commands during startup, before the game port is ready.
for ($i = 0; $i < 180; ++$i) {
    if ($daemon->getState() === ContainerStatus::Running) {
        $server->forgetStatus();
        echo $server->uuid . PHP_EOL;
        exit(0);
    }
    sleep(1);
}
throw new RuntimeException('Wings did not report the Minecraft server running');
