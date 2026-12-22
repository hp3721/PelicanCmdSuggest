<?php

namespace Red\PelicanCmdSuggest\Providers;

use App\Enums\SubuserPermission;
use App\Models\Server;
use App\Events\Server\Installed;
use App\Services\Servers\ServerConfigurationStructureService;
use Illuminate\Support\Facades\Event;
use Red\PelicanCmdSuggest\AdminControls;
use Red\PelicanCmdSuggest\NodeKeys;
use Red\PelicanCmdSuggest\ServerInstaller;
use Red\PelicanCmdSuggest\VanillaStartup;
use Filament\Facades\Filament;
use Filament\Support\Facades\FilamentView;
use Filament\View\PanelsRenderHook;
use Illuminate\Support\ServiceProvider;
use Throwable;

class PelicanCmdSuggestPluginProvider extends ServiceProvider
{
    public function boot(): void
    {
        AdminControls::boot();
        Server::deleted(static fn (Server $server) => NodeKeys::forget($server));
        Event::listen(Installed::class, [ServerInstaller::class, 'installed']);
        $this->app->bind(ServerConfigurationStructureService::class, VanillaStartup::class);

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
            return app(ServerInstaller::class)->enabled($server);
        } catch (Throwable) {
            return false;
        }
    }
}
