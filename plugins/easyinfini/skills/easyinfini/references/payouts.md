# 付款和资金管理

这些接口会把钱转出去，链上转账撤不回来。写代码和执行前都按下面的「安全要求」来

## 选哪个

| 付给谁 | 接口 | 币 | 到账 | 手续费 |
|---|---|---|---|---|
| 外部钱包（用户提现 退款 返佣 供应商） | `POST /v2/funds/withdraw` | USDT USDC，可从 USD 余额扣 | 异步 | 有，按链和币查 |
| 另一个 Infini 账户 | `POST /v2/funds/internal-transfer` | USDT USDC USD 同币种 | 立即 | 无 |
| 银行账户 | `POST /v2/payouts` | 只有 USD，走 SWIFT | 异步 | 服务费 + 银行费 |
| 自己账户内换币 | `POST /v2/funds/swap` | USDT USDC USD 互换 | 立即 | 汇率费 |

## 安全要求

- 资金 Key 单独一把，只给 `fund.withdraw` `payout.*`，绑固定出口 IP。网站前台服务器拿不到这把 Key
- 用户发起的提现先进本地审核队列，设单笔和每日上限，超过的人工审批。不要让网站请求直接触发转账
- 调接口前先在本地落库 `request_id`（UUID）和完整参数，状态记成「已提交」
- 超时或 5xx 不代表失败。用同一个 `request_id` 和完全相同的参数重试，或者先查状态。换新 ID 重试会付两次
- 一个 `request_id` 只用于一笔，绝对不要换金额或地址复用
- 地址由谁提供就由谁负责。提现前校验地址格式和链是否匹配，最好让用户二次确认
- Agent 帮人操作时：先展示环境、金额、币、链、地址，等用户明确确认再执行。CLI 不加 `--yes` 只预览

## 资金接口 `/v2/funds`

全部需要 `fund.withdraw` 和 IP 白名单。返回 `{code,message,data}`，业务失败可能是 HTTP 200 + 非零 code

### 查余额 `GET /v2/funds/balances`

```json
{"available_balance_usdt":"120.50","available_balance_usdc":"75.25","available_balance_usd":"1000.00"}
```

只有可用余额。没有这个币或没开 USD 现金账户时返回 `"0"`

### 提现手续费 `GET /v2/funds/withdraw/fees`

返回当前开放的链和币，以及 `withdraw_fee`（按该币计价）。提现前先调，不要写死

### 提现 `POST /v2/funds/withdraw`

| 字段 | 必填 | 说明 |
|---|---|---|
| `request_id` | 否 | UUID 幂等键。不传就没有幂等保护，一定要传 |
| `chain` | 是 | 大写，比如 `TRON` `ETHEREUM` `ARBITRUM`，取自 fees 接口 |
| `token_type` | 是 | `USDT` `USDC` |
| `source_currency` | 否 | 默认同 `token_type`。设成 `USD` 从美元现金账户扣，自动换汇 |
| `amount` | 是 | 从账户最多扣多少。第 6 位小数之后直接截断，USD 最多 2 位。至少 1，且要大于手续费 |
| `wallet_address` | 是 | 目标地址 |
| `note` | 否 | 备注 |

返回 `request_id` `status` `is_duplicate`。重复提交 `is_duplicate: true` 并返回已有那笔的状态

注意 `amount` 是总扣款，对方到账是 `actual_amount`，等于扣款减 gas 再减换汇费。要对方准确收到 X，得自己把手续费加上去

### 查提现 `GET /v2/funds/withdraw/status?request_id=...`

返回 `status`（`pending` `processing` `completed` `failed`）`amount`（总扣款）`actual_amount`（上链金额）`transaction_hash` `chain` `token_type` `source_currency` `gas_fee` `gas_fee_currency` `fx_fee` `fx_fee_currency` `fee_paid_by`。`fee` 是旧字段，用 `gas_fee`

批量 `POST /v2/funds/withdraw/status/batch` body `start_time` `end_time`（Unix 秒，闭区间）`page` `page_size`（最大 100），按创建时间倒序，返回 `withdrawals` `total` `total_pages`

### 内部转账 `POST /v2/funds/internal-transfer`

| 字段 | 必填 | 说明 |
|---|---|---|
| `request_id` | 否 | UUID，一定要传 |
| `recipient_uid` | 是 | 对方 Infini UID，不能是自己 |
| `token_type` | 是 | `USDT` `USDC` `USD` |
| `source_currency` | 否 | 必须等于 `token_type` |
| `amount` | 是 | USDT USDC 最多 6 位小数，USD 最多 2 位 |
| `note` | 否 | 备注 |

成功即 `status: completed`。提现到 Infini 内部地址会报 30022，要改用这个

错误：10005 找不到收款方、10030 转出方 Owner 处于转账保护、20012 余额不足、30005 超限额、30015 被限制内部转账

### 换币 `POST /v2/funds/swap`

| 字段 | 必填 | 说明 |
|---|---|---|
| `request_id` | 是 | UUID |
| `source_currency` `target_currency` | 是 | `USDC` `USDT` `USD`，不能相同。涉及 USD 要先开 USD 现金账户 |
| `amount` | 是 | 源币总扣款，含汇率费 |
| `min_output_amount` | 否 | 最少到账，不够就不成交。不传接受执行价，传 0 表示不设下限 |

返回 `output_amount` `price` `fx_fee` `fx_fee_currency` `is_duplicate`。到账 = 按目标币精度截断((amount - fx_fee) × price)。同步成交，没有报价锁定

### 资金错误码

| code | HTTP | 说明 |
|---|---|---|
| 30001 | 200 | 代币被提现配置拒绝 |
| 30002 | 200 | 扣款账户不存在 |
| 30003 | 200 | 可用余额不足 |
| 30005 | 200 | 超过当日剩余限额 |
| 30007 | 200 | 低于最低金额，或不够付手续费 |
| 30012 | 200 | 这个链和币没有手续费配置 |
| 30013 | 400 或 200 | 参数不对 |
| 30022 | 200 | 目标是 Infini 内部地址，改用内部转账 |
| 30023 | 200 | 扣掉冻结后余额不足 |
| 30034 | 200 | 用 USD 扣款但没开 USD 现金账户 |
| 80016 | 200 | 暂时拿不到价格，稍后重试 |
| 403 | 403 | 没权限、IP 不对，或这个链和币没开放提现 |

## 法币付款 `/v2/payouts`

从 Infini 的 USD 余额打美元到银行账户，目前只有 SWIFT。需要 `payout.write`（查询要 `payout.read`）和 IP 白名单。API 发起的付款不走后台审批，创建即执行

### 1 报价 `POST /v2/payouts/quotes`

```json
{
  "amount": "1000.00",
  "amount_mode": "receive",
  "fee_paid_by": "PAYER",
  "source_currency": "USD",
  "destination_currency": "USD",
  "destination_country": "HK",
  "payout_type": "swift",
  "destination": {
    "type": "bank_account",
    "account_holder_type": "business",
    "account_holder_name": "Example Ltd",
    "bank_country": "HK",
    "bank_name": "Example Bank",
    "account_number": "123456789",
    "swift_code": "EXAMHKHH",
    "address": {"line1": "1 Example Rd", "city": "Hong Kong", "postal_code": "000000", "country": "HK"}
  }
}
```

金额模式只支持两种组合
- `receive` + `PAYER`：对方准确收到 `amount`，手续费外加。适合付发票
- `send` + `BENEFICIARY`：账户准确扣 `amount`，手续费从里面扣。适合固定预算

`amount` 最多 2 位小数，`sending_amount` 必须大于 100 美元。国家代码 ISO 两位大写，SWIFT 8 或 11 位，账号 4 到 34 位，户名最多 140

返回 `quote_id` `sending_amount`（总扣款，对账用这个）`receiving_amount` `transfer_fee_amount` `bank_fee_amount` `fee_rate_decimal` `rate` `billing`（明细）`destination`（账号已脱敏）`expires_at`

Quote 不冻结余额，过期作废。收款资料绑定在 quote 上，改任何东西都要重新报价

### 2 创建 `POST /v2/payouts`

| 字段 | 必填 | 说明 |
|---|---|---|
| `client_reference_id` | 是 | 你的付款单号，幂等键，`[A-Za-z0-9._-]` 1 到 64 位 |
| `quote_id` | 是 | 未过期的报价 |
| `purpose_code` | 是 | 付款用途代码，可选值文档没列，找 Infini 要 |
| `statement_reference` | 否 | 银行附言，最多 35 |

返回完整付款对象 `payout_id` `status` `is_duplicate` 等。`processing` 只表示已开始执行，不代表到账

- 同一组织同一时刻只能有一笔在提交，冲突返回 108015，随机退避后用同一个 `client_reference_id` 重试
- 同一个 `client_reference_id` 配不同内容会报 108012
- 完整银行账号不要写进日志、URL、`client_reference_id`、附言

### 3 查询

- `GET /v2/payouts/{payout_id}`
- `POST /v2/payouts/status/batch` body `start_time` `end_time` `page` `page_size`

状态 `processing` `completed` `failed`。`completed` 之后对方银行仍可能退汇：状态不变，`return` 对象里给出 `returned_amount` `refund_amount`（实际退回余额）`retained_fee` `returned_at`。对账要看 `return`

### 付款错误码

付款页用 108 号段，错误码汇总页写的是另一套（40302 409xx 422xx），以 `data.error` 为准分支

| HTTP | code | data.error | 重试 | 说明 |
|---|---|---|---|---|
| 400 | 30013 | invalid_parameter | 否 | 看 `data.field` |
| 403 | 108010 | payout_source_account_not_found | 否 | 没有 USD 付款账户 |
| 404 | 404 | resource_not_found | 否 | quote 或 payout 不存在 |
| 409 | 108011 | payout_source_account_invalid | 否 | 账户配置不一致 找支持 |
| 409 | 108012 | idempotency_conflict | 否 | 单号被别的内容用过 |
| 409 | 108013 | quote_already_used | 否 | 重新报价 |
| 409 | 108014 | quote_not_active | 否 | 重新报价 |
| 409 | 108015 | payout_submission_in_progress | 是 | 退避重试 |
| 422 | 108001 | invalid_fee_mode | 否 | 金额模式组合不支持 |
| 422 | 108002 | quote_expired | 是 | 重新报价，别再用旧 quote |
| 422 | 108003 | quote_unavailable | 是 | 稍等重新报价 |
| 422 | 108004 | amount_exceeds_limit | 否 | 金额太大 |
| 422 | 108005 | amount_too_small | 否 | 要大于 100 美元 |
| 422 | 108006 | insufficient_balance | 否 | 余额不足 |
| 422 | 108007 | daily_limit_exceeded | 否 | 超每日限额 |
| 503 | 108009 | payout_service_unavailable | 是 | 用同一单号稍后重试 |
| 500 | 500 | internal_error | 是 | 持续出现带 Request ID 找支持 |

## 企业卡 `/v2/cards`

和收付款关系不大，需要时看官方 https://developer.infini.money/zh/docs/en/card-api 和卡 API 的 OpenAPI 定义。要点：卡 ID 用接口返回的内部 `id`；`card.create` `card.reveal` 必须绑 IP；卡号 CVV 不能落日志
