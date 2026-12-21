package main

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"regexp"
	"strings"
	"sync"
	"time"
)

var phoneMu sync.Mutex
var lastDial time.Time

func androidCommand(command string) (string, error) {
	ctx, cancel := context.WithTimeout(context.Background(), 12*time.Second)
	defer cancel()
	var out []byte
	var e error
	if _, err := os.Stat("/host/f50-app"); err == nil {
		out, e = exec.CommandContext(ctx, "/proc/1/root/data/user/0/com.minikano.f50_sms/files/adb", "-s", "192.168.0.1:5555", "shell", "su -c '"+strings.ReplaceAll(command, "'", "'\\''")+"'").CombinedOutput()
	} else {
		out, e = exec.CommandContext(ctx, "/system/bin/sh", "-c", command).CombinedOutput()
	}
	s := string(out)
	if e != nil || strings.Contains(s, "Error") || strings.Contains(s, "Exception") {
		return "", fmt.Errorf("设备电话接口失败：%s", s)
	}
	return s, nil
}
func phoneHandler(w http.ResponseWriter, r *http.Request) {
	fail := func(e error) { respond(w, map[string]any{"error": e.Error()}, 400) }
	if r.URL.Path == "/phone/dial" {
		if r.Method != "POST" {
			respond(w, map[string]any{"error": "method"}, 405)
			return
		}
		var in struct {
			Number string `json:"number"`
		}
		if json.NewDecoder(http.MaxBytesReader(w, r.Body, 1024)).Decode(&in) != nil || !regexp.MustCompile(`^\+?[0-9]{3,20}$`).MatchString(in.Number) {
			fail(fmt.Errorf("请输入正确号码"))
			return
		}
		phoneMu.Lock()
		defer phoneMu.Unlock()
		if time.Since(lastDial) < 15*time.Second {
			fail(fmt.Errorf("请勿重复拨号"))
			return
		}
		lastDial = time.Now()
		_, e := androidCommand("am start -a android.intent.action.CALL -d tel:" + in.Number)
		if e != nil {
			fail(e)
			return
		}
		respond(w, map[string]any{"ok": true, "message": "拨号请求已提交，实际接通以设备为准"}, 200)
		return
	}
	if r.URL.Path == "/phone/hangup" {
		if r.Method != "POST" {
			respond(w, map[string]any{"error": "method"}, 405)
			return
		}
		_, e := androidCommand("input keyevent KEYCODE_ENDCALL")
		if e != nil {
			fail(e)
			return
		}
		respond(w, map[string]any{"ok": true}, 200)
		return
	}
	if r.Method != "GET" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	out, e := androidCommand("content query --uri content://call_log/calls --projection number:date:duration:type --sort 'date DESC'")
	if e != nil {
		fail(e)
		return
	}
	items := []map[string]string{}
	re := regexp.MustCompile(`number=(.*?), date=(\d+), duration=(\d+), type=(\d+)`)
	for _, m := range re.FindAllStringSubmatch(out, 100) {
		items = append(items, map[string]string{"number": m[1], "time": m[2], "duration": m[3], "type": m[4]})
	}
	respond(w, map[string]any{"items": items, "voice": false}, 200)
}
