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
        abort_if($server->isInConflictState() || !$server->retrieveStatus()->isStartingOrRunning(), 409);

        // Read the original body because TrimStrings removes significant spaces.
        $body = $request->getContent();
        abort_if(strlen($body) > 16384, 413);
        $data = json_decode($body, true, 8);
        abort_unless(is_string($data['value'] ?? null) && is_int($data['cursor'] ?? null)
            && $data['cursor'] >= 0 && $data['cursor'] <= 4096
            && is_string($data['requestId'] ?? null) && strlen($data['requestId']) <= 64, 422);

        try {
            $allocation = $server->allocation;
            $ip = $allocation->ip;
            if ($ip === '0.0.0.0' || $ip === '::') {
                $ip = $server->node->fqdn;
            }
            $key = $files->setServer($server)->getContent('config/pelican-cmd-suggest.key', 64);
            $result = SuggestionSocket::query($ip, $allocation->port, $key, $body);
        } catch (Throwable) {
            return response()->json(['error' => 'Suggestions unavailable'], 503);
        }

        return response()->json($result)->header('Cache-Control', 'no-store');
    }
}
