package main

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"
)

func unreadCount(items []Message) int {
	n := 0
	for _, m := range items {
		if m.Direction == "received" && !m.Read {
			n++
		}
	}
	return n
}

func markReadHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		respond(w, map[string]any{"error": "method"}, http.StatusMethodNotAllowed)
		return
	}
	var in struct {
		IDs []int `json:"ids"`
	}
	b, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
	if err != nil || json.Unmarshal(b, &in) != nil || len(in.IDs) == 0 || len(in.IDs) > 100 {
		respond(w, map[string]any{"error": "请指定 1–100 条短信"}, http.StatusBadRequest)
		return
	}
	for _, id := range in.IDs {
		if id <= 0 {
			respond(w, map[string]any{"error": "短信 ID 无效"}, http.StatusBadRequest)
			return
		}
	}
	n, err := markRead(in.IDs)
	if err != nil {
		respond(w, map[string]any{"ok": false, "error": err.Error()}, http.StatusBadRequest)
		return
	}
	respond(w, map[string]any{"ok": true, "unread": n}, http.StatusOK)
}

// A write is scoped to the rendered IDs, never the entire inbox or even all
// messages from a number (a new one may have arrived since the user opened it).
func pendingInbox(items []Message, ids []int) ([]string, error) {
	inbox := make(map[int]bool)
	for _, m := range items {
		if m.Direction == "received" {
			inbox[m.ID] = m.Read
		}
	}
	var pending []string
	for _, id := range ids {
		read, ok := inbox[id]
		if !ok {
			return nil, errors.New("短信列表已变化，请刷新后重试")
		}
		if !read {
			pending = append(pending, strconv.Itoa(id))
			inbox[id] = true // repeated IDs in one request are harmless
		}
	}
	return pending, nil
}

func markRead(ids []int) (int, error) {
	mu.Lock()
	defer mu.Unlock()
	items, err := listLocked()
	if err != nil {
		return 0, err
	}
	pending, err := pendingInbox(items, ids)
	if err != nil {
		return 0, err
	}
	if len(pending) == 0 {
		return unreadCount(items), nil
	}
	if err = login(); err != nil {
		return 0, err
	}
	ad, err := signedAD()
	if err != nil {
		return 0, err
	}
	// F50 Pro B28 service.js: semicolon-delimited IDs, including the last ';'.
	result, err := get(url.Values{"goformId": {"SET_MSG_READ"}, "msg_id": {strings.Join(pending, ";") + ";"}, "tag": {"0"}, "AD": {ad}}, true)
	if err != nil {
		return 0, err
	}
	if text(result["result"]) != "success" {
		return 0, errors.New("设备拒绝标记已读")
	}
	// Firmware can acknowledge before the store changes. Retry reads only.
	for attempt := 0; attempt < 4; attempt++ {
		if attempt > 0 {
			time.Sleep(time.Duration(attempt) * 200 * time.Millisecond)
		}
		items, err = listLocked()
		if err != nil {
			return 0, err
		}
		pending, err = pendingInbox(items, ids)
		if err != nil {
			return 0, err
		}
		if len(pending) == 0 {
			return unreadCount(items), nil
		}
	}
	return 0, errors.New("设备尚未确认已读，请刷新后重试")
}
