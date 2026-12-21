package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

type SpeedRecord struct {
	ID          string  `json:"id"`
	At          int64   `json:"at"`
	Down        float64 `json:"down"`
	Up          float64 `json:"up"`
	DownloadURL string  `json:"downloadUrl"`
	UploadURL   string  `json:"uploadUrl"`
}

var speedMu sync.Mutex
var speedCurl = "/system/bin/curl"

func speedHistory() []SpeedRecord {
	a := []SpeedRecord{}
	b, _ := os.ReadFile(filepath.Join(base, "speed-history.json"))
	_ = json.Unmarshal(b, &a)
	return a
}
func validSpeedURL(s string) bool {
	u, e := url.Parse(s)
	return e == nil && (u.Scheme == "https" || u.Scheme == "http") && u.Hostname() != "" && u.User == nil
}
func measureSpeed(u string, upload bool) (float64, error) {
	ctx, c := context.WithTimeout(context.Background(), 12*time.Second)
	defer c()
	metric := "%{speed_download}"
	args := []string{"-f", "-sS", "-o", "/dev/null", "--connect-timeout", "4", "--max-time", "10", "--max-filesize", "30000000"}
	if upload {
		metric = "%{speed_upload}"
		args = append(args, "-X", "POST", "--data-binary", "@-")
	}
	args = append(args, "-w", metric, "--", u)
	cmd := exec.CommandContext(ctx, speedCurl, args...)
	if upload {
		cmd.Stdin = bytes.NewReader(make([]byte, 2000000))
	}
	out, e := cmd.Output()
	if e != nil {
		return 0, fmt.Errorf("测速请求失败，请检查地址是否支持下载/POST 上传：%v", e)
	}
	v, e := strconv.ParseFloat(strings.TrimSpace(string(out)), 64)
	if e != nil || v <= 0 {
		return 0, fmt.Errorf("测速未获得有效速率")
	}
	return float64(int(v*8/1e4)) / 100, nil
}
func speedHandler(w http.ResponseWriter, r *http.Request) {
	if r.Method == "GET" {
		speedMu.Lock()
		defer speedMu.Unlock()
		respond(w, map[string]any{"items": speedHistory()}, 200)
		return
	}
	if r.Method != "POST" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	var in struct {
		ID          string `json:"id"`
		DownloadURL string `json:"downloadUrl"`
		UploadURL   string `json:"uploadUrl"`
	}
	if json.NewDecoder(http.MaxBytesReader(w, r.Body, 8192)).Decode(&in) != nil {
		respond(w, map[string]any{"error": "无效请求"}, 400)
		return
	}
	if !speedMu.TryLock() {
		respond(w, map[string]any{"error": "测速正在进行，请稍后"}, 409)
		return
	}
	defer speedMu.Unlock()
	a := speedHistory()
	if r.URL.Path == "/speed/delete" {
		out := []SpeedRecord{}
		for _, v := range a {
			if v.ID != in.ID {
				out = append(out, v)
			}
		}
		if e := atom("speed-history.json", out); e != nil {
			respond(w, map[string]any{"error": "保存失败"}, 500)
			return
		}
		respond(w, map[string]any{"ok": true}, 200)
		return
	}
	if !validSpeedURL(in.DownloadURL) || !validSpeedURL(in.UploadURL) {
		respond(w, map[string]any{"error": "请输入 HTTP/HTTPS 下载和上传地址"}, 400)
		return
	}
	d, e := measureSpeed(in.DownloadURL, false)
	if e != nil {
		respond(w, map[string]any{"error": e.Error()}, 400)
		return
	}
	u, e := measureSpeed(in.UploadURL, true)
	if e != nil {
		respond(w, map[string]any{"error": e.Error(), "down": d}, 400)
		return
	}
	at := time.Now().UnixMilli()
	v := SpeedRecord{fmt.Sprint(at), at, d, u, in.DownloadURL, in.UploadURL}
	a = append([]SpeedRecord{v}, a...)
	if len(a) > 100 {
		a = a[:100]
	}
	if e = atom("speed-history.json", a); e != nil {
		respond(w, map[string]any{"error": "测速成功但记录保存失败"}, 500)
		return
	}
	respond(w, v, 200)
}
