<?php

declare(strict_types=1);

use Symfony\Component\Yaml\Yaml;

require '/var/www/html/vendor/autoload.php';

$path = $argv[1] ?? '/wings-config/config.yml';
$config = Yaml::parseFile($path);

$config['remote'] = 'http://panel';
$config['allowed_origins'] = ['http://localhost:8088'];
$config['allow_cors_private_network'] = true;

$project = getenv('PCS_PROJECT') ?: 'pelican-cmd-suggest-test';
$dockerVolume = "/var/lib/docker/volumes/{$project}-wings-config/_data";
$config['system']['tmp_directory'] = "/var/lib/docker/volumes/{$project}-wings-tmp/_data";
$config['system']['user']['passwd'] = [
    'enable' => true,
    'directory' => $dockerVolume,
];
$config['system']['machine_id'] = [
    'enable' => true,
    'directory' => $dockerVolume . '/machine-id',
];

file_put_contents(
    $path,
    Yaml::dump($config, 10, 2, Yaml::DUMP_EMPTY_ARRAY_AS_SEQUENCE),
);
