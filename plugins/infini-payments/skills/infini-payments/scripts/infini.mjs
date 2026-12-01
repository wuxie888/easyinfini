#!/usr/bin/env node
// Infini command line tool. Node.js 18+, no dependencies.
//
// Environment:
//   INFINI_ENV               sandbox (default) | production
//   INFINI_KEY_ID            32-char Key ID from the merchant dashboard
//   INFINI_PRIVATE_KEY_FILE  path to the PKCS#8 PEM private key
//   INFINI_PRIVATE_KEY       or the PEM text itself
//   INFINI_WEBHOOK_SECRET    only for webhook:verify
//
// Run `node scripts/infini.mjs help` for commands.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { InfiniClient, InfiniError, verifyWebhook } from "../clients/node/infini.mjs";

const ORIGINS = {
  sandbox: "https://openapi-sandbox.infini.money",
  production: "https://openapi.infini.money",
};

const HELP = `用法 node scripts/infini.mjs <命令> [参数]

准备
  keygen <目录>                         生成 Ed25519 密钥对 公钥上传到后台 私钥自己留着
  whoami                                显示当前环境和 Key ID 不发请求

按单收款
  currencies                            支持的链和币
  order:create --amount 100 [--ref 你的订单号] [--desc 描述] [--currency USD]
               [--expires-in 秒] [--pay-methods 1,2,3] [--email x@y.com]
               [--success-url URL] [--failure-url URL] [--alias 收银台名称] [--request-id UUID]
  order:get <order_id>
  order:list [--page 1] [--page-size 10] [--status paid] [--currency USD]
  order:reissue <order_id>              重新生成付款页链接
  payment:list <order_id>               这笔订单的链上付款记录

订阅
  sub:get <merchant_sub_id>
  sub:cancel <merchant_sub_id> [--reason by_merchant_api] [--note 备注]

充值到余额
  deposit:currencies [--asset USDT] [--network TRON]
  customer:upsert --user <你的用户ID> [--name 名字] [--email 邮箱] [--remark 备注]
  customer:get --user <你的用户ID> | --customer-id <id>
  customer:quota
  address:create --customer-id <id> --asset USDT --network TRON
  address:get --customer-id <id> --asset USDT --network TRON

资金 查询类
  balances
  withdraw:fees
  withdraw:status <request_id>
  withdraw:list --from <unix秒> --to <unix秒> [--page 1] [--page-size 20]
  payout:get <payout_id>
  payout:list --from <unix秒> --to <unix秒>

资金 动钱类 不加 --yes 只预览不发送
  withdraw --chain TRON --token USDT --amount 10 --address <地址> [--source USD] [--note 备注] [--request-id UUID]
  transfer --uid <Infini UID> --token USDT --amount 10 [--note 备注] [--request-id UUID]
  swap --from USDT --to USD --amount 100 [--min-output 99] [--request-id UUID]

其他
  webhook:verify --timestamp T --event-id E --signature S --body-file 文件
  raw <METHOD> <path> [JSON]            调任意 /v2 接口

默认连测试环境 生产环境要显式设置 INFINI_ENV=production`;

function parseArgs(argv) {
  const pos = [], opt = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const k = a.slice(2);
      const next = argv[i + 1];
      if (next === undefined || next.startsWith("--")) opt[k] = true;
      else { opt[k] = next; i++; }
    } else pos.push(a);
  }
  return { pos, opt };
}

function die(msg) { console.error(msg); process.exit(2); }
function need(opt, k) { if (opt[k] === undefined || opt[k] === true) die(`缺少参数 --${k}`); return String(opt[k]); }
function int(v, name) { const n = Number(v); if (!Number.isInteger(n)) die(`--${name} 要是整数`); return n; }
function amount(v) { if (!/^\d+(\.\d{1,6})?$/.test(v)) die(`金额格式不对 ${v}`); return v; }
function uuid(opt) { return opt["request-id"] ? String(opt["request-id"]) : crypto.randomUUID(); }

function env() {
  const name = process.env.INFINI_ENV || "sandbox";
  if (!ORIGINS[name]) die(`INFINI_ENV 只能是 sandbox 或 production`);
  return { name, origin: ORIGINS[name] };
}

function client() {
  const { origin } = env();
  const keyId = process.env.INFINI_KEY_ID;
  if (!keyId) die("没有设置 INFINI_KEY_ID");
  let pem = process.env.INFINI_PRIVATE_KEY;
  if (!pem && process.env.INFINI_PRIVATE_KEY_FILE) pem = fs.readFileSync(process.env.INFINI_PRIVATE_KEY_FILE, "utf8");
  if (!pem) die("没有设置 INFINI_PRIVATE_KEY_FILE 或 INFINI_PRIVATE_KEY");
  return new InfiniClient({ origin, keyId, privateKeyPem: pem });
}

function out(x) { console.log(JSON.stringify(x, null, 2)); }

async function moneyMove(label, target, body, yes) {
  const { name } = env();
  console.error(`[${name}] ${label}`);
  console.error(JSON.stringify(body, null, 2));
  if (!yes) {
    console.error("预览 没有发送 确认无误后加 --yes 再执行一次 并保留同一个 --request-id " + body.request_id);
    return;
  }
  out(await client().call("POST", target, body));
}

const P = InfiniClient.path;

async function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const { pos, opt } = parseArgs(rest);
  switch (cmd) {
    case undefined: case "help": case "-h": case "--help": console.log(HELP); return;

    case "keygen": {
      const dir = pos[0] || die("要给一个输出目录");
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const priv = path.join(dir, "infini-private.pem"), pub = path.join(dir, "infini-public.pem");
      if (fs.existsSync(priv)) die(`${priv} 已存在 不覆盖`);
      const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
      fs.writeFileSync(priv, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
      fs.writeFileSync(pub, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
      console.log(`私钥 ${priv}\n公钥 ${pub}\n\n把公钥内容粘贴到 Infini 后台 开发者 页面 拿到 Key ID\n私钥不要上传 不要提交到代码仓库\n\n${fs.readFileSync(pub, "utf8")}`);
      return;
    }
    case "whoami": {
      const e = env();
      out({ env: e.name, origin: e.origin, key_id: process.env.INFINI_KEY_ID || null,
        private_key: process.env.INFINI_PRIVATE_KEY ? "env" : process.env.INFINI_PRIVATE_KEY_FILE || null });
      return;
    }

    case "currencies": out(await client().call("GET", "/v2/acquiring/currency")); return;
    case "order:create": {
      const body = { request_id: uuid(opt), amount: amount(need(opt, "amount")) };
      if (opt.ref) body.client_reference = String(opt.ref);
      if (opt.desc) body.order_desc = String(opt.desc);
      if (opt.currency) body.currency = String(opt.currency).toUpperCase();
      if (opt["expires-in"]) body.expires_in = int(opt["expires-in"], "expires-in");
      if (opt["pay-methods"]) body.pay_methods = String(opt["pay-methods"]).split(",").map((x) => int(x, "pay-methods"));
      if (opt.email) body.email = String(opt.email);
      if (opt["success-url"]) body.success_url = String(opt["success-url"]);
      if (opt["failure-url"]) body.failure_url = String(opt["failure-url"]);
      if (opt.alias) body.merchant_alias = String(opt.alias);
      console.error(`request_id ${body.request_id} 超时重试时用 --request-id 带上它`);
      out(await client().call("POST", "/v2/acquiring/order", body));
      return;
    }
    case "order:get": out(await client().call("GET", P("/v2/acquiring/order", { order_id: pos[0] || die("要给 order_id") }))); return;
    case "order:list": out(await client().call("GET", P("/v2/acquiring/order/list", {
      page: opt.page, page_size: opt["page-size"], currency: opt.currency, status: opt.status }))); return;
    case "order:reissue": out(await client().call("POST", "/v2/acquiring/order/token/reissue", { order_id: pos[0] || die("要给 order_id") })); return;
    case "payment:list": out(await client().call("GET", P("/v2/acquiring/payment/list", { order_id: pos[0] || die("要给 order_id") }))); return;

    case "sub:get": out(await client().call("GET", P("/v2/acquiring/subscription", { merchant_sub_id: pos[0] || die("要给 merchant_sub_id") }))); return;
    case "sub:cancel": {
      const body = { merchant_sub_id: pos[0] || die("要给 merchant_sub_id"), cancel_reason: String(opt.reason || "by_merchant_api") };
      if (opt.note) body.note = String(opt.note);
      out(await client().call("POST", "/v2/acquiring/subscription/cancel", body));
      return;
    }

    case "deposit:currencies": out(await client().call("GET", P("/v2/merchant-customer/currencies", { asset: opt.asset, network: opt.network }))); return;
    case "customer:upsert": {
      const body = { external_user_id: need(opt, "user") };
      for (const k of ["name", "email", "remark"]) if (opt[k] !== undefined) body[k] = String(opt[k]);
      out(await client().call("POST", "/v2/merchant-customer/customers", body));
      return;
    }
    case "customer:get": {
      if (!opt.user === !opt["customer-id"]) die("--user 和 --customer-id 二选一");
      out(await client().call("GET", P("/v2/merchant-customer/customers", { external_user_id: opt.user, customer_id: opt["customer-id"] })));
      return;
    }
    case "customer:quota": out(await client().call("GET", "/v2/merchant-customer/customers/quota")); return;
    case "address:create": out(await client().call("POST", "/v2/merchant-customer/addresses", {
      customer_id: int(need(opt, "customer-id"), "customer-id"), asset: need(opt, "asset"), network: need(opt, "network") })); return;
    case "address:get": out(await client().call("GET", P("/v2/merchant-customer/addresses", {
      customer_id: need(opt, "customer-id"), asset: need(opt, "asset"), network: need(opt, "network") }))); return;

    case "balances": out(await client().call("GET", "/v2/funds/balances")); return;
    case "withdraw:fees": out(await client().call("GET", "/v2/funds/withdraw/fees")); return;
    case "withdraw:status": out(await client().call("GET", P("/v2/funds/withdraw/status", { request_id: pos[0] || die("要给 request_id") }))); return;
    case "withdraw:list": out(await client().call("POST", "/v2/funds/withdraw/status/batch", {
      start_time: int(need(opt, "from"), "from"), end_time: int(need(opt, "to"), "to"),
      page: opt.page ? int(opt.page, "page") : 1, page_size: opt["page-size"] ? int(opt["page-size"], "page-size") : 20 })); return;
    case "payout:get": out(await client().call("GET", `/v2/payouts/${encodeURIComponent(pos[0] || die("要给 payout_id"))}`)); return;
    case "payout:list": out(await client().call("POST", "/v2/payouts/status/batch", {
      start_time: int(need(opt, "from"), "from"), end_time: int(need(opt, "to"), "to"),
      page: opt.page ? int(opt.page, "page") : 1, page_size: opt["page-size"] ? int(opt["page-size"], "page-size") : 20 })); return;

    case "withdraw": {
      const body = { request_id: uuid(opt), chain: need(opt, "chain").toUpperCase(), token_type: need(opt, "token").toUpperCase(),
        amount: amount(need(opt, "amount")), wallet_address: need(opt, "address") };
      if (opt.source) body.source_currency = String(opt.source).toUpperCase();
      if (opt.note) body.note = String(opt.note);
      await moneyMove("链上提现 钱会离开 Infini 账户 链上转账无法撤回", "/v2/funds/withdraw", body, opt.yes === true);
      return;
    }
    case "transfer": {
      const body = { request_id: uuid(opt), recipient_uid: need(opt, "uid"), token_type: need(opt, "token").toUpperCase(),
        amount: amount(need(opt, "amount")) };
      if (opt.note) body.note = String(opt.note);
      await moneyMove("转给另一个 Infini 账户 立即到账", "/v2/funds/internal-transfer", body, opt.yes === true);
      return;
    }
    case "swap": {
      const body = { request_id: uuid(opt), source_currency: need(opt, "from").toUpperCase(),
        target_currency: need(opt, "to").toUpperCase(), amount: amount(need(opt, "amount")) };
      if (opt["min-output"]) body.min_output_amount = amount(String(opt["min-output"]));
      await moneyMove("账户内换币 按执行时汇率成交", "/v2/funds/swap", body, opt.yes === true);
      return;
    }

    case "webhook:verify": {
      const secret = process.env.INFINI_WEBHOOK_SECRET || die("没有设置 INFINI_WEBHOOK_SECRET");
      const raw = fs.readFileSync(need(opt, "body-file"));
      const ok = verifyWebhook(secret, need(opt, "timestamp"), need(opt, "event-id"), need(opt, "signature"), raw);
      console.log(ok ? "签名正确" : "签名不对");
      process.exit(ok ? 0 : 1);
    }
    case "raw": {
      const [method, target, json] = pos;
      if (!method || !target) die("用法 raw <METHOD> <path> [JSON]");
      out(await client().call(method, target, json ? JSON.parse(json) : undefined));
      return;
    }
    default: die(`不认识的命令 ${cmd}\n\n${HELP}`);
  }
}

main().catch((e) => {
  if (e instanceof InfiniError) {
    console.error(`Infini 返回错误 HTTP ${e.httpStatus} code ${e.code}${e.error ? " " + e.error : ""}`);
    console.error(e.body ? JSON.stringify(e.body, null, 2) : e.message);
    if (e.retryable) console.error("可以稍后重试 动钱类操作重试时要带同一个 --request-id");
  } else console.error(e.message || e);
  process.exit(1);
});
