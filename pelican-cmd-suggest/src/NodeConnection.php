<?php

namespace Red\PelicanCmdSuggest;

use App\Enums\HeaderActionPosition;
use App\Filament\Admin\Resources\Nodes\NodeResource;
use App\Filament\Admin\Resources\Nodes\Pages\EditNode;
use App\Filament\Admin\Resources\Nodes\Pages\ViewNode;
use App\Models\Node;
use App\Models\Server;
use Filament\Actions\Action;
use Filament\Forms\Components\Select;
use Filament\Forms\Components\TextInput;
use Filament\Schemas\Components\Utilities\Get;
use Illuminate\Support\Facades\DB;

final class NodeConnection
{
    private const TABLE = 'pelican_cmd_suggest_nodes';

    public static function boot(): void
    {
        foreach ([ViewNode::class, EditNode::class] as $page) {
            $page::registerCustomHeaderActions(HeaderActionPosition::Before,
                Action::make('pelicanSuggestionConnection')
                    ->label('Command suggestions')
                    ->visible(static fn (Node $record): bool => NodeResource::canEdit($record))
                    ->fillForm(static fn (Node $record): array => (array) DB::table(self::TABLE)
                        ->where('node_id', $record->id)->first(['strategy', 'host']) + ['strategy' => 'default'])
                    ->schema([
                        Select::make('strategy')->label('Minecraft connection')->required()->live()
                            ->options([
                                'default' => 'Default (allocation IP or node FQDN)',
                                'docker' => 'Docker (server UUID)',
                                'custom' => 'Custom host',
                            ])->helperText('Uses the allocated game port for each server.'),
                        TextInput::make('host')->label('Hostname or IP address')
                            ->visible(static fn (Get $get): bool => $get('strategy') === 'custom')
                            ->required()->maxLength(253)
                            ->rules([static fn () => static function ($attribute, $value, $fail): void {
                                if (!self::validHost($value)) {
                                    $fail('Enter a hostname or IP address without a scheme or port.');
                                }
                            }]),
                    ])
                    ->action(static function (Node $record, array $data): void {
                        abort_unless(NodeResource::canEdit($record), 403);
                        $strategy = $data['strategy'];
                        if ($strategy === 'default') {
                            DB::table(self::TABLE)->where('node_id', $record->id)->delete();
                            return;
                        }
                        DB::table(self::TABLE)->upsert([[
                            'node_id' => $record->id,
                            'strategy' => $strategy,
                            'host' => $strategy === 'custom' ? $data['host'] : null,
                        ]], ['node_id']);
                    })->successNotificationTitle('Suggestion connection saved')
            );
        }
    }

    public static function validHost(string $host): bool
    {
        return filter_var($host, FILTER_VALIDATE_IP) !== false
            || filter_var($host, FILTER_VALIDATE_DOMAIN, FILTER_FLAG_HOSTNAME) !== false;
    }

    public static function host(Server $server): string
    {
        $setting = DB::table(self::TABLE)->where('node_id', $server->node_id)->first();
        return match ($setting?->strategy) {
            'docker' => $server->uuid,
            'custom' => $setting->host,
            default => in_array($server->allocation->ip, ['0.0.0.0', '::'], true)
                ? $server->node->fqdn : $server->allocation->ip,
        };
    }
}
