<?php

namespace Red\PelicanCmdSuggest;

use App\Models\Server;
use App\Repositories\Daemon\DaemonFileRepository;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Crypt;
use RuntimeException;

final class NodeKeys
{
    private static function sessionSlot(Server $server): string
    {
        return 'pelican-cmd-suggest:session:' . $server->uuid;
    }

    public static function forget(Server $server): void
    {
        Cache::forget(self::sessionSlot($server));
    }

    public static function query(Server $server, DaemonFileRepository $files, string $host, string $body): array
    {
        $slot = 'pelican-cmd-suggest:node:' . $server->node_id;
        // Preserve an existing node identity while removing its old cache expiry.
        $encrypted = Cache::get($slot . ':identity') ?? Cache::lock($slot . ':init', 10)->block(3,
            fn () => Cache::rememberForever($slot . ':identity',
                fn () => Cache::pull($slot) ?? Crypt::encryptString(self::generate())));

        // Keep one encrypted entry per server. A node change or key rotation
        // invalidates it without another round trip to Wings on a timer.
        $session = self::sessionSlot($server);
        $identity = hash('sha256', $slot . ':' . $encrypted);
        $port = $server->allocation->port;
        $cached = Cache::get($session);
        if (($cached['identity'] ?? null) === $identity) {
            try {
                return SuggestionSocket::query($host, $port, Crypt::decryptString($cached['key']), $body);
            } catch (IncompleteReply) {
                // A restarted server closes the connection on an obsolete key.
                Cache::forget($session);
            }
        }

        $key = self::exchange(Crypt::decryptString($encrypted),
            fn () => $files->getContent('config/pelican-cmd-suggest.server.pub', 256),
            fn ($public) => $files->putContent('config/pelican-cmd-suggest.panel.pub', $public));
        $reply = SuggestionSocket::query($host, $port, $key, $body);
        Cache::forever($session, ['identity' => $identity, 'key' => Crypt::encryptString($key)]);

        return $reply;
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
