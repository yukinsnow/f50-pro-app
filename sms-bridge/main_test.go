package main

import (
	"encoding/base64"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"testing"
	"time"
)

func TestParseFlow(t *testing.T) {
	tests := []struct {
		body       string
		used, left float64
		wantErr    bool
	}{
		{"本月已使用流量1.25GB，剩余48.75GB", 1280, 49920, false},
		{"通用流量剩余100MB；定向流量剩余20GB", -1, 100, false},
		{"已用300MB，已用400MB", -1, -1, true},
		{"已用0MB，剩余50GB", 0, 51200, false},
		{"短信验证码123456，5分钟有效", -1, -1, false},
		{"定向流量剩余10GB", -1, -1, true},
	}
	for _, tt := range tests {
		u, l, e := parseFlow(tt.body)
		if (e != nil) != tt.wantErr {
			t.Errorf("%q error=%v", tt.body, e)
		}
		if e != nil {
			continue
		}
		if tt.used < 0 {
			if u != nil {
				t.Error("unexpected used")
			}
		} else if u == nil || *u != tt.used {
			t.Errorf("used %q %v", tt.body, u)
		}
		if tt.left < 0 {
			if l != nil {
				t.Error("unexpected left")
			}
		} else if l == nil || *l != tt.left {
			t.Errorf("left %q %v", tt.body, l)
		}
	}
}
func TestB28LoginAndSignedSend(t *testing.T) {
	base = t.TempDir()
	_ = atom("admin.json", map[string]string{"password": "test-admin"})
	lastSend = time.Time{}
	seen = map[string]map[string]any{}
	sent := 0
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		w.Header().Set("Content-Type", "application/json")
		if r.Header.Get("Referer") != gateway+"/index.html" || r.Header.Get("X-Requested-With") != "XMLHttpRequest" {
			t.Error("missing required headers")
		}
		if r.Method == "POST" {
			switch r.Form.Get("goformId") {
			case "LOGIN":
				if r.Form.Get("password") != hash(hash("test-admin")+"challenge") {
					t.Error("wrong login challenge hash")
				}
				http.SetCookie(w, &http.Cookie{Name: "JSESSIONID", Value: "test", Path: "/"})
				fmt.Fprint(w, `{"result":0}`)
			case "SEND_SMS":
				sent++
				if r.Form.Get("AD") != hash(hash("F50ProB28"+"MU3356B28")+"rd") {
					t.Error("wrong AD")
				}
				if r.Form.Get("MessageBody") != "6D4B8BD5" || r.Form.Get("encode_type") != "UNICODE" {
					t.Error("wrong encoding")
				}
				fmt.Fprint(w, `{"result":"success"}`)
			}
			return
		}
		switch r.Form.Get("cmd") {
		case "loginfo,LD,login_lock_time":
			fmt.Fprint(w, `{"loginfo":"no","LD":"challenge","login_lock_time":"0"}`)
		case "loginfo":
			if _, e := r.Cookie("JSESSIONID"); e != nil {
				t.Error("cookie missing")
			}
			fmt.Fprint(w, `{"loginfo":"ok"}`)
		case "RD,wa_inner_version,cr_version":
			fmt.Fprint(w, `{"RD":"rd","wa_inner_version":"F50ProB28","cr_version":"MU3356B28"}`)
		case "sms_cmd_status_info":
			fmt.Fprint(w, `{"sms_cmd_status_result":"3"}`)
		case "sms_data_total":
			fmt.Fprintf(w, `{"messages":[{"id":"2","number":"10099","content":%q,"date":"26,11,08,21,20,55,+0800","tag":"2"}]}`, base64.StdEncoding.EncodeToString([]byte("测试")))
		default:
			t.Error("unexpected request", r.Form)
			fmt.Fprint(w, `{}`)
		}
	}))
	defer srv.Close()
	gateway = srv.URL
	jar, _ := cookiejar.New(nil)
	client = &http.Client{Jar: jar, Timeout: time.Second * 2}
	first, e := send("10099", "测试", "test-id")
	if e != nil || first["status"] != "sent" {
		t.Fatal(first, e)
	}
	_, e = send("10099", "测试", "test-id")
	if e != nil || sent != 1 {
		t.Fatal("dedupe failed", sent, e)
	}
	if _, e = send("10099;touch /tmp/bad", "bad", "bad"); e == nil {
		t.Error("invalid recipient accepted")
	}
	items, e := list()
	if e != nil || len(items) != 1 || items[0].Direction != "sent" || items[0].Body != "测试" || items[0].Time != 1794144055000 {
		t.Fatalf("list %#v %v", items, e)
	}
}

func TestCalibrationFreshReplyOnly(t *testing.T) {
	base = t.TempDir()
	_ = atom("admin.json", map[string]string{"password": "test"})
	lastSend = time.Time{}
	submitted := false
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_ = r.ParseForm()
		w.Header().Set("Content-Type", "application/json")
		if r.Form.Get("goformId") == "SEND_SMS" {
			submitted = true
			fmt.Fprint(w, `{"result":"success"}`)
			return
		}
		switch r.Form.Get("cmd") {
		case "loginfo,LD,login_lock_time":
			fmt.Fprint(w, `{"loginfo":"ok"}`)
		case "RD,wa_inner_version,cr_version":
			fmt.Fprint(w, `{"RD":"rd","wa_inner_version":"v","cr_version":"c"}`)
		case "sms_cmd_status_info":
			fmt.Fprint(w, `{"sms_cmd_status_result":"3"}`)
		case "sms_data_total":
			old := fmt.Sprintf(`{"id":"10","number":"10099","content":%q,"date":"26,11,08,10,00,00,+0800","tag":"0"}`, base64.StdEncoding.EncodeToString([]byte("已用99GB")))
			if submitted {
				fresh := fmt.Sprintf(`{"id":"11","number":"10099","content":%q,"date":"26,11,08,10,00,30,+0800","tag":"1"}`, base64.StdEncoding.EncodeToString([]byte("本月已使用流量1GB，剩余49GB")))
				fmt.Fprintf(w, `{"messages":[%s,%s]}`, fresh, old)
			} else {
				fmt.Fprintf(w, `{"messages":[%s]}`, old)
			}
		default:
			fmt.Fprint(w, `{}`)
		}
	}))
	defer srv.Close()
	gateway = srv.URL
	client = &http.Client{Timeout: time.Second * 2}
	calibrate("10099", "QUERY", map[string]any{"usedMB": 0.0, "totalGB": 50.0, "resetDay": 1.0}, "fresh-test")
	j := jobCopy()
	if j["status"] != "done" {
		t.Fatal(j)
	}
	f := loadFlow()
	if f["usedMB"] != 1024.0 || f["source"] != "sms" {
		t.Fatal("wrong calibration", f)
	}
}
