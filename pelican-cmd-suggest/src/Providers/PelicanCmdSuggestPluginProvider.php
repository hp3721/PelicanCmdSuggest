<?php

namespace Red\PelicanCmdSuggest\Providers;

use App\Enums\SubuserPermission;
use App\Models\Server;
use App\Repositories\Daemon\DaemonFileRepository;
use Filament\Facades\Filament;
use Filament\Support\Facades\FilamentView;
use Filament\View\PanelsRenderHook;
use Illuminate\Support\ServiceProvider;
use Throwable;

class PelicanCmdSuggestPluginProvider extends ServiceProvider
{
    public function boot(): void
    {
        FilamentView::registerRenderHook(
            PanelsRenderHook::SCRIPTS_BEFORE,
            fn (): string => $this->supportsCurrentServer()
                ? view('pelican-cmd-suggest::assets')->render()
                : '',
        );
    }

    private function supportsCurrentServer(): bool
    {
        $server = Filament::getTenant();

        if (
            !$server instanceof Server
            || !user()?->can(SubuserPermission::ControlConsole, $server)
            || !request()->routeIs('filament.server.pages.console')
            || !in_array('minecraft', $server->egg?->tags ?? [], true)
        ) {
            return false;
        }

        try {
            $files = app(DaemonFileRepository::class)
                ->setServer($server)
                ->getDirectory('mods');
        } catch (Throwable) {
            return false;
        }

        return collect($files)->contains(function (mixed $file): bool {
            $name = is_array($file) ? ($file['name'] ?? null) : null;

            return is_array($file)
                && ($file['file'] ?? false) === true
                && is_string($name)
                && preg_match('/^pelican-cmd-suggest(?:[-_].*)?\.jar$/i', $name) === 1;
        });
    }
}
