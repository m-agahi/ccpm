<?php
// argv[1]: a JSON list of file paths; prints JSON {path: [per-line net bracket count] or null on lint error}
$out = [];
foreach (json_decode(file_get_contents($argv[1]), true) as $f) {
    $src = file_get_contents($f);
    try { $toks = token_get_all($src, TOKEN_PARSE); } catch (Throwable $e) { $out[$f] = null; continue; }
    $n = substr_count($src, "\n") + 1;
    $c = array_fill(0, $n, 0);
    $line = 1;
    foreach ($toks as $t) {
        if (is_array($t)) {
            $line = $t[2];
            if ($t[0] === T_CURLY_OPEN || $t[0] === T_DOLLAR_OPEN_CURLY_BRACES) $c[$line - 1] += 1;
            $line += substr_count($t[1], "\n");
            continue;
        }
        if (strpos('([{', $t) !== false) $c[$line - 1] += 1;
        if (strpos(')]}', $t) !== false) $c[$line - 1] -= 1;
    }
    $out[$f] = $c;
}
echo json_encode($out);
