<?php

namespace Red\PelicanCmdSuggest;

use App\Repositories\Daemon\DaemonFileRepository;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use RuntimeException;

final class NodeKeys
{
    public static function forServer(int $node, DaemonFileRepository $files): string
    {
        $slot = 'pelican-cmd-suggest:node:' . $node;
        $encrypted = Cache::get($slot) ?? Cache::lock($slot . ':init', 10)->block(3,
            fn () => Cache::remember($slot, now()->addDays(30),
                fn () => Crypt::encryptString(self::generate())));

        return self::exchange(Crypt::decryptString($encrypted),
            fn () => $files->getContent('config/pelican-cmd-suggest.server.pub', 256),
            fn ($public) => $files->putContent('config/pelican-cmd-suggest.panel.pub', $public));
    }

    public static function generate(): string
    {
        $key = openssl_pkey_new(['private_key_type' => OPENSSL_KEYTYPE_EC, 'curve_name' => 'prime256v1']);
        if (!$key || !openssl_pkey_export($key, $pem)) {
            throw new RuntimeException('Could not create node identity');
        }

        return $pem;
    }

    public static function exchange(string $private, callable $read, callable $write): string
    {
        $key = openssl_pkey_get_private($private);
        $public = openssl_pkey_get_details($key)['key'];
        $fingerprint = base64_encode(hash('sha256', $public, true));
        for ($attempt = 0; $attempt < 12; $attempt++) {
            $state = explode("\n", $read(), 2);
            if (count($state) !== 2 || strlen($state[1]) !== 124) {
                throw new RuntimeException('Invalid server identity');
            }
            if ($state[0] === $fingerprint) {
                $peer = openssl_pkey_get_public("-----BEGIN PUBLIC KEY-----\n{$state[1]}\n-----END PUBLIC KEY-----\n");
                if (!$peer || (openssl_pkey_get_details($peer)['ec']['curve_name'] ?? '') !== 'prime256v1') {
                    throw new RuntimeException('Invalid server public key');
                }
                $secret = openssl_pkey_derive($peer, $key, 32);
                if ($secret === false || strlen($secret) !== 32) {
                    throw new RuntimeException('Key agreement failed');
                }

                return hash_hkdf('sha256', $secret, 32, 'PCS3/session');
            }
            if ($attempt === 0) {
                $write($public);
            }
            usleep(50000);
        }

        throw new RuntimeException('Server did not acknowledge node identity');
    }
}
