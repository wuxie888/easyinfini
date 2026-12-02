#!/usr/bin/env node
// Infini command line tool. Node.js 18+, no dependencies.
//
// Configuration: run `setup` once. It stores the environment, Key ID and the
// private key's file path (never the key itself) in ~/.config/easyinfini.
// Environment variables override the saved config:
//   INFINI_ENV               sandbox (default) | production
//   INFINI_KEY_ID            32-char Key ID from the merchant dashboard
//   INFINI_PRIVATE_KEY_FILE  path to the PKCS#8 PEM private key
//   INFINI_PRIVATE_KEY       or the PEM text itself
//   INFINI_CONFIG_DIR        config folder (default ~/.config/easyinfini)
//   INFINI_WEBHOOK_SECRET    only for webhook:verify
//
// Run `node scripts/infini.mjs help` for commands.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import os from "node:os";
import { InfiniClient, InfiniError, verifyWebhook } from "../clients/node/infini.mjs";

const ORIGINS = {
  sandbox: "https://openapi-sandbox.infini.money",
  production: "https://openapi.infini.money",
};

const HELP = `用法 node scripts/infini.mjs <命令> [参数]

快速收款
  setup                                 第一次用 生成密钥并告诉你去后台怎么贴
  setup --key-id <Key ID> [--env sandbox|production] [--private-key 路径]
                                        保存 Key ID 并测试能不能连上
  collect <金额> [--currency USD] [--desc 说明] [--email 付款人邮箱] [--expires-in 秒]
                                        建一笔收款 返回付款链接
  check <order_id>                      这笔钱付了没有
  wait <order_id> [--timeout 秒]        一直等到付清或过期
  recent [--limit 10]                   最近建过的收款和状态

准备
  keygen <目录>                         只生成密钥对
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

默认连测试环境 生产环境要在 setup 时加 --env production 或设置 INFINI_ENV=production`;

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

// Older versions used ~/.config/infini-payments; keep reading it until a new config exists.
const NEW_DIR = path.join(os.homedir(), ".config", "easyinfini");
const OLD_DIR = path.join(os.homedir(), ".config", "infini-payments");
const CONFIG_DIR = process.env.INFINI_CONFIG_DIR || (!fs.existsSync(NEW_DIR) && fs.existsSync(OLD_DIR) ? OLD_DIR : NEW_DIR);
const CONFIG_FILE = path.join(CONFIG_DIR, "config.json");
const HISTORY_FILE = path.join(CONFIG_DIR, "orders.jsonl");

function loadConfig() {
  try { return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")); } catch { return {}; }
}
function saveConfig(cfg) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(cfg, null, 2) + "\n", { mode: 0o600 });
}

function env() {
  const name = process.env.INFINI_ENV || loadConfig().env || "sandbox";
  if (!ORIGINS[name]) die(`环境只能是 sandbox 或 production`);
  // INFINI_API_ORIGIN is for tests against a local mock server only.
  return { name, origin: process.env.INFINI_API_ORIGIN || ORIGINS[name] };
}

function client() {
  const { origin } = env();
  const cfg = loadConfig();
  const keyId = process.env.INFINI_KEY_ID || cfg.key_id;
  if (!keyId) die("还没配置 先运行 setup");
  let pem = process.env.INFINI_PRIVATE_KEY;
  const keyFile = process.env.INFINI_PRIVATE_KEY_FILE || cfg.private_key_file;
  if (!pem && keyFile) {
    try { pem = fs.readFileSync(keyFile, "utf8"); } catch { die(`读不到私钥文件 ${keyFile}`); }
  }
  if (!pem) die("找不到私钥 先运行 setup");
  return new InfiniClient({ origin, keyId, privateKeyPem: pem });
}

// Idempotent create calls retry with the same request_id on network errors and 5xx.
async function callWithRetry(method, target, body, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await client().call(method, target, body); }
    catch (e) {
      last = e;
      const transient = !(e instanceof InfiniError) || e.retryable;
      if (!transient || i === tries - 1) throw e;
      await new Promise((r) => setTimeout(r, 1500 * (i + 1)));
    }
  }
  throw last;
}

// Exact decimal comparison for amount strings.
function dec(v) {
  const [i, f = ""] = String(v ?? "0").split(".");
  return BigInt(i || "0") * 10n ** 18n + BigInt((f + "0".repeat(18)).slice(0, 18) || "0");
}
function fmt(v) { return String(v ?? "0"); }

// The docs name the same fields two ways; read both.
function summarize(o) {
  const amount = o.order_amount ?? o.amount;
  const currency = o.order_currency ?? o.currency ?? "USD";
  const confirmed = o.amount_confirmed ?? "0";
  const confirming = o.amount_confirming ?? "0";
  const tags = o.exception_tag ?? o.exception_tags ?? [];
  const st = o.status;
  let text;
  if (st === "paid") {
    text = dec(confirmed) > dec(amount) ? `已付清 多付了 ${confirmed} ${currency}` : "已付清";
  } else if (st === "processing") {
    text = dec(confirming) > 0n ? `付款确认中 确认中 ${confirming} 已确认 ${confirmed} ${currency}` : `收到一部分 已确认 ${confirmed} / ${amount} ${currency}`;
  } else if (st === "pending") {
    const left = o.expires_at ? Math.max(0, Math.round((o.expires_at * 1000 - Date.now()) / 60000)) : null;
    text = left === null ? "等待付款" : `等待付款 还有 ${left} 分钟过期`;
  } else if (st === "partial_paid") {
    text = `已过期 只付了 ${confirmed} / ${amount} ${currency}`;
  } else if (st === "expired") {
    text = dec(confirmed) > 0n ? `过期后才到账 已确认 ${confirmed} / ${amount} ${currency} 要不要发货你来定` : "已过期 没有付款";
  } else text = `状态 ${st}`;
  const done = ["paid", "partial_paid", "expired"].includes(st);
  return { order_id: o.order_id, status: st, text, amount: fmt(amount), currency, amount_confirmed: fmt(confirmed),
    amount_confirming: fmt(confirming), exception_tags: tags, expires_at: o.expires_at ?? null, done, paid: st === "paid" };
}

function remember(rec) {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.appendFileSync(HISTORY_FILE, JSON.stringify(rec) + "\n", { mode: 0o600 });
}
function history() {
  try { return fs.readFileSync(HISTORY_FILE, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l)); }
  catch { return []; }
}

function stamp() {
  const d = new Date(), z = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${z(d.getMonth() + 1)}${z(d.getDate())}-${z(d.getHours())}${z(d.getMinutes())}${z(d.getSeconds())}`;
}

const SELF = `node ${path.resolve(process.argv[1])}`;
const hhmm = (d) => d.toLocaleString("zh-CN", { hour12: false, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" });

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

    case "setup": {
      const cfg = loadConfig();
      const envName = opt.env ? String(opt.env) : (process.env.INFINI_ENV || cfg.env || "sandbox");
      if (!ORIGINS[envName]) die("--env 只能是 sandbox 或 production");
      if (!opt["key-id"]) {
        const keyFile = opt["private-key"] ? path.resolve(String(opt["private-key"])) : (cfg.private_key_file || path.join(CONFIG_DIR, "keys", envName, "infini-private.pem"));
        const pubFile = keyFile.replace(/private\.pem$/, "public.pem");
        if (!fs.existsSync(keyFile)) {
          fs.mkdirSync(path.dirname(keyFile), { recursive: true, mode: 0o700 });
          const { privateKey, publicKey } = crypto.generateKeyPairSync("ed25519");
          fs.writeFileSync(keyFile, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
          fs.writeFileSync(pubFile, publicKey.export({ type: "spki", format: "pem" }), { mode: 0o644 });
        }
        saveConfig({ ...cfg, env: envName, private_key_file: keyFile });
        let pub = "";
        try { pub = fs.readFileSync(pubFile, "utf8"); }
        catch { pub = crypto.createPublicKey(fs.readFileSync(keyFile, "utf8")).export({ type: "spki", format: "pem" }); }
        const site = envName === "production" ? "https://www.infini.money" : "https://home-sandbox.infini.money";
        console.log(`环境 ${envName}
私钥已保存在 ${keyFile} 只在这台电脑上 不要发给任何人

下一步
1 登录 ${site} 进入 开发者 页面 新建 API 凭据
2 把下面这段公钥整段贴进去
3 权限至少勾 order.create 和 order.query
4 保存后复制 Key ID 运行 ${SELF} setup --key-id <Key ID>${envName === "production" ? " --env production" : ""}

${pub}`);
        return;
      }
      const keyId = String(opt["key-id"]).trim();
      if (!/^[1-9A-HJ-NP-Za-km-z]{32}$/.test(keyId)) die("Key ID 应该是 32 位的字母数字");
      const keyFile = opt["private-key"] ? path.resolve(String(opt["private-key"])) : cfg.private_key_file;
      if (!keyFile || !fs.existsSync(keyFile)) die("找不到私钥 先不带参数运行一次 setup 生成密钥");
      saveConfig({ ...cfg, env: envName, key_id: keyId, private_key_file: keyFile });
      process.env.INFINI_ENV = envName;
      try {
        const data = await client().call("GET", "/v2/acquiring/currency");
        const list = (data && data.list) || [];
        console.log(`连上了 ${envName}
可以收 ${[...new Set(list.map((x) => x.token_id))].join(" ")}
网络 ${[...new Set(list.map((x) => x.chain))].join(" ")}

收款试试 ${SELF} collect 10 --desc 测试`);
      } catch (e) {
        if (e instanceof InfiniError && e.httpStatus === 401) die("Key ID 已保存 但连接被拒绝 检查这三点\n1 公钥是不是贴在了同一个环境的后台\n2 Key ID 有没有复制完整\n3 电脑时间是否准确");
        if (e instanceof InfiniError && e.httpStatus === 403) die("Key ID 已保存 但权限不够 到后台给这个凭据勾上 order.create 和 order.query");
        throw e;
      }
      return;
    }

    case "collect": {
      const amt = amount(String(pos[0] ?? opt.amount ?? die("要给金额 比如 collect 100")));
      const body = { request_id: uuid(opt), amount: amt, client_reference: String(opt.ref || `cli-${stamp()}-${crypto.randomBytes(2).toString("hex")}`) };
      if (opt.currency) body.currency = String(opt.currency).toUpperCase();
      if (opt.desc) body.order_desc = String(opt.desc);
      if (opt.email) body.email = String(opt.email);
      if (opt["expires-in"]) body.expires_in = int(opt["expires-in"], "expires-in");
      if (opt["pay-methods"]) body.pay_methods = String(opt["pay-methods"]).split(",").map((x) => int(x, "pay-methods"));
      if (opt["success-url"]) body.success_url = String(opt["success-url"]);
      let data;
      try { data = await callWithRetry("POST", "/v2/acquiring/order", body); }
      catch (e) { console.error(`没建成 想重试请带上 --request-id ${body.request_id} 不会重复建单`); throw e; }
      const rec = { at: new Date().toISOString(), env: env().name, order_id: data.order_id, request_id: body.request_id,
        client_reference: body.client_reference, amount: amt, currency: body.currency || "USD", desc: body.order_desc || "", checkout_url: data.checkout_url };
      remember(rec);
      if (opt.json) { out(rec); return; }
      console.log(`付款链接 ${data.checkout_url}
金额 ${amt} ${rec.currency}${rec.desc ? "\n说明 " + rec.desc : ""}
订单 ${data.order_id}

把链接发给付款人
查有没有付 ${SELF} check ${data.order_id}
等到付清 ${SELF} wait ${data.order_id}`);
      return;
    }

    case "check": {
      const id = pos[0] || die("要给 order_id");
      const s = summarize(await client().call("GET", P("/v2/acquiring/order", { order_id: id })));
      if (opt.json) out(s); else console.log(`${s.text}\n订单 ${s.order_id} 金额 ${s.amount} ${s.currency}`);
      return;
    }

    case "wait": {
      const id = pos[0] || die("要给 order_id");
      const timeout = opt.timeout ? int(opt.timeout, "timeout") : 1800;
      const every = Math.max(5, opt.every ? int(opt.every, "every") : 15);
      const end = Date.now() + timeout * 1000;
      let lastText = "";
      for (;;) {
        let s;
        try { s = summarize(await client().call("GET", P("/v2/acquiring/order", { order_id: id }))); }
        catch (e) { if (e instanceof InfiniError && !e.retryable) throw e; s = null; }
        if (s && s.text !== lastText) { console.log(`${hhmm(new Date()).slice(-8)} ${s.text}`); lastText = s.text; }
        if (s && s.done) process.exit(s.paid ? 0 : 1);
        if (Date.now() + every * 1000 > end) { console.log(`等了 ${timeout} 秒还没结果 稍后用 check 再看`); process.exit(3); }
        await new Promise((r) => setTimeout(r, every * 1000));
      }
    }

    case "recent": {
      const limit = opt.limit ? int(opt.limit, "limit") : 10;
      const e = env().name;
      const recs = history().filter((r) => r.env === e).slice(-limit).reverse();
      if (!recs.length) { console.log("这台电脑上还没建过收款"); return; }
      const c = client();
      for (const r of recs) {
        let t;
        try { t = summarize(await c.call("GET", P("/v2/acquiring/order", { order_id: r.order_id }))).text; }
        catch { t = "查询失败"; }
        console.log(`${hhmm(new Date(r.at)).slice(0, -3)}  ${r.amount} ${r.currency}  ${t}${r.desc ? "  " + r.desc : ""}\n  ${r.order_id}`);
      }
      return;
    }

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
      const cfg = loadConfig();
      out({ env: e.name, origin: e.origin, key_id: process.env.INFINI_KEY_ID || cfg.key_id || null,
        private_key: process.env.INFINI_PRIVATE_KEY ? "env" : process.env.INFINI_PRIVATE_KEY_FILE || cfg.private_key_file || null,
        config: CONFIG_FILE });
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
