<?php
// POST /contact.php — contact form handler (Apache/cPanel + PHP 7.4+).
// Secrets (SMTP password, admin emails) live OUTSIDE public_html in
// /home/<cpanel-user>/loopera-config.php  (see SECURITY-SETUP.md).

use PHPMailer\PHPMailer\PHPMailer;
use PHPMailer\PHPMailer\Exception;

require __DIR__ . '/phpmailer/Exception.php';
require __DIR__ . '/phpmailer/PHPMailer.php';
require __DIR__ . '/phpmailer/SMTP.php';

// ---- CONFIG ----
const ALLOWED_ORIGINS = ['https://looperatech.com', 'https://www.looperatech.com'];
const MIN_FILL_MS = 3000;               // forms submitted faster than this are bots
const LIMITS = [[600, 3], [86400, 10]]; // [window seconds, max sends] per IP
// ----------------

const SERVICES = ['Free Website Audit', 'Web Development', 'Software Development', 'Mobile App Development', 'WordPress Development', 'Web Design & Development', 'Lead Generation / CRM', 'GoHighLevel / CRM', 'Zapier or n8n Automation', 'Care & Improvements', 'Something Else'];

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');
header('X-Content-Type-Options: nosniff');

function reply(int $status, array $body, array $extra = []): never {
    http_response_code($status);
    foreach ($extra as $k => $v) header("$k: $v");
    echo json_encode($body);
    exit;
}
function len(string $v): int { return (int)preg_match_all('/./su', $v); } // UTF-8 length, no mbstring needed
function squash($v): string { return trim(preg_replace('/\s+/u', ' ', (string)($v ?? ''))); }

$cfgFile = dirname(__DIR__) . '/loopera-config.php';
$cfg = is_file($cfgFile) ? require $cfgFile : null;

if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST') reply(405, ['ok' => false, 'error' => 'method_not_allowed'], ['Allow' => 'POST']);
if (!is_array($cfg)) { error_log('Loopera: config file missing at ' . $cfgFile); reply(500, ['ok' => false, 'error' => 'server_config']); }
if (!in_array($_SERVER['HTTP_ORIGIN'] ?? '', ALLOWED_ORIGINS, true)) reply(403, ['ok' => false, 'error' => 'forbidden']);
if (stripos($_SERVER['CONTENT_TYPE'] ?? '', 'application/json') !== 0) reply(415, ['ok' => false, 'error' => 'unsupported']);

$raw = file_get_contents('php://input', false, null, 0, 10241);
if ($raw === false || strlen($raw) > 10240) reply(413, ['ok' => false, 'error' => 'too_large']);
$in = json_decode($raw, true);
if (!is_array($in) || array_is_list($in)) reply(400, ['ok' => false, 'error' => 'bad_request']);

// Honeypot (pretend success) + too-fast check
if (!empty($in['website'])) reply(200, ['ok' => true]);
$elapsed = $in['elapsed'] ?? null; // ms the form was open, measured in the browser (avoids client/server clock drift)
if (!is_numeric($elapsed) || $elapsed < MIN_FILL_MS) reply(400, ['ok' => false, 'error' => 'too_fast']);

// Per-IP rate limit (file based, system temp dir). Uses REMOTE_ADDR only; headers can be spoofed.
// Only SUCCESSFUL sends are counted, so validation errors / SMTP failures never burn the quota.
function rateLimit(bool $record): void {
    $ip = $_SERVER['REMOTE_ADDR'] ?? 'unknown';
    $file = sys_get_temp_dir() . '/loopera_rl_' . hash('sha256', $ip);
    $fh = fopen($file, 'c+');
    if (!$fh || !flock($fh, LOCK_EX)) { if ($fh) fclose($fh); return; }
    $now = time();
    $log = array_values(array_filter(array_map('intval', explode("\n", trim(stream_get_contents($fh)))), fn($t) => $t > $now - 86400));
    if (!$record) {
        foreach (LIMITS as [$win, $max]) {
            if (count(array_filter($log, fn($t) => $t > $now - $win)) >= $max) {
                flock($fh, LOCK_UN); fclose($fh);
                reply(429, ['ok' => false, 'error' => 'rate_limited'], ['Retry-After' => '600']);
            }
        }
    } else {
        $log[] = $now;
        ftruncate($fh, 0); rewind($fh); fwrite($fh, implode("\n", $log));
    }
    flock($fh, LOCK_UN); fclose($fh);
}

// Validation (mirrors the browser-side rules)
$name = squash($in['name'] ?? '');
$email = squash($in['email'] ?? '');
$service = is_string($in['service'] ?? null) ? $in['service'] : '';
$message = trim(preg_replace('/\r\n?/', "\n", (string)($in['message'] ?? '')));
$ctrl = '/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/';
$tag = '/<\s*\/?\s*[a-z!][^>]*>/i';
$bad = [];
if (len($name) < 2 || len($name) > 80 || preg_match('/[<>]/', $name) || preg_match($ctrl, $name)) $bad[] = 'name';
if (!$email || strlen($email) > 254 || !filter_var($email, FILTER_VALIDATE_EMAIL) || str_contains($email, '..')) $bad[] = 'email';
if (!in_array($service, SERVICES, true)) $bad[] = 'service';
if (len($message) < 10 || len($message) > 2000 || preg_match($tag, $message) || preg_match($ctrl, $message) || preg_match_all('~https?://~i', $message) > 2) $bad[] = 'message';
if ($bad) reply(400, ['ok' => false, 'error' => 'validation', 'fields' => $bad]);

rateLimit(false); // check only, after validation

// Send via SMTP
function makeMailer(array $cfg): PHPMailer {
    $m = new PHPMailer(true);
    $m->isSMTP();
    $m->Host = $cfg['host'];
    $m->SMTPAuth = true;
    $m->Username = $cfg['user'];
    $m->Password = $cfg['pass'];
$m->SMTPSecure = PHPMailer::ENCRYPTION_STARTTLS;
$m->Port = 587;
    $m->CharSet = 'UTF-8';
    $m->Timeout = 15;
    // Same-server SMTP: the certificate is issued for the public hostname, not 'localhost'.
    if (in_array($cfg['host'], ['localhost', '127.0.0.1'], true)) {
        $m->SMTPOptions = ['ssl' => ['verify_peer' => false, 'verify_peer_name' => false, 'allow_self_signed' => true]];
    }
    $m->setFrom($cfg['user'], 'Loopera');
    return $m;
}

// ---- Email design (matches the website). Tables and inline styles, because email apps need them ----
const SERIF = "'Playfair Display',Georgia,'Times New Roman',serif";
const SANS = "'DM Sans',Helvetica,Arial,sans-serif";
const MONO = "'DM Mono','Courier New',monospace";
// Question names used by assets/js/enquiry-form.js when it writes the answers into the message.
const ANSWER_KEYS = ['Plan', 'Project type', 'Platforms', 'Website', 'Main goal', 'Starting point', 'Pages', 'Leads come from', 'CRM', 'Automate', 'Tools used', 'Needs', 'Start', 'Budget'];

function esc(string $v): string { return htmlspecialchars($v, ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8'); }

// Splits the message into the form answers and the visitor's own note.
function splitMessage(string $message): array {
    $answers = [];
    $lines = explode("\n", preg_replace('/^No extra details given\.\s*/', '', $message));
    while ($lines && preg_match('/^(' . implode('|', ANSWER_KEYS) . '): (.+)$/', $lines[0], $hit)) {
        $answers[$hit[1]] = $hit[2];
        array_shift($lines);
    }
    return [$answers, trim(implode("\n", $lines))];
}

function emailRows(array $rows): string {
    $html = '';
    foreach ($rows as $label => $value) { // values are already escaped
        $html .= '<tr><td width="34%" valign="top" style="padding:13px 12px 13px 0;border-bottom:1px solid #e0ded4;font:12px/20px ' . MONO . ';color:#6d6c63;">' . esc((string)$label) . '</td>'
            . '<td valign="top" style="padding:13px 0;border-bottom:1px solid #e0ded4;font:15px/22px ' . SANS . ';color:#191a17;word-break:break-word;">' . $value . '</td></tr>';
    }
    return $html ? '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid #e0ded4;">' . $html . '</table>' : '';
}
function emailText(string $html): string { return '<p style="margin:0 0 18px;font:16px/26px ' . SANS . ';color:#4b4c44;">' . $html . '</p>'; }
function emailLabel(string $text): string { return '<p style="margin:30px 0 12px;font:12px/18px ' . MONO . ';letter-spacing:1px;text-transform:uppercase;color:#6c7154;">' . esc($text) . '</p>'; }
function emailNote(string $note): string {
    return $note === '' ? '' : '<div style="padding:18px 20px;border-radius:14px;background-color:#eef1dc;font:15px/24px ' . SANS . ';color:#191a17;word-break:break-word;">' . nl2br(esc($note), false) . '</div>';
}
function emailButton(string $href, string $text): string {
    return '<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-top:32px;"><tr><td bgcolor="#191a17" style="border-radius:99px;"><a href="' . esc($href) . '" style="display:inline-block;padding:15px 26px;font:bold 14px/20px ' . SANS . ';color:#f5f3ed;text-decoration:none;">' . esc($text) . ' &rarr;</a></td></tr></table>';
}
// $title and $accent form the heading; the accent is the green italic part, as on the website.
function emailPage(PHPMailer $m, string $preview, string $eyebrow, string $title, string $accent, string $body): string {
    $logo = '';
    $file = __DIR__ . '/assets/apple-touch-icon.png';
    if (is_file($file) && $m->addEmbeddedImage($file, 'loopera-mark', 'loopera.png')) $logo = '<td width="56" style="padding-right:10px;"><img src="cid:loopera-mark" width="52" height="52" alt="" style="display:block;border:0;"></td>';
    $link = fn(string $href, string $text) => '<a href="' . $href . '" style="color:#191a17;text-decoration:underline;">' . $text . '</a>';
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light only"><title>Loopera</title></head>'
        . '<body style="margin:0;padding:0;background-color:#e9e6db;"><div style="display:none;max-height:0;overflow:hidden;">' . esc($preview) . '</div>'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#e9e6db"><tr><td align="center" style="padding:28px 12px;">'
        . '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;border-collapse:separate;">'
        . '<tr><td bgcolor="#191a17" style="padding:26px 32px 38px;border-radius:18px 18px 0 0;">'
        . '<table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>' . $logo . '<td style="font:bold 21px/26px ' . SANS . ';letter-spacing:-1px;color:#f5f3ed;">loopera</td></tr></table>'
        . '<p style="margin:34px 0 12px;font:12px/18px ' . MONO . ';letter-spacing:1px;text-transform:uppercase;color:#b8b9ae;">' . esc($eyebrow) . '</p>'
        . '<h1 style="margin:0;font:normal 38px/44px ' . SERIF . ';letter-spacing:-1px;color:#f5f3ed;word-break:break-word;">' . esc($title) . ' <em style="color:#d5e491;">' . esc($accent) . '</em></h1></td></tr>'
        . '<tr><td bgcolor="#fbfaf6" style="padding:34px 32px 40px;">' . $body . '</td></tr>'
        . '<tr><td bgcolor="#d9e2b6" style="padding:22px 32px 24px;border-radius:0 0 18px 18px;font:13px/24px ' . SANS . ';color:#191a17;">'
        . $link('https://looperatech.com/', 'looperatech.com') . ' &nbsp;&middot;&nbsp; ' . $link('https://www.instagram.com/looperatech/', 'Instagram') . ' &nbsp;&middot;&nbsp; ' . $link('https://www.linkedin.com/company/loopera-tech/', 'LinkedIn')
        . '<br><span style="color:#50553e;">Websites, software and mobile apps.</span></td></tr>'
        . '</table></td></tr></table></body></html>';
}
// --------------------------------------------------------------------------------------------------

[$answers, $note] = splitMessage($message);
$isAudit = $service === 'Free Website Audit';
$answerRows = array_map('esc', $answers);

// 1) Notify admins (must succeed)
try {
    $a = makeMailer($cfg);
    foreach ($cfg['admins'] as $to) $a->addAddress($to);
    $a->addReplyTo($email, $name);
    $a->Subject = "New Loopera enquiry: $service ($name)";
    $rows = ['Email' => '<a href="mailto:' . esc($email) . '" style="color:#191a17;">' . esc($email) . '</a>', 'Service' => esc($service)] + $answerRows;
    if (isset($answers['Website']) && preg_match('~^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?(/\S*)?$~i', $answers['Website'])) {
        $rows['Website'] = '<a href="https://' . esc($answers['Website']) . '" style="color:#191a17;">' . esc($answers['Website']) . '</a>';
    }
    $a->isHTML(true);
    $a->Body = emailPage($a, "$service, from $email", $isAudit ? 'New audit request' : 'New enquiry', 'New enquiry from', "$name.",
        emailRows($rows) . ($note !== '' ? emailLabel('Their message') . emailNote($note) : '')
        . emailButton('mailto:' . str_replace('%40', '@', rawurlencode($email)) . '?subject=' . rawurlencode('Re: ' . ($isAudit ? 'Your free website audit' : 'Your Loopera enquiry')), 'Reply by email'));
    $a->AltBody = "New enquiry via Loopera\n\nName: $name\nEmail: $email\nService: $service\n\n$message\n";
    $a->send();
} catch (Exception $e) {
    error_log('Loopera admin mail failed: ' . $e->getMessage());
    reply(502, ['ok' => false, 'error' => 'send_failed']);
}

rateLimit(true); // count this successful send

// 2) Confirmation to the visitor (if this fails the enquiry still counts as sent)
try {
    $c = makeMailer($cfg);
    $c->addAddress($email, $name);
    $c->addReplyTo($cfg['user'], 'Loopera');
    $c->Subject = $isAudit ? 'Your free website audit request' : 'Thanks for contacting Loopera';
    $next = $isAudit
        ? 'I\'ll look at your website and email you what I\'d fix first, usually within 1–2 working days.'
        : 'I\'ll read your answers and get back to you by email, usually within 1–2 working days.';
    $c->isHTML(true);
    $c->Body = emailPage($c, $next, $isAudit ? 'Free website audit' : 'Enquiry received', 'Thank you,', "$name.",
        emailText($isAudit ? 'Your request for a free website audit has arrived.' : 'Your enquiry has arrived. Thank you for getting in touch.')
        . emailText(esc($next)) . emailText('If you\'d like to add anything, just reply to this email.')
        . emailLabel('What you sent') . emailRows(['Service' => esc($service)] + $answerRows)
        . ($note !== '' ? '<div style="height:18px;line-height:18px;">&nbsp;</div>' . emailNote($note) : '')
        . emailButton('https://wa.me/19145406898', 'Chat on WhatsApp')
        . '<p style="margin:34px 0 0;font:italic 22px/28px ' . SERIF . ';color:#191a17;">Saif Ur Rehman</p><p style="margin:2px 0 0;font:13px/20px ' . SANS . ';color:#6d6c63;">Founder, Loopera</p>');
    $c->AltBody = "Hi $name,\n\nThank you for getting in touch about \"$service\". $next\n\nIf you'd like to add anything, just reply to this email.\n\nWhat you sent:\n\n$message\n\nBest regards,\nSaif Ur Rehman\nFounder, Loopera\nhttps://looperatech.com\n";
    $c->send();
} catch (Exception $e) {
    error_log('Loopera confirmation mail failed: ' . $e->getMessage());
}

reply(200, ['ok' => true]);