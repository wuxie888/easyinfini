# 少付 多付 晚付 和退款

## 能退款的方式

收单接口里没有「对某笔订单退款」的 API。退款只有三条路

| 方式 | 适合 | 怎么做 |
|---|---|---|
| 自动退款 | 少付 多付 晚付 | 后台开启，Infini 自己找付款人要地址并打回去 |
| 提现到客户钱包 | 其他原因退款，比如取消订单 | `POST /v2/funds/withdraw`，要客户提供地址，见 payouts.md |
| 内部转账 | 客户也有 Infini 账户 | `POST /v2/funds/internal-transfer`，免手续费 |

卡支付、Apple Pay、Google Pay 的退款文档里没写，要问 Infini

## 自动退款

默认关闭。后台「异常处理」（Payment Exceptions）里配置

| 设置 | 说明 |
|---|---|
| 仅结算已付清订单 | 总开关。勾上才会自动退款 |
| 退款地址确认期限 | 30 到 90 天，默认 30。从订单 `expires_at` 起算 |
| 少付提醒 | 是否给付款人发少付提醒邮件 |

改了配置立即对未完成订单生效，已经建好的退款单按建单时的期限

| 情况 | 行为 |
|---|---|
| 少付 | 订单过期后，不够的那部分已付款可能被退回 |
| 多付 | 多出来的部分可能被退回，受 gas 和报价缓冲影响 |
| 晚付 | 订单终态后才到的钱，在确认期内可能被退回 |

- Infini 给付款人邮箱发一次性认领链接，让他填同网络同币种的退款地址。所以建单时尽量传 `email`
- 按原币退，网络 gas 从退款里扣，付款人实际收到 `received_amount = refund_amount - gas_fee`
- 金额小于等于 gas 门槛就不退，也不发 Webhook，直接结算给商户
- 期限内没填地址就变成 unclaimed，钱结算给商户
- 退款中和已退的钱不会进商户正常结算
- 不影响正常付清订单的结算

### Webhook

订阅 `auto_refund.completed` 和 `auto_refund.unclaimed`，用 `event_id` 去重

```json
{
  "event": "auto_refund.completed",
  "event_id": "evt_xxx",
  "order_id": "...", "client_reference": "ORDER-10001",
  "amount": "100", "currency": "USD", "status": "partial_paid",
  "amount_confirmed": "50", "amount_confirming": "0",
  "refunded_amount": "50",
  "payments": [{"id": "pay_...", "paid_currency": "USDT", "paid_amount": "30", "network": "TRON", "tx_hash": "..."}],
  "auto_refund": {
    "id": "ref_...", "original_payment_ids": ["pay_..."],
    "reason": "underpayment", "status": "completed",
    "currency": "USDT", "network": "TRON",
    "refund_amount": "50", "gas_fee": "1", "received_amount": "49",
    "refund_address": "T...", "tx_hash": "...",
    "created_at": 1763513400, "completed_at": 1763513573
  }
}
```

- `reason`：`underpayment` `overpayment` `late_payment`
- unclaimed 时 `refund_address` `tx_hash` 为 null，多了 `claim_period_days` `claim_deadline`，没有 `refunded_amount`

网站侧处理
- completed：订单记一笔「已退款 X」，给客服看，不要再发货
- unclaimed：这笔钱留给商户了，要不要补发货或人工联系由业务定

## 异常标签

订单的 `exception_tag(s)` 用来给客服、风控、财务看，不改变订单状态，可以同时有多个

文档明确定义的只有 `late`。示例里还出现过 `underpaid` `overpaid` `wrong_currency`。代码按字符串数组存下来，不要因为没见过的标签报错
