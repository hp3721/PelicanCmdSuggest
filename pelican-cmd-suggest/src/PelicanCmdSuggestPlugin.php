<?php

namespace Red\PelicanCmdSuggest;

use Filament\Contracts\Plugin;
use Filament\Panel;
use Illuminate\Support\Facades\Route;

class PelicanCmdSuggestPlugin implements Plugin
{
    public function getId(): string
    {
        return 'pelican-cmd-suggest';
    }

    public function register(Panel $panel): void
    {
        $panel->authenticatedTenantRoutes(function (): void {
            Route::post('/command-suggestions', SuggestionController::class)
                ->middleware('throttle:720,1')
                ->name('command-suggestions');
        });
    }

    public function boot(Panel $panel): void {}
}
