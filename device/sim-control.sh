#!/system/bin/sh
export PATH=/system/bin:$PATH
if [ -d /host/f50-app ]; then D=/host/f50-app; AND=/proc/1/root; elif [ -d /data/adb/openclaw/rootfs/host/f50-app ]; then D=/data/adb/openclaw/rootfs/host/f50-app; AND=; else D=/data/adb/openclaw/rootfs/host/f50-app; AND=; fi
J=$D/jq
C=/system/bin/curl
G=http://192.168.0.1:8080/goform
LOCK=$D/sim-switch.lock
readstate() { $C -fsS -m 6 "$G/goform_get_cmd_process?isTest=false&multi_data=1&cmd=sim_slot,network_type,switch_sim_result,ppp_status,sim_iccid,network_provider,network_provider_fullname"; }
postslot() { $C -fsS -m 15 -X POST "http://127.0.0.1:8091/sim-slot?slot=$1"; }
job() {
 $J -nc --arg status "$1" --arg target "$TARGET" --arg previous "$PREVIOUS" --arg message "$2" '{status:$status,target:$target,previous:$previous,message:$message}' > "$D/sim-job.json.tmp"
 mv "$D/sim-job.json.tmp" "$D/sim-job.json"
}
case "$1" in
list)
 RAW=$(readstate) || { echo '{"error":"卡槽状态读取失败"}'; exit 1; }
 JOB='{"status":"idle"}'
 [ -f "$D/sim-job.json" ] && JOB=$(cat "$D/sim-job.json")
 printf '%s' "$RAW" | $J -c --argjson job "$JOB" '{currentSlot:.sim_slot,operator:(if (.network_provider_fullname // "") != "" then .network_provider_fullname else (.network_provider // "") end),network:.network_type,connection:.ppp_status,job:$job,slots:[{id:"11",slot:1,name:"SIM 1"},{id:"12",slot:2,name:"SIM 2"}]} | .currentSlot as $cur | .slots |= map(. + {selected:(.id==$cur)})'
 ;;
start)
 TARGET=$2
 case "$TARGET" in 11|12) ;; *) echo '{"error":"只能选择物理卡槽 SIM1 或 SIM2"}'; exit 1;; esac
 RAW=$(readstate) || { echo '{"error":"无法读取原卡槽，未执行切换"}'; exit 1; }
 PREVIOUS=$(printf '%s' "$RAW" | $J -r '.sim_slot')
 case "$PREVIOUS" in 0|1|2|11|12) ;; *) echo '{"error":"原卡槽值未知，未执行切换"}'; exit 1;; esac
 if [ "$PREVIOUS" = "$TARGET" ]; then echo '{"ok":true,"status":"unchanged","message":"当前已选择该卡槽"}'; exit 0; fi
 if ! mkdir "$LOCK" 2>/dev/null; then echo '{"error":"上一次切卡尚未结束，请等待自动回退或刷新状态"}'; exit 1; fi
 job starting '准备切换；无网络将在 120 秒后自动回退'
 A=$AND/data/user/0/com.minikano.f50_sms/files/adb
 HOST_D=/data/adb/openclaw/rootfs/host/f50-app
 [ -n "$AND" ] || HOST_D=$D
 OUT=$($A -s 192.168.0.1:5555 shell "su -c 'nohup /system/bin/sh ${HOST_D}/sim-control.sh worker $TARGET $PREVIOUS >${HOST_D}/sim-switch.log 2>&1 </dev/null & echo STARTED'" 2>&1)
 case "$OUT" in *STARTED*) echo '{"ok":true,"status":"starting","message":"切换已提交，正在核对实际联网状态"}';; *) job failed '无法启动设备端切换任务，未执行切换'; rmdir "$LOCK"; echo '{"error":"设备端切卡任务启动失败"}'; exit 1;; esac
 ;;
worker)
 TARGET=$2; PREVIOUS=$3
 # This worker and its watchdog run on Android, independent of the SSH session.
 nohup /system/bin/sh "$D/sim-control.sh" watchdog "$TARGET" "$PREVIOUS" >"$D/sim-watchdog.log" 2>&1 </dev/null &
 GUARD=$!
 sleep 1
 kill -0 "$GUARD" 2>/dev/null || { job failed '自动回退任务未启动，未切换'; rmdir "$LOCK"; exit 1; }
 OLD=$(readstate | $J -r '.sim_iccid // ""')
 job switching '正在切换，断网后请等待重新连接；120 秒无联网验证会自动回退'
 RESULT=$(postslot "$TARGET")
 printf '%s\n' "$RESULT" > "$D/sim-last-result.json"
 if [ "$(printf '%s' "$RESULT" | $J -r '.result // ""')" != success ]; then
   job waiting_rollback '设备未确认切卡请求，等待自动恢复原卡槽'; exit 1
 fi
 sleep 12
 I=0
 DEADLINE=$(($(date +%s)+65))
 while [ "$I" -lt 6 ] && [ "$(date +%s)" -lt "$DEADLINE" ]; do
   RAW=$(readstate)
   CUR=$(printf '%s' "$RAW" | $J -r '.sim_slot // ""')
   ICC=$(printf '%s' "$RAW" | $J -r '.sim_iccid // ""')
   PPP=$(printf '%s' "$RAW" | $J -r '.ppp_status // ""')
   RESULT=$(printf '%s' "$RAW" | $J -r '.switch_sim_result // ""')
   if [ "$CUR" = "$TARGET" ] && [ "$RESULT" = 0 ] && [ -n "$ICC" ] && [ "$ICC" != "$OLD" ]; then
     case "$PPP" in ppp_connected|ipv4_connected|ipv6_connected|ipv4_ipv6_connected)
       if $C -fsS -m 5 https://connectivitycheck.gstatic.com/generate_204 >/dev/null; then
         job completed '目标卡槽已切换，卡片身份变化及实际联网已核对'
         touch "$LOCK/committed"
         exit 0
       fi;; esac
   fi
   I=$((I+1)); sleep 4
 done
 job waiting_rollback '未确认目标卡联网，等待 120 秒自动回退'
 ;;
watchdog)
 TARGET=$2; PREVIOUS=$3
 sleep 120
 if [ -f "$LOCK/committed" ]; then
   rm "$LOCK/committed"; rmdir "$LOCK"; exit 0
 fi
 job rolling_back '目标卡未验证联网，正在恢复原卡槽'
 I=0
 while [ "$I" -lt 3 ]; do
   postslot "$PREVIOUS" >/dev/null 2>&1
   sleep 8
   RAW=$(readstate)
   if [ "$(printf '%s' "$RAW" | $J -r '.sim_slot // ""')" = "$PREVIOUS" ]; then
     job rolled_back '已恢复原卡槽；目标卡未确认联网'
     rmdir "$LOCK"; exit 0
   fi
   I=$((I+1))
 done
 job rollback_failed '自动恢复未能确认，请连接热点 Wi-Fi，在原厂后台选择原卡槽'
 # Leave lock in place so another request cannot overwrite unresolved recovery.
 ;;
*) echo '{"error":"unknown action"}'; exit 1;;
esac
