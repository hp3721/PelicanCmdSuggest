<meta name="pelican-command-suggestions"
      content="{{ route('filament.server.command-suggestions', ['tenant' => filament()->getTenant()->uuid_short]) }}"
      data-token="{{ csrf_token() }}">

@vite([
    'plugins/pelican-cmd-suggest/resources/css/command-suggestions.css',
    'plugins/pelican-cmd-suggest/resources/js/command-suggestions.js',
])
