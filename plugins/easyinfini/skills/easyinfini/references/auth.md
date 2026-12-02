# 鉴权 Ed25519 v2

所有 `/v2/*` 商户接口都用这一套。官方 GitHub 上的 infini-skill 还是 HMAC v1，不要照抄

## 环境

| 环境 | API 入口 | 商户后台注册 |
|---|---|---|
| 测试 | `https://openapi-sandbox.infini.money` | `https://home-sandbox.infini.money/auth?auth_account_type=business` |
| 生产 | `https://openapi.infini.money` | `https://www.infini.money/auth?auth_account_type=business` |

两个环境的 Key ID、私钥、Webhook 密钥、支持币种都各自独立

## 拿到凭据

1. 在服务器上生成密钥对 `node scripts/infini.mjs keygen <目录>`
   用 openssl 也行，但 macOS 自带的 LibreSSL 不支持 Ed25519，要用 OpenSSL 3
   ```bash
   umask 077
   openssl genpkey -algorithm ED25519 -out merchant-private.pem
   openssl pkey -in merchant-private.pem -pubout -out merchant-public.pem
   ```
2. 后台「开发者」页面上传公钥（`BEGIN PUBLIC KEY`），勾权限，填服务器出口 IP 白名单
3. 平台返回 32 位 Base58 的 Key ID。它不是密钥，可以放配置文件
4. 私钥是未加密的 PKCS#8 PEM（`BEGIN PRIVATE KEY`）。只放密钥管理服务或服务器上的文件，不进代码仓库、前端、日志
   存进 JSON 或 Secrets Manager 时保留真实换行，不要再做一次 Base64

凭据可以在后台禁用（请求被拒，可恢复）或删除（永久）

## 权限

| 权限 | 管哪些接口 | IP 白名单 |
|---|---|---|
| `order.create` | 建单 重签收银台 token（支付单和订阅文档没写，大概率也要它） | 可选 |
| `order.query` | 查单 订单列表 订阅 invoice checkout | 可选 |
| `merchant_customer.read` | 充值方式 查 Customer 查额度 查地址 | 可选 |
| `merchant_customer.write` | 建或更新 Customer 申请地址 | 可选 |
| `fund.withdraw` | `/v2/funds/*` 全部 包括查余额 | 必填 |
| `payout.write` | 法币付款报价和创建 | 必填 |
| `payout.read` | 法币付款查询（只在 OpenAPI 里写了） | 文档未说明 |
| `card.create` `card.reveal` | 企业卡 | 必填 |

建议拆两把 Key
- 收款 Key 只给 `order.*` 和 `merchant_customer.*`，放网站后端
- 资金 Key 给 `fund.withdraw` `payout.*`，只放一台固定出口 IP 的内部服务，网站服务器拿不到

## 请求头

| 头 | 值 |
|---|---|
| `X-API-Key-ID` | Key ID |
| `X-API-Timestamp` | 当前 Unix 秒，十进制 |
| `X-API-Nonce` | 16 字节安全随机数，Base64URL 无 padding |
| `Digest` | `SHA-256=` + 请求体 SHA-256 的标准 Base64（带 padding）。GET 也要带，算空字节 |
| `Authorization` | `Ed25519 signature="<签名的标准 Base64>"` |
| `Content-Type` | `application/json` |

不用 `Date` 头，也不用旧的 `Signature keyId=...`

## 签名串

7 行用 `\n` 连接，最后一行后面也要有 `\n`

```text
INFINI-OPENAPI-V2
{key_id}
{大写方法}
{路径加原始查询串 例如 /v2/acquiring/order?order_id=ord-123}
{timestamp}
{nonce}
SHA-256={body 摘要}
```

- 直接对 UTF-8 字节做 Ed25519，不是 Ed25519ph，也不要先 hash
- 路径不含协议和域名。签名后不能再改查询参数顺序或编码
- JSON 只序列化一次，用同一份字节算摘要和发送。服务端不会重新序列化
- 时间误差 ±300 秒，服务器要开 NTP
- 每次请求（包括重试）都要新的 timestamp、nonce、签名。业务幂等靠 `request_id`，不靠 nonce

## 现成客户端

`clients/` 下五种语言，签名都用同一组向量测过（`tests/run_all.sh`）

| 语言 | 文件 | 依赖 |
|---|---|---|
| Node 18+ | `clients/node/infini.mjs` | 无 |
| Python 3.9+ | `clients/python/infini_client.py` | `cryptography` |
| Go 1.21+ | `clients/go/infini/infini.go` | 无 |
| PHP 7.4+ | `clients/php/InfiniClient.php` | ext-sodium ext-curl（默认都有） |
| Java 17+ | `clients/java/InfiniClient.java` | 无，JSON 用项目自己的库 |

其他语言照签名串自己实现，然后用 `tests/vectors.json` 对一遍：固定私钥 `tests/test-private.pem`、固定 timestamp 和 nonce，Authorization 必须逐字节一致

每个客户端都提供
- `path(路径, 参数)` 拼查询串，签名和发送用它的返回值
- `call(方法, 路径, 数据)` 发请求、检查 HTTP 状态和业务码、返回 `data`
- `verifyWebhook(...)` 验 Webhook

## 返回结构

失败时实测是 `{"code":401,"message":"Ed25519 authentication failed","data":null}`

成功时文档大多写成 `{"code":0,"message":"","data":{...}}`，但收单章节的示例直接给业务对象。客户端两种都兼容：有 `code` 就检查 `code==0` 并取 `data`，没有就当业务对象本身

一定要同时看 HTTP 状态和 `code`。资金类接口业务失败会返回 HTTP 200 加非零 `code`

## 鉴权错误

| HTTP | 原因 |
|---|---|
| 401 | Key 不存在或已禁用、签名不对、时间超差、nonce 重复、Digest 不对 |
| 403 | 签名对了，但权限没勾或 IP 不在白名单 |
| 429 | 限流 默认每个 Key 每分钟 600 次 |

401 排查顺序：服务器时间 → 签的路径和实际发送的路径（包括查询串）是否一致 → 签的 body 和发的 body 是否同一份字节 → 签名串最后有没有换行 → Key ID 和私钥是否同一个环境

## 旧 HMAC v1

只剩 `/v1/acquiring` 下的建单、查单、订单列表、重签 token 还能用，属于迁移期，截止日期看后台通知。新接入一律 v2。换 v2 要重新上传公钥拿新 Key ID，只改路径不够
