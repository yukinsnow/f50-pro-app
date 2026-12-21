#!/system/bin/sh
# Accumulates cellular (sipa_eth*) bytes per physical SIM slot; survives reboots and counter resets.
if [ -n "${F50_FLOW_DIR:-}" ]; then D=$F50_FLOW_DIR; AWK=awk; elif [ -d /host/f50-app ]; then D=/host/f50-app; AWK=awk; else D=/data/adb/openclaw/rootfs/host/f50-app; AWK="/data/adb/magisk/busybox awk"; fi
CURL=${F50_METER_CURL:-/system/bin/curl}
NETDEV=${F50_METER_NETDEV:-/proc/net/dev}
SHA=${F50_METER_SHA:-/system/bin/sha256sum}
umask 077
S=$D/flow-meter.state
sample() {
 # The modem supplies the *selected* SIM, not the network used for roaming.
 # Keep legacy per-slot totals; add a per-card counter. Never log an ICCID/IMSI.
 id=$($CURL -fsS -m 5 'http://192.168.0.1:8080/goform/goform_get_cmd_process?isTest=false&multi_data=1&cmd=sim_slot,sim_iccid,iccid,sim_imsi,imsi,modem_main_state' 2>/dev/null | "$D/jq" -er '
   select(.sim_slot=="11" or .sim_slot=="12") | select(.modem_main_state=="modem_init_complete") |
   ([.sim_iccid,.iccid]|map(select(type=="string" and test("^[0-9]{18,22}[fF]?$")))|.[0]) as $icc |
   ([.sim_imsi,.imsi]|map(select(type=="string" and test("^[0-9]{14,16}$")))|.[0]) as $imsi |
   ($icc // $imsi) as $card | select($card != null) | .sim_slot + " " + ($card | ascii_upcase)' 2>/dev/null)
 slot=; card=; tag=-
 case "$id" in "11 "*|"12 "*) slot=${id%% *}; card=${id#* }; tag=$(printf '%s' "$card" | "$SHA" | cut -c1-32);; esac
 unset id card
 boot=$(cat /proc/sys/kernel/random/boot_id)
 [ -f "$S" ] || : >"$S"
 $AWK -v tag="$tag" -v slot="$slot" -v boot="$boot" -v now="$(date +%s)" '
  $1=="B"||$1=="S"||$1=="U"||$1=="I"{ if($1=="B")ob=$2; else if($1=="S")os=$2; else if($1=="U")ou=$2; else oi=$2; seen=1; next }
  $1=="T"||$1=="L"||$1=="C"{ if($1=="T")t[$2]=$3; else if($1=="L")l[$2]=$3; else cc[$2]=$3; seen=1; next }
  { gsub(":"," "); if($1 ~ /^sipa_eth[0-9]+$/) c[$1]=$2+$10 }
  END{
   if(slot!="11"&&slot!="12")slot=os; if(slot=="")slot="11";
   if(length(tag)!=32)tag="-"
   if(tag!="-" && !(tag in cc))cc[tag]=(oi=="" && os==slot ? t[slot]+0 : 0)
   for(i in c){
     d=0; if(seen){ if(ob!=boot||!(i in l)) d=c[i]; else d=(c[i]>=l[i]?c[i]-l[i]:c[i]) }
     t[slot]+=d
     # Never attribute an interval spanning a SIM change to the new card.
     if(tag!="-" && (oi==tag || (oi=="" && os==slot)))cc[tag]+=d
   }
   print "I",tag
   for(k in cc)printf "C %s %.0f\n",k,cc[k]
   print "B",boot; print "S",slot; print "U",now
   for(k in t)printf "T %s %.0f\n",k,t[k]
   for(i in c)printf "L %s %.0f\n",i,c[i]
  }' "$S" "$NETDEV" >"$S.tmp" && mv "$S.tmp" "$S"
}
[ "$1" = once ] && { sample; exit; }
P=$D/flow-meter.pid
o=$(cat "$P" 2>/dev/null); [ -n "$o" ] && [ -r /proc/$o/cmdline ] && tr '\000' ' ' </proc/$o/cmdline | grep -q flow-meter.sh && exit 0
echo $$ >"$P"
while true; do sample; sleep 30; done
