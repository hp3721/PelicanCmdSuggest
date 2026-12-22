<?php

namespace Red\PelicanCmdSuggest;

use App\Models\Server;
use App\Services\Servers\ServerConfigurationStructureService;
use Throwable;

/** Only change the launch configuration delivered to Wings, never the saved egg or startup text. */
final class VanillaStartup extends ServerConfigurationStructureService
{
    private const JAVA = '~^(\s*(?:/[\w./-]+/)?java)(?=\s)~';

    public static function supports(string $startup): bool
    {
        return preg_match(self::JAVA, $startup) && !str_contains($startup, '-javaagent:pelican-cmd-suggest-');
    }

    protected function returnFormat(Server $server): array
    {
        $config = parent::returnFormat($server);
        if (!self::supports($config['invocation']) || !in_array('minecraft', $server->egg?->tags ?? [], true)) {
            return $config;
        }

        try {
            $agent = app(ServerInstaller::class)->agent($server);
            if ($agent) {
                $startup = preg_replace(self::JAVA, '$1 -javaagent:' . $agent, $config['invocation'], 1);
                $config['invocation'] = $config['environment']['STARTUP'] = $startup;
            }
        } catch (Throwable $error) {
            report($error);
        }

        return $config;
    }
}
