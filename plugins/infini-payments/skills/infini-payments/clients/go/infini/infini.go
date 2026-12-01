// Package infini is an Infini merchant API client (Ed25519 v2) and webhook verifier.
// Standard library only. Backend only.
//
//	client, _ := infini.NewClient(origin, keyID, privateKeyPEM)
//	var order map[string]any
//	err := client.Call(ctx, "POST", "/v2/acquiring/order", map[string]any{"request_id": rid, "amount": "100"}, &order)
//	err = client.Call(ctx, "GET", infini.Path("/v2/acquiring/order", url.Values{"order_id": {id}}), nil, &order)
package infini

import (
	"bytes"
	"context"
	"crypto/ed25519"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

const protocol = "INFINI-OPENAPI-V2"
const base58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

// Error is an HTTP or business failure. Retryable is a hint.
type Error struct {
	HTTPStatus int
	Code       any
	Message    string
	ErrorName  string
	Retryable  bool
	Body       []byte
}

func (e *Error) Error() string {
	return fmt.Sprintf("infini error http=%d code=%v message=%s", e.HTTPStatus, e.Code, e.Message)
}

func LoadPrivateKey(data []byte) (ed25519.PrivateKey, error) {
	block, rest := pem.Decode(bytes.TrimSpace(data))
	if block == nil || block.Type != "PRIVATE KEY" || len(block.Headers) != 0 || len(bytes.TrimSpace(rest)) != 0 {
		return nil, fmt.Errorf("expected one unencrypted PKCS#8 PEM block: BEGIN PRIVATE KEY")
	}
	parsed, err := x509.ParsePKCS8PrivateKey(block.Bytes)
	if err != nil {
		return nil, fmt.Errorf("invalid PKCS#8 private key: %w", err)
	}
	key, ok := parsed.(ed25519.PrivateKey)
	if !ok {
		return nil, fmt.Errorf("private key must be Ed25519")
	}
	return key, nil
}

func NewNonce() (string, error) {
	b := make([]byte, 16)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

// SignHeaders is the pure signing function, used by tests.
func SignHeaders(key ed25519.PrivateKey, keyID, method, target string, body []byte, timestamp, nonce string) (http.Header, string) {
	sum := sha256.Sum256(body)
	digest := "SHA-256=" + base64.StdEncoding.EncodeToString(sum[:])
	payload := strings.Join([]string{protocol, keyID, strings.ToUpper(method), target, timestamp, nonce, digest}, "\n") + "\n"
	sig := base64.StdEncoding.EncodeToString(ed25519.Sign(key, []byte(payload)))
	h := http.Header{}
	h.Set("X-API-Key-ID", keyID)
	h.Set("X-API-Timestamp", timestamp)
	h.Set("X-API-Nonce", nonce)
	h.Set("Digest", digest)
	h.Set("Authorization", `Ed25519 signature="`+sig+`"`)
	h.Set("Content-Type", "application/json")
	return h, payload
}

// Path builds an escaped request target. Sign and send exactly this string.
func Path(path string, params url.Values) string {
	if len(params) == 0 {
		return path
	}
	return path + "?" + params.Encode()
}

type Client struct {
	origin string
	keyID  string
	key    ed25519.PrivateKey
	http   *http.Client
}

func NewClient(origin, keyID string, privateKeyPEM []byte) (*Client, error) {
	base, err := url.Parse(origin)
	if err != nil || base.Scheme != "https" || base.Host == "" || base.User != nil ||
		base.RawQuery != "" || base.Fragment != "" || (base.Path != "" && base.Path != "/") {
		return nil, fmt.Errorf("expected an HTTPS API origin")
	}
	if len(keyID) != 32 {
		return nil, fmt.Errorf("expected a 32-character Base58 Key ID")
	}
	for _, c := range keyID {
		if !strings.ContainsRune(base58, c) {
			return nil, fmt.Errorf("expected a Base58 Key ID")
		}
	}
	key, err := LoadPrivateKey(privateKeyPEM)
	if err != nil {
		return nil, err
	}
	return &Client{origin: strings.TrimRight(origin, "/"), keyID: keyID, key: key,
		http: &http.Client{Timeout: 15 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		}}}, nil
}

// Do sends one signed request with the exact body bytes. Caller closes resp.Body.
func (c *Client) Do(ctx context.Context, method, target string, body []byte) (*http.Response, error) {
	if !strings.HasPrefix(target, "/v2/") || strings.Contains(target, "#") {
		return nil, fmt.Errorf("expected an escaped /v2/ path and raw query")
	}
	for _, ch := range target {
		if ch <= 32 || ch >= 127 {
			return nil, fmt.Errorf("target must be escaped ASCII")
		}
	}
	req, err := http.NewRequestWithContext(ctx, strings.ToUpper(method), c.origin+target, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	if req.URL.RequestURI() != target {
		return nil, fmt.Errorf("request target changed")
	}
	nonce, err := NewNonce()
	if err != nil {
		return nil, err
	}
	h, _ := SignHeaders(c.key, c.keyID, req.Method, target, body, strconv.FormatInt(time.Now().Unix(), 10), nonce)
	req.Header = h
	return c.http.Do(req)
}

// Call marshals payload (nil for GET), sends, checks HTTP status and business
// code, and decodes `data` (or the bare body when there is no envelope) into out.
func (c *Client) Call(ctx context.Context, method, target string, payload any, out any) error {
	var body []byte
	if payload != nil {
		var err error
		if body, err = json.Marshal(payload); err != nil {
			return err
		}
	}
	resp, err := c.Do(ctx, method, target, body)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 10<<20))
	if err != nil {
		return err
	}
	return Unwrap(resp.StatusCode, raw, out)
}

func Unwrap(status int, raw []byte, out any) error {
	var env map[string]json.RawMessage
	ok2xx := status >= 200 && status < 300
	if json.Unmarshal(raw, &env) == nil {
		if codeRaw, has := env["code"]; has {
			var code any
			_ = json.Unmarshal(codeRaw, &code)
			if !ok2xx || !(fmt.Sprint(code) == "0") {
				e := &Error{HTTPStatus: status, Code: code, Body: raw,
					Retryable: status == 429 || status >= 500}
				_ = json.Unmarshal(env["message"], &e.Message)
				var d struct {
					Error     string `json:"error"`
					Retryable *bool  `json:"retryable"`
				}
				if json.Unmarshal(env["data"], &d) == nil {
					e.ErrorName = d.Error
					if d.Retryable != nil {
						e.Retryable = *d.Retryable
					}
				}
				return e
			}
			if out != nil && len(env["data"]) > 0 {
				return json.Unmarshal(env["data"], out)
			}
			return nil
		}
	}
	if !ok2xx {
		msg := string(raw)
		if len(msg) > 300 {
			msg = msg[:300]
		}
		return &Error{HTTPStatus: status, Message: msg, Body: raw, Retryable: status == 429 || status >= 500}
	}
	if out != nil && len(raw) > 0 {
		return json.Unmarshal(raw, out)
	}
	return nil
}

// VerifyWebhook checks HMAC-SHA256 hex over "{timestamp}.{event_id}.{raw_body}".
// rawBody must be the exact bytes received.
func VerifyWebhook(secret, timestamp, eventID, signature string, rawBody []byte) bool {
	if secret == "" || timestamp == "" || eventID == "" || signature == "" {
		return false
	}
	m := hmac.New(sha256.New, []byte(secret))
	m.Write([]byte(timestamp + "." + eventID + "."))
	m.Write(rawBody)
	expected := hex.EncodeToString(m.Sum(nil))
	given := strings.ToLower(strings.TrimSpace(signature))
	return subtle.ConstantTimeCompare([]byte(expected), []byte(given)) == 1
}
