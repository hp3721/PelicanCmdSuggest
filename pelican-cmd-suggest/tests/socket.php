<?php

use Red\PelicanCmdSuggest\SuggestionSocket;

require __DIR__ . '/../src/SuggestionSocket.php';

$key = file_get_contents($argv[3]);
foreach (['tim' => 'time', '/tim' => 'time', 'time ' => 'set'] as $value => $expected) {
    $result = SuggestionSocket::query($argv[1], (int) $argv[2], $key, json_encode([
        'requestId' => 'test', 'value' => $value, 'cursor' => strlen($value),
    ], JSON_THROW_ON_ERROR));
    if ($result['requestId'] !== 'test' || !in_array($expected, array_column($result['suggestions'], 'text'), true)) {
        throw new RuntimeException("Missing completion for $value");
    }
    echo "Passed [$value]\n";
}
