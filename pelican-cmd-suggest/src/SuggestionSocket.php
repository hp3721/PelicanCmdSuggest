<?php

namespace Red\PelicanCmdSuggest;

use RuntimeException;

final class SuggestionSocket
{
    public static function query(string $host, int $port, string $key, string $body): array
    {
        if (strlen($key) !== 64 || !ctype_xdigit($key)) {
            throw new RuntimeException('Invalid server key');
        }

        $key = hex2bin($key);
        $nonce = random_bytes(12);
        $ciphertext = openssl_encrypt(pack('N', time()) . $body, 'aes-256-gcm', $key,
            OPENSSL_RAW_DATA, $nonce, $tag, 'PCS2/request');
        if ($ciphertext === false) {
            throw new RuntimeException('Cannot encrypt request');
        }
        $frame = $nonce . $ciphertext . $tag;
        $pending = "\0PCS2" . pack('N', strlen($frame)) . $frame;
        $address = str_contains($host, ':') ? "[$host]" : $host;
        $socket = stream_socket_client("tcp://{$address}:{$port}", timeout: 1);
        if (!$socket) {
            throw new RuntimeException('Connection failed');
        }

        try {
            $deadline = microtime(true) + 3;
            stream_set_timeout($socket, 1);
            while ($pending !== '') {
                $count = fwrite($socket, $pending);
                if (!$count || microtime(true) >= $deadline) {
                    throw new RuntimeException('Incomplete request');
                }
                $pending = substr($pending, $count);
            }
            $size = unpack('N', self::read($socket, 4, $deadline))[1];
            if ($size < 28 || $size > 4194304) {
                throw new RuntimeException('Invalid reply size');
            }
            $reply = self::read($socket, $size, $deadline);
            $json = openssl_decrypt(substr($reply, 12, -16), 'aes-256-gcm', $key, OPENSSL_RAW_DATA,
                substr($reply, 0, 12), substr($reply, -16), 'PCS2/response' . $nonce);
            if ($json === false) {
                throw new RuntimeException('Invalid reply');
            }

            return json_decode($json, true, 32, JSON_THROW_ON_ERROR);
        } finally {
            fclose($socket);
        }
    }

    private static function read($socket, int $size, float $deadline): string
    {
        $bytes = '';
        while (strlen($bytes) < $size) {
            $remaining = $deadline - microtime(true);
            if ($remaining <= 0) {
                throw new RuntimeException('Reply timed out');
            }
            stream_set_timeout($socket, 0, (int) ($remaining * 1000000));
            $chunk = fread($socket, $size - strlen($bytes));
            if ($chunk === false || $chunk === '') {
                throw new RuntimeException('Incomplete reply');
            }
            $bytes .= $chunk;
        }

        return $bytes;
    }
}
