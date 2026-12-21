#!/system/bin/sh
export PATH=/system/bin:$PATH
D=/proc/1/root
g() { getprop "$1" 2>/dev/null; }
echo "NET=$(awk '/br0:/ {print $2" "$10}' /proc/net/dev)"
echo "CARRIER=$(g gsm.operator.alpha)"
echo "NTTYPE=$(g gsm.network.type)"
echo "SIMSTATE=$(g gsm.sim.state)"
echo "VERSION=$(g ro.build.display.id)"
echo "BATT=$(cat /sys/class/power_supply/battery/capacity 2>/dev/null)"
echo "STORAGE=$(df -k $D/data 2>/dev/null | tail -1 | awk '{print $2" "$4}')"
echo "CLIENTS=$(awk 'NR>1 && $4!="00:00:00:00:00:00" && $6=="br0"' /proc/net/arp 2>/dev/null | wc -l)"
echo "UPTIME=$(cut -d. -f1 /proc/uptime)"
SECRET=$(grep -m1 secret /host/mihomo/config.yaml 2>/dev/null | sed 's/.*secret//' | tr -dc 'A-Za-z0-9')
AUTH="Authorization: Bearer $SECRET"
echo "MIHOMO=$(pidof mihomo >/dev/null 2>&1 && echo 200 || echo 0)"
echo "ARP=$(awk 'NR>1 && $4!="00:00:00:00:00:00" && $6=="br0" {print $1"|"$4}' /proc/net/arp 2>/dev/null | tr '\n' ',')"
echo "LED=$(cat /sys/class/leds/net_green/brightness 2>/dev/null)"
echo "ESIM=$(test -f $D/data/adb/f50-esim/eid.sha256 && echo ready || echo none)"
echo "CLIENTLIST=$(/system/bin/curl -fsS -m 5 http://127.0.0.1:8091/clients)"
echo "__END__"
