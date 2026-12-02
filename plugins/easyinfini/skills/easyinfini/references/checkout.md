# 按单收款 托管收银台

网站卖东西 一单一付用这个。前缀 `/v2/acquiring`

## 流程

1. 客户在网站点付款
2. 网站后端先在本地落一条 Infini 订单记录，生成并保存 `request_id`（UUID）
3. 调 `POST /v2/acquiring/order`，保存返回的 `order_id` 和 `checkout_url`
4. 前端跳转到 `checkout_url`。选币、选链、二维码、刷卡、Binance Pay 都由 Infini 页面负责
5. Infini 推 Webhook → 后端验签 → 回查订单 → 按状态改本地订单、发货
6. 客户付完被带回 `success_url`。这只是展示用，不能当付款成功的依据，用户可以直接打开这个地址

## 建单 `POST /v2/acquiring/order`

| 字段 | 必填 | 说明 |
|---|---|---|
| `request_id` | 是 | UUID。同一个商户下重复提交返回同一笔订单，网络超时用原值重试 |
| `amount` | 是 | 字符串，最多 6 位小数。加密货币要大于 0.1，卡 Apple Pay Google Pay 至少 16 |
| `currency` | 否 | 订单计价货币，默认 USD。可选列表文档前后不一，见 doc-conflicts |
| `client_reference` | 否 | 你自己的订单号。重复会报 40902，所以要唯一 |
| `order_desc` | 否 | 订单描述 |
| `expires_in` | 否 | 多少秒后过期，不传或 0 用后台默认（初始 24 小时） |
| `merchant_alias` | 否 | 收银台上显示的商户名，覆盖后台设置 |
| `success_url` `failure_url` | 否 | 付款后跳回的地址 |
| `pay_methods` | 否 | `1` 加密货币 `2` 卡 `3` Binance Pay `5` Apple Pay `6` Google Pay。不传用后台配置 |
| `email` | 否 | 付款人邮箱，会被转成小写。开自动退款时 Infini 靠它发认领邮件 |

返回 `order_id` `request_id` `checkout_url` `client_reference`，OpenAPI 里还有 `token`

### client_reference 怎么填

同一个本地订单如果要重新建 Infini 订单（比如上一笔过期了），`client_reference` 不能再用原来的值。建议格式 `{本地订单号}-{第几次}`，比如 `A1001-1` `A1001-2`。本地订单和 Infini 订单是一对多

## 查单 `GET /v2/acquiring/order?order_id=...`

OpenAPI 定义的字段

| 字段 | 说明 |
|---|---|
| `order_id` `request_id` `client_reference` `order_desc` | 标识 |
| `status` | `pending` `processing` `paid` `partial_paid` `expired` |
| `order_amount` `order_currency` | 应付金额和币种。指南示例叫 `amount` `currency` |
| `amount_confirmed` `amount_confirming` | 已确认和确认中金额，订单币种计价 |
| `order_amount_usd` `amount_confirmed_usd` `amount_confirming_usd` | 美元计价 |
| `discount_amount` | 折扣 |
| `exception_tag` | 异常标签数组。指南和 Webhook 叫 `exception_tags` |
| `expires_at` `created_at` `updated_at` | Unix 秒 |
| `available_pay_method` | 这笔订单开放的付款方式 |
| `last_paid_payment` | 最近一笔已付的支付单 |
| `mode` | 0 普通 1 订阅 |
| `subscription` | 订阅订单附带的订阅信息 |
| `email` `kyc_required` | 付款人邮箱 是否要求付款人先过 Infini KYC |

字段名有两套，代码里两种都要读，`order_amount ?? amount`、`exception_tag ?? exception_tags`

## 订单列表 `GET /v2/acquiring/order/list`

需要 `order.query`。参数 `page`（默认 1）`page_size`（默认 10）`currency` `status`。返回 `data.list` 和 `data.total`。查询串要参与签名

用途是对账：定时拉最近的订单，和本地对一遍

## 重签付款链接 `POST /v2/acquiring/order/token/reissue`

body `{"order_id":"..."}`，返回新的 `checkout_url` 和 `token`。客户说链接打不开或丢了就用这个

- 不延长订单的付款时间
- token 在订单过期后 10 分钟失效，过了这个点就不能重签，只能建新单

## 状态怎么判断

| 状态 | 过期了吗 | 金额情况 | 网站该做什么 |
|---|---|---|---|
| `pending` | 否 | 都是 0 | 等待付款 |
| `processing` | 否 | 有确认中，或已确认但不够 | 显示「付款确认中」，不发货 |
| `paid` | 否 | 已确认 ≥ 应付 | 发货 只发一次 |
| `expired` | 是 | 都是 0 | 关单 释放库存 |
| `partial_paid` | 是 | 已确认 > 0 但不够 | 少付 联系补款 退款 或按比例发货 |

- `paid` `partial_paid` `expired` 是终态，之后不会再变状态
- 过期后还到账叫晚付款：状态还是 `expired`，但 `amount_confirmed` 会涨，带 `late` 标签，推 `order.late_payment`。文档示例说的是过期后 24 小时内的付款
  晚付款够了金额要不要发货由商户定，默认建议转人工
- 多付：`paid` 且已确认大于应付
- 金额一律用十进制库比较，不要用浮点

## 支付单 自己做付款页才需要

官方说大多数商户用不到。支付单是订单下面的一次付款尝试：选定链和币后生成一个地址和报价，默认 1 小时有效，过期了换新地址新报价

| 接口 | 说明 |
|---|---|
| `POST /v2/acquiring/payment/quote` | 只报价不创建。`order_id` `chain` `token_id` 必填 |
| `POST /v2/acquiring/payment` | 创建。`order_id` `chain` `token_id` 必填，`payment_method` 目前只支持 1，`force_create` 为 true 时不复用已有支付单 |
| `GET /v2/acquiring/payment?payment_id=...` | 查详情，含链上交易 `transactions` |
| `GET /v2/acquiring/payment/list?order_id=...` | 这笔订单的全部支付单 |

创建返回 `payment_id` `address` `quoted_token_amount`（让用户付的币数量）`quoted_token_currency` `amount`（美元计价还欠多少）`due_amount_fiat` `expires_at`

`chain` 和 `token_id` 从 `GET /v2/acquiring/currency` 取，不要写死

相关错误：40903 已有有效支付单（复用它或等过期）、40904 支付处理中、40906 订单已过期、40907 订单已完成或过期、40908 有待处理支付单、40007 链或币不支持、46001 付款人要先 KYC

## 订阅

按周期收费。本质是 Invoice 订阅：首期走收银台，之后每期发 Invoice 邮件让付款人付

`POST /v2/acquiring/subscription` 顶层字段和建单类似（`amount` 是首期金额，`request_id` 必填），外加 `subscription` 对象

| 字段 | 必填 | 说明 |
|---|---|---|
| `merchant_sub_id` | 是 | 你的订阅 ID，商户内唯一 |
| `plan_name` | 是 | 计划名 |
| `amount` | 是 | 之后每期金额 |
| `interval_unit` `interval_count` | 是 | `DAY` 或 `MONTH` 加间隔数 |
| `payer_email` | 是 | 续费 Invoice 发到这里 |
| `invoice_lead_days` | 是 | 周期结束前几天发 Invoice，最小 0 |
| `invoice_due_days` | 是 | Invoice 几天后到期，最小 1 |
| `first_billing_time` | 否 | 首次续费时间。只在指南里有，OpenAPI 没有 |
| `subscription_end_at` | 否 | 结束时间，0 表示不结束 |
| `canceled_url` | 否 | 退订后跳转 |

返回首期 `order_id` `checkout_url` `token` `direct_debit_eligible` 和 `subscription.subscription_id/status=pending`

其他接口
- `GET /v2/acquiring/subscription?merchant_sub_id=...` 查询，状态 `pending` `active` `canceled`
- `POST /v2/acquiring/subscription/cancel` body `merchant_sub_id` `cancel_reason`（`user_request` `by_merchant_api` `by_operation`）`note`。当前周期结束前仍有效
- `GET /v2/acquiring/subscription/invoice/checkout?subscription_id=...&invoice_no=...` 拿某期 Invoice 的状态和付款链接

### Binance Pay 自动扣款

付款人首期选 Binance Pay 并同意后，之后自动扣款。要同时满足
- 商户开通了 Binance Pay，`pay_methods` 含 3 或不传
- 首期金额大于 0，首期和每期都不超过 200 美元等值
- 周期长于 7 天：`DAY` 要大于 7，`MONTH` 在 1 到 24 之间
- `plan_name` 不超过 32 字符，`success_url` `failure_url` 不超过 256 字符
- `first_billing_time` 在授权时至少 3 天后，`MONTH` 周期下 UTC 日期在 1 到 28 号
- `subscription_end_at` 不晚于授权后 1095 天

不满足就退回普通 Invoice 续费

订阅错误：43000 订阅不存在，43002 订阅已取消
