package main

import (
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"syscall"
	"time"
)

var uuMu sync.Mutex

func uuPID() int {
	b, _ := os.ReadFile(filepath.Join(base, "uu/uu.pid"))
	p, _ := strconv.Atoi(strings.TrimSpace(string(b)))
	if p < 2 {
		return 0
	}
	x, e := os.Readlink(fmt.Sprintf("/proc/%d/exe", p))
	if e != nil || x != filepath.Join(base, "uu/uuplugin") {
		return 0
	}
	return p
}
func uuHandler(w http.ResponseWriter, r *http.Request) {
	uuMu.Lock()
	defer uuMu.Unlock()
	dir := filepath.Join(base, "uu")
	_, e := os.Stat(filepath.Join(dir, "uuplugin"))
	installed := e == nil
	if r.URL.Path != "/uu" && r.Method != "POST" {
		respond(w, map[string]any{"error": "method"}, 405)
		return
	}
	p := uuPID()
	if r.URL.Path == "/uu/start" {
		_ = atom("uu-enabled.json", true)
	}
	if r.URL.Path == "/uu/stop" {
		_ = atom("uu-enabled.json", false)
	}
	if r.URL.Path == "/uu/start" && p == 0 {
		if !installed {
			respond(w, map[string]any{"error": "UU 尚未安装"}, 400)
			return
		}
		if e := startUU(); e != nil {
			respond(w, map[string]any{"error": e.Error()}, 500)
			return
		}
		p = uuPID()
	}
	if r.URL.Path == "/uu/stop" && p > 0 {
		_ = syscall.Kill(p, syscall.SIGTERM)
		for i := 0; i < 20 && uuPID() > 0; i++ {
			time.Sleep(100 * time.Millisecond)
		}
		p = uuPID()
	}
	respond(w, map[string]any{"installed": installed, "running": p > 0, "version": "14.11.2", "interface": "br0", "binding": "请将手机连接此热点，在 UU 主机加速 App 中添加路由器并绑定。是否正在加速以 UU App 为准。"}, 200)
}

func startUU() error {
	dir := filepath.Join(base, "uu")
	f, e := os.OpenFile(filepath.Join(dir, "uu.log"), os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0600)
	if e != nil {
		return e
	}
	defer f.Close()
	c := exec.Command(filepath.Join(dir, "uuplugin"), filepath.Join(dir, "uu.conf"))
	c.Dir = dir
	c.Env = append(os.Environ(), "PATH=/system/bin:/usr/sbin:/usr/bin:/sbin:/bin")
	c.Stdout = f
	c.Stderr = f
	c.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
	if e = c.Start(); e != nil {
		return e
	}
	p := c.Process.Pid
	_ = os.WriteFile(filepath.Join(dir, "uu.pid"), []byte(strconv.Itoa(p)), 0600)
	go c.Wait()
	time.Sleep(time.Second)
	p = uuPID()
	if p == 0 {
		return fmt.Errorf("UU 启动后退出，请检查设备日志")
	}
	return nil
}
