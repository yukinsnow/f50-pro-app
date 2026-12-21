(()=>{
 const anchor=document.querySelector('#cellsCard');if(!anchor||!['/api','/cgi-bin'].includes(window.API_ROOT))return;
 const card=document.createElement('article');card.className='card tool';card.tabIndex=0;card.setAttribute('role','button');
 card.innerHTML='<div class="tool-head"><span class="tool-ico blue"><svg><use href="#i-clash"/></svg></span><span class="tool-name">Reef 代理</span></div><p class="tool-desc">订阅与节点管理</p>';anchor.before(card);
 card.id='reefCard';
 card.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();card.click()}};
 card.onclick=()=>{
 window.openReefSheet(`<div id="reefPanel"><style>
 #reefPanel{color-scheme:light;color:var(--ink)}#reefPanel fieldset{border:none;min-width:0;padding:0;margin:0}#reefPanel :is(input,select){font:inherit;color:var(--ink);background:#fff;border:none;width:100%;min-width:0;font-size:16px}#reefPanel summary{cursor:pointer;color:var(--blue);padding:15px;font-weight:600;font-size:14px}#reefPanel .hero-s{color:var(--ink-2);line-height:1.6}#reefPanel output{display:block;color:#be5225;font-size:14px;overflow-wrap:anywhere}#reefPanel button:disabled{opacity:.5}#reefPanel [hidden]{display:none}#reefPanel .hero svg{width:26px;height:26px}#reefPanel .list-row{min-height:50px}#reefPanel details .btn-row{margin:12px}#reefPanel #delete{color:#d64242}
 #reefPanel #latencyList{max-height:38vh;overflow:auto}#reefPanel .probeRow{font:inherit;font-size:14px;background:white;border:0;border-bottom:1px solid #edf0f4;display:flex;align-items:center;text-align:left;gap:8px;padding:12px;width:100%;color:inherit;cursor:pointer}#reefPanel .probeRow span{flex:1;overflow-wrap:anywhere}#reefPanel .probeRow b{white-space:nowrap;font-variant-numeric:tabular-nums;color:#536477}#reefPanel .probeRow[aria-pressed=true]{background:#eff6ff}#reefPanel .fast b,#reefPanel #nodes.fast{color:#078343}#reefPanel .slow b{color:#b86108}#reefPanel .failed b{color:#bd4040}
 </style><div class="hero"><div class="hero-ico clash"><svg><use href="#i-clash"/></svg></div><div><div class="hero-t" id="reefStatus">读取中…</div><div class="hero-s">192.168.0.1:7890 · HTTP / SOCKS5</div></div></div>
 <output aria-live="polite"></output><fieldset hidden>
 <button class="btn" id="power"></button><p class="hero-s">仅手动代理，开启后热点内设备均可使用。</p>
 <div class="section-label">订阅管理</div><div class="list"><label class="list-row"><span class="k">订阅</span><select id="subs"></select></label>
 <details><summary>＋ 导入订阅 · 自动识别</summary><label class="list-row"><input id="label" placeholder="备注（可选）" maxlength="30"></label><label class="list-row"><input id="url" type="password" autocomplete="off" placeholder="https://…"></label><div class="btn-row"><button class="btn" id="add">导入订阅</button></div><p class="list-row hero-s">粘贴 HTTPS 订阅链接，自动识别 Clash YAML、Base64 和节点列表。支持 VLESS REALITY / Vision、Trojan TCP、SS AEAD 和 SOCKS5。请仅在可信网络导入。</p></details></div>
 <div class="btn-row" id="subActions"><button class="btn ghost" id="update">更新订阅</button><button class="btn ghost" id="delete">删除订阅</button></div>
 <div class="section-label">代理模式</div><div id="modes" class="btn-row"><button class="btn ghost" data-mode="rule">规则</button><button class="btn ghost" data-mode="global">全局</button><button class="btn ghost" data-mode="direct">直连</button></div>
 <div class="list"><label class="list-row"><span class="k">当前节点</span><select id="nodes"></select></label></div><button class="btn ghost" id="latencyTest">测试延迟</button>
 <p class="hero-s" id="latencyHint" aria-live="polite"></p><div class="list" id="latencyList" hidden></div><p class="hero-s" id="info"></p><p class="hero-s">按域名、端口、IP 字面量和 MATCH 分流。其他策略组及未匹配流量使用所选节点。切换仅影响新连接。</p></fieldset></div>`);
 const d=document.querySelector('#reefPanel');
 const $=s=>d.querySelector(s), out=$('output'),form=$('fieldset'),subs=$('#subs'),nodes=$('#nodes');let state,busy=false;
 let times;
 function results(s){
   const box=$('#latencyList'), hint=$('#latencyHint');
   $('#latencyTest').hidden=!s.nodes.length;
   box.replaceChildren();box.hidden=!times;hint.textContent='';nodes.classList.remove('fast');
   if(!times)return;
   const ok=times.filter(t=>t>0), best=Math.min(...ok);
   hint.textContent=`HTTPS 204 · ${ok.length}/${times.length} 可用`+(ok.length?` · 最快 ${best} ms`:' · 请稍后重试');
   const rows=[];
   times.forEach((t,i)=>{
     const label=t>0?t+' ms'+(t===best?' · 最快':''):t===0?'未测完':'超时或失败';
     const opt=nodes.options[i];opt.textContent=s.nodes[i]+' · '+label;
     if(t===best){opt.style.color='#078343';if(i===s.selected)nodes.classList.add('fast')}
     const row=document.createElement('button');row.type='button';row.className='probeRow '+(t===best?'fast':t<=0?'failed':t>1000?'slow':'');
     row.setAttribute('aria-pressed',i===s.selected);
     const name=document.createElement('span'),ms=document.createElement('b');name.textContent=s.nodes[i];ms.textContent=label;row.append(name,ms);
     row.onclick=()=>{if(i!==s.selected)act('node',{index:i})};rows.push({row,t});
   });
   rows.sort((a,b)=>(a.t>0?a.t:Infinity)-(b.t>0?b.t:Infinity)).forEach(x=>box.append(x.row));
 }
 function draw(s){if(s.latency)times=s.latency;else if(!state||s.active!==state.active||JSON.stringify(s.nodes)!==JSON.stringify(state.nodes))times=null;state=s;form.hidden=false;const empty=!s.subs.length;for(const [el,list,i] of [[subs,s.subs,s.active],[nodes,s.nodes,s.selected]]){el.replaceChildren(...(empty?['暂无订阅']:list).map((t,j)=>new Option(t,j)));el.selectedIndex=i;el.disabled=empty}
 results(s);
 for(const el of d.querySelectorAll('[data-mode]')){el.classList.toggle('ghost',el.dataset.mode!==s.mode);el.setAttribute('aria-pressed',el.dataset.mode===s.mode);el.disabled=empty}
 $('#power').textContent=s.running?'停止代理':'启动代理';$('#power').classList.toggle('danger',s.running);$('#reefStatus').textContent=s.running?'代理运行中':'代理已停止';$('#subActions').hidden=empty;$('#power').disabled=$('#delete').disabled=$('#update').disabled=empty;
 $('#info').textContent=empty?'请先导入订阅':`${s.format||"自动"} · ${s.nodes.length} 个节点 · 跳过 ${s.skipped} 个节点 · ${s.rules} 条规则 · 忽略 ${s.ignored} 条规则`;
 card.querySelector('p').textContent=s.running?'运行中 · '+({global:'全局',rule:'规则',direct:'直连'})[s.mode]:'已停止 · '+s.subs.length+' 份订阅';if(empty)$('details').open=true}
 async function act(op,extra={}){if(busy)return;busy=true;form.disabled=true;out.textContent=op==='latency'?'正在逐个测试节点，最多约 21 秒…':['add','update'].includes(op)?'正在下载并识别订阅…':'处理中…';try{const r=await fetch(window.API_ROOT+'/reef/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({op,...extra}),cache:'no-store'});if(r.status===401)throw Error("登录已过期，请刷新页面重新登录");const s=await r.json();if(!d.isConnected)return;if(s.error)throw Error(s.error);if(['sub','delete','update','add'].includes(op))times=null;draw(s);out.textContent='';if(op==='add'){$('#url').value=$('#label').value='';$('details').open=false}}catch(e){if(!d.isConnected)return;if(state)draw(state);else $('#reefStatus').textContent='读取失败';out.textContent=e instanceof SyntaxError?'服务不可用，请重新登录':e.message}finally{busy=false;form.disabled=false}}
 $('#latencyTest').onclick=()=>act('latency');
 act('status');
 $('#add').onclick=()=>act('add',{url:$('#url').value.trim().replace(/[\u200B-\u200D\uFEFF]/g,''),label:$('#label').value.trim()});$('#update').onclick=()=>act('update',{index:state.active});$('#delete').onclick=()=>{if(confirm('删除当前订阅？最后一份删除后将停止代理。'))act('delete',{index:state.active})};$('#power').onclick=()=>act(state.running?'stop':'start');subs.onchange=()=>act('sub',{index:subs.selectedIndex});nodes.onchange=()=>act('node',{index:nodes.selectedIndex});$('#modes').onclick=e=>{if(e.target.dataset.mode)act('mode',{mode:e.target.dataset.mode})};
 };
})();
