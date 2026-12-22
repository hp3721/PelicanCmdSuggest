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

require 'vendor/autoload.php';
$app = require 'bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if (getenv('PCS_PROJECT') !== 'pcs-e2e' || !app()->environment('local')) {
    throw new RuntimeException('Run only inside the disposable pcs-e2e project.');
}

$server = Server::where('name', 'PCS Fabric CI')->first();
if (in_array($argv[1], ['fingerprint', 'expire'], true)) {
    $files = app(DaemonFileRepository::class)->setServer($server);
    echo hash('sha256', $files->getContent('config/pelican-cmd-suggest.panel.pub', 256));
    if ($argv[1] === 'expire') {
        cache()->forget('pelican-cmd-suggest:node:' . $server->node_id);
    }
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
    $files->putContent('mods/pelican-cmd-suggest-ci.jar', file_get_contents('/tmp/mod.jar'));
    $daemon->power('start');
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
