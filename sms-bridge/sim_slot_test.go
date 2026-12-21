package main

import (
	"net/http/httptest"
	"testing"
)

func TestSimSlotRejectUnsafeRequests(t *testing.T) {
	for _, v := range []struct {
		method, path string
		code         int
	}{{"GET", "/sim-slot?slot=12", 405}, {"POST", "/sim-slot?slot=3", 400}, {"POST", "/sim-slot?slot=12%3Brm", 400}, {"POST", "/sim-slot", 400}} {
		r := httptest.NewRequest(v.method, v.path, nil)
		w := httptest.NewRecorder()
		simSlotHandler(w, r)
		if w.Code != v.code {
			t.Fatalf("%s: got %d", v.path, w.Code)
		}
	}
}
