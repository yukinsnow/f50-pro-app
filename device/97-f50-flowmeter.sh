#!/system/bin/sh
until [ "$(/system/bin/getprop sys.boot_completed)" = 1 ]; do sleep 2; done
sleep 5
/data/adb/magisk/busybox setsid /system/bin/sh /data/adb/openclaw/rootfs/host/f50-app/flow-meter.sh </dev/null >/dev/null 2>&1 &
