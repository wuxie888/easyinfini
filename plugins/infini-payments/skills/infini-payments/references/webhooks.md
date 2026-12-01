# Webhook

Infini 主动通知你的后端。在后台「开发者」页面填接收 URL、勾事件。页面上显示的「Webhook 公钥」其实是 HMAC 共享密钥，当密码保管

## 要订阅的事件

后台只能按精确事件名勾，不支持通配符

| 用途 | 事件 |
|---|---|
| 按单收款 | `order.create` `order.processing` `order.completed` `order.expired` `order.late_payment` |
| 订阅 | `subscription.update` `subscription.cancel` |
| 自动退款 | `auto_refund.completed` `auto_refund.unclaimed` |
| 充值到余额 | `merchant_customer_deposit.confirming` `.confirmed` `.completed` `.failed` |
| 企业卡 | `card.status_change` `card.transaction` `card.challenge` |

- 6.9 节把建单事件写成 `order.created`，第 7 章和 payload 示例都是 `order.create`。代码两种都认
- 老的 `order.update` 订阅还会收到细分事件，也可能收到 `payment.failed`。新配置别用它

## 请求头

| 头 | 说明 |
|---|---|
| `X-Webhook-Timestamp` | Unix 秒 |
| `X-Webhook-Event-Id` | 事件 ID，去重用 |
| `X-Webhook-Signature` | HMAC-SHA256 十六进制 |
| `X-Webhook-Signature-Version` | 目前是 `v1` |

## 验签

```
expected = hex(HMAC_SHA256(webhook_secret, "{timestamp}.{event_id}.{原始body}"))
```

- 必须用收到的原始字节，在任何 JSON 解析之前。解析后再序列化，空格和字段顺序一变签名就对不上
- 用常数时间比较。官方示例用 `!=`，不要照抄
- 三个头缺一个就返回 400
- 文档没规定时间窗口。没确认重试时 timestamp 会不会刷新之前，不要拒绝旧 timestamp，否则可能永久丢事件。防重放靠 event_id 去重

现成函数：各语言客户端里的 `verifyWebhook` / `verify_webhook` / `VerifyWebhook`

### 各框架拿原始 body

| 框架 | 做法 |
|---|---|
| Express | 这个路由用 `express.raw({ type: "application/json" })`，`req.body` 是 Buffer。全局 `express.json()` 要排除它 |
| Koa | `koa-body` 开 `includeUnparsed`，或者自己读 `ctx.req` 流 |
| Next.js App Router | `await request.text()` |
| Next.js Pages Router | `export const config = { api: { bodyParser: false } }` 再读流 |
| NestJS | `NestFactory.create(AppModule, { rawBody: true })`，用 `req.rawBody` |
| Fastify | `addContentTypeParser('application/json', { parseAs: 'buffer' }, ...)` |
| Flask | `request.get_data()`（在 `request.json` 之前调用） |
| Django | `request.body` |
| FastAPI | `await request.body()` |
| Laravel | `$request->getContent()`，Webhook 路由要排除 CSRF 中间件 |
| 原生 PHP | `file_get_contents('php://input')`，头在 `$_SERVER['HTTP_X_WEBHOOK_SIGNATURE']` |
| Spring | 参数 `@RequestBody byte[] body` |
| Go net/http | `io.ReadAll(r.Body)` |
| Gin | `c.GetRawData()` |
| Rails | `request.raw_post` |

Cloudflare、Nginx 之类的代理不要改写 body，也不要对这个路径开压缩或 WAF 重写

## 接收端怎么写

1. 校验三个头 → 用原始 body 验签，不对返回 401
2. 用 `event_id` 插入 webhook 事件表，唯一约束冲突说明处理过了，直接返回 200
3. 落库成功后马上返回 200，业务放后台任务做。Infini 没收到 200 会重试
4. 后台任务处理事件。按单收款建议先 `GET /v2/acquiring/order` 回查一次，以接口返回为准再发货。这样即使 Webhook 密钥泄露，别人也伪造不了付款成功
5. 状态只往前走。已经 `paid` 的订单，收到迟到的 `processing` 不改回去

重试：最多 8 次，间隔 30 秒 30 秒 30 秒 60 秒 120 秒 240 秒 480 秒，全失败就标记投递失败。后台的开发者页面可以手动重发（`card.challenge` 除外）。所以还要有定时对账任务兜底，见 recipes.md

`card.transaction` 每次状态变化的 `id` 都不同，同一笔交易用 `data.transaction_id` 关联

## 两种格式

订单、订阅、自动退款是扁平 JSON。卡和充值有一层外壳

```json
{"id":"...","event":"merchant_customer_deposit.completed","version":1,"occurred_at":1794211500,"data":{...}}
```

判断方法：有 `version` 和 `data` 就是外壳格式，事件 ID 用 `id`，否则用头里的 `X-Webhook-Event-Id`（自动退款的 body 里还有 `event_id`）

## 订单 payload

```json
{
  "event": "order.completed",
  "order_id": "20290d05-...",
  "client_reference": "A1001-1",
  "amount": "1",
  "currency": "USD",
  "status": "paid",
  "amount_confirmed": "1",
  "amount_confirming": "0",
  "created_at": 1763512349,
  "updated_at": 1763512573,
  "exception_tags": [],
  "payments": [
    {"id": "pay_9c1e2f3a4b5c", "method": "crypto_transfer", "status": "paid", "currency": "USD",
     "amount": "1", "network": "ETH", "tx_hash": "0xabc...", "paid_amount": "1.000000"}
  ]
}
```

- `payments` 在 completed 和自动退款事件里出现，字段有时是 `method: "Crypto Transfer"`，还多 `paid_currency` 等字段，按可选处理
- `order.expired` 的 `status` 可能是 `expired`（没付）或 `partial_paid`（付了一部分）
- `order.late_payment` 的 `status` 还是 `expired`，看 `amount_confirmed`

## 订阅 payload

扁平，字段 `subscription_id` `merchant_sub_id` `plan_name` `trigger_method` `status` `currency` `amount` `interval_unit` `interval_count` `payer_email` `current_period_start` `current_period_end` `subscription_end_at` `next_invoice_at` `created_at` `updated_at`，取消时还有 `cancel_reason` `canceled_at`

- `subscription.update`：首期付完变 `active`，或续费成功后周期往后推。用 `current_period_end` 决定服务开到哪天
- `subscription.cancel`：商户取消、用户退订或者没付款被系统取消

## 自动退款 payload

在订单字段基础上加 `event_id` `refunded_amount`（仅 completed）`payments` 和 `auto_refund` 对象，详见 refunds.md

## 充值 payload

见 deposits.md

## 测试

- webhook.cool 给一个临时 HTTPS 地址，看 Infini 实际发了什么
- 本地开发用 ngrok 或 cloudflared 把本机暴露出去
- 卡交易可以用 Card Simulator 触发真实的测试回调
- 本地验签调试 `node scripts/infini.mjs webhook:verify --timestamp T --event-id E --signature S --body-file body.json`
