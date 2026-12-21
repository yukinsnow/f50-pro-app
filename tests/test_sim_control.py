"""Hardware-free checks: no ADB/radio or real network calls are executed."""
import json, os, subprocess, tempfile, unittest
from pathlib import Path
SRC=Path(__file__).resolve().parents[1]/'device/sim-control.sh'
class SimControl(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory(); self.d=Path(self.tmp.name)
  self.state=self.d/'state.json'; self.state.write_text(json.dumps({'sim_slot':'11','network_type':'5G','ppp_status':'ipv4_ipv6_connected'}))
  curl=self.d/'curl'; curl.write_text('''#!/usr/bin/python3
import json,sys
from pathlib import Path
p=Path(__file__).with_name('state.json')
a=sys.argv
if '-X' in a:
 Path(__file__).with_name('posts').open('a').write(a[-1]+'\\n')
 if not Path(__file__).with_name('fail-post').exists():
  s=json.loads(p.read_text());s['sim_slot']=a[-1].split('slot=')[1].split('&')[0];p.write_text(json.dumps(s))
 print('{"result":"success"}')
else: print(p.read_text())
'''); curl.chmod(0o755)
  sleep=self.d/'sleep';sleep.write_text('#!/bin/sh\nexit 0\n');sleep.chmod(0o755)
  src=SRC.read_text();start=src.index('if [ -d /host/f50-app ]');end=src.index('\nJ=$D/jq',start)
  src=src[:start]+f'D={self.d}; AND={self.d}'+src[end:]
  src=src.replace('J=$D/jq','J=/usr/bin/jq').replace('C=/system/bin/curl',f'C={curl}')
  self.script=self.d/'control.sh';self.script.write_text(src)
 def tearDown(self): self.tmp.cleanup()
 def run_script(self,*args):
  p=subprocess.run(['sh',str(self.script),*args],env={**os.environ,'PATH':str(self.d)+':'+os.environ['PATH']},capture_output=True,text=True,timeout=10)
  return p,json.loads(p.stdout) if p.stdout.strip() else None
 def test_physical_mapping(self):
  p,d=self.run_script('list');self.assertEqual(p.returncode,0);self.assertEqual([(s['id'],s['selected']) for s in d['slots']],[('11',True),('12',False)])
 def test_reject_subscription_id(self):
  p,d=self.run_script('start','3');self.assertNotEqual(p.returncode,0);self.assertIn('error',d);self.assertFalse((self.d/'posts').exists())
 def test_same_slot_does_not_mutate(self):
  p,d=self.run_script('start','11');self.assertEqual(d['status'],'unchanged');self.assertFalse((self.d/'posts').exists())
 def test_busy_prevents_second_change(self):
  (self.d/'sim-switch.lock').mkdir();p,d=self.run_script('start','12');self.assertIn('error',d);self.assertFalse((self.d/'posts').exists())
 def test_unrecognized_original_slot_rejected(self):
  self.state.write_text('{"sim_slot":"99"}');p,d=self.run_script('start','12');self.assertIn('error',d);self.assertFalse((self.d/'posts').exists())
 def test_watchdog_restores_original(self):
  self.state.write_text('{"sim_slot":"12"}');(self.d/'sim-switch.lock').mkdir()
  self.run_script('watchdog','12','11');self.assertEqual(json.loads(self.state.read_text())['sim_slot'],'11');self.assertEqual(json.loads((self.d/'sim-job.json').read_text())['status'],'rolled_back')
 def test_completed_switch_not_rolled_back(self):
  (self.d/'sim-switch.lock').mkdir();(self.d/'sim-switch.lock/committed').touch();self.run_script('watchdog','12','11');self.assertFalse((self.d/'posts').exists())
 def test_failed_rollback_is_not_success(self):
  self.state.write_text('{"sim_slot":"12"}');(self.d/'sim-switch.lock').mkdir();(self.d/'fail-post').touch()
  self.run_script('watchdog','12','11');self.assertEqual(json.loads((self.d/'sim-job.json').read_text())['status'],'rollback_failed');self.assertTrue((self.d/'sim-switch.lock').exists())
if __name__=='__main__': unittest.main()
