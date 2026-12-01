# 文档里互相矛盾的地方

2026-11-26 通读官方文档时发现。代码要两边都兼容，拿到测试环境凭据后实测，把结论写回这里

| # | 问题 | 一处写的 | 另一处写的 | 代码怎么处理 | 实测结论 |
|---|---|---|---|---|---|
| 1 | 订单货币 | 指南 USD EUR KWR GBP SGD JPY AUD HKD | OpenAPI USD EUR GBP CAD SGD AUD | 默认只用 USD，其他币种上线前实测 | 待测 |
| 2 | 查单字段名 | 指南 `amount` `currency` `exception_tags` | OpenAPI `order_amount` `order_currency` `exception_tag` | 两套都读 | 待测 |
| 3 | 成功返回结构 | 收单示例直接是业务对象 | 列表说明和 Python 示例是 `{code,message,data}` | 客户端 `unwrap` 两种都兼容 | 失败时确认有外壳，成功待测 |
| 4 | 建单事件名 | 6.9 节 `order.created` | 第 7 章和 payload `order.create` | 两种都认 | 待测 |
| 5 | 异常标签 | 概念页只有 `late` | 示例有 `underpaid` `overpaid` `wrong_currency` | 存成字符串数组，不认识的不报错 | 待测 |
| 6 | 法币付款错误码 | 付款页 108001 到 108099 | 汇总页 40302 409xx 422xx 100014 | 用 `data.error` 分支 | 待测 |
| 7 | 付款查询权限 | 指南只说 `payout.write` | OpenAPI 查询要 `payout.read` | 两个都勾 | 待测 |
| 8 | 订阅首次扣款时间 | 指南有 `first_billing_time` | OpenAPI 请求体没有 | 需要时实测 | 待测 |
| 9 | Webhook 密钥 | 后台叫「Webhook 公钥」 | 实际用法是 HMAC 共享密钥 | 当密码保管 | |
| 10 | Webhook 示例比对 | 官方 Python 用 `!=` | | 用常数时间比较 | |
| 11 | `expires_in` 说明 | 指南写「Unix 秒」 | OpenAPI 写「存活秒数」 | 按秒数传，比如 3600 | 待测 |
| 12 | Webhook 时间戳窗口 | 文档没写 | | 不拒绝旧时间戳，靠 event_id 去重 | 待测重试时 timestamp 是否刷新 |
| 13 | 支付单 订阅需要什么权限 | 文档没写 | | 先勾 `order.create` `order.query` 试 | 待测 |
| 14 | 法币付款 `purpose_code` 可选值 | 文档没列 | | 找 Infini 要 | |
| 15 | 卡支付退款 | 文档没写 | | 问 Infini | |
