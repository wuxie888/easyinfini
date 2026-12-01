---
name: infini-payments
description: Accept and send payments with Infini (developer.infini.money) from any website or backend stack. Covers Ed25519 v2 request signing, hosted checkout orders and subscriptions, per-user static deposit addresses (top up to balance), webhook verification and crediting, reconciliation, withdrawals, internal transfers, swaps and USD bank payouts, plus a CLI to create payment links and check orders or balances. Use when the user mentions Infini, infini.money, checkout_url, Infini webhooks or an Infini 401 signature error. 用 Infini 给网站收付款 接入 Infini API 按单收款 充值到余额 Webhook 提现 付款 建收款链接 查订单 查余额
---

# Infini 收付款

Infini 收 USDT/USDC 等数字货币，也能收卡、Apple Pay、Google Pay、Binance Pay。钱进商户的 Infini 账户，可以换币、提现、转账、打美元到银行

所有商户接口都用 Ed25519 v2 签名，路径都在 `/v2/`。GitHub 上官方 infini-skill 用的是旧的 HMAC v1，不要参考

## 先判断要哪一块

| 网站的需求 | 用什么 | 读 |
|---|---|---|
| 一单一付 卖商品或服务 | 托管收银台 `POST /v2/acquiring/order` | references/checkout.md |
| 按月或按天续费 | 订阅 `POST /v2/acquiring/subscription` | references/checkout.md 订阅一节 |
| 用户先充值到网站余额 | 静态地址 `/v2/merchant-customer/*` | references/deposits.md |
| 两种都有 | 两个都接，共用一套签名客户端和 Webhook 入口 | 都读 |
| 给用户提现 退款 给供应商打款 | `/v2/funds/*` `/v2/payouts/*` | references/payouts.md |
| 少付 多付 晚付 退款 | 自动退款或手动提现 | references/refunds.md |

不论哪种，都要读 references/auth.md（签名）和 references/webhooks.md（收通知）。写数据库和流程前读 references/recipes.md

## 给网站接入的步骤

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
6. 写 Webhook 接收端：原始 body 验签 → event_id 去重落库 → 立刻 200 → 后台处理。各框架拿原始 body 的写法在 webhooks.md
7. 写对账定时任务
8. 测试环境走一遍 recipes.md 末尾的上线前检查。测试付款方法在 references/errors-and-sandbox.md

## 一定要做到

- 私钥、Webhook 密钥只在服务器上，不进前端、App、日志、代码仓库
- 每个创建请求先在本地存 `request_id`（UUID）再调接口，超时用同一个 ID 重试
- 金额用字符串或十进制类型，不用浮点
- 同时检查 HTTP 状态和业务 `code`，资金接口失败也可能是 HTTP 200
- 发货只认 Webhook 加回查订单 API 的结果，不认前端跳回 `success_url`
- 用户余额只按 `merchant_customer_deposit.completed` 的 `credited_amount` 加，`deposit_id` 去重
- 状态只往前推，迟到或重复的 Webhook 不能把已付、已完成改回去
- 文档有十几处自相矛盾（字段名、返回外壳、事件名、币种），见 references/doc-conflicts.md，代码两种写法都兼容

## 动钱的操作

提现、内部转账、换币、银行付款会把钱转走，链上转账撤不回来

- 帮用户直接操作时，先把环境、金额、币、链、收款地址或 UID 列清楚，等用户明确说执行再发
- 默认在测试环境。切生产环境要用户明确要求
- 给网站写付款功能时，加审批队列、单笔和每日上限，资金 Key 单独一把并绑 IP
- 超时后先查状态，不要换新 request_id 重发

## 直接操作 Infini

`scripts/infini.mjs` 是命令行工具，Node 18+ 无依赖。它在这个 skill 的目录里，不在用户项目里，调用时用 skill 目录的绝对路径，下面的 `scripts/` 都指这里。需要环境变量 `INFINI_KEY_ID` 和 `INFINI_PRIVATE_KEY_FILE`（或 `INFINI_PRIVATE_KEY`），`INFINI_ENV` 默认 `sandbox`

凭据优先从用户已有的密钥管理工具或环境变量里找，找不到再问用户。不要让用户把私钥贴进对话，让他给私钥文件路径

常用命令

```bash
node scripts/infini.mjs keygen ./keys                 # 生成密钥对
node scripts/infini.mjs currencies                    # 支持的链和币
node scripts/infini.mjs order:create --amount 100 --ref A1001-1 --desc "设计费"
node scripts/infini.mjs order:get <order_id>
node scripts/infini.mjs order:list --status paid
node scripts/infini.mjs order:reissue <order_id>      # 链接失效重新生成
node scripts/infini.mjs balances
node scripts/infini.mjs withdraw --chain TRON --token USDT --amount 10 --address T...   # 只预览
node scripts/infini.mjs help                          # 全部命令
```

动钱的命令不加 `--yes` 只预览。确认后加 `--yes` 并带上预览时打印的同一个 `--request-id`

## 资料

- references/ 整理过的要点，先看这里
- 官方指南 https://developer.infini.money/zh/docs/en/1-overview （英文去掉 `/zh`）
- 官方 OpenAPI 定义，字段细节以它为准，需要时下载
  `https://developer.infini.money/_bundle/@l10n/zh/apis/{acquiring|customer-deposits|fund|payout|card}.json?download`
- 技术支持 dev@infini.money
