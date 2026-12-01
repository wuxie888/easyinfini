<p align="center"><img src="assets/banner.png" alt="Infini Payments" width="100%"></p>

# Infini Payments

装上这个插件 在 Claude Code 或 Codex 里说一句「收 100 美元」 就能拿到 Infini 付款链接

[English](#english)

## 安装

Claude Code

```
/plugin marketplace add wuxie888/infini-payments
/plugin install infini-payments@infini-payments
```

Codex

```bash
codex plugin marketplace add wuxie888/infini-payments
```

然后在 Codex 的插件目录里找到 Infini Payments 安装

其他支持 Agent Skills 的工具 把 `plugins/infini-payments/skills/infini-payments` 整个目录复制到它的 skills 目录

## 收第一笔钱

需要一个 Infini 商户账号 测试环境在 home-sandbox.infini.money 免费注册

1 对 Claude 或 Codex 说「帮我配置 Infini」 它会生成密钥 告诉你去后台贴哪段公钥

2 在 Infini 后台开发者页面贴好公钥 把拿到的 Key ID 发给它

3 说「收 100 美元 备注设计费」 它会给你付款链接 发给付款人就行

之后可以说「这笔付了没有」「等它付清告诉我」「最近收了哪些钱」

默认连测试环境 收真钱时跟它说切到正式环境

## 不用 AI 也能用

插件里带一个命令行工具 Node 18 以上就能跑 不用装依赖

```bash
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs setup
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs setup --key-id <Key ID>
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs collect 100 --desc 设计费
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs wait <order_id>
```

## 还能做什么

- 把收款接进你的网站 任何语言都行 带 Node Python Go PHP Java 的签名代码
- 用户充值到网站余额 每个用户一个长期收款地址
- 按月或按天的订阅
- 收付款通知的验签和入账
- 提现 转账 换币 美元银行付款

<img src="assets/flow-zh.png" alt="按单收款 充值到余额 付款出去 三条流程" width="100%">

## 状态

0.2 测试版

签名和客户端用测试数据核对过 快速收款流程在本地模拟服务器上跑通过 真账号的完整验证还在进行

官方文档有十几处前后不一致 代码两种写法都兼容 清单在 `plugins/infini-payments/skills/infini-payments/references/doc-conflicts.md`

`plugins/infini-payments/skills/infini-payments/tests/test-private.pem` 是公开的测试私钥 只用来测签名 不要上传到 Infini

社区项目 和 Infini 官方无关

---

## English

Install this plugin, tell Claude Code or Codex "collect 100 USD", and get an Infini payment link

### Install

Claude Code

```
/plugin marketplace add wuxie888/infini-payments
/plugin install infini-payments@infini-payments
```

Codex

```bash
codex plugin marketplace add wuxie888/infini-payments
```

Then install Infini Payments from the Codex plugin directory. Other Agent Skills tools: copy `plugins/infini-payments/skills/infini-payments` into their skills folder

### Your first payment

You need an Infini merchant account. The sandbox at home-sandbox.infini.money is free

1. Ask the agent to set up Infini. It creates a key pair and tells you which public key to paste in the dashboard
2. Paste it on the Developer page of the Infini dashboard and send the agent the Key ID
3. Say "collect 100 USD for design work". You get a payment link to send to the payer

Then ask "has it been paid", "tell me when it's paid" or "what did I collect recently". It uses the sandbox until you ask for production

### Without an agent

The plugin ships a dependency-free Node 18+ CLI

```bash
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs setup
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs setup --key-id <Key ID>
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs collect 100 --desc "design work"
node plugins/infini-payments/skills/infini-payments/scripts/infini.mjs wait <order_id>
```

### Also covered

- Integrating Infini into your own website in any language, with signing clients for Node, Python, Go, PHP and Java
- Per-user deposit addresses for balance top-ups
- Subscriptions
- Webhook verification and crediting
- Withdrawals, transfers, swaps and USD bank payouts

<img src="assets/flow-en.png" alt="Checkout, top-up and payout flows" width="100%">

### Status

Version 0.2, beta. Signing is verified against shared test vectors and the quick collection flow runs end to end against a local mock server. Validation with a live account is in progress. The official docs contradict themselves in several places and the code tolerates both variants, see `plugins/infini-payments/skills/infini-payments/references/doc-conflicts.md`

`plugins/infini-payments/skills/infini-payments/tests/test-private.pem` is a public test-only key. Community project, not affiliated with Infini

MIT License
