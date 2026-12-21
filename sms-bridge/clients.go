package main

import (
	"net/http"
	"os"
	"strings"
)

func clientsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	j, e := fields("station_list,lan_station_list")
	if e != nil {
		respond(w, map[string]any{"error": e.Error()}, 502)
		return
	}
	items := []map[string]string{}
	seen := map[string]bool{}
	for _, key := range []string{"station_list", "lan_station_list"} {
		a, _ := j[key].([]any)
		for _, v := range a {
			m, _ := v.(map[string]any)
			ip := text(m["ip_addr"])
			mac := text(m["mac_addr"])
			if ip == "" || seen[ip] {
				continue
			}
			seen[ip] = true
			items = append(items, map[string]string{"ip": ip, "mac": mac, "name": text(m["hostname"])})
		}
	}
	arp, _ := os.ReadFile("/proc/net/arp")
	for _, line := range strings.Split(string(arp), "\n") {
		p := strings.Fields(line)
		if len(p) >= 6 && p[2] == "0x2" && p[5] == "br0" && !seen[p[0]] {
			items = append(items, map[string]string{"ip": p[0], "mac": p[3], "name": ""})
		}
	}
	respond(w, map[string]any{"clients": items}, 200)
}
