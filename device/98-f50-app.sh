#!/system/bin/sh
export PATH=/system/bin:/system/xbin:/data/adb/magisk
BASE=/data/adb/openclaw/rootfs/host/f50-app
[ -d "$BASE/www" ] || BASE=/data/adb/openclaw/rootfs/host/f50-app
BB=/data/adb/magisk/busybox
PIDFILE=$BASE/web-watch.pid
oldpid=$(cat "$PIDFILE" 2>/dev/null)
case "$oldpid" in
  ''|*[!0-9]*) ;;
  *) if [ -r "/proc/$oldpid/cmdline" ] && tr '\000' ' ' < "/proc/$oldpid/cmdline" | grep -q '/98-f50-app.sh'; then exit 0; fi ;;
esac
echo $$ > "$PIDFILE"
while [ "$(/system/bin/getprop sys.boot_completed)" != "1" ]; do sleep 2; done
while true; do
  if ! /system/bin/netstat -lnt 2>/dev/null | grep -q '127.0.0.1:8091 .*LISTEN'; then
    F50_SMS_DIR="$BASE" "$BB" setsid "$BASE/sms-bridge" </dev/null >>"$BASE/sms-bridge.log" 2>&1 &
  fi
  if ! /system/bin/netstat -lnt 2>/dev/null | grep -q ':8090 .*LISTEN'; then
    "$BB" setsid "$BB" httpd -f -p 192.168.0.1:8090 -h "$BASE/www" </dev/null >>"$BASE/httpd.log" 2>&1 &
  fi
  sleep 15
done
