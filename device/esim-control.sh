#!/system/bin/sh
# eSIM profile management bridge for the F50 console.
# Wraps the already-installed advanced-backend engine /data/adb/f50-esim/manager.sh.
#   key                      -> engine status + RSA public key (for browser-side activation-code encryption)
#   job <32hex>              -> async job result (+ switch watchdog state)
#   switch <iccid>           -> enable profile (card disables the old one); arms rollback watchdog when SIM2 carries data
#   delete <iccid>           -> delete a disabled profile (engine refuses enabled ones)
#   download <enc1.…>        -> download profile; activation code is RSA-encrypted by the browser
#   watch <job> <new> <old>  -> internal: Android-side detached rollback watchdog
# All caller input is validated against strict patterns before it reaches any shell.
export PATH=/system/bin:/system/xbin:$PATH
umask 077
if [ -d /host/f50-app ]; then D=/host/f50-app; AND=/proc/1/root
elif [ -d /data/adb/openclaw/rootfs/host/f50-app ]; then D=/data/adb/openclaw/rootfs/host/f50-app; AND=
else D=/data/adb/openclaw/rootfs/host/f50-app; AND=; fi
HOST_D=/data/adb/openclaw/rootfs/host/f50-app
J=$D/jq
A=$AND/data/user/0/com.minikano.f50_sms/files/adb
M=/data/adb/f50-esim/manager.sh
WATCH=$D/esim-watch.json
C=/system/bin/curl
G='http://192.168.0.1:8080/goform/goform_get_cmd_process?isTest=false&multi_data=1'

err() { "$J" -nc --arg error "$1" '{error:$error}'; exit 1; }
# Run the engine as Android root. Arguments are pre-validated to [A-Za-z0-9+/=._-] only.
mgr() {
  if [ -z "$AND" ] && [ "$(id -u)" = 0 ] && [ -r "$M" ]; then
    /system/bin/sh "$M" "$@" 2>/dev/null
  else
    "$A" -s localhost:5555 shell "su -c '$M $*'" 2>/dev/null
  fi
}
b64json() { printf '%s' "$1" | base64 | tr -d '\n'; }
valid_iccid() { printf '%s' "$1" | grep -Eq '^[0-9]{18,22}$'; }
valid_job() { printf '%s' "$1" | grep -Eq '^[a-f0-9]{32}$'; }
enabled_iccid() { mgr list | "$J" -r 'if .ok then ([.data[] | select(.profileState=="enabled") | .iccid][0] // "") else "" end' 2>/dev/null; }
wjson() { "$J" -nc --arg job "$1" --arg target "$2" --arg previous "$3" --arg state "$4" --arg message "$5" \
  '{job:$job,target:$target,previous:$previous,state:$state,message:$message,at:(now|floor)}' >"$WATCH.new" && mv "$WATCH.new" "$WATCH"; }
online() {
  P=$($C -fsS -m 6 "$G&cmd=ppp_status" 2>/dev/null | "$J" -r '.ppp_status // ""' 2>/dev/null)
  case "$P" in ppp_connected|ipv4_connected|ipv6_connected|ipv4_ipv6_connected) ;; *) return 1;; esac
  $C -fsS -m 6 -o /dev/null https://connectivitycheck.gstatic.com/generate_204 2>/dev/null
}
# Poll one engine job until it leaves pending. Prints final JSON.
wait_job() {
  n=0
  while [ $n -lt 240 ]; do
    R=$(mgr job "$(b64json "{\"jobId\":\"$1\"}")")
    if printf '%s' "$R" | "$J" -e '.data.pending == true' >/dev/null 2>&1; then sleep 3; n=$((n+1)); continue; fi
    [ -n "$R" ] && { printf '%s' "$R"; return 0; }
    sleep 3; n=$((n+1))
  done
  printf '{"ok":false,"error":"任务超时","data":{"outcomeUnknown":true}}'
}

OP=$1
case "$OP" in
key)
  OUT=$(mgr status)
  printf '%s' "$OUT" | "$J" -e '.ok == true' >/dev/null 2>&1 || err 'eSIM 引擎不可用，请检查高级后台读卡服务'
  printf '%s' "$OUT" | "$J" -c '{publicKey:.data.publicKey,engineReady:.data.engineReady,cardReady:.data.cardReady}'
  ;;
job)
  valid_job "$2" || err '任务标识无效'
  OUT=$(mgr job "$(b64json "{\"jobId\":\"$2\"}")")
  [ -n "$OUT" ] || err '任务读取失败，请刷新列表核对，勿重复提交'
  W=null; [ -s "$WATCH" ] && W=$(cat "$WATCH")
  printf '%s' "$OUT" | "$J" -c --arg id "$2" --argjson w "$W" '{ok:(.ok // false),failure:(.error // null),data:(.data // null),watch:(if $w != null and ($w.job == $id or $w.rollbackJob == $id) then $w else null end)}' 2>/dev/null \
    || err '任务结果格式异常'
  ;;
switch|delete)
  valid_iccid "$2" || err 'ICCID 格式无效'
  PREV=
  if [ "$OP" = switch ]; then
    if [ -s "$WATCH" ] && "$J" -e '.state == "waiting_job" or .state == "checking" or .state == "rolling_back"' "$WATCH" >/dev/null 2>&1; then
      err '上一次切换仍在校验联网，请稍后再试'
    fi
    PREV=$(enabled_iccid)
    [ "$PREV" = "$2" ] && err '该配置已经启用'
  fi
  ENG=enable; [ "$OP" = delete ] && ENG=delete
  OUT=$(mgr "$ENG" "$(b64json "{\"iccid\":\"$2\"}")")
  printf '%s' "$OUT" | "$J" -e '.ok == true' >/dev/null 2>&1 || err "$(printf '%s' "$OUT" | "$J" -r '.error // "提交失败"' 2>/dev/null || echo 提交失败)"
  JOB=$(printf '%s' "$OUT" | "$J" -r '.data.jobId // ""')
  WATCHED=false
  if [ "$OP" = switch ] && valid_job "$JOB"; then
    SLOT=$($C -fsS -m 6 "$G&cmd=sim_slot" 2>/dev/null | "$J" -r '.sim_slot // ""' 2>/dev/null)
    if [ "$SLOT" = 12 ] && valid_iccid "$PREV"; then
      wjson "$JOB" "$2" "$PREV" waiting_job '等待卡片切换完成'
      if [ -n "$AND" ] || [ "$(id -u)" != 0 ]; then
        "$A" -s localhost:5555 shell "su -c 'nohup /system/bin/sh $HOST_D/esim-control.sh watch $JOB $2 $PREV >$HOST_D/esim-watch.log 2>&1 </dev/null &'" >/dev/null 2>&1
      else
        nohup /system/bin/sh "$D/esim-control.sh" watch "$JOB" "$2" "$PREV" >"$D/esim-watch.log" 2>&1 </dev/null &
      fi
      WATCHED=true
    else
      wjson "$JOB" "$2" "$PREV" inactive_slot '当前数据卡不是 SIM2，只切换卡内配置，不做联网校验'
    fi
  fi
  "$J" -nc --arg job "$JOB" --argjson watched "$WATCHED" '{ok:true,jobId:$job,watchdog:$watched}'
  ;;
download)
  printf '%s' "$2" | grep -Eq '^enc1\.[A-Za-z0-9_.-]{40,32000}$' || err '激活码必须在浏览器端加密后提交'
  OUT=$(mgr download "$2")
  printf '%s' "$OUT" | "$J" -e '.ok == true' >/dev/null 2>&1 || err "$(printf '%s' "$OUT" | "$J" -r '.error // "提交失败"' 2>/dev/null || echo 提交失败)"
  printf '%s' "$OUT" | "$J" -c '{ok:true,jobId:(.data.jobId // "")}'
  ;;
watch)
  JOB=$2; NEW=$3; OLD=$4
  valid_job "$JOB" && valid_iccid "$NEW" && valid_iccid "$OLD" || exit 1
  R=$(wait_job "$JOB")
  if ! printf '%s' "$R" | "$J" -e '.ok == true' >/dev/null 2>&1; then
    if printf '%s' "$R" | "$J" -e '.data.outcomeUnknown == true' >/dev/null 2>&1; then
      wjson "$JOB" "$NEW" "$OLD" unknown '写卡结果未知：不自动回滚，请刷新列表核对'
    else
      wjson "$JOB" "$NEW" "$OLD" not_applied "切换未执行：$(printf '%s' "$R" | "$J" -r '.error // "引擎拒绝"')"
    fi
    exit 0
  fi
  wjson "$JOB" "$NEW" "$OLD" checking '卡内已切换，正在等待新配置联网（最长 180 秒）'
  sleep 20; t=20
  while [ $t -lt 180 ]; do
    if online; then wjson "$JOB" "$NEW" "$OLD" verified_online '新配置已联网（PPP 已连接且外网可达）'; exit 0; fi
    sleep 8; t=$((t+8))
  done
  wjson "$JOB" "$NEW" "$OLD" rolling_back '新配置 180 秒内未联网，正在切回原配置'
  RB=$(mgr enable "$(b64json "{\"iccid\":\"$OLD\"}")")
  RJOB=$(printf '%s' "$RB" | "$J" -r '.data.jobId // ""' 2>/dev/null)
  if ! valid_job "$RJOB"; then
    wjson "$JOB" "$NEW" "$OLD" rollback_failed "回滚提交失败：$(printf '%s' "$RB" | "$J" -r '.error // "未知错误"' 2>/dev/null)"; exit 0
  fi
  RR=$(wait_job "$RJOB")
  if ! printf '%s' "$RR" | "$J" -e '.ok == true' >/dev/null 2>&1; then
    wjson "$JOB" "$NEW" "$OLD" rollback_failed '回滚写卡未确认，请局域网连接后人工核对'; exit 0
  fi
  sleep 20; t=20
  while [ $t -lt 180 ]; do
    if online; then wjson "$JOB" "$NEW" "$OLD" rolled_back '新配置未联网，已切回原配置并恢复联网'; exit 0; fi
    sleep 8; t=$((t+8))
  done
  wjson "$JOB" "$NEW" "$OLD" rollback_failed '已切回原配置，但仍未恢复联网，请局域网检查'
  ;;
*) err '不支持的操作' ;;
esac
