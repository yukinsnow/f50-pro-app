package main

// Push event source: new incoming SMS, incoming call ringing, missed/rejected calls.
// The cloud console long-polls GET /events?boot=<id>&after=<seq>&wait=<sec> and turns events into Web Push.
// Baselines are taken at startup, so history is never replayed as new notifications.

import (
	"crypto/rand"
	"encoding/hex"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

type Event struct {
	Seq    int64  `json:"seq"`
	Kind   string `json:"kind"` // sms | call | missed
	Number string `json:"number"`
	Body   string `json:"body,omitempty"`
	At     int64  `json:"at"`
}

var (
	evMu     sync.Mutex
	evCond   = sync.NewCond(&evMu)
	evList   []Event
	evSeq    int64
	evBoot   string
	callLine = regexp.MustCompile(`(?m)^\s*mCallState=(\d+)\s*$`)
	callNum  = regexp.MustCompile(`(?m)^\s*mCallIncomingNumber=(.*)$`)
	logRow   = regexp.MustCompile(`_id=(\d+), number=(.*?), date=(\d+), type=(\d+)`)
)

func init() {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	evBoot = hex.EncodeToString(b)
}

func addEvent(e Event) {
	evMu.Lock()
	evSeq++
	e.Seq = evSeq
	if e.At == 0 {
		e.At = time.Now().UnixMilli()
	}
	evList = append(evList, e)
	if len(evList) > 100 {
		evList = evList[len(evList)-100:]
	}
	evMu.Unlock()
	evCond.Broadcast()
}

// ringing returns (true, number) if any phone reports CALL_STATE_RINGING.
func ringing() (bool, string, error) {
	out, e := androidCommand("dumpsys telephony.registry | grep -E 'mCallState=|mCallIncomingNumber='")
	if e != nil {
		return false, "", e
	}
	states := callLine.FindAllStringSubmatch(out, -1)
	nums := callNum.FindAllStringSubmatch(out, -1)
	for i, s := range states {
		if s[1] == "1" {
			n := ""
			if i < len(nums) {
				n = strings.TrimSpace(nums[i][1])
			}
			return true, n, nil
		}
	}
	return false, "", nil
}

type callRow struct {
	id      int64
	number  string
	date    int64
	callTyp string
}

func callLog() ([]callRow, error) {
	out, e := androidCommand("content query --uri content://call_log/calls --projection _id:number:date:type --sort '_id DESC LIMIT 10'")
	if e != nil {
		return nil, e
	}
	rows := []callRow{}
	for _, m := range logRow.FindAllStringSubmatch(out, -1) {
		id, _ := strconv.ParseInt(m[1], 10, 64)
		d, _ := strconv.ParseInt(m[3], 10, 64)
		rows = append(rows, callRow{id, m[2], d, m[4]})
	}
	return rows, nil
}

func watchEvents() {
	var lastSms int = -1
	var lastCall int64 = -1
	wasRinging := false
	tick := 0
	for {
		// Incoming call state: every 2 s.
		if r, n, e := ringing(); e == nil {
			if r && !wasRinging {
				addEvent(Event{Kind: "call", Number: n})
			}
			wasRinging = r
		}
		// Missed / rejected calls from the call log: every 10 s.
		if tick%5 == 0 {
			if rows, e := callLog(); e == nil {
				max := lastCall
				for i := len(rows) - 1; i >= 0; i-- {
					c := rows[i]
					if lastCall >= 0 && c.id > lastCall && (c.callTyp == "3" || c.callTyp == "5") {
						addEvent(Event{Kind: "missed", Number: c.number, At: c.date})
					}
					if c.id > max {
						max = c.id
					}
				}
				if max < 0 {
					max = 0
				}
				lastCall = max
			}
		}
		// New received SMS from the vendor store (same source as the SMS page): every 6 s.
		if tick%3 == 0 {
			if items, e := list(); e == nil {
				max := lastSms
				for i := len(items) - 1; i >= 0; i-- {
					m := items[i]
					if lastSms >= 0 && m.ID > lastSms && m.Direction == "received" {
						body := []rune(m.Body)
						if len(body) > 300 {
							body = body[:300]
						}
						addEvent(Event{Kind: "sms", Number: m.From, Body: string(body), At: m.Time})
					}
					if m.ID > max {
						max = m.ID
					}
				}
				if max < 0 {
					max = 0
				}
				lastSms = max
			}
		}
		tick++
		time.Sleep(2 * time.Second)
	}
}

func eventsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	q := r.URL.Query()
	after, e := strconv.ParseInt(q.Get("after"), 10, 64)
	if e != nil {
		after = -1
	}
	wait, _ := strconv.Atoi(q.Get("wait"))
	if wait < 0 || wait > 30 {
		wait = 0
	}
	deadline := time.Now().Add(time.Duration(wait) * time.Second)
	evMu.Lock()
	// Unknown boot or no cursor: return only the current cursor, never replay history.
	if q.Get("boot") != evBoot && q.Get("boot") != "" {
		after = 0 // bridge restarted: everything in this boot happened after the cloud last looked
	} else if q.Get("boot") == "" || after < 0 {
		after = evSeq
		wait = 0
	}
	for evSeq <= after && time.Now().Before(deadline) {
		t := time.AfterFunc(time.Until(deadline), func() { evCond.Broadcast() })
		evCond.Wait()
		t.Stop()
	}
	out := []Event{}
	for _, ev := range evList {
		if ev.Seq > after {
			out = append(out, ev)
		}
	}
	seq := evSeq
	evMu.Unlock()
	respond(w, map[string]any{"boot": evBoot, "seq": seq, "events": out}, 200)
}
