package main

import (
	"fmt"
	"net/http"
	"regexp"
	"strings"
	"time"
)

func cellValue(s, k string) string {
	m := regexp.MustCompile(`\b` + regexp.QuoteMeta(k) + `\s*=\s*(\[[^\]]*\]|[^\s,}]+)`).FindStringSubmatch(s)
	if len(m) < 2 {
		return ""
	}
	v := m[1]
	if v == "null" || v == "2147483647" || v == "9223372036854775807" {
		return ""
	}
	return strings.Trim(v, "[]")
}
func currentCells(raw string) []map[string]any {
	out := []map[string]any{}
	signal := ""
	var current map[string]any
	for _, line := range strings.Split(raw, "\n") {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "mSignalStrength=") {
			signal = line
		}
		if strings.HasPrefix(line, "mCellIdentity=") && (strings.Contains(line, "CellIdentityLte") || strings.Contains(line, "CellIdentityNr")) {
			nr := strings.Contains(line, "CellIdentityNr")
			kind, id, fcn, snr := "4G", "mCi", "mEarfcn", "rssnr"
			sig := signal
			if nr {
				kind, id, fcn, snr = "5G", "mNci", "mNrArfcn", "ssSinr"
				i := strings.Index(sig, "mNr=")
				if i >= 0 {
					sig = sig[i:]
				}
			} else {
				i := strings.Index(sig, "mLte=")
				if i >= 0 {
					sig = sig[i:]
					if j := strings.Index(sig, "mNr="); j >= 0 {
						sig = sig[:j]
					}
				}
			}
			rsrp, rsrq := "rsrp", "rsrq"
			if nr {
				rsrp, rsrq = "ssRsrp", "ssRsrq"
			}
			current = map[string]any{"type": kind, "cellId": cellValue(line, id), "pci": cellValue(line, "mPci"), "tac": cellValue(line, "mTac"), "band": cellValue(line, "mBands"), "earfcn": cellValue(line, fcn), "mcc": cellValue(line, "mMcc"), "mnc": cellValue(line, "mMnc"), "rsrp": cellValue(sig, rsrp), "rsrq": cellValue(sig, rsrq), "sinr": cellValue(sig, snr), "registered": false}
			out = append(out, current)
		}
		if strings.HasPrefix(line, "mCellInfo=") && current != nil {
			current["registered"] = strings.Contains(line, "mRegistered=YES")
		}
	}
	return out
}
func cellsHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method != "GET" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	mu.Lock()
	j, e := fields("neighbor_cell_info,locked_cell_info,network_type")
	mu.Unlock()
	if e != nil {
		respond(w, map[string]any{"error": e.Error()}, 502)
		return
	}
	raw, err := androidCommand("dumpsys telephony.registry")
	curr := currentCells(raw)
	warning := ""
	if err != nil {
		warning = "当前小区读取失败，邻区数据仍可查看"
	}
	if len(curr) == 0 && warning == "" {
		warning = "系统暂无当前小区数据"
	}
	neighbors := []map[string]string{}
	if a, ok := j["neighbor_cell_info"].([]any); ok {
		for _, v := range a {
			m, ok := v.(map[string]any)
			if !ok {
				continue
			}
			row := map[string]string{}
			for _, k := range []string{"type", "band", "earfcn", "pci", "rsrp", "rsrq", "sinr"} {
				row[k] = text(m[k])
			}
			neighbors = append(neighbors, row)
		}
	}
	respond(w, map[string]any{"at": time.Now().UnixMilli(), "network": text(j["network_type"]), "current": curr, "neighbors": neighbors, "warning": warning, "source": fmt.Sprint("Android Telephony / 设备网管")}, 200)
}
