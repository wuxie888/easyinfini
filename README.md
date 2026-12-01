# Infini Payments

让 Claude Code 和 Codex 帮你的网站接入 [Infini](https://developer.infini.money) 收付款，任何技术栈都行

[English](#english)

## 能做什么

- 按单收款：建订单 跳 Infini 付款页 收通知发货
- 充值到余额：每个用户一个长期收款地址
- 订阅：按月或按天续费
- Webhook 验签 去重 入账 对账
- 提现 内部转账 换币 美元银行付款
- 命令行工具：建收款链接 查订单 查余额

签名客户端有 Node Python Go PHP Java 五种，用同一组测试数据核对过，并在本地模拟服务器上验证过真实请求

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

其他支持 Agent Skills 的工具：把 `plugins/infini-payments/skills/infini-payments` 整个目录复制到它的 skills 目录

## 用法

装好后直接说，比如

- 给这个网站接 Infini 收款 用户下单后跳转付款
- 让用户能用 USDT 充值到账户余额
- 用 Infini 建一个 100 美元的收款链接

你需要自己的 Infini 商户账号和 API 凭据。插件不包含任何密钥

## 状态

0.1 测试版。签名和客户端已验证，完整付款流程正在真实项目中验证。官方文档有十几处前后不一致，代码做了兼容，清单见 `plugins/infini-payments/skills/infini-payments/references/doc-conflicts.md`

`plugins/infini-payments/skills/infini-payments/tests/test-private.pem` 是公开的测试私钥，只用于签名测试，不要上传到 Infini

这是社区项目，和 Infini 官方无关。动钱的操作请先在测试环境验证

---

## English

A Claude Code and Codex plugin that helps you integrate [Infini](https://developer.infini.money) payments into any website stack

What it covers

- Hosted checkout orders and subscriptions
- Per-user static deposit addresses for balance top-ups
- Webhook verification, deduplication, crediting and reconciliation
- Withdrawals, internal transfers, swaps and USD bank payouts
- A CLI to create payment links and check orders or balances

It ships Ed25519 v2 signing clients for Node, Python, Go, PHP and Java. All five produce byte-identical signatures against shared test vectors and were verified end to end against a local mock server

The skill body is written in Chinese. Claude and Codex read it fine and answer in your language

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

Then install Infini Payments from the Codex plugin directory

Other Agent Skills tools: copy `plugins/infini-payments/skills/infini-payments` into their skills folder

### Status

Version 0.1, beta. Signing and clients are verified. The full payment flow is being validated in a live project. The official docs contradict themselves in several places. The code tolerates both variants, see `plugins/infini-payments/skills/infini-payments/references/doc-conflicts.md`

You need your own Infini merchant account and API credentials. No keys are included. `plugins/infini-payments/skills/infini-payments/tests/test-private.pem` is a public test-only key

Community project, not affiliated with Infini. Test anything that moves money in the sandbox first

MIT License
