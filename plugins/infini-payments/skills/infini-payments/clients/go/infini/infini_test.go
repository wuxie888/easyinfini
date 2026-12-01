package infini

import (
	"encoding/json"
	"errors"
	"os"
	"testing"
)

type vectors struct {
	KeyID     string `json:"key_id"`
	Timestamp string `json:"timestamp"`
	Nonce     string `json:"nonce"`
	Cases     []struct {
		Name, Method, Target, Body string
		SigningString             string `json:"signing_string"`
		Digest, Authorization     string
	} `json:"cases"`
	Webhook struct {
		Secret, Timestamp, Signature, Body string
		EventID                            string `json:"event_id"`
	} `json:"webhook"`
}

func load(t *testing.T) vectors {
	var v vectors
	raw, err := os.ReadFile("../../../tests/vectors.json")
	if err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(raw, &v); err != nil {
		t.Fatal(err)
	}
	return v
}

func TestSign(t *testing.T) {
	v := load(t)
	pemBytes, _ := os.ReadFile("../../../tests/test-private.pem")
	key, err := LoadPrivateKey(pemBytes)
	if err != nil {
		t.Fatal(err)
	}
	for _, c := range v.Cases {
		h, s := SignHeaders(key, v.KeyID, c.Method, c.Target, []byte(c.Body), v.Timestamp, v.Nonce)
		if s != c.SigningString || h.Get("Authorization") != c.Authorization || h.Get("Digest") != c.Digest {
			t.Errorf("sign %s mismatch", c.Name)
		}
	}
}

func TestWebhook(t *testing.T) {
	w := load(t).Webhook
	if !VerifyWebhook(w.Secret, w.Timestamp, w.EventID, w.Signature, []byte(w.Body)) {
		t.Error("valid webhook rejected")
	}
	if VerifyWebhook(w.Secret, w.Timestamp, w.EventID, w.Signature, []byte(w.Body+" ")) {
		t.Error("tampered webhook accepted")
	}
	if VerifyWebhook("x", w.Timestamp, w.EventID, w.Signature, []byte(w.Body)) {
		t.Error("wrong secret accepted")
	}
}

func TestUnwrap(t *testing.T) {
	var out map[string]any
	if err := Unwrap(200, []byte(`{"code":0,"message":"","data":{"order_id":"o1"}}`), &out); err != nil || out["order_id"] != "o1" {
		t.Error("envelope", err)
	}
	out = nil
	if err := Unwrap(200, []byte(`{"order_id":"o2"}`), &out); err != nil || out["order_id"] != "o2" {
		t.Error("bare", err)
	}
	var e *Error
	if err := Unwrap(200, []byte(`{"code":30003,"message":"x","data":null}`), nil); !errors.As(err, &e) || e.Retryable {
		t.Error("biz error on 200", err)
	}
	if err := Unwrap(409, []byte(`{"code":108015,"message":"x","data":{"error":"payout_submission_in_progress","retryable":true}}`), nil); !errors.As(err, &e) || !e.Retryable || e.ErrorName != "payout_submission_in_progress" {
		t.Error("retryable hint", err)
	}
}
