<?php

namespace Red\PelicanCmdSuggest;

use App\Events\Server\Installed;
use App\Models\Server;
use App\Repositories\Daemon\DaemonFileRepository;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Http;
use RuntimeException;
use Throwable;

final class ServerInstaller
{
    private const PREFIX = 'pelican-cmd-suggest-';
    private const JARS = __DIR__ . '/../jars/';

    public function __construct(private DaemonFileRepository $files) {}

    private function manifest(): array
    {
        return json_decode(file_get_contents(self::JARS . 'manifest.json'), true, flags: JSON_THROW_ON_ERROR);
    }

    public function selection(Server $server): array
    {
        $jar = $this->settings($server)->value('jar');
        $running = null;
        if ($server->isInstalled() && !$server->isInConflictState()) {
            try {
                if ($server->retrieveStatus()->isStartingOrRunning()) {
                    $log = $this->files->setServer($server)->getContent('logs/latest.log', 1024 * 1024);
                    if (preg_match('/Starting minecraft server version (\d+\.\d+(?:\.\d+)?)\s*$/im', $log, $match)) {
                        $running = $match[1];
                    }
                }
            } catch (Throwable) {
                // Missing or oversized logs must not prevent configuring the server.
            }
        }

        $loader = $this->eggLoader($server);
        $installed = null;
        if ($jar && preg_match('/^pelican-cmd-suggest-(?:(vanilla|forge|neoforge)-)?([\d.]+)-[\d.]+\.jar$/D', $jar, $match)) {
            $loader = $match[1] ?: ($loader === 'quilt' ? 'quilt' : 'fabric');
            $installed = $match[2];
        }
        $configured = $this->configuredVersion($server);

        return [
            'loader' => $loader,
            'version' => $running ?? ($configured && strtolower($configured) !== 'latest' ? $configured : $installed),
        ];
    }

    private function settings(Server $server)
    {
        return DB::table('pelican_cmd_suggest')->where('server_id', $server->id);
    }

    public function enabled(Server $server): bool
    {
        $row = $this->settings($server)->first();
        if ($row) {
            return (bool) $row->enabled;
        }

        // Preserve manually installed jars on servers created before the toggle.
        try {
            return $this->existingJar($server) !== null;
        } catch (Throwable) {
            return false;
        }
    }

    public function agent(Server $server): ?string
    {
        $name = $this->settings($server)->where('enabled', true)->where('ready', true)->value('jar');

        return is_string($name) && preg_match('/^pelican-cmd-suggest-vanilla-[0-9.]+-[0-9.]+\.jar$/D', $name)
            ? $name : null;
    }

    private function existingJar(Server $server): ?string
    {
        $files = $this->files->setServer($server);
        $root = collect($files->getDirectory('/'));
        $agent = $root->first(fn ($file) => ($file['file'] ?? false)
            && preg_match('/^pelican-cmd-suggest-vanilla-[0-9.]+-[0-9.]+\.jar$/D', $file['name']));
        if ($agent) {
            return $agent['name'];
        }
        if (!$root->contains('name', 'mods')) {
            return null;
        }

        foreach ($files->getDirectory('mods') as $file) {
            if (($file['file'] ?? false) && preg_match('/^pelican-cmd-suggest(?:[-_].*)?\.jar$/iD', $file['name'])) {
                return $file['name'];
            }
        }

        return null;
    }

    private function eggLoader(Server $server): ?string
    {
        preg_match_all('/\b(vanilla|fabric|quilt|neoforge|forge)\b/i', $server->egg->name, $matches);

        return count($matches[0]) === 1 ? strtolower($matches[0][0]) : null;
    }

    private function configuredVersion(Server $server): ?string
    {
        $versions = $server->variables
            ->whereIn('env_variable', ['MINECRAFT_VERSION', 'MC_VERSION', 'SERVER_VERSION'])
            ->map(fn ($variable) => $variable->server_value ?? $variable->default_value)
            ->filter()->unique();

        return $versions->count() === 1 ? $versions->first() : null;
    }

    private function resolve(Server $server, ?string $loader, ?string $version): ?string
    {
        $loader ??= $this->eggLoader($server);
        if (!$version) {
            $version = $this->configuredVersion($server);
            if ($version && strtolower($version) === 'latest') {
                $version = Cache::remember('pcs:latest-release', 600, static fn () => Http::timeout(4)
                    ->get('https://piston-meta.mojang.com/mc/game/version_manifest_v2.json')
                    ->throw()->json('latest.release'));
            }
        }
        $prefix = match ($loader) {
            'fabric', 'quilt' => '',
            'forge', 'neoforge', 'vanilla' => $loader . '-',
            default => null,
        };
        if ($prefix === null || !is_string($version) || !preg_match('/^\d+\.\d+(?:\.\d+)?$/D', $version)) {
            return null;
        }
        $release = json_decode(file_get_contents(__DIR__ . '/../plugin.json'), true, flags: JSON_THROW_ON_ERROR)['version'];
        $name = self::PREFIX . $prefix . $version . '-' . $release . '.jar';

        return isset($this->manifest()[$name]) ? $name : null;
    }

    public function setEnabled(Server $server, bool $enabled, ?string $loader = null, ?string $version = null): string
    {
        return Cache::lock("pcs:provision:{$server->id}", 60)->block(5, function () use ($server, $enabled, $loader, $version) {
            $server->refresh();
            if (!in_array('minecraft', $server->egg?->tags ?? [], true)) {
                throw new RuntimeException('Not a Minecraft server');
            }
            $row = $this->settings($server)->first();
            if (!$enabled) {
                if ($server->isInstalled() && !$server->isInConflictState()
                    && !$this->disable($server, $row->jar ?? null)) {
                    return 'Both active and disabled copies exist. Resolve the duplicate before disabling.';
                }
                $this->settings($server)->updateOrInsert(['server_id' => $server->id], ['enabled' => false]);

                NodeKeys::forget($server);

                return 'Suggestions disabled. Restart to unload the server integration.';
            }
            $jar = !$loader && !$version && isset($row->jar) ? $row->jar : $this->resolve($server, $loader, $version);
            if (!$jar || !isset($this->manifest()[$jar])) {
                return 'Choose the exact loader and Minecraft version under Command Suggestions.';
            }
            if (str_starts_with($jar, self::PREFIX . 'vanilla-') && !VanillaStartup::supports($server->startup)) {
                return 'Vanilla requires a direct java startup command.';
            }
            if (!$server->isInstalled()) {
                $this->save($server, $jar, false);
                return 'Suggestions will install after Minecraft finishes installing.';
            }
            if ($server->isInConflictState()) {
                return 'Server unavailable. Try again after maintenance.';
            }

            return $this->install($server, $jar);
        });
    }

    private function save(Server $server, string $jar, bool $ready = true): void
    {
        $this->settings($server)->updateOrInsert(['server_id' => $server->id], ['enabled' => true, 'jar' => $jar, 'ready' => $ready]);
    }

    public function installed(Installed $event): void
    {
        if (!$event->successful) {
            return;
        }
        try {
            $server = $event->server;
            Cache::lock("pcs:provision:{$server->id}", 60)->block(5, function () use ($server) {
                $jar = $this->settings($server)->where('enabled', true)->value('jar');
                if ($jar && !$server->isInConflictState() && in_array('minecraft', $server->egg?->tags ?? [], true)) {
                    $this->install($server, $jar);
                }
            });
        } catch (Throwable $error) {
            // A failed optional install must never fail Wings' installation callback.
            report($error);
        }
    }

    private function install(Server $server, string $jar): string
    {
        $digest = $this->manifest()[$jar] ?? null;
        if (!$digest || !hash_equals($digest, hash_file('sha256', self::JARS . $jar))) {
            throw new RuntimeException('Invalid bundled jar');
        }
        $files = $this->files->setServer($server);
        $agent = str_starts_with($jar, self::PREFIX . 'vanilla-');
        $existing = $this->existingJar($server);
        if ($existing && $existing !== $jar) {
            return 'Another suggestions jar is installed. Remove it before switching versions.';
        }
        if ($existing && $agent && $this->settings($server)->value('jar') !== $jar) {
            return 'A vanilla agent already exists. Remove the manual copy before automatic setup.';
        }
        if (!$existing) {
            $directory = $agent ? '/' : 'mods';
            if (!$agent && !collect($files->getDirectory('/'))->contains('name', 'mods')) {
                $files->createDirectory('mods', '/')->throw();
            }
            $parked = $jar . '.disabled';
            $disabled = collect($files->getDirectory($directory))->firstWhere('name', $parked);
            if ($disabled) {
                if (!$disabled['file'] || ($disabled['symlink'] ?? false)
                    || $this->settings($server)->value('jar') !== $jar) {
                    return 'A disabled copy already exists. Check the server files before enabling.';
                }
                // Re-enable the exact managed file without uploading or replacing it.
                $from = $parked;
            } else {
                $from = '.pcs-' . bin2hex(random_bytes(8)) . '.tmp';
                $files->putContent(($agent ? '' : 'mods/') . $from, file_get_contents(self::JARS . $jar))->throw();
            }
            $files->renameFiles($directory, [['from' => $from, 'to' => $jar]])->throw();
        }
        $this->save($server, $jar);

        return 'Suggestions enabled. Newly installed jars load on the next start.';
    }

    private function disable(Server $server, ?string $jar): bool
    {
        $files = $this->files->setServer($server);
        if ($jar && isset($this->manifest()[$jar]) && $this->existingJar($server) === $jar) {
            $directory = str_starts_with($jar, self::PREFIX . 'vanilla-') ? '/' : 'mods';
            $parked = $jar . '.disabled';
            if (collect($files->getDirectory($directory))->contains('name', $parked)) {
                return false;
            }
            $files->renameFiles($directory, [['from' => $jar, 'to' => $parked]])->throw();
        }
        if (collect($files->getDirectory('/'))->contains('name', 'config')) {
            $files->putContent('config/pelican-cmd-suggest.panel.pub', 'disabled')->throw();
        }

        return true;
    }
}
