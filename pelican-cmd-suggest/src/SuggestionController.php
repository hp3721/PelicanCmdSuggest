<?php

namespace Red\PelicanCmdSuggest;

use App\Enums\SubuserPermission;
use App\Models\Server;
use App\Repositories\Daemon\DaemonFileRepository;
use Filament\Facades\Filament;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Throwable;

final class SuggestionController
{
    public function __invoke(Request $request, DaemonFileRepository $files): JsonResponse
    {
        $server = Filament::getTenant();
        abort_unless($server instanceof Server && user()?->can(SubuserPermission::ControlConsole, $server), 403);
        abort_unless(in_array('minecraft', $server->egg?->tags ?? [], true), 404);
        abort_unless(app(ServerInstaller::class)->enabled($server), 404);
        abort_if($server->isInConflictState() || !$server->retrieveStatus()->isStartingOrRunning(), 409);

        // Read the original body because TrimStrings removes significant spaces.
        $body = $request->getContent();
        abort_if(strlen($body) > 16384, 413);
        $data = json_decode($body, true, 8);
        abort_unless(is_array($data) && count($data) === 3
            && is_string($data['value'] ?? null) && is_int($data['cursor'] ?? null)
            && is_string($data['requestId'] ?? null) && strlen($data['requestId']) <= 64
            && !preg_match('/\p{Cc}/u', $data['value'] . $data['requestId']), 422);

        // The browser and Brigadier both count UTF-16 code units.
        $length = strlen(mb_convert_encoding($data['value'], 'UTF-16LE', 'UTF-8')) / 2;
        abort_unless($length <= 4096 && $data['cursor'] >= 0 && $data['cursor'] <= $length, 422);
        $body = json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_THROW_ON_ERROR);

        try {
            $allocation = $server->allocation;
            $ip = $allocation->ip;
            if ($ip === '0.0.0.0' || $ip === '::') {
                $ip = $server->node->fqdn;
            }
            $key = NodeKeys::forServer($server->node_id, $files->setServer($server));
            $result = SuggestionSocket::query($ip, $allocation->port, $key, $body);
        } catch (Throwable) {
            return response()->json(['error' => 'Suggestions unavailable'], 503);
        }

        return response()->json($result)->header('Cache-Control', 'no-store');
    }
}
