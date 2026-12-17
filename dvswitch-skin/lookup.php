<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// dvswitch-skin: call sign -> first name, for the "Last heard" card.
// Uses grep on the MMDVM DMR ID list instead of loading 300k+ rows into PHP.
header('Content-Type: application/json');
header('Cache-Control: public, max-age=86400');

$call = strtoupper($_GET['call'] ?? '');
if (!preg_match('/^[A-Z0-9]{3,8}$/', $call)) {
    echo json_encode(['call' => $call, 'name' => '']);
    exit;
}

$name = '';
$file = '/var/lib/mmdvm/DMRIds.dat';   // "<id>\t<call>\t<name>"
if (is_readable($file)) {
    $line = shell_exec('grep -m1 -P ' . escapeshellarg('^\d+\s+' . $call . '\s') . ' ' . escapeshellarg($file));
    if ($line) {
        $parts = preg_split('/\s+/', trim($line), 3);
        $name = $parts[2] ?? '';
    }
}
echo json_encode(['call' => $call, 'name' => $name]);
