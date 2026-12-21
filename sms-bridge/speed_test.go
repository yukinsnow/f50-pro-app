package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os/exec"
	"strings"
	"testing"
)

func TestSpeedHistoryAndDelete(t *testing.T) {
	oldBase, oldCurl := base, speedCurl
	defer func() { base = oldBase; speedCurl = oldCurl }()
	base = t.TempDir()
	p, e := exec.LookPath("curl")
	if e != nil {
		t.Skip("curl unavailable")
	}
	speedCurl = p
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == "POST" {
			_, _ = io.Copy(io.Discard, r.Body)
			fmt.Fprint(w, "ok")
		} else {
			fmt.Fprint(w, strings.Repeat("x", 500000))
		}
	}))
	defer srv.Close()
	w := httptest.NewRecorder()
	speedHandler(w, httptest.NewRequest("POST", "/speed/run", strings.NewReader(`{"downloadUrl":"`+srv.URL+`","uploadUrl":"`+srv.URL+`"}`)))
	if w.Code != 200 {
		t.Fatal(w.Body.String())
	}
	var v SpeedRecord
	_ = json.Unmarshal(w.Body.Bytes(), &v)
	if v.Up <= 0 || v.Down <= 0 {
		t.Fatal(v)
	}
	if len(speedHistory()) != 1 {
		t.Fatal("missing history")
	}
	w = httptest.NewRecorder()
	speedHandler(w, httptest.NewRequest("POST", "/speed/delete", strings.NewReader(`{"id":"`+v.ID+`"}`)))
	if w.Code != 200 || len(speedHistory()) != 0 {
		t.Fatal("delete failed")
	}
}
func TestSpeedURLValidation(t *testing.T) {
	for _, s := range []string{"file:///etc/passwd", "https://user:pass@example.org/", "abc", "http://"} {
		if validSpeedURL(s) {
			t.Fatal(s)
		}
	}
}
