# 充值到余额 静态地址收款

网站有用户余额，用户先充值再消费，就用这个。每个用户一个长期地址，转多少、转几次都行。前缀 `/v2/merchant-customer`，权限 `merchant_customer.read` `merchant_customer.write`

Infini 这边的 Customer 只用来认人，钱结算进商户的 Infini 余额。用户余额记在你自己的账本里

## 流程

1. `GET /currencies` 查可用的币和网络，以及当前门槛
2. 用户第一次打开充值页 → `POST /customers` 传 `external_user_id`（你的用户 ID），保存 `customer_id`
3. 用户选币和网络 → `POST /addresses` 拿地址，展示地址、网络、门槛
4. 用户转账 → Infini 推 `merchant_customer_deposit.*`
5. 只在 `completed` 时按 `credited_amount` 给用户加余额，用 `deposit_id` 去重

## 接口

| 方法 路径 | 说明 |
|---|---|
| `GET /currencies?asset=&network=` | 可用币种和网络。没有匹配返回 `data: []` |
| `POST /customers` | 建或更新 Customer。新建 201，已存在 200 |
| `GET /customers?external_user_id=` 或 `?customer_id=` | 二选一 |
| `GET /customers/quota` | `limit` 和 `used`，剩余自己算 `max(limit-used,0)` |
| `POST /addresses` | 建或复用地址绑定。新建 201，复用 200 |
| `GET /addresses?customer_id=&asset=&network=` | 三个都必填，不存在返回 47002 |

### Customer

| 字段 | 说明 |
|---|---|
| `external_user_id` | 必填，1 到 80 字符，区分大小写，不能有首尾空格，建了不能改 |
| `name` | 最多 256 |
| `email` | 最多 256，存成小写 |
| `remark` | 最多 500 |

- 同一个 `external_user_id` 重复提交返回同一个 Customer，只更新这次传了的字段。传 `null` 或空串表示清空
- `customer_id` 是 14 位整数，用 int64 存，JS 里也在安全整数范围内
- 额度按 Customer 计数，不按地址。满了建不了新的，但老的还能更新
- 同一用户的资料更新请串行发，并发时后到的旧数据可能覆盖新数据

### 地址

body `customer_id` `asset` `network`，返回 `deposit_address_id` `address` `min_deposit_amount` `created_at`

- 同一用户、同一币、同一网络永远是同一个地址
- 同一用户在 Ethereum BSC Arbitrum Polygon Base 上共用一个 EVM 地址，TRON 上 TRX 和 USDT 共用一个地址
- 用户往已有地址转了另一种支持的币或链（比如申请的是 Ethereum USDT，结果转了 BSC USDC），也会自动识别入账，照常收费
- EVM 地址不能拿来收 TRON 或 Solana
- 超时不等于失败。用同样的 `customer_id` `asset` `network` 重试，平台会恢复原结果，不要换个 Customer 重来
- 47007 表示商户可用钱包用完了，找 Infini 补

## 网络和收费

| 网络 | 币 | 初始门槛（美元等值） | 低于门槛加收 |
|---|---|---|---|
| TRON | USDT TRX | 500 | 1.5 美元 |
| ETHEREUM | USDT USDC ETH | 0.01 | 0.01 美元 |
| BSC | USDT USDC BNB | 0.01 | 0.01 美元 |
| ARBITRUM | USDT USDC | 0.01 | 0.01 美元 |
| POLYGON | USDT USDC | 0.01 | 0.01 美元 |
| BASE | USDT USDC ETH | 0.01 | 0.01 美元 |
| SOLANA | USDT USDC SOL | 0.01 | 0.01 美元 |

测试环境可能返回 `TRON` `SETH` `BSC` 这些测试网编码，以接口为准，测试币不能转到主网地址

- 费用从这笔充值里扣，不扣商户已有余额
- 正常收单费 + 小额费叠加。比如 TRON 充 100 美元、费率 1%，到账约 97.5 美元等值
- `min_deposit_amount` 是按查询时价格把美元门槛换算成原币，价格变了它也变，只用于展示
- 到账币种跟随商户的收单结算设置，可能和用户转的币不一样
- 扣完费净额 ≤ 0 就不结算，但仍会推 `completed`，`credited_amount` 是 `"0"`

产品建议：小额用户别引导到 TRON，充值页写清「TRON 单笔低于 500 美元额外收 1.5 美元」

## 充值状态和 Webhook

| 事件 | 含义 | 能不能加余额 |
|---|---|---|
| `merchant_customer_deposit.confirming` | 认出是谁的钱，等链上确认 | 不能，可以显示「到账中」 |
| `merchant_customer_deposit.confirmed` | 链上确认了，还没入账 | 不能 |
| `merchant_customer_deposit.completed` | 处理完了 | 能，用 `credited_amount` |
| `merchant_customer_deposit.failed` | 链上失败或无效 | 不能 |

还有一个 `blocked` 状态（合规拦截），目前不推送

带外壳 `{id,event,version,occurred_at,data}`，`data` 字段

| 字段 | 说明 |
|---|---|
| `deposit_id` | 充值唯一 ID，去重用它 |
| `transaction_id` | 资金明细 ID，净额大于 0 的 completed 才有 |
| `customer_id` `external_user_id` | 谁的 |
| `asset` `network` `amount` `address` | 用户实际转的币、链、原币金额、地址 |
| `tx_hash` | 链上哈希。一笔哈希可能对应多笔充值，不能当唯一键 |
| `status` | 同上 |
| `credited_amount` `credited_currency` | completed 才有，实际入账，可能是 `"0"` |
| `failure_code` `failure_message` | failed 才有，`CHAIN_EXECUTION_FAILED` `CHAIN_TRANSACTION_INVALID` |
| `created_at` `updated_at` `completed_at` | Unix 秒 |

注意
- 不保证每笔都有 `confirming`，可能直接来 `completed`
- 可能重复、延迟、乱序。收到旧状态不能把已完成的退回去
- 入账：一个数据库事务里写充值记录（`deposit_id` 唯一约束）并加用户余额。零净额也要记一条，方便客服查
- 用户余额币种用 `credited_currency`，不是 `asset`

## 对账

商户后台 Transactions 的 Settlement 详情里能用 Customer ID、External User ID、资金明细 ID 对账。零净额不进资金明细

一直没收到 completed 的充值，保持「处理中」，找 Infini 支持核对

## 错误

| HTTP | code | data.error | 重试 | 处理 |
|---|---|---|---|---|
| 400 | 30013 | invalid_parameter | 否 | 改参数，`data.field` 指出哪个 |
| 400 | 40007 | unsupported_chain_token | 否 | 按 currencies 重新选 |
| 404 | 47001 | customer_not_found | 否 | 检查 ID 和环境 |
| 404 | 47002 | deposit_address_not_found | 否 | 先建地址 |
| 409 | 47003 | customer_limit_exceeded | 否 | 额度满了 |
| 409 | 47007 | address_pool_exhausted | 否 | 找 Infini 补钱包 |
| 409 | 40915 | currency_disabled | 否 | 刷新可用币种 |
| 503 | 47005 | price_unavailable | 是 | 稍后重试 |
| 503 | 47006 | dependency_unavailable | 是 | 用相同字段重试 |
| 500 | 500 | internal_error | 是 | 退避重试 |

按 `code` 或 `data.error` 分支，不要按 `message` 文本
