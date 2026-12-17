<?php
// SPDX-License-Identifier: GPL-3.0-or-later
// dvswitch-skin control endpoint: status + a small allow-list of dvswitch.sh
// commands (mode, tune, slot, mute, info, reloadDatabase) for the dashboard.
//
// Security model
//  - Served only to localhost / private / VPN ranges (Require ip in the conf).
//  - Actions must be POST + header "X-DVS-Ctl: 1" + same-origin. Browsers
//    can't send a custom header cross-site without a CORS preflight, which
//    this endpoint never approves, so other web pages can't trigger commands.
//  - Every argument is validated against a fixed pattern and dvswitch.sh is
//    executed directly (argv array, no shell).
//  - No root needed: these commands are UDP messages to Analog_Bridge.
//  - Every command is logged to syslog/journal (tag dvswitch-skin).

header('Content-Type: application/json');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

const DVSWITCH = '/opt/MMDVM_Bridge/dvswitch.sh';
const TGDB = '/var/lib/dvswitch/dvs/tgdb';
const MODES = ['DMR', 'STFU', 'YSF', 'NXDN', 'P25', 'DSTAR'];
const PRESETS_FILE = '/etc/dvswitch-skin/presets.json';

function out($data, $code = 200) {
    http_response_code($code);
    echo json_encode($data, JSON_UNESCAPED_SLASHES);
    exit;
}

function abinfo() {
    $files = glob('/tmp/ABInfo_*.json') ?: [];
    usort($files, fn($a, $b) => filemtime($b) <=> filemtime($a));
    foreach ($files as $f) {
        $j = json_decode(@file_get_contents($f), true);
        if (is_array($j)) return $j;
    }
    return null;
}

function listFile($mode) {
    $m = ($mode === 'STFU') ? 'DMR' : $mode;   // STFU is BrandMeister DMR
    return TGDB . '/' . $m . '_node_list.txt';
}

function tgList($mode) {
    $rows = [];
    $f = listFile($mode);
    if (!is_readable($f)) return $rows;
    foreach (file($f, FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
        $p = explode('|||', $line, 2);
        if (count($p) === 2 && trim($p[0]) !== '') $rows[] = [trim($p[0]), trim($p[1])];
    }
    return $rows;
}

function unlinkTarget($mode) {
    foreach (tgList($mode) as $r) {
        if (strcasecmp($r[1], 'Unlink') === 0) return $r[0];
    }
    return in_array($mode, ['DMR', 'STFU']) ? '4000' : null;
}

function run(array $args) {
    $spec = [1 => ['pipe', 'w'], 2 => ['pipe', 'w']];
    $p = proc_open(array_merge([DVSWITCH], $args), $spec, $pipes, null,
                   ['PATH' => '/usr/local/bin:/usr/bin:/bin']);
    if (!is_resource($p)) return [127, '', 'could not start dvswitch.sh'];
    stream_set_timeout($pipes[1], 15);
    $stdout = stream_get_contents($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    fclose($pipes[1]); fclose($pipes[2]);
    return [proc_close($p), trim($stdout), trim($stderr)];
}

function status() {
    $ab = abinfo();
    if (!$ab) return ['ok' => false, 'error' => 'ABInfo not found (is Analog_Bridge running?)'];
    $mode = strtoupper($ab['tlv']['ambe_mode'] ?? '');
    $tg = (string)($ab['digital']['tg'] ?? '');
    $last = (string)($ab['last_tune'] ?? '');
    $name = '';
    $target = $last !== '' ? $last : $tg;
    foreach (tgList($mode) as $r) {
        if ($r[0] === $target) { $name = $r[1]; break; }
    }
    return ['ok' => true, 'mode' => $mode, 'last_tune' => $last, 'tg' => $tg, 'name' => $name,
            'slot' => (string)($ab['digital']['ts'] ?? ''), 'mute' => (string)($ab['mute'] ?? ''),
            'call' => (string)($ab['digital']['call'] ?? ''), 'unlink' => unlinkTarget($mode),
            'modes' => MODES];
}

$action = $_GET['a'] ?? $_POST['a'] ?? '';

// ---------- read-only ----------
if ($_SERVER['REQUEST_METHOD'] === 'GET') {
    if ($action === 'status') out(status());
    if ($action === 'list') {
        $mode = strtoupper($_GET['mode'] ?? '');
        if (!in_array($mode, MODES, true)) out(['ok' => false, 'error' => 'bad mode'], 400);
        header('Cache-Control: max-age=3600');
        out(['ok' => true, 'mode' => $mode, 'items' => tgList($mode), 'unlink' => unlinkTarget($mode)]);
    }
    if ($action === 'presets') {
        $p = is_readable(PRESETS_FILE) ? json_decode(file_get_contents(PRESETS_FILE), true) : null;
        out(['ok' => true, 'presets' => is_array($p) ? $p : []]);
    }
    out(['ok' => false, 'error' => 'unknown action'], 400);
}

// ---------- actions ----------
if ($_SERVER['REQUEST_METHOD'] !== 'POST') out(['ok' => false, 'error' => 'POST required'], 405);
if (($_SERVER['HTTP_X_DVS_CTL'] ?? '') !== '1') out(['ok' => false, 'error' => 'missing header'], 403);
$host = $_SERVER['HTTP_HOST'] ?? '';
$origin = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($origin !== '' && parse_url($origin, PHP_URL_HOST) . (parse_url($origin, PHP_URL_PORT) ? ':' . parse_url($origin, PHP_URL_PORT) : '') !== $host)
    out(['ok' => false, 'error' => 'cross-origin request refused'], 403);
$site = $_SERVER['HTTP_SEC_FETCH_SITE'] ?? '';
if ($site !== '' && $site !== 'same-origin') out(['ok' => false, 'error' => 'cross-site request refused'], 403);

$body = json_decode(file_get_contents('php://input'), true);
if (!is_array($body)) $body = $_POST;
$action = $body['a'] ?? '';
$val = trim((string)($body['v'] ?? ''));

switch ($action) {
    case 'mode':
        $val = strtoupper($val);
        if (!in_array($val, MODES, true)) out(['ok' => false, 'error' => 'invalid mode'], 400);
        $args = ['mode', $val];
        break;
    case 'tune':
        // TG numbers, D-Star reflectors (REF001CL, U), YSF host:port, "disconnect"
        if (!preg_match('/^[A-Za-z0-9][A-Za-z0-9._:\-]{0,62}$/', $val))
            out(['ok' => false, 'error' => 'invalid target'], 400);
        $args = ['tune', $val];
        break;
    case 'unlink':
        $st = status();
        $t = $st['ok'] ? unlinkTarget($st['mode']) : null;
        if ($t === null) out(['ok' => false, 'error' => 'no unlink target for this mode'], 400);
        $val = $t;
        $args = ['tune', $t];
        break;
    case 'slot':
        if (!in_array($val, ['1', '2'], true)) out(['ok' => false, 'error' => 'invalid slot'], 400);
        $args = ['slot', $val];
        break;
    case 'mute':
        $val = strtoupper($val);
        if (!in_array($val, ['OFF', 'USRP', 'TLV', 'BOTH'], true)) out(['ok' => false, 'error' => 'invalid mute'], 400);
        $args = ['mute', $val];
        break;
    case 'info':
        $args = ['info'];
        break;
    case 'reload':
        $args = ['reloadDatabase'];
        break;
    default:
        out(['ok' => false, 'error' => 'unknown action'], 400);
}

// one command at a time
$lock = fopen('/tmp/dvswitch-skin-ctl.lock', 'c');
if ($lock) flock($lock, LOCK_EX);
[$rc, $stdout, $stderr] = run($args);
if (!in_array($args[0], ['info'], true)) run(['info']);   // refresh ABInfo for the UI
usleep(400000);
if ($lock) { flock($lock, LOCK_UN); fclose($lock); }

openlog('dvswitch-skin', LOG_PID, LOG_USER);
syslog(LOG_NOTICE, sprintf('%s ran: dvswitch.sh %s -> rc=%d', $_SERVER['REMOTE_ADDR'] ?? '?',
                           implode(' ', $args), $rc));
closelog();

out(['ok' => $rc === 0, 'cmd' => 'dvswitch.sh ' . implode(' ', $args), 'rc' => $rc,
     'stdout' => $stdout, 'stderr' => $stderr, 'status' => status()]);
