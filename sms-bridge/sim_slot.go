package main

import (
	"net/http"
	"net/url"
)

// Only reachable on the existing loopback bridge. Public routes authenticate separately.
func simSlotHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	slot := r.URL.Query().Get("slot")
	switch slot {
	case "0", "1", "2", "11", "12":
	default:
		respond(w, map[string]any{"error": "bad slot"}, 400)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	if err := login(); err != nil {
		respond(w, map[string]any{"error": err.Error()}, 502)
		return
	}
	meta, err := fields("RD,wa_inner_version,cr_version")
	if err != nil {
		respond(w, map[string]any{"error": err.Error()}, 502)
		return
	}
	for _, k := range []string{"RD", "wa_inner_version", "cr_version"} {
		if text(meta[k]) == "" {
			respond(w, map[string]any{"error": "设备签名参数缺失"}, 502)
			return
		}
	}
	ad := hash(hash(text(meta["wa_inner_version"])+text(meta["cr_version"])) + text(meta["RD"]))
	out, err := get(url.Values{"goformId": {"SET_SIM_SLOT"}, "sim_slot": {slot}, "notCallback": {"true"}, "AD": {ad}}, true)
	if err != nil {
		respond(w, map[string]any{"error": err.Error()}, 502)
		return
	}
	respond(w, map[string]any{"result": text(out["result"])}, 200)
}
