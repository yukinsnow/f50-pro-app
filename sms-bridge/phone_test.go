package main

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestPhoneRejectsInvalidNumbers(t *testing.T) {
	for _, n := range []string{"", "123;reboot", "$(id)", "10099&x=1"} {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("POST", "/phone/dial", strings.NewReader(`{"number":"`+n+`"}`))
		phoneHandler(w, r)
		if w.Code != 400 {
			t.Fatalf("invalid number accepted: %s", n)
		}
	}
}
func TestPhoneMutationNeedsPost(t *testing.T) {
	for _, p := range []string{"/phone/dial", "/phone/hangup"} {
		w := httptest.NewRecorder()
		phoneHandler(w, httptest.NewRequest("GET", p, nil))
		if w.Code != 405 {
			t.Fatalf("GET mutation: %s", p)
		}
	}
}
