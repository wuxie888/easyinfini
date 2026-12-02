<?php
require __DIR__ . '/../clients/php/InfiniClient.php';
$v = json_decode(file_get_contents(__DIR__ . '/vectors.json'), true);
$sk = InfiniClient::loadPrivateKey(file_get_contents(__DIR__ . '/test-private.pem'));
$fails = 0;
function check($ok, $label) { global $fails; if (!$ok) $fails++; echo ($ok ? 'PASS' : 'FAIL') . " php $label\n"; }
foreach ($v['cases'] as $c) {
    list($h, $s) = InfiniClient::signHeaders($sk, $v['key_id'], $c['method'], $c['target'], $c['body'], $v['timestamp'], $v['nonce']);
    check($s === $c['signing_string'] && $h['Authorization'] === $c['authorization'] && $h['Digest'] === $c['digest'], 'sign ' . $c['name']);
}
$order = json_decode($v['cases'][0]['body'], true);
check(json_encode($order, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) === $v['cases'][0]['body'], 'json_encode matches vector body');
check(InfiniClient::path('/v2/acquiring/order/list', ['page' => 1, 'page_size' => 10, 'status' => 'paid']) === $v['cases'][2]['target'], 'path builder');
$w = $v['webhook'];
check(InfiniClient::verifyWebhook($w['secret'], $w['timestamp'], $w['event_id'], $w['signature'], $w['body']) === true, 'webhook valid');
check(InfiniClient::verifyWebhook($w['secret'], $w['timestamp'], $w['event_id'], $w['signature'], $w['body'] . ' ') === false, 'webhook tampered');
check(InfiniClient::unwrap(200, '{"code":0,"message":"","data":{"order_id":"o1"}}') === ['order_id' => 'o1'], 'unwrap envelope');
check(InfiniClient::unwrap(200, '{"order_id":"o1"}') === ['order_id' => 'o1'], 'unwrap bare');
try { InfiniClient::unwrap(200, '{"code":30003,"message":"x","data":null}'); check(false, 'biz'); } catch (InfiniError $e) { check(!$e->retryable, 'biz error on 200'); }
try { InfiniClient::unwrap(409, '{"code":108015,"message":"x","data":{"retryable":true}}'); check(false, 'retry'); } catch (InfiniError $e) { check($e->retryable === true, 'retryable hint'); }
exit($fails ? 1 : 0);
