<?php

namespace Red\PelicanCmdSuggest\Providers;

use Filament\Support\Facades\FilamentView;
use Filament\View\PanelsRenderHook;
use Illuminate\Support\ServiceProvider;

class PelicanCmdSuggestPluginProvider extends ServiceProvider
{
    public function boot(): void
    {
        FilamentView::registerRenderHook(
            PanelsRenderHook::SCRIPTS_BEFORE,
            fn (): string => view('pelican-cmd-suggest::assets')->render(),
        );
    }
}
