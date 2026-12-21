// Loopback-only SMS bridge. Authentication and sending match F50 Pro B28's own JS.
package main

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"math"
	"net/http"
	"net/http/cookiejar"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
	"unicode/utf16"
)

var gateway = "http://192.168.0.1:8080"

var base = os.Getenv("F50_SMS_DIR")
var mu sync.Mutex
var client *http.Client
var lastSend time.Time
var loginFailedUntil time.Time
var seen = map[string]map[string]any{}
var jobMu sync.Mutex
var startMu sync.Mutex
var job = map[string]any{"status": "idle"}

func hash(s string) string {
	h := sha256.Sum256([]byte(s))
	return strings.ToUpper(hex.EncodeToString(h[:]))
}
func atom(name string, v any) error {
	b, e := json.Marshal(v)
	if e != nil {
		return e
	}
	p := filepath.Join(base, name)
	if e = os.WriteFile(p+".tmp", b, 0600); e != nil {
		return e
	}
	return os.Rename(p+".tmp", p)
}
func read(name string, v any) error {
	b, e := os.ReadFile(filepath.Join(base, name))
	if e != nil {
		return e
	}
	return json.Unmarshal(b, v)
}
func text(v any) string {
	if v == nil {
		return ""
	}
	return fmt.Sprint(v)
}
func get(p url.Values, post bool) (map[string]any, error) {
	var req *http.Request
	var err error
	p.Set("isTest", "false")
	if post {
		req, err = http.NewRequest("POST", gateway+"/goform/goform_set_cmd_process", strings.NewReader(p.Encode()))
	} else {
		req, err = http.NewRequest("GET", gateway+"/goform/goform_get_cmd_process?"+p.Encode(), nil)
	}
	if err != nil {
		return nil, err
	}
	req.Header.Set("Referer", gateway+"/index.html")
	req.Header.Set("X-Requested-With", "XMLHttpRequest")
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded; charset=UTF-8")
	r, e := client.Do(req)
	if e != nil {
		return nil, errors.New("设备网管连接失败")
	}
	defer r.Body.Close()
	var out map[string]any
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("设备网管 HTTP %d", r.StatusCode)
	}
	if e = json.NewDecoder(io.LimitReader(r.Body, 1<<20)).Decode(&out); e != nil {
		return nil, errors.New("设备网管返回空响应或无效 JSON")
	}
	return out, nil
}
func fields(cmd string) (map[string]any, error) {
	return get(url.Values{"cmd": {cmd}, "multi_data": {"1"}}, false)
}
func login() error {
	st, e := fields("loginfo,LD,login_lock_time")
	if e != nil {
		return e
	}
	if text(st["loginfo"]) == "ok" {
		return nil
	}
	if time.Now().Before(loginFailedUntil) {
		return errors.New("网管登录失败后冷却中，请检查管理密码")
	}
	if n, _ := strconv.Atoi(text(st["login_lock_time"])); n > 0 {
		return errors.New("设备网管登录已锁定，请稍后重试")
	}
	var cfg struct {
		Password string `json:"password"`
	}
	if read("admin.json", &cfg) != nil || cfg.Password == "" {
		return errors.New("未配置设备管理密码")
	}
	if text(st["LD"]) == "" {
		return errors.New("设备未返回登录挑战 LD")
	}
	r, e := get(url.Values{"goformId": {"LOGIN"}, "password": {hash(hash(cfg.Password) + text(st["LD"]))}}, true)
	if e != nil {
		return e
	}
	if text(r["result"]) != "0" && text(r["result"]) != "4" {
		loginFailedUntil = time.Now().Add(5 * time.Minute)
		return errors.New("设备网管登录失败，已停止自动重试")
	}
	st, e = fields("loginfo")
	if e != nil {
		return e
	}
	if text(st["loginfo"]) != "ok" {
		return errors.New("设备网管会话未生效")
	}
	return nil
}

// Caller holds mu and has authenticated the device session.
func signedAD() (string, error) {
	meta, e := fields("RD,wa_inner_version,cr_version")
	if e != nil {
		return "", e
	}
	for _, k := range []string{"RD", "wa_inner_version", "cr_version"} {
		if text(meta[k]) == "" {
			return "", errors.New("设备签名参数缺失")
		}
	}
	return hash(hash(text(meta["wa_inner_version"])+text(meta["cr_version"])) + text(meta["RD"])), nil
}

func send(number, body, id string) (map[string]any, error) {
	mu.Lock()
	defer mu.Unlock()
	if id != "" {
		if r, ok := seen[id]; ok {
			return r, nil
		}
	}
	if !regexp.MustCompile(`^\+?[0-9]{3,20}$`).MatchString(number) || strings.TrimSpace(body) == "" || len(utf16.Encode([]rune(body))) > 670 {
		return nil, errors.New("号码无效，或短信为空/超过 670 字符")
	}
	if time.Since(lastSend) < 5*time.Second {
		return nil, errors.New("发送过于频繁，请稍后再试")
	}
	if e := login(); e != nil {
		return nil, e
	}
	ad, e := signedAD()
	if e != nil {
		return nil, e
	}
	encoded := ""
	for _, c := range utf16.Encode([]rune(body)) {
		encoded += fmt.Sprintf("%04X", c)
	}
	enc := "GSM7_default"
	for _, r := range body {
		if r > 126 || r < 10 {
			enc = "UNICODE"
			break
		}
	}
	now := time.Now().In(time.FixedZone("CST", 8*3600))
	stamp := now.Format("06;01;02;15;04;05") + ";+8"
	// Once submitted, never retry implicitly: a network timeout can hide a successful send.
	lastSend = time.Now()
	result := map[string]any{"ok": true, "status": "pending", "message": "发送结果待确认，请刷新发件箱，不会自动重发"}
	if id != "" {
		if len(seen) > 500 {
			seen = map[string]map[string]any{}
		}
		seen[id] = result
	}
	r, e := get(url.Values{"goformId": {"SEND_SMS"}, "Number": {number}, "MessageBody": {encoded}, "ID": {"-1"}, "encode_type": {enc}, "sms_time": {stamp}, "notCallback": {"true"}, "AD": {ad}}, true)
	if e != nil {
		return result, nil
	}
	if text(r["result"]) != "success" {
		result["ok"] = false
		result["status"] = "failed"
		result["error"] = "设备拒绝发送短信"
		return result, nil
	}
	result["message"] = "设备已受理，发送结果待确认"
	for i := 0; i < 12; i++ {
		time.Sleep(time.Second)
		s, e := get(url.Values{"cmd": {"sms_cmd_status_info"}, "sms_cmd": {"4"}}, false)
		if e != nil {
			break
		}
		switch text(s["sms_cmd_status_result"]) {
		case "2":
			result["ok"] = false
			result["status"] = "failed"
			result["error"] = "设备报告短信发送失败"
			return result, nil
		case "3":
			result["status"] = "sent"
			result["message"] = "短信已发送（不代表对方已接收）"
			return result, nil
		}
	}
	return result, nil
}

type Message struct {
	ID        int    `json:"id"`
	From      string `json:"from"`
	Body      string `json:"body"`
	Time      int64  `json:"time"`
	Read      bool   `json:"read"`
	Direction string `json:"direction"`
	Status    string `json:"status"`
}

func list() ([]Message, error) {
	mu.Lock()
	defer mu.Unlock()
	return listLocked()
}

func listLocked() ([]Message, error) {
	// Match B28 service.js: one full-store read (150 NV slots); writes still cap at 100 IDs.
	j, e := get(url.Values{"cmd": {"sms_data_total"}, "page": {"0"}, "data_per_page": {"500"}, "mem_store": {"1"}, "tags": {"10"}, "order_by": {"order by id desc"}}, false)
	if e != nil {
		return nil, e
	}
	a, ok := j["messages"].([]any)
	if !ok {
		return nil, errors.New("设备未返回短信列表")
	}
	out := []Message{}
	for _, v := range a {
		m, ok := v.(map[string]any)
		if !ok {
			continue
		}
		id, _ := strconv.Atoi(text(m["id"]))
		b, e := base64.StdEncoding.DecodeString(text(m["content"]))
		if e != nil {
			continue
		}
		dt, _ := time.Parse("06,01,02,15,04,05,-0700", text(m["date"]))
		tag := text(m["tag"])
		direction := "received"
		status := "received"
		if tag == "2" {
			direction = "sent"
			status = "sent"
		}
		if tag == "3" {
			direction = "sent"
			status = "failed"
		}
		if tag == "4" {
			direction = "draft"
			status = "draft"
		}
		out = append(out, Message{id, text(m["number"]), string(b), dt.UnixMilli(), tag != "1", direction, status})
	}
	return out, nil
}
func amount(s string, label string) (*float64, error) {
	re := regexp.MustCompile(label + `[^0-9，。；;]{0,16}([0-9]+(?:\.[0-9]+)?)\s*(TB|GB|MB|KB|T|G|M|K)(?:B)?`)
	hits := re.FindAllStringSubmatch(strings.ToUpper(s), -1)
	if len(hits) == 0 {
		return nil, nil
	}
	if len(hits) > 1 {
		return nil, errors.New("短信含多组流量，请手动确认通用流量，未修改数值")
	}
	n, _ := strconv.ParseFloat(hits[0][1], 64)
	switch hits[0][2][0] {
	case 'T':
		n *= 1024 * 1024
	case 'G':
		n *= 1024
	case 'K':
		n /= 1024
	}
	return &n, nil
}
func parseFlow(s string) (*float64, *float64, error) {
	// Do not guess across directional/shared/promotional buckets.
	if strings.Contains(s, "定向") || strings.Contains(s, "专属") {
		parts := regexp.MustCompile(`[。；;\n]`).Split(s, -1)
		found := ""
		for _, p := range parts {
			if strings.Contains(p, "通用") && !strings.Contains(p, "定向") && !strings.Contains(p, "专属") {
				found = p
				break
			}
		}
		if found == "" {
			return nil, nil, errors.New("短信包含定向/专属流量，无法安全识别通用流量")
		}
		s = found
	}
	u, e := amount(s, `(?:已用|已使用|已消耗|使用量|使用流量)`)
	if e != nil {
		return nil, nil, e
	}
	l, e := amount(s, `(?:剩余|可用|还剩)`)
	return u, l, e
}
func loadFlow() map[string]any {
	f := map[string]any{"usedMB": 0.0, "totalGB": 50.0, "resetDay": 1.0, "source": "default"}
	_ = read("flow.json", &f)
	return f
}
func setJob(j map[string]any) { jobMu.Lock(); job = j; _ = atom("sms-job.json", j); jobMu.Unlock() }
func jobCopy() map[string]any {
	jobMu.Lock()
	defer jobMu.Unlock()
	out := map[string]any{}
	for k, v := range job {
		out[k] = v
	}
	return out
}
func calibrate(number, command string, flow map[string]any, id string) {
	baseMessages, e := list()
	if e != nil {
		setJob(map[string]any{"id": id, "status": "failed", "error": e.Error()})
		return
	}
	maxID := 0
	for _, m := range baseMessages {
		if m.ID > maxID {
			maxID = m.ID
		}
	}
	started := time.Now().UnixMilli()
	s, e := send(number, command, "cal-"+id)
	if e != nil {
		setJob(map[string]any{"id": id, "status": "failed", "error": e.Error()})
		return
	}
	if s["ok"] != true {
		setJob(map[string]any{"id": id, "status": "failed", "error": s["error"]})
		return
	}
	setJob(map[string]any{"id": id, "status": "waiting", "number": number, "command": command, "started": started})
	deadline := time.Now().Add(90 * time.Second)
	lastErr := "90 秒内未收到可识别的运营商流量回复，未修改原值"
	for time.Now().Before(deadline) {
		time.Sleep(3 * time.Second)
		items, e := list()
		if e != nil {
			continue
		}
		for _, m := range items {
			from := strings.TrimPrefix(strings.TrimPrefix(m.From, "+86"), "86")
			if m.ID <= maxID || m.Direction != "received" || !(from == number || strings.HasPrefix(from, number+"0")) {
				continue
			}
			if strings.Contains(m.Body, "指令有误") || strings.Contains(m.Body, "指令错误") || strings.Contains(m.Body, "不存在") {
				setJob(map[string]any{"id": id, "status": "failed", "error": "运营商不支持此查询指令，可在校准设置中修改", "reply": m.Body})
				return
			}
			u, l, err := parseFlow(m.Body)
			if err != nil {
				lastErr = err.Error()
				continue
			}
			if u == nil && l == nil {
				continue
			}
			total, _ := flow["totalGB"].(float64)
			if u != nil {
				flow["usedMB"] = math.Round(*u*10) / 10
			} else {
				if total <= 0 || *l > total*1024 {
					lastErr = "短信剩余流量超过已设套餐总量，请先修正套餐总量"
					continue
				}
				flow["usedMB"] = math.Round((total*1024-*l)*10) / 10
			}
			flow["source"] = "sms"
			flow["at"] = time.Now().UnixMilli()
			flow["reply"] = m.Body
			if err = atom("flow.json", flow); err != nil {
				lastErr = "保存流量校准失败"
				continue
			}
			setJob(map[string]any{"id": id, "status": "done", "ok": true, "flow": flow, "reply": m.Body})
			return
		}
	}
	setJob(map[string]any{"id": id, "status": "failed", "error": lastErr})
}
func respond(w http.ResponseWriter, v any, code int) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}
func handler(w http.ResponseWriter, r *http.Request) {
	if r.URL.Path == "/sms/read" {
		markReadHandler(w, r)
		return
	}
	if r.URL.Path == "/sim-slot" {
		simSlotHandler(w, r)
		return
	}
	if r.URL.Path == "/events" {
		eventsHandler(w, r)
		return
	}
	if r.URL.Path == "/cells" {
		cellsHandler(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/speed") {
		speedHandler(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/uu") {
		uuHandler(w, r)
		return
	}
	if r.URL.Path == "/clients" {
		clientsHandler(w, r)
		return
	}
	if strings.HasPrefix(r.URL.Path, "/phone") {
		phoneHandler(w, r)
		return
	}
	fail := func(e error) { respond(w, map[string]any{"ok": false, "error": e.Error()}, 400) }
	var in struct {
		Number    string         `json:"number"`
		Content   string         `json:"content"`
		RequestID string         `json:"requestId"`
		Flow      map[string]any `json:"flow"`
	}
	if r.Method == "POST" {
		if e := json.NewDecoder(io.LimitReader(r.Body, 8192)).Decode(&in); e != nil {
			fail(errors.New("请求 JSON 无效"))
			return
		}
	}
	switch r.URL.Path {
	case "/health":
		respond(w, map[string]any{"ok": true}, 200)
	case "/sms":
		if r.Method != "GET" {
			respond(w, map[string]any{"error": "method"}, 405)
			return
		}
		items, e := list()
		if e != nil {
			fail(e)
			return
		}
		respond(w, map[string]any{"items": items, "unread": unreadCount(items)}, 200)
	case "/send":
		if r.Method != "POST" {
			respond(w, map[string]any{"error": "method"}, 405)
			return
		}
		out, e := send(in.Number, in.Content, in.RequestID)
		if e != nil {
			fail(e)
			return
		}
		respond(w, out, 200)
	case "/calibrate":
		if r.Method == "GET" {
			respond(w, jobCopy(), 200)
			return
		}
		if r.Method != "POST" {
			respond(w, map[string]any{"error": "method"}, 405)
			return
		}
		startMu.Lock()
		defer startMu.Unlock()
		jobMu.Lock()
		status := text(job["status"])
		if status == "sending" || status == "waiting" {
			jobMu.Unlock()
			respond(w, jobCopy(), 200)
			return
		}
		jobMu.Unlock()
		mu.Lock()
		meta, e := fields("network_provider")
		mu.Unlock()
		if e != nil {
			fail(e)
			return
		}
		number, command := in.Number, in.Content
		if number == "" {
			provider := text(meta["network_provider"])
			switch {
			case strings.Contains(provider, "广电"):
				number = "10099"
			case strings.Contains(provider, "移动"):
				number, command = "10086", "CXLL"
			case strings.Contains(provider, "联通"):
				number, command = "10010", "CXLL"
			case strings.Contains(provider, "电信"):
				number, command = "10001", "108"
			default:
				fail(errors.New("未识别当前运营商，请选择查询号码"))
				return
			}
		}
		if command == "" {
			command = map[string]string{"10099": "", "10086": "CXLL", "10010": "CXLL", "10001": "108"}[number]
		}
		if number == "10099" && command == "" {
			fail(errors.New("此卡实测不支持 CXLL/CXYL，请在查询指令设置填入可用的广电查询指令"))
			return
		}
		valid := map[string]bool{"10099": true, "10086": true, "10010": true, "10001": true}
		if !valid[number] || command == "" || len([]rune(command)) > 30 {
			fail(errors.New("仅支持四大运营商查询号码，请填写查询指令"))
			return
		}
		if in.Flow == nil {
			in.Flow = loadFlow()
		}
		if in.RequestID == "" {
			in.RequestID = strconv.FormatInt(time.Now().UnixNano(), 36)
		}
		j := map[string]any{"id": in.RequestID, "status": "sending", "number": number, "command": command}
		setJob(j)
		go calibrate(number, command, in.Flow, in.RequestID)
		respond(w, j, 200)
	default:
		respond(w, map[string]any{"error": "not found"}, 404)
	}
}
func main() {
	if base == "" {
		base = "/data/adb/openclaw/rootfs/host/f50-app"
	}
	if e := os.MkdirAll(base, 0700); e != nil {
		log.Fatal(e)
	}
	jar, _ := cookiejar.New(nil)
	client = &http.Client{Timeout: 10 * time.Second, Jar: jar}
	_ = read("sms-job.json", &job)
	if job["status"] == "waiting" || job["status"] == "sending" {
		job = map[string]any{"status": "failed", "error": "服务重启，校准已中断，请重新发起"}
	}
	go func() {
		var enabled bool
		if read("uu-enabled.json", &enabled) == nil && enabled && uuPID() == 0 {
			if e := startUU(); e != nil {
				log.Print(e)
			}
		}
	}()
	go watchEvents()
	server := &http.Server{Addr: "127.0.0.1:8091", Handler: http.HandlerFunc(handler), ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second}
	log.Fatal(server.ListenAndServe())
}
