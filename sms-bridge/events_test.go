package main

import (
	"encoding/json"
	"net/http/httptest"
	"testing"
)

func getEvents(t *testing.T, q string) (string, int64, []Event) {
	w := httptest.NewRecorder()
	eventsHandler(w, httptest.NewRequest("GET", "/events?"+q, nil))
	var r struct {
		Boot   string  `json:"boot"`
		Seq    int64   `json:"seq"`
		Events []Event `json:"events"`
	}
	if json.Unmarshal(w.Body.Bytes(), &r) != nil {
		t.Fatal(w.Body.String())
	}
	return r.Boot, r.Seq, r.Events
}

func TestEventsCursor(t *testing.T) {
	addEvent(Event{Kind: "sms", Number: "10086", Body: "old"})
	boot, seq, ev := getEvents(t, "")
	if len(ev) != 0 {
		t.Fatal("history must not replay without cursor")
	}
	addEvent(Event{Kind: "call", Number: "123"})
	_, seq2, ev := getEvents(t, "boot="+boot+"&after="+itoa(seq))
	if len(ev) != 1 || ev[0].Kind != "call" || seq2 != seq+1 {
		t.Fatalf("got %+v", ev)
	}
	_, _, ev = getEvents(t, "boot=stale&after=999")
	if len(ev) != 2 {
		t.Fatalf("bridge restart should deliver this boot's events, got %d", len(ev))
	}
}
func itoa(n int64) string { b, _ := json.Marshal(n); return string(b) }
