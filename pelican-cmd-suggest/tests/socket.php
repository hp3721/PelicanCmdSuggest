<?php

use Red\PelicanCmdSuggest\NodeKeys;
use Red\PelicanCmdSuggest\SuggestionSocket;

require __DIR__ . '/../src/SuggestionSocket.php';

require __DIR__ . '/../src/NodeKeys.php';

$exchange = fn ($pem) => NodeKeys::exchange($pem,
    fn () => file_get_contents($argv[3] . '/pelican-cmd-suggest.server.pub'),
    fn ($public) => file_put_contents($argv[3] . '/pelican-cmd-suggest.panel.pub', $public));

$old = $exchange(NodeKeys::generate());
$key = $exchange(NodeKeys::generate());
foreach ([$old, random_bytes(32)] as $invalid) {
    try {
        SuggestionSocket::query($argv[1], (int) $argv[2], $invalid, '{"requestId":"test","value":"tim","cursor":3}');
    } catch (RuntimeException $error) {
        if ($error->getMessage() === 'Incomplete reply') continue;
        throw $error;
    }
    throw new RuntimeException('Unexpected reply to invalid identity');
}
foreach (['tim' => 'time', '/tim' => 'time', 'time ' => 'set'] as $value => $expected) {
    $result = SuggestionSocket::query($argv[1], (int) $argv[2], $key, json_encode([
        'requestId' => 'test', 'value' => $value, 'cursor' => strlen($value),
    ], JSON_THROW_ON_ERROR));
    if ($result['requestId'] !== 'test' || !in_array($expected, array_column($result['suggestions'], 'text'), true)) {
        throw new RuntimeException("Missing completion for $value");
    }
    echo "Passed [$value]\n";
}
