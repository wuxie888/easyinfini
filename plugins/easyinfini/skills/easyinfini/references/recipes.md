# 接进网站的通用做法

和语言框架无关。按这里设计表和流程，再用 `clients/` 里对应语言的客户端实现

## 配置项

| 名字 | 说明 |
|---|---|
| `INFINI_ENV` | `sandbox` 或 `production` |
| `INFINI_API_ORIGIN` | 由环境决定，见 auth.md |
| `INFINI_KEY_ID` | 收款 Key |
| `INFINI_PRIVATE_KEY_FILE` 或 `INFINI_PRIVATE_KEY` | 私钥文件路径或 PEM 文本 |
| `INFINI_WEBHOOK_SECRET` | 后台显示的 Webhook 密钥 |
| `INFINI_FUND_KEY_ID` `INFINI_FUND_PRIVATE_KEY_FILE` | 资金 Key，只在付款服务里配置 |

给项目加 `.env.example` 写占位符，真实值放密钥管理或部署平台的环境变量，`.env` 进 `.gitignore`

## 表

字段名只是建议，按项目习惯改。金额都用 DECIMAL(36,18) 或字符串，不用 float

### infini_orders 按单收款

| 字段 | 说明 |
|---|---|
| `id` | 本地主键 |
| `local_order_id` | 你网站的订单 |
| `request_id` | UUID，唯一，调 Infini 前生成 |
| `client_reference` | 唯一，例如 `A1001-1` |
| `infini_order_id` | 唯一，可空（建单成功后写入） |
| `checkout_url` | |
| `amount` `currency` | 建单金额 |
| `status` | `creating` `pending` `processing` `paid` `partial_paid` `expired` `create_failed` |
| `amount_confirmed` `amount_confirming` | 最近一次同步的值 |
| `exception_tags` | JSON 数组 |
| `late_paid` | 布尔，晚付款到账时置真 |
| `fulfilled_at` | 发货时间，非空说明已经发过 |
| `expires_at` `created_at` `updated_at` | |

### infini_webhook_events

| 字段 | 说明 |
|---|---|
| `event_id` | 唯一 |
| `event` | 事件名 |
| `raw_body` | 原文，排查用 |
| `received_at` `processed_at` | |
| `process_error` | 处理失败原因 |

### infini_deposits 充值到余额

| 字段 | 说明 |
|---|---|
| `deposit_id` | 唯一 |
| `user_id` `customer_id` | |
| `asset` `network` `amount` `tx_hash` `address` | 链上信息 |
| `status` | 最新状态 |
| `credited_amount` `credited_currency` | completed 才写 |
| `infini_transaction_id` | 可空 |
| `credited_at` | 给用户加余额的时间，非空说明已入账 |

另外 `users` 表加 `infini_customer_id`，`user_deposit_addresses` 存 `(user_id, asset, network) → address`

### infini_payouts 付款

| 字段 | 说明 |
|---|---|
| `kind` | `withdraw` `internal_transfer` `swap` `fiat_payout` |
| `request_id` 或 `client_reference_id` | 唯一，调接口前写入 |
| `params` | 完整请求 JSON，重试时原样再发 |
| `status` | `draft` `approved` `submitted` `pending` `processing` `completed` `failed` `unknown` |
| `approved_by` `approved_at` | 人工审批记录 |
| `result` | 最近一次查询结果 |

## 建单

```
开事务
  写 infini_orders(status=creating, request_id=新UUID, client_reference=本地单号-序号)
提交
调 POST /v2/acquiring/order
  成功 → 写 infini_order_id checkout_url status=pending
  超时或 5xx → 保持 creating，用同一个 request_id 重试
  4xx 业务错误 → status=create_failed，记录 code
跳转 checkout_url
```

客户回来重新点付款
- 本地有 `pending` 且没过期的 → 直接用原 `checkout_url`，链接失效就调 reissue
- 已经 `expired` → 新建一条，序号加一

## 处理订单事件

```
收到 order.* → 验签 → 存事件 → 返回 200
后台任务
  GET /v2/acquiring/order?order_id=... 拿最新状态（以它为准）
  锁住本地订单行（SELECT ... FOR UPDATE）
  如果本地已是终态且新状态不比它新 → 只更新金额和标签
  按 status 处理
    paid          → 更新 若 fulfilled_at 为空则发货并写 fulfilled_at
    processing    → 更新 提示用户确认中
    expired       → amount_confirmed > 0 则视为晚付款 否则关单
    partial_paid  → 更新 通知客服
  事件标记 processed_at
```

晚付款：`status=expired` 且 `amount_confirmed > 0`，或者收到 `order.late_payment`。金额够了是发货还是退款看业务，默认标记 `late_paid` 并转人工

## 充值入账

```
收到 merchant_customer_deposit.* → 验签 → 存事件 → 返回 200
后台任务
  按 deposit_id upsert infini_deposits（不回退 completed）
  如果 event=completed 且 credited_at 为空
    一个事务里
      写 credited_amount credited_currency credited_at
      credited_amount > 0 时 给 user 的 credited_currency 余额加上 credited_amount 并写流水
```

用户余额有多币种时按 `credited_currency` 分开记

## 对账任务

Webhook 可能丢，要有定时任务兜底

| 频率 | 做什么 |
|---|---|
| 每 5 分钟 | 本地 `creating` 超过 2 分钟的，用原 `request_id` 再调一次建单（幂等，会拿回原单） |
| 每 5 分钟 | 本地 `pending` `processing` 的订单逐个 GET 查询同步 |
| 每小时 | `order/list` 拉最近订单，和本地对状态和金额 |
| 每 10 分钟 | 付款记录里 `submitted` `pending` `processing` `unknown` 的，查 `withdraw/status` 或 `payouts/{id}` |
| 每天 | `withdraw/status/batch` `payouts/status/batch` 拉前一天，和本地逐笔对 |
| 每天 | 后台 Transactions 的 Settlement 和充值记录核对 |

## 给前端的东西

后端只给前端 `checkout_url`、订单状态、充值地址这些展示信息。Key ID、私钥、Webhook 密钥、Infini 原始响应都不出后端

付款结果页不要只看 `success_url` 回跳，要请求自己后端查本地订单状态，还在 `processing` 就显示确认中并轮询

## 上线前检查

- 测试环境走通：建单 → 付款 → `order.completed` → 发货
- 测试过期、少付（转少一点）、晚付（过期后再转）
- Webhook 重复投递不会重复发货或重复加余额
- 故意改一个字节，验签要失败
- 服务器开了 NTP
- 私钥、Webhook 密钥不在代码仓库和日志里
- 生产环境重新生成密钥对，不复用测试的
- 资金 Key 绑了 IP，网站服务器上没有
- 后台 Webhook URL 是 HTTPS，路径对外可访问，没被登录或 CSRF 中间件拦
