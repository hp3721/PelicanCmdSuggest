<?php

namespace Red\PelicanCmdSuggest;

use App\Enums\ComponentPosition;
use App\Enums\HeaderActionPosition;
use App\Enums\ServerState;
use App\Filament\Admin\Resources\Servers\Pages\CreateServer;
use App\Filament\Admin\Resources\Servers\Pages\EditServer;
use App\Filament\Admin\Resources\Servers\Pages\ViewServer;
use App\Filament\Admin\Resources\Servers\ServerResource;
use App\Models\Egg;
use App\Models\Server;
use Filament\Actions\Action;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\Toggle;
use Filament\Notifications\Notification;
use Filament\Resources\Events\RecordCreated;
use Filament\Schemas\Components\Utilities\Get;
use Illuminate\Support\Facades\Event;
use Throwable;

final class AdminControls
{
    private const FIELD = 'pelican_cmd_suggest';

    public static function boot(): void
    {
        NodeConnection::boot();
        CreateServer::registerCustomFormComponents('variables', ComponentPosition::Before,
            self::toggle()
                ->default(true)
                ->visible(static function (CreateServer $livewire, Get $get): bool {
                    $eggId = $get('egg_id');

                    return !$livewire->restoreSource && is_numeric($eggId)
                        && self::isMinecraft(Egg::find((int) $eggId));
                })
        );

        // Filament dispatches the class name with a record, form data and page.
        // Never infer opt-in from model creation, imports or a shared egg.
        Event::listen(RecordCreated::class, static function ($record, array $data, $page): void {
            if ($page instanceof CreateServer && !$page->restoreSource && $record instanceof Server
                && ($data[self::FIELD] ?? false) === true && self::isMinecraft($record->egg)) {
                self::apply($record, true);
            }
        });

        foreach ([ViewServer::class, EditServer::class] as $page) {
            $page::registerCustomHeaderActions(HeaderActionPosition::Before,
                Action::make('pelicanCommandSuggestions')
                    ->label('Command suggestions')
                    ->visible(static fn (Server $record): bool => self::canManage($record))
                    ->fillForm(static fn (Server $record): array => [
                        self::FIELD => app(ServerInstaller::class)->enabled($record),
                    ])
                    ->schema([
                        self::toggle()->live(),
                        Select::make('loader')
                            ->label('Server type')
                            ->placeholder('Use previous selection or detect')
                            ->options([
                                'vanilla' => 'Vanilla',
                                'fabric' => 'Fabric',
                                'quilt' => 'Quilt',
                                'forge' => 'Forge',
                                'neoforge' => 'NeoForge',
                            ])
                            ->visible(static fn (Get $get): bool => (bool) $get(self::FIELD)),
                        Select::make('version')
                            ->label('Minecraft version')
                            ->placeholder('Use previous selection or detect')
                            ->searchable()
                            ->options(static function (): array {
                                $versions = app(ServerInstaller::class)->versions();

                                return array_combine($versions, $versions);
                            })
                            ->visible(static fn (Get $get): bool => (bool) $get(self::FIELD)),
                    ])
                    ->action(static function (Server $record, array $data): void {
                        abort_unless(self::canManage($record), 403);
                        self::apply($record, $data[self::FIELD], $data['loader'] ?? null, $data['version'] ?? null);
                    })
            );
        }
    }

    private static function isMinecraft(?Egg $egg): bool
    {
        return in_array('minecraft', $egg?->tags ?? [], true);
    }

    private static function canManage(Server $server): bool
    {
        return ServerResource::canEdit($server) && $server->status !== ServerState::RestoringBackup
            && self::isMinecraft($server->egg);
    }

    private static function toggle(): Toggle
    {
        return Toggle::make(self::FIELD)
            ->label('Enable console command suggestions')
            ->helperText('Installs a Java agent on vanilla servers or a matching mod on supported loaders. Restart after changes.')
            ->columnSpanFull();
    }

    private static function apply(Server $server, bool $enabled, ?string $loader = null, ?string $version = null): void
    {
        try {
            $status = app(ServerInstaller::class)->setEnabled($server, $enabled, $loader, $version);
            Notification::make()->title($status)->info()->send();
        } catch (Throwable $error) {
            // A failed optional mod install must not interrupt server creation.
            report($error);
            Notification::make()->title('Could not update command suggestions')
                ->body('Check the server settings and Wings connection, then try again.')
                ->danger()->send();
        }
    }
}
