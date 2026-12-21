#!/system/bin/sh
export PATH=/system/bin:/system/xbin:$PATH
if [ -d /host/f50-app ]; then D=/host/f50-app; AND=/proc/1/root; else D=/data/adb/openclaw/rootfs/host/f50-app; AND=; fi
J=$D/jq
A=$AND/data/user/0/com.minikano.f50_sms/files/adb
# Fixed read-only command; no caller-supplied shell input or profile mutations.
OUT=$("$A" -s localhost:5555 shell "su -c '/data/adb/f50-esim/manager.sh list'" 2>/dev/null)
if ! printf '%s' "$OUT" | "$J" -e '.ok == true and (.data | type == "array")' >/dev/null 2>&1; then
 MSG=$(printf '%s' "$OUT" | "$J" -r '.error // "eSIM 实时读取失败，请确认 SIM2 与读卡服务状态"' 2>/dev/null)
 [ -n "$MSG" ] || MSG='设备读卡通道不可用'
 "$J" -nc --arg error "$MSG" '{error:$error}'
 exit 0
fi
NET=$(/system/bin/curl -fsS -m 6 'http://192.168.0.1:8080/goform/goform_get_cmd_process?isTest=false&multi_data=1&cmd=sim_slot,sim_iccid,ppp_status,network_type,network_provider_fullname' 2>/dev/null)
# Unknown modem readback stays unknown; never infer connectivity from enabled.
printf '%s' "$OUT" | "$J" -c --argjson net "${NET:-null}" '{profiles:[.data[] | {iccid,profileName,profileNickname,profileState,serviceProviderName}],modem:$net,readAt:(now|floor)}'
