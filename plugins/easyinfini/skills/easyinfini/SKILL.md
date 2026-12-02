---
name: easyinfini
description: Integrate Infini payments (developer.infini.money) into any website or app, in any language. Gives the AI the exact Ed25519 v2 signing, ready clients for Node, Python, Go, PHP and Java, and the full flows for hosted checkout orders, subscriptions, per-user top-up addresses, webhook verification and crediting, reconciliation, refunds, withdrawals and USD payouts, plus a CLI to test keys and sandbox orders. Use when the user wants to accept payments on their site with Infini, mentions Infini, infini.money, checkout_url, Infini webhooks or an Infini 401 signature error. 给网站接入 Infini 支付 收款 充值 Webhook 对账 提现 付款
---

# EasyInfini

这个 skill 让你很快弄懂怎么把 Infini 支付接进用户自己的网站或 App。用户说要给网站接 Infini、加收款、加充值、接回调时，按下面的步骤做

Infini 收 USDT USDC 等稳定币，也能收卡、Apple Pay、Google Pay、Binance Pay。钱进商户的 Infini 账户，可以换币、提现、转账、打美元到银行

## 给网站接入

先问清楚网站要哪种收款，再按表读对应的参考文件

| 网站的需求 | 用什么 | 读 |
|---|---|---|
| 一单一付 卖商品或服务 | 托管收银台 `POST /v2/acquiring/order` | references/checkout.md |
| 按月或按天续费 | 订阅 `POST /v2/acquiring/subscription` | references/checkout.md 订阅一节 |
| 用户先充值到网站余额 | 静态地址 `/v2/merchant-customer/*` | references/deposits.md |
| 两种都有 | 两个都接，共用一套签名客户端和 Webhook 入口 | 都读 |
| 给用户提现 退款 给供应商打款 | `/v2/funds/*` `/v2/payouts/*` | references/payouts.md |
| 少付 多付 晚付 退款 | 自动退款或手动提现 | references/refunds.md |

不论哪种，都要读 references/auth.md（签名）和 references/webhooks.md（收通知）。写数据库和流程前读 references/recipes.md

所有商户接口都用 Ed25519 v2 签名，路径都在 `/v2/`。GitHub 上官方 infini-skill 用的是旧的 HMAC v1，不要参考

### 步骤

1. 问清楚技术栈（语言、框架、数据库）和要哪几块。不要猜，网站可能是任何语言
2. 从 `clients/` 复制对应语言的客户端进项目。没有对应语言就照 auth.md 写，并用 `tests/vectors.json` 验证签名逐字节一致
   - Node `clients/node/infini.mjs`
   - Python `clients/python/infini_client.py`
   - Go `clients/go/infini/infini.go`
   - PHP `clients/php/InfiniClient.php`
   - Java `clients/java/InfiniClient.java`
3. 配置项照 recipes.md，私钥和 Webhook 密钥从环境变量或密钥管理读，加 `.env.example`
4. 按 recipes.md 建表：订单、Webhook 事件、充值、付款
5. 写建单或申请地址的后端接口，前端只拿 `checkout_url` 或地址
6. 写 Webhook 接收端：原始 body 验签，event_id 去重落库，立刻返回 200，后台处理。各框架拿原始 body 的写法在 webhooks.md
7. 写对账定时任务
8. 用下面的联调工具配好测试环境密钥，建一笔测试订单，确认网站能收到通知并正确入账
9. 走一遍 recipes.md 末尾的上线前检查。测试付款方法在 references/errors-and-sandbox.md

### 一定要做到

- 私钥、Webhook 密钥只在服务器上，不进前端、App、日志、代码仓库
- 每个创建请求先在本地存 `request_id`（UUID）再调接口，超时用同一个 ID 重试
- 金额用字符串或十进制类型，不用浮点
- 同时检查 HTTP 状态和业务 `code`，资金接口失败也可能是 HTTP 200
- 发货只认 Webhook 加回查订单 API 的结果，不认前端跳回 `success_url`
- 用户余额只按 `merchant_customer_deposit.completed` 的 `credited_amount` 加，`deposit_id` 去重
- 状态只往前推，迟到或重复的 Webhook 不能把已付、已完成改回去
- 文档有十几处自相矛盾（字段名、返回外壳、事件名、币种），见 references/doc-conflicts.md，代码两种写法都兼容

## 联调工具

`scripts/infini.mjs` 是这个 skill 目录里的命令行工具，Node 18+ 无依赖。接入时用它配好密钥、确认能连上、建测试订单、看订单状态，不用先写代码。它不在用户的项目里，调用时用 skill 目录的绝对路径，下面写成 `infini`

```bash
infini setup                         # 生成密钥对 打印公钥和后台操作步骤
infini setup --key-id <Key ID>       # 保存 Key ID 并测试连接 正式环境加 --env production
infini collect 10 --desc 联调        # 建一笔测试订单 返回付款页链接
infini check <order_id>              # 看订单状态
infini wait <order_id>               # 等到付清或过期
infini help                          # 全部命令 包括充值地址 余额 提现
```

- 密钥存在用户电脑的 `~/.config/easyinfini`，私钥不进对话也不打印。网站上线用的密钥要在网站服务器上另外生成，见 auth.md
- 测试环境付款用 Tron Shasta 测试币或测试卡号，见 errors-and-sandbox.md
- 用户只是想临时收一笔钱，也可以直接用 `collect` 给他一个付款链接

## 动钱的操作

提现、内部转账、换币、银行付款会把钱转走，链上转账撤不回来

- 帮用户直接操作时，先把环境、金额、币、链、收款地址或 UID 列清楚，等用户明确说执行再发
- 命令行里这些命令不加 `--yes` 只预览。确认后加 `--yes` 并带上预览时打印的同一个 `--request-id`
- 给网站写付款功能时，加审批队列、单笔和每日上限，资金 Key 单独一把并绑 IP
- 超时后先查状态，不要换新 request_id 重发

## 资料

- references/ 整理过的要点，先看这里
- 官方指南 https://developer.infini.money/zh/docs/en/1-overview （英文去掉 `/zh`）
- 官方 OpenAPI 定义，字段细节以它为准，需要时下载
  `https://developer.infini.money/_bundle/@l10n/zh/apis/{acquiring|customer-deposits|fund|payout|card}.json?download`
- 技术支持 dev@infini.money
