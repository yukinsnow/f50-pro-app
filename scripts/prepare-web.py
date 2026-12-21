#!/usr/bin/env python3
"""Stamp web resources and prepare local device assets without losing its API root."""
from pathlib import Path
import hashlib,json,re,shutil
root=Path(__file__).resolve().parent.parent
public=root/'public'
build=hashlib.sha256(b''.join((public/f).read_bytes() for f in ['app.js','reef.js','style.css','sw.js','update.html','icon.svg','manifest.json'])).hexdigest()[:16]
s=(public/'index.html').read_text()
s=re.sub(r'(href="style\.css|src="(?:app|reef)\.js)(?:\?[^" ]*)?"',lambda m:m[1]+'?v='+build+'"',s)
s=re.sub(r'<script>window.APP_BUILD = .*?</script>\n','',s)
s=s.replace('</head>', '<script>window.APP_BUILD = '+json.dumps(build)+';</script>\n</head>')
(public/'index.html').write_text(s)
(public/'version.json').write_text(json.dumps({'build':build})+'\n')
for f in public.iterdir():
 if f.is_file():shutil.copy2(f,root/'device/www'/f.name)
p=root/'device/www/index.html'
p.write_text(p.read_text().replace("window.API_ROOT = '/api'", "window.API_ROOT = '/cgi-bin'"))
assert 'src="reef.js?v='+build+'"' in s
assert p.read_text().replace("window.API_ROOT = '/cgi-bin'", "window.API_ROOT = '/api'")==s
print('Web build '+build)
