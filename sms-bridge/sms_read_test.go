package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func readRequest(method, body string) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	handler(w, httptest.NewRequest(method, "/sms/read", strings.NewReader(body)))
	return w
}

func TestReadBoundary(t *testing.T) {
	if got := readRequest("GET", ""); got.Code != 405 {
		t.Fatal(got.Code)
	}
	for _, body := range []string{`{}`, `{"ids":[]}`, `{"ids":[0]}`, `{"ids":[-1]}`, `{"ids":["1;2;"]}`, `{"ids":[1.5]}`, `{"ids":[1]}{}`, `{"ids":[` + strings.Repeat("1,", 100) + `1]}`, `{"ids":[1]}` + strings.Repeat(" ", 8193)} {
		if got := readRequest("POST", body); got.Code != 400 {
			t.Fatalf("invalid body length %d status %d", len(body), got.Code)
		}
	}
}

func TestSetMessageRead(t *testing.T) {
	for _, mode := range []string{"deferred", "already-read", "sent", "unknown", "reject", "not-committed", "missing-on-readback"} {
		t.Run(mode, func(t *testing.T) {
			writes, checks := 0, 0
			oldGateway, oldClient := gateway, client
			defer func() { gateway, client = oldGateway, oldClient }()
			srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
				_ = r.ParseForm()
				if r.Method == http.MethodPost {
					writes++
					if r.Form.Get("goformId") != "SET_MSG_READ" || r.Form.Get("msg_id") != "21;22;" || r.Form.Get("tag") != "0" || r.Form.Get("AD") != hash(hash("v1")+"rd") {
						t.Error("unexpected device command or IDs")
					}
					if mode == "reject" {
						fmt.Fprint(w, `{"result":"failure"}`)
					} else {
						fmt.Fprint(w, `{"result":"success"}`)
					}
					return
				}
				switch r.Form.Get("cmd") {
				case "loginfo,LD,login_lock_time":
					fmt.Fprint(w, `{"loginfo":"ok"}`)
				case "RD,wa_inner_version,cr_version":
					fmt.Fprint(w, `{"RD":"rd","wa_inner_version":"v","cr_version":"1"}`)
				case "sms_data_total":
					tag := 1
					if writes > 0 {
						checks++
						if mode == "missing-on-readback" {
							fmt.Fprint(w, `{"messages":[]}`)
							return
						}
						if mode == "deferred" && checks > 1 {
							tag = 0
						}
					}
					// 20 already read, 23 outgoing, 24 unrelated, 25 arrived during the write.
					fmt.Fprintf(w, `{"messages":[{"id":20,"tag":0},{"id":21,"number":"A","tag":%d},{"id":22,"number":"A","tag":%d},{"id":23,"tag":2},{"id":24,"number":"B","tag":1}`, tag, tag)
					if writes > 0 {
						fmt.Fprint(w, `,{"id":25,"number":"A","tag":1}`)
					}
					fmt.Fprint(w, `]}`)
				default:
					t.Error("unexpected request")
				}
			}))
			defer srv.Close()
			gateway, client = srv.URL, srv.Client()
			body := `{"ids":[20,21,22,21]}`
			switch mode {
			case "already-read":
				body = `{"ids":[20]}`
			case "sent":
				body = `{"ids":[21,23]}`
			case "unknown":
				body = `{"ids":[21,500]}`
			}
			got := readRequest("POST", body)
			var out struct {
				OK     bool
				Unread int
				Error  string
			}
			if e := json.Unmarshal(got.Body.Bytes(), &out); e != nil {
				t.Fatal(e)
			}
			switch mode {
			case "deferred":
				if got.Code != 200 || !out.OK || out.Unread != 2 || checks != 2 || writes != 1 {
					t.Fatal(got.Code, out, checks, writes)
				}
			case "already-read":
				if got.Code != 200 || !out.OK || out.Unread != 3 || writes != 0 {
					t.Fatal(got.Code, out, writes)
				}
			default:
				wantWrites := 1
				if mode == "sent" || mode == "unknown" {
					wantWrites = 0
				}
				if got.Code == 200 || out.OK || out.Error == "" || writes != wantWrites {
					t.Fatal(got.Code, out, writes)
				}
			}
		})
	}
}

func TestReadAcrossFullB28Inbox(t *testing.T) {
	oldGateway, oldClient := gateway, client
	defer func() { gateway, client = oldGateway, oldClient }()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" || r.URL.Query().Get("cmd") != "sms_data_total" || r.URL.Query().Get("data_per_page") != "500" {
			t.Error("expected a full-store query, not a write or a truncated page")
			http.Error(w, "unexpected request", 400)
			return
		}
		fmt.Fprint(w, `{"messages":[`)
		for id := 150; id > 1; id-- {
			fmt.Fprintf(w, `{"id":%d,"tag":1},`, id)
		}
		fmt.Fprint(w, `{"id":1,"tag":0}]}`)
	}))
	defer srv.Close()
	gateway, client = srv.URL, srv.Client()
	items, err := list()
	if err != nil || len(items) != 150 || unreadCount(items) != 149 {
		t.Fatal(len(items), unreadCount(items), err)
	}
	// The oldest, already-read ID must be visible when validating read requests too.
	got := readRequest("POST", `{"ids":[1]}`)
	if got.Code != 200 || !strings.Contains(got.Body.String(), `"unread":149`) {
		t.Fatal(got.Code, got.Body.String())
	}
}
