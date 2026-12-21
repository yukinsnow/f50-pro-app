#!/bin/sh
# Short device status summary for the terminal agent (runs inside the chroot).
export PATH=/system/bin:/system/xbin:/usr/local/bin:/usr/bin:/bin
echo "运行时间: $(uptime 2>/dev/null)"
echo "内存: $(awk '/MemTotal/{t=$2} /MemAvailable/{a=$2} END{printf "总 %d MB, 可用 %d MB", t/1024, a/1024}' /proc/meminfo 2>/dev/null)"
echo "数据分区: $(df -h /data 2>/dev/null | awk 'NR==2{print $3" 已用 / "$2" 总计"}')"
echo "局域网 br0: $(ip -4 addr show br0 2>/dev/null | awk '/inet /{print $2}')"
echo "WAN sipa_eth0: $(ip -4 addr show sipa_eth0 2>/dev/null | awk '/inet /{print $2}')"
echo "网关连通: $(ping -c 1 -W 2 192.168.0.1 2>/dev/null | awk -F'[ ,]+' '/packets transmitted/{print $6" 丢包"}')"
echo "公网连通: $(ping -c 1 -W 2 223.5.5.5 2>/dev/null | awk -F'[ ,]+' '/packets transmitted/{print $6" 丢包"}')"
