<p align="center"><img src="assets/banner.png" alt="EasyInfini 让 AI 把 Infini 收款接进你的网站" width="100%"></p>

<p align="center">Claude Code 和 Codex 插件 社区项目 和 Infini 官方无关 · <a href="#english">English</a></p>

装上之后跟 AI 说「给我的网站接上 Infini 收款」 它就知道该怎么做 签名怎么算 接口怎么调 回调怎么验 钱怎么入账 不用你先去读文档

## 安装

Claude Code

```
/plugin marketplace add wuxie888/easyinfini
/plugin install easyinfini@easyinfini
```

Codex

```bash
codex plugin marketplace add wuxie888/easyinfini
```

然后在 Codex 的插件目录里找到 EasyInfini 安装

其他支持 Agent Skills 的工具 把 `plugins/easyinfini/skills/easyinfini` 整个目录复制到它的 skills 目录

## 接进你的网站

<img src="assets/steps-zh.png" alt="装上插件 跟 AI 说接上 Infini 网站开始收款" width="100%">

在网站项目里打开 Claude Code 或 Codex 说要接哪种收款

- 「给我的网站接上 Infini 收款 用户下单后跳去付款」
- 「让用户能用 USDT 充值到账户余额」
- 「加一个按月订阅」
- 「用户要能提现到自己的钱包」

AI 会先问你用什么语言 框架和数据库 然后写好这些

- 签名客户端 Node Python Go PHP Java 现成的 其他语言照规范写并用测试数据核对
- 建单和跳转付款页 或给每个用户一个充值地址
- 回调接收端 验签 去重 入账 状态只往前走
- 订单 回调 充值 付款几张表和对账任务
- 上线前检查清单

## 联调

插件带一个命令行工具 接入时用来配密钥 测连接 建测试订单 Node 18 以上就能跑

```bash
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs setup
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs setup --key-id <Key ID>
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs collect 10 --desc 联调
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs wait <order_id>
```

需要一个 Infini 商户账号 测试环境在 home-sandbox.infini.money 免费注册 测试付款用 Tron Shasta 测试币或测试卡号

## 覆盖的 Infini 能力

| 场景 | 接口 |
|---|---|
| 一单一付 跳 Infini 付款页 | `/v2/acquiring/order` |
| 按月或按天订阅 | `/v2/acquiring/subscription` |
| 每个用户一个长期充值地址 | `/v2/merchant-customer` |
| 回调验签 去重 入账 | Webhook HMAC |
| 少付 多付 晚付 自动退款 | `auto_refund.*` |
| 提现 转账 换币 余额 | `/v2/funds` |
| 美元银行付款 | `/v2/payouts` |

## 状态

0.3 测试版

签名客户端五种语言用同一组测试数据核对过 也在本地模拟服务器上验证过真实请求 真账号的完整验证还在进行

官方文档有十几处前后不一致 代码两种写法都兼容 清单在 `plugins/easyinfini/skills/easyinfini/references/doc-conflicts.md`

`plugins/easyinfini/skills/easyinfini/tests/test-private.pem` 是公开的测试私钥 只用来测签名 不要上传到 Infini

---

## English

Let your AI add Infini payments to your website. A Claude Code and Codex plugin. Community project, not affiliated with Infini

After installing, open your project and say "add Infini payments to my site". The agent knows how to sign requests, which endpoints to call, how to verify webhooks and how to credit payments, so you don't have to read the docs first

### Install

Claude Code

```
/plugin marketplace add wuxie888/easyinfini
/plugin install easyinfini@easyinfini
```

Codex

```bash
codex plugin marketplace add wuxie888/easyinfini
```

Then install EasyInfini from the Codex plugin directory. Other Agent Skills tools: copy `plugins/easyinfini/skills/easyinfini` into their skills folder

### Add it to your site

<img src="assets/steps-en.png" alt="Install, ask your AI to add Infini, your site takes payments" width="100%">

Ask for what your site needs, for example "add Infini checkout after an order is placed", "let users top up their balance with USDT", "add a monthly subscription" or "let users withdraw to their wallet". The agent asks for your language, framework and database, then writes

- The signing client. Node, Python, Go, PHP and Java are included, other languages are checked against shared test vectors
- Order creation and the redirect to the payment page, or a deposit address per user
- A webhook receiver that verifies, deduplicates, credits and never moves a status backwards
- The tables and a reconciliation job
- A pre-launch checklist

### Testing

The plugin ships a dependency-free Node 18+ CLI to set up keys, test the connection and create sandbox orders

```bash
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs setup
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs setup --key-id <Key ID>
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs collect 10 --desc test
node plugins/easyinfini/skills/easyinfini/scripts/infini.mjs wait <order_id>
```

You need an Infini merchant account. The sandbox at home-sandbox.infini.money is free

### Status

Version 0.3, beta. The five signing clients produce identical signatures on shared test vectors and were verified against a local mock server. Validation with a live account is in progress. The official docs contradict themselves in several places and the code tolerates both variants, see `plugins/easyinfini/skills/easyinfini/references/doc-conflicts.md`

`plugins/easyinfini/skills/easyinfini/tests/test-private.pem` is a public test-only key

MIT License
