---
name: infini-payments
description: Collect payments with Infini (developer.infini.money) in minutes: set up a key once, create a payment link, wait until it is paid. Also integrates Infini into any website or backend stack. Covers Ed25519 v2 request signing, hosted checkout orders and subscriptions, per-user static deposit addresses (top up to balance), webhook verification and crediting, reconciliation, withdrawals, internal transfers, swaps and USD bank payouts, plus a CLI to create payment links and check orders or balances. Use when the user mentions Infini, infini.money, checkout_url, Infini webhooks or an Infini 401 signature error. 用 Infini 给网站收付款 接入 Infini API 按单收款 充值到余额 Webhook 提现 付款 建收款链接 查订单 查余额
---

# Infini 收付款

这个 skill 的目的是让人尽快用 Infini 收到钱。用户说要收款、开收款链接、看看钱到了没有，先走下面的「快速收款」，不要先讲接入方案

## 快速收款

工具是这个 skill 目录里的 `scripts/infini.mjs`，Node 18+ 无依赖。它不在用户的项目里，调用时用 skill 目录的绝对路径，下面写成 `infini`

```bash
node <skill目录>/scripts/infini.mjs <命令>
```

### 第一次用

1. 运行 `infini setup`。它会生成密钥对，私钥存在用户电脑的 `~/.config/infini-payments`，然后打印公钥和后台操作步骤
2. 把输出里的步骤和公钥原样转告用户：登录 Infini 后台，进开发者页面新建 API 凭据，贴公钥，勾 `order.create` 和 `order.query`，把 Key ID 发回来
3. 拿到 Key ID 后运行 `infini setup --key-id <Key ID>`，它会顺便测试连接。正式环境加 `--env production`

- 默认是测试环境。用户要收真钱时，确认一次再用 `--env production` 重新 setup，正式环境要在正式后台另贴一次公钥
- Key ID 不是密码，可以在对话里传。私钥永远不要让用户贴进对话，也不要打印出来
- 用户已经有私钥文件时用 `--private-key <路径>`

### 收一笔钱

```bash
infini collect 100 --desc 设计费            # 默认 USD 计价，返回付款链接
infini collect 100 --currency EUR --email 客户邮箱
```

把付款链接交给用户发给付款人。付款人在链接里选 USDT 或 USDC、选链，也可以刷卡，具体看后台开了哪些

- 金额：加密货币要大于 0.1，卡支付至少 16
- 链接默认 24 小时过期，`--expires-in 秒` 可以改
- 建单失败会自动用同一个 request_id 重试，不会重复建单

### 看钱到了没有

```bash
infini check <order_id>       # 一句话说清状态
infini wait <order_id>        # 一直等到付清或过期 付清退出码 0
infini recent                 # 最近在这台电脑上建的收款
```

状态读法：已付清就可以发货；确认中是钱在链上还没确认完，再等等；过期后才到账，要不要发货让用户决定

`wait` 会一直挂着，用后台方式运行，结束时再告诉用户

### 其他常用

```bash
infini order:reissue <order_id>   # 付款链接打不开或丢了
infini balances                   # 账户余额 需要 fund.withdraw 权限和 IP 白名单
infini help                       # 全部命令
```

## 给网站接入

用户要把收款做进自己的网站或 App 时走这里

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
8. 测试环境走一遍 recipes.md 末尾的上线前检查。测试付款方法在 references/errors-and-sandbox.md

### 一定要做到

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
- 命令行里这些命令不加 `--yes` 只预览。确认后加 `--yes` 并带上预览时打印的同一个 `--request-id`
- 给网站写付款功能时，加审批队列、单笔和每日上限，资金 Key 单独一把并绑 IP
- 超时后先查状态，不要换新 request_id 重发

## 资料

- references/ 整理过的要点，先看这里
- 官方指南 https://developer.infini.money/zh/docs/en/1-overview （英文去掉 `/zh`）
- 官方 OpenAPI 定义，字段细节以它为准，需要时下载
  `https://developer.infini.money/_bundle/@l10n/zh/apis/{acquiring|customer-deposits|fund|payout|card}.json?download`
- 技术支持 dev@infini.money
