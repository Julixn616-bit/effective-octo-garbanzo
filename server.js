// Ampere Ascent - servidor cooperativo sin dependencias. Uso: node server.js
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),os=require('os');
const PORT=process.env.PORT||3000,TS=40,W=44,H=32,DT=1/30;
const TIERS=[['ULV','#d97706','Boiler Works'],['LV','#94a3b8','Steel Mill'],['MV','#38bdf8','Coolant Plant'],['HV','#22c55e','Refinery'],['EV','#f97316','Smeltery'],['IV','#a855f7','Blast Core'],['LuV','#14b8a6','Cleanroom'],['ZPM','#84cc16','Reactor Bay'],['UV','#6366f1','Fusion Ring'],['UHV','#eab308','Vault'],['UEV','#ec4899','Rift Sector'],['UIV','#fb923c','Quantum Core'],['UXV','#60a5fa','Star Array'],['OpV','#d946ef','Singularity'],['MAX','#fbbf24','Sanctum']];
const lobbies=new Map(),CH='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const rnd=(a,b)=>a+Math.random()*(b-a),ri=(a,b)=>Math.floor(rnd(a,b+1));
const mkCode=()=>{let s;do{s=Array.from({length:6},()=>CH[ri(0,CH.length-1)]).join('')}while(lobbies.has(s));return s};

// ---- WebSocket minimo (RFC 6455, solo texto) ----
function frame(str){const b=Buffer.from(str),l=b.length;let h;if(l<126)h=Buffer.from([0x81,l]);else if(l<65536){h=Buffer.alloc(4);h[0]=0x81;h[1]=126;h.writeUInt16BE(l,2)}else{h=Buffer.alloc(10);h[0]=0x81;h[1]=127;h.writeBigUInt64BE(BigInt(l),2)}return Buffer.concat([h,b])}
function readFrames(p,cb){
 for(;;){const b=p.buf;if(b.length<2)return;const op=b[0]&15;let len=b[1]&127,off=2;
  if(len===126){if(b.length<4)return;len=b.readUInt16BE(2);off=4}else if(len===127){if(b.length<10)return;len=Number(b.readBigUInt64BE(2));off=10}
  if(len>8192){p.sock.destroy();return}const mk=b[1]&128;if(mk)off+=4;if(b.length<off+len)return;
  let d=b.slice(off,off+len);if(mk){const m=b.slice(off-4,off);d=Buffer.from(d.map((x,i)=>x^m[i&3]))}
  p.buf=b.slice(off+len);
  if(op===8){p.sock.end();return}if(op===9){if(d.length<126)p.sock.write(Buffer.concat([Buffer.from([0x8a,d.length]),d]))}else if(op===1||op===0){p.fg=op===1?d:Buffer.concat([p.fg||Buffer.alloc(0),d]);if(p.fg.length>8192){p.sock.destroy();return}if(b[0]&128){const s_=p.fg.toString();p.fg=null;cb(s_)}}}}
const send=(p,o)=>{if(!p.sock)return;try{p.sock.write(frame(JSON.stringify(o)))}catch(e){}};
const bc=(L,o)=>{const f=frame(JSON.stringify(o));for(const p of L.players.values())if(p.sock)try{p.sock.write(f)}catch(e){}};

// ---- Lobbies ----
const info=L=>({id:L.id,name:L.name,state:L.state,mode:L.mode,dif:dfI(L),mods:L.mods||[],floor:L.floor,n:L.players.size,host:L.host,players:[...L.players.values()].map(p=>({id:p.id,name:p.name,cls:p.cls,ready:p.ready}))});
const pushLobby=L=>bc(L,{t:'lobby',...info(L)});
const json=(r,o)=>{r.setHeader('Content-Type','application/json');r.end(JSON.stringify(o))};
const srv=http.createServer((q,r)=>{
 let u;try{u=new URL(q.url,'http://x')}catch(e){r.statusCode=400;return r.end()}
 if(u.pathname==='/api/mods')return json(r,MODS);
 if(u.pathname==='/api/leaderboard'){const k=u.searchParams.get('b')||'w1';return json(r,/^(t|w[0-6])$/.test(k)?(LB[k]||[]):[])}
 if(u.pathname==='/api/lobbies')return json(r,[...lobbies.values()].map(info));
 if(u.pathname==='/api/create'){if(lobbies.size>=40){r.statusCode=503;return json(r,{err:'busy'})}const L={id:mkCode(),name:(u.searchParams.get('name')||'Expedition').slice(0,24),players:new Map(),state:'lobby',mode:'tower',dif:1,mods:[],host:null,floor:1,eid:0};lobbies.set(L.id,L);setTimeout(()=>{if(!L.players.size)lobbies.delete(L.id)},120000);return json(r,{id:L.id})}
 if(u.pathname.startsWith('/sprites/')){const f=path.basename(u.pathname),fp=path.join(__dirname,'sprites',f);if(/^[a-z0-9_]+\.png$/.test(f)&&fs.existsSync(fp)){r.setHeader('Content-Type','image/png');return r.end(fs.readFileSync(fp))}r.statusCode=404;return r.end()}
 if(u.pathname!=='/'&&u.pathname!=='/index.html'){r.statusCode=404;return r.end('Not found')}
 let html;try{html=fs.readFileSync(path.join(__dirname,'index.html'))}catch(e){r.statusCode=500;r.setHeader('Content-Type','text/plain; charset=utf-8');return r.end('No encuentro index.html: ponelo en la misma carpeta que server.js.')}
 r.setHeader('Content-Type','text/html; charset=utf-8');r.setHeader('Cache-Control','no-store');r.end(html);
});
const GRACE=90000; // ms que se guarda a un jugador caido para que pueda volver
function dropP(L,p,left){
 if(p.dcT){clearTimeout(p.dcT);p.dcT=0}
 if(L.players.get(p.id)!==p)return;
 L.players.delete(p.id);
 if(L.host===p.id){const h=[...L.players.values()].find(q=>!q.dc);L.host=h?h.id:(L.players.keys().next().value||null)}
 if(!L.players.size){lobbies.delete(L.id);return}
 if(left)bc(L,{t:'chat',sys:1,x:p.name+' left the expedition.'});
 pushLobby(L)}
function attach(L,p,sock){
 sock.on('data',d=>{if(p.sock!==sock)return;p.last=Date.now();p.buf=Buffer.concat([p.buf,d]);readFrames(p,m=>{try{onMsg(L,p,JSON.parse(m))}catch(e){}})});
 const bye=()=>{
  if(p.sock!==sock)return; // un socket viejo que ya fue reemplazado no debe tocar al jugador
  p.sock=null;
  if(L.state==='lobby'){dropP(L,p);return}
  p.dc=Date.now();p.in={}; // partida en curso: queda como fantasma (invulnerable) hasta que vuelva o venza el plazo
  bc(L,{t:'chat',sys:1,x:p.name+' lost connection. Waiting '+GRACE/1000+'s for them to come back.'});
  p.dcT=setTimeout(()=>dropP(L,p,1),GRACE)};
 sock.on('close',bye);sock.on('error',bye)}
srv.on('upgrade',(q,sock)=>{
 let u;try{u=new URL(q.url,'http://x')}catch(e){sock.destroy();return}
 const L=lobbies.get((u.searchParams.get('lobby')||'').toUpperCase()),rp=L?L.players.get(u.searchParams.get('rc')||''):null,back=!!(rp&&rp.tok&&rp.tok===u.searchParams.get('tok'));
 if(!L||(!back&&(L.players.size>=4||L.state!=='lobby'))){sock.destroy();return}
 sock.setNoDelay(true);
 sock.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+crypto.createHash('sha1').update(q.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64')+'\r\n\r\n');
 let p;
 if(back){ // reconexion: mismo jugador, socket nuevo
  p=rp;const old=p.sock;p.sock=sock;p.adm=isAdm(sock);p.buf=Buffer.alloc(0);p.in={};p.last=Date.now();p.dc=0;
  if(p.dcT){clearTimeout(p.dcT);p.dcT=0}
  if(old)try{old.destroy()}catch(e){}
  send(p,{t:'hi',id:p.id,tok:p.tok,tiers:TIERS,cls:CL,gear:GEAR,rc:1,adm:p.adm?1:0});
  if(L.state==='active'&&L.fm){send(p,{...L.fm,ti:L.ti,lp:L.lp,fl:L.floor,rc:1});sync(p)}
  send(p,{t:'lobby',...info(L)});
  bc(L,{t:'chat',sys:1,x:p.name+' reconnected.'})}
 else{
  const c=u.searchParams.get('cls');
  p={id:crypto.randomBytes(3).toString('hex'),tok:crypto.randomBytes(8).toString('hex'),last:Date.now(),dc:0,sock,name:(u.searchParams.get('name')||'Anon').slice(0,14),cls:CL[c]?c:'vanguard',skin:Math.max(0,Math.min(27,parseInt(u.searchParams.get('skin'))||0)),body:Math.max(0,Math.min(31,parseInt(u.searchParams.get('body'))||0)),ready:false,adm:isAdm(sock),in:{},buf:Buffer.alloc(0)};
  L.players.set(p.id,p);if(!L.host)L.host=p.id;
  send(p,{t:'hi',id:p.id,tok:p.tok,tiers:TIERS,cls:CL,gear:GEAR,adm:p.adm?1:0});pushLobby(L)}
 attach(L,p,sock)});
function onMsg(L,p,m){
 if(m.t==='png'){send(p,{t:'pg',c:+m.c||0});return}
 if(m.t==='chat'){const x=String(m.x==null?'':m.x).replace(/[\x00-\x1f\x7f]+/g,' ').trim().slice(0,120),now=Date.now();if(!x||now-(p.ct||0)<400)return;p.ct=now;bc(L,{t:'chat',id:p.id,n:p.name,c:p.cls,x});return}
 if(m.t==='cls'&&CL[m.v]&&L.state==='lobby'){p.cls=m.v;pushLobby(L)}
 else if(m.t==='skin'){p.skin=Math.max(0,Math.min(27,m.v|0));p.body=Math.max(0,Math.min(31,m.b|0))}
 else if(m.t==='ready'&&L.state==='lobby'){p.ready=!p.ready;pushLobby(L)}
 else if(m.t==='mode'&&L.host===p.id&&L.state==='lobby'&&(m.v==='tower'||m.v==='waves')){L.mode=m.v;L.mods=(L.mods||[]).filter(i=>okM(L,MID.get(i)));pushLobby(L)}
 else if(m.t==='dif'&&L.host===p.id&&L.state==='lobby'&&Number.isInteger(m.v)&&m.v>=0&&m.v<DIFFS.length){L.dif=m.v;pushLobby(L)}
 else if(m.t==='mod'&&L.host===p.id&&L.state==='lobby')toggleMod(L,p,m.v);
 else if(m.t==='modr'&&L.host===p.id&&L.state==='lobby')rollMods(L,m.v);
 else if(m.t==='modc'&&L.host===p.id&&L.state==='lobby'){L.mods=[];pushLobby(L)}
 else if(m.t==='start'&&L.host===p.id&&L.state==='lobby'){const w=[...L.players.values()].filter(q=>q.id!==L.host&&!q.ready).length;if(w)send(p,{t:'toast',text:`Waiting for ${w} player${w>1?'s':''} to be ready.`});else startRun(L)}
 else if(m.t==='adm')admin(L,p,m);
 else if(m.t==='in'&&L.state==='active'){const a=+m.a;p.in={u:!!m.u,d:!!m.d,l:!!m.l,r:!!m.r,f:!!m.f,a:Number.isFinite(a)?a:0}}
 else if(L.state==='active'&&p.alive){if(m.t==='q'||m.t==='r')cast(L,p,m.t);else if(m.t==='use')use(L,p);else if(m.t==='sp')spend(p,m.v);else if(m.t==='pk')pickSkill(p,m.v);else if(m.t==='mq'||m.t==='mr')pickMut(p,m.t==='mq'?0:1,m.v);else if(m.t==='core')pickCore(p,m.v);else if(m.t==='rpk')respec(L,p);else if(m.t==='eq')eqp(L,p,m.v);else if(m.t==='oc')oc(L,p,m.v);else if(m.t==='qoc')quickOc(L,p);else if(m.t==='spa')spendAll(p,m.v);else if(m.t==='sell')sell(p,m.v);else if(m.t==='sellall')sellAll(p);else if(m.t==='buy')buy(L,p,m.v);else if(m.t==='rr')reroll(L,p);else if(m.t==='skip')skipW(L,p)}
}

// ---- Reglas del juego ----
const CL={
 vanguard:{name:'Steam Vanguard',role:'Frontline Tank / Melee',hp:170,spd:195,dmg:16,rate:.38,kind:'melee',range:72,
  q:{n:'Steam Slam',d:'Wide cleave that shoves enemies back and leaves a scalding steam cloud that burns and slows.',cd:6,eu:25,r:115,m:2.2,kb:80,x:'steam'},
  r:{n:'Overpressure',d:'Taunts enemies and wraps you in a shield. After 5s the boiler vents: a stunning blast that grows with the shield you have left.',cd:16,eu:40,r:240,sh:90,me:1,taunt:1,vt:5,col:'#d97706',x:'vent'}},
 technomancer:{name:'Arc Technomancer',role:'Ranged High-Voltage DPS',hp:100,spd:200,dmg:9.5,rate:.2,kind:'bolt',pspd:520,
  q:{n:'Chain Voltage',d:'Lightning jumps between up to 5 enemies and short-circuits each link (stun).',cd:5,eu:30,chain:5,m:1.8,stun:.45},
  r:{n:'Storm Coil',d:'Charges up and discharges 3 growing pulses around you. The last one is huge and stuns.',cd:14,eu:45,r:170,m:1,col:'#a855f7',follow:1,waves:[[0,.55,.5,0,0],[.5,.8,.8,0,30],[1,1.15,2.1,.9,90]]}},
 machinist:{name:'Cryo Machinist',role:'Turrets & Crowd Control',hp:120,spd:190,dmg:9,rate:.35,kind:'bolt',pspd:480,sl:1.5,
  q:{n:'Cryo Turret',d:'Deploys a turret (max 2) that shoots and slows. When it expires it shatters in a freezing burst.',cd:9,eu:35,turret:1,maxT:2,sm:1,m:.9},
  r:{n:'Absolute Zero',d:'Leaves a frost field for 5s that slows hard and flash-freezes anyone who lingers for 1.5s.',cd:16,eu:40,r:210,m:1,slow:4,fz:1.5,col:'#7dd3fc',x:'frost'}},
 medic:{name:'Bio-Circuit Medic',role:'Squad Support & Overclock',hp:105,spd:205,dmg:7,rate:.3,kind:'bolt',pspd:500,
  q:{n:'Repair Pulse',d:'Heals nearby allies and leaves a nanite cloud that keeps healing for 4s.',cd:7,eu:30,r:230,heal:.28,col:'#4ade80',x:'nanite'},
  r:{n:'Overclock',d:'Allies deal more damage and move faster. The surge stuns nearby enemies and defibrillates one fallen ally.',cd:18,eu:45,r:300,buff:6,bf:1.3,col:'#facc15',stun:.6,x:'defib'}},
 pyromancer:{name:'Thermal Pyromancer',role:'Burn / Area Denial',hp:110,spd:195,dmg:7,rate:.5,kind:'spread',pspd:380,
  q:{n:'Scorch Burst',d:'Fire burst that ignites enemies and leaves an ember patch that keeps burning.',cd:5,eu:30,r:140,m:1.6,burn:4,col:'#f97316',x:'ember'},
  r:{n:'Thermal Runaway',d:'Three expanding heat waves. For 6s, burning enemies explode when they die.',cd:16,eu:45,r:230,m:1,burn:6,col:'#ef4444',follow:1,x:'runaway',waves:[[0,.5,.7,0,0],[.3,.8,.9,0,0],[.6,1,1.1,0,0]]}},
 striker:{name:'Quantum Striker',role:'Blink Assassin / Crit',hp:95,spd:225,dmg:15,rate:.3,kind:'melee',range:58,crit:.25,
  q:{n:'Phase Blink',d:'Blink forward and slash. Your afterimage detonates 0.6s later where you left, stunning whoever stayed.',cd:5,eu:25,blink:220,r:90,m:2.2,col:'#c084fc',x:'echo'},
  r:{n:'Crit Overload',d:'Big damage and speed boost on yourself, and Phase Blink recharges twice as fast.',cd:14,eu:40,r:60,buff:5,bf:1.7,me:1,col:'#e879f9',x:'frenzy'}},
 juggernaut:{name:'Gravity Juggernaut',role:'Vortex Pull / Siege',hp:190,spd:170,dmg:22,rate:.6,kind:'melee',range:84,wm:.5245,
  q:{n:'Gravity Vortex',d:'Opens a singularity that drags enemies in for 3s, then collapses with a stunning implosion.',cd:8,eu:35,r:260,pull:1,m:.8,slow:1.5,col:'#a8a29e',x:'vortex'},
  r:{n:'Seismic Slam',d:'Ground slam that stuns and hurls enemies away, followed by a bigger aftershock.',cd:15,eu:45,r:200,m:1,slow:2.5,col:'#b45309',waves:[[0,1,2.2,1,60],[.55,1.5,1,.5,130]]}},
 marksman:{name:'Railgun Marksman',role:'Long-range Piercing',hp:90,spd:190,dmg:33,rate:.7,kind:'rail',pspd:900,wm:.303,hg:.05,dg:.075,
  q:{n:'Piercing Shot',d:'Beam that pierces everything in line; each enemy hit takes 20% more. Hit 3 or more to refund 2s of cooldown.',cd:6,eu:30,line:700,m:3,ramp:.2,kb:40},
  r:{n:'Rail Lance',d:'Locks on for 0.8s, then fires a devastating lance that stuns and punches enemies back.',cd:18,eu:50,line:1100,m:6,charge:.8,stun:1.2,kb:90}},
 sapper:{name:'Demolition Sapper',role:'Explosives / Zone Burst',hp:115,spd:190,dmg:9,rate:.55,kind:'spread',pspd:380,
  q:{n:'Remote Charge',d:'Plants a charge ahead of you. After 1s it detonates, knocking enemies back and stunning them briefly.',cd:7,eu:30,r:110,m:3,kb:70,stun:.4,dist:170,fu:1,x:'charge',col:'#fb923c'},
  r:{n:'Carpet Bomb',d:'A line of blasts marches forward in the direction you aim, stunning whatever it catches.',cd:15,eu:45,r:90,m:1.3,kb:30,stun:.3,n5:5,x:'carpet',col:'#facc15'}},
 warden:{name:'Aegis Warden',role:'Ally Shields / Crowd Control',hp:155,spd:185,dmg:11,rate:.38,kind:'melee',range:72,
  q:{n:'Aegis Pulse',d:'Shockwave that pushes enemies away and shields every ally nearby.',cd:7,eu:30,r:150,m:1.2,kb:90,sh:40,col:'#2dd4bf'},
  r:{n:'Fortress Protocol',d:'Taunts enemies and gives every ally in range a big shield for 6s.',cd:18,eu:45,r:280,m:.5,sh:120,taunt:1,slow:1.5,col:'#fbbf24'}},
 toxicologist:{name:'Naquadah Toxicologist',role:'Poison / Attrition',hp:105,spd:195,dmg:8,rate:.2,kind:'bolt',pspd:520,
  q:{n:'Fission Cloud',d:'Throws a radioactive cloud ahead of you that poisons and slows everything inside for 5s.',cd:7,eu:30,r:130,m:.7,slow:.8,dist:150,x:'rad',col:'#a3e635'},
  r:{n:'Meltdown',d:'Detonates a reactor core at your feet: heavy damage, a hard slow and a huge radiation field that lingers.',cd:16,eu:45,r:230,m:2,slow:2.5,dist:0,zt:7,x:'rad',col:'#84cc16'}},
 dancer:{name:'Turbine Dancer',role:'Mobile Melee / Whirl',hp:115,spd:215,dmg:14,rate:.6,kind:'melee',range:70,
  q:{n:'Spin Dash',d:'Dash forward and slam into the ground where you land, damaging and shoving everything around you.',cd:6,eu:25,blink:190,r:95,m:1.8,kb:60,col:'#f472b6'},
  r:{n:'Whirlwind',d:'Spin for about a second, releasing pulses that follow you while you move faster.',cd:15,eu:40,r:130,m:.7,buff:4,bf:1.25,me:1,follow:1,col:'#f9a8d4',waves:[[0,.7,.7,0,20],[.3,.85,.7,0,20],[.6,1,.9,0,20],[.9,1.15,1.1,.5,60]]}}
};
for(const k in CL)for(const x of['q','r'])if(CL[k][x].r)CL[k][x].r=Math.round(CL[k][x].r*.8); // areas circulares -20%
const MAT=['Bronze','Steel','Aluminium','Stainless Steel','Titanium','Tungstensteel','HSS-S','Naquadah','Duranium','Neutronium','Infinity','Draconium','Awakened Draconium','Chaos','Cosmic'];
// name,kind,dmgMult,cooldown,crit%,tag,icon
const TW=[['Impact Wrench','arc',1.1,.38,6,'MELEE_ARC','🔧'],['Turbine Disc','disc',.95,.6,10,'BOOMERANG_DISC','💿'],['Pressurized Buzzsaw','saw',.55,.25,10,'SAW_SPIN','⚙️'],['Arc Coil','bolt',.8,.2,5,'ARC_BOLT','⚡'],['Rail Rifle','rail',2.2,.7,12,'RAIL_PIERCE','🔫'],['Thermal Scattergun','spread',.4,.55,4,'SPREAD_FIRE','🔥'],['Piston Hammer','hammer',2.6,1,8,'HEAVY_SLAM','🔨']];
const START={vanguard:0,technomancer:3,machinist:1,medic:3,pyromancer:5,striker:2,juggernaut:6,marksman:4,sapper:5,warden:0,toxicologist:3,dancer:1}; // arma inicial de cada clase
for(const k in CL){CL[k].w=START[k]??0;CL[k].wn=TW[CL[k].w][0]}
// ---- Arbol de habilidades: cada 5 niveles (5/10/15/20/25) se elige 1 de 2 mejoras chicas, cada una con su costo. ----
// fx = [que, campo, operacion, valor]. 'q'/'r' modifican esa habilidad (campos de CL: cd, eu, r, m, chain, stun...), 's' modifica stats del jugador. '*' multiplica, '+' suma.
// Campos extra: maxT (turrets max), tl (x vida del turret), zl (x duracion de la zona), pyt (+s de Runaway)
const PK_LV=5,PK_N=5,tQ=(f,o,v)=>['q',f,o,v],tR=(f,o,v)=>['r',f,o,v],tS=(f,o,v)=>['s',f,o,v],tO=(n,...fx)=>({n,fx});
const TREE={
 vanguard:[
  [tO('Wide Cleave',tQ('r','*',1.15),tQ('cd','*',1.1)),tO('Cold Boiler',tQ('cd','*',.88),tQ('m','*',.92))],
  [tO('Thick Boiler Plate',tR('sh','*',1.25),tR('cd','*',1.1)),tO('Quick Vent',tR('cd','*',.88),tR('sh','*',.85))],
  [tO('Scalding Cloud',tQ('zl','*',1.5),tQ('eu','+',5)),tO('Shockwave',tQ('stun','+',.3),tQ('cd','*',1.1))],
  [tO('Iron Hide',tS('df','+',5),tS('mv','+',-8)),tO('Pressure Valve',tQ('eu','*',.85),tR('eu','*',.85),tS('hp','+',-10))],
  [tO('Heavy Overpressure',tR('r','*',1.2),tR('cd','*',1.1)),tO('Boiler Core',tR('sh','*',1.4),tR('eu','+',10))]],
 technomancer:[
  [tO('Extra Link',tQ('chain','+',1),tQ('cd','*',1.15)),tO('Fast Capacitor',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Short Circuit',tQ('stun','+',.25),tQ('eu','+',5)),tO('High Voltage',tQ('m','*',1.2),tQ('cd','*',1.1))],
  [tO('Wide Coil',tR('r','*',1.2),tR('cd','*',1.1)),tO('Fast Discharge',tR('cd','*',.88),tR('m','*',.9))],
  [tO('Overcharged Cells',tS('meu','+',30),tS('hp','+',-10)),tO('Insulation',tS('df','+',4),tS('mv','+',-8))],
  [tO('Arc Master',tQ('chain','+',1),tQ('eu','+',10)),tO('Storm Core',tR('m','*',1.25),tR('r','*',1.1),tR('cd','*',1.15))]],
 machinist:[
  [tO('Second Turret',tQ('maxT','+',1),tQ('cd','*',1.15)),tO('Rapid Assembly',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Sturdy Frame',tQ('m','*',1.2),tQ('eu','+',5)),tO('Long Life',tQ('tl','*',1.4),tQ('m','*',.9))],
  [tO('Wide Frost',tR('r','*',1.2),tR('cd','*',1.1)),tO('Lingering Frost',tR('zl','*',1.4),tR('eu','+',5))],
  [tO('Cryo Armor',tS('df','+',4),tS('mv','+',-6)),tO('Coolant Loop',tS('cdr','+',.04),tS('hp','+',-10))],
  [tO('Overclocked Turrets',tQ('m','*',1.3),tQ('cd','*',1.15)),tO('Absolute Control',tR('r','*',1.15),tR('zl','*',1.3),tR('cd','*',1.1))]],
 medic:[
  [tO('Stronger Pulse',tQ('heal','+',.06),tQ('cd','*',1.1)),tO('Quick Pulse',tQ('cd','*',.88),tQ('heal','+',-.04))],
  [tO('Long Nanites',tQ('zl','*',1.5),tQ('eu','+',5)),tO('Wide Pulse',tQ('r','*',1.2),tQ('cd','*',1.1))],
  [tO('Long Overclock',tR('buff','+',2),tR('cd','*',1.1)),tO('Stronger Overclock',tR('bf','+',.1),tR('eu','+',5))],
  [tO('Bio-Plating',tS('hp','+',20),tS('rg','+',.4),tS('mv','+',-6)),tO('Efficient Circuits',tS('eu','+',1.5),tS('cdr','+',.03),tS('hp','+',-10))],
  [tO('Shock Surge',tR('stun','+',.4),tR('r','*',1.15),tR('cd','*',1.1)),tO('Mass Repair',tQ('heal','+',.06),tQ('r','*',1.1),tQ('eu','+',5))]],
 pyromancer:[
  [tO('Hotter Burn',tQ('burn','+',2),tQ('cd','*',1.1)),tO('Quick Ignition',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Bigger Burst',tQ('r','*',1.2),tQ('eu','+',5)),tO('Long Embers',tQ('zl','*',1.5),tQ('cd','*',1.1))],
  [tO('Long Runaway',tR('pyt','+',3),tR('cd','*',1.1)),tO('Fast Cooling',tR('cd','*',.88),tR('eu','+',5))],
  [tO('Heat Shield',tS('df','+',3),tS('hp','+',15),tS('mv','+',-6)),tO('Fuel Efficiency',tS('eu','+',1.5),tS('mv','+',6),tS('hp','+',-10))],
  [tO('Inferno',tR('m','*',1.25),tR('r','*',1.1),tR('cd','*',1.15)),tO('Ignition Master',tQ('burn','+',2),tQ('m','*',1.15),tQ('cd','*',1.1))]],
 striker:[
  [tO('Longer Blink',tQ('blink','+',60),tQ('cd','*',1.1)),tO('Quick Blink',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Wide Slash',tQ('r','*',1.25),tQ('eu','+',5)),tO('Sharp Edge',tQ('m','*',1.2),tQ('eu','+',5))],
  [tO('Long Frenzy',tR('buff','+',2),tR('cd','*',1.1)),tO('Fast Frenzy',tR('cd','*',.88),tR('bf','+',-.1))],
  [tO('Edge Training',tS('cr','+',5),tS('mv','+',8),tS('hp','+',-10)),tO('Light Armor',tS('df','+',3),tS('hp','+',12),tS('mv','+',-8))],
  [tO('Assassin',tQ('m','*',1.2),tS('cr','+',5),tQ('cd','*',1.1)),tO('Phantom',tQ('blink','+',80),tQ('r','*',1.15),tQ('eu','+',5))]],
 juggernaut:[
  [tO('Strong Pull',tQ('r','*',1.15),tQ('cd','*',1.1)),tO('Quick Collapse',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Lingering Singularity',tQ('zl','*',1.4),tQ('eu','+',5)),tO('Heavy Collapse',tQ('m','*',1.25),tQ('cd','*',1.1))],
  [tO('Wider Quake',tR('r','*',1.2),tR('cd','*',1.1)),tO('Fast Quake',tR('cd','*',.88),tR('m','*',.9))],
  [tO('Dense Armor',tS('df','+',5),tS('hp','+',20),tS('mv','+',-10)),tO('Momentum',tS('mv','+',10),tS('dm','+',.05),tS('hp','+',-15))],
  [tO('Aftershock',tR('m','*',1.25),tR('eu','+',5)),tO('Event Horizon',tQ('r','*',1.15),tQ('zl','*',1.25),tQ('cd','*',1.1))]],
 marksman:[
  [tO('Overpenetration',tQ('ramp','+',.1),tQ('cd','*',1.1)),tO('Quick Chamber',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Heavy Slug',tQ('m','*',1.2),tQ('eu','+',5)),tO('Long Barrel',tQ('line','+',200),tQ('cd','*',1.1))],
  [tO('Fast Lock',tR('charge','+',-.2),tR('m','*',.9)),tO('Heavy Lance',tR('m','*',1.2),tR('cd','*',1.1))],
  [tO('Scope',tS('cr','+',5),tS('mv','+',6),tS('hp','+',-10)),tO('Kevlar',tS('df','+',4),tS('hp','+',10),tS('mv','+',-8))],
  [tO('Concussive Lance',tR('stun','+',.6),tR('kb','+',40),tR('cd','*',1.1)),tO('Rapid Fire',tQ('cd','*',.8),tQ('eu','+',5),tQ('m','*',.9))]],
 sapper:[
  [tO('Bigger Charge',tQ('r','*',1.2),tQ('cd','*',1.1)),tO('Light Charge',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Concussion',tQ('stun','+',.3),tQ('eu','+',5)),tO('Shaped Charge',tQ('m','*',1.2),tQ('kb','+',-30))],
  [tO('Longer Run',tR('n5','+',2),tR('cd','*',1.15)),tO('Heavy Ordnance',tR('m','*',1.25),tR('eu','+',5))],
  [tO('Flak Vest',tS('df','+',4),tS('mv','+',-8)),tO('Light Pack',tS('mv','+',10),tS('hp','+',-10))],
  [tO('Shock Carpet',tR('m','*',1.3),tR('stun','+',.3),tR('cd','*',1.15)),tO('Master Bomber',tQ('m','*',1.25),tQ('r','*',1.15),tQ('cd','*',1.1))]],
 warden:[
  [tO('Wide Pulse',tQ('r','*',1.2),tQ('cd','*',1.1)),tO('Hard Push',tQ('kb','+',40),tQ('m','*',.9))],
  [tO('Thicker Shields',tQ('sh','*',1.3),tQ('eu','+',5)),tO('Quick Pulse',tQ('cd','*',.85),tQ('sh','*',.8))],
  [tO('Wide Fortress',tR('r','*',1.2),tR('cd','*',1.1)),tO('Deep Shields',tR('sh','*',1.3),tR('eu','+',5))],
  [tO('Reinforced Plating',tS('df','+',5),tS('mv','+',-8)),tO('Field Generator',tS('rg','+',.5),tS('hp','+',-10))],
  [tO('Bulwark Break',tR('slow','+',1),tR('m','*',1.5),tR('cd','*',1.1)),tO('Iron Wall',tR('sh','*',1.4),tR('cd','*',1.15))]],
 toxicologist:[
  [tO('Wide Cloud',tQ('r','*',1.2),tQ('cd','*',1.1)),tO('Quick Throw',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Persistent Toxin',tQ('zl','*',1.4),tQ('eu','+',5)),tO('Concentrated',tQ('m','*',1.25),tQ('r','*',.9))],
  [tO('Bigger Reactor',tR('r','*',1.2),tR('cd','*',1.1)),tO('Overloaded Core',tR('m','*',1.3),tR('eu','+',10))],
  [tO('Hazmat Lining',tS('df','+',4),tS('mv','+',-6)),tO('Catalyst',tS('eu','+',1.5),tS('cdr','+',.03),tS('hp','+',-10))],
  [tO('Long Half-Life',tR('zl','*',1.4),tR('slow','+',1),tR('cd','*',1.15)),tO('Toxic Master',tQ('zl','*',1.3),tQ('m','*',1.2),tQ('cd','*',1.1))]],
 dancer:[
  [tO('Longer Dash',tQ('blink','+',50),tQ('cd','*',1.1)),tO('Quick Dash',tQ('cd','*',.85),tQ('m','*',.9))],
  [tO('Wide Landing',tQ('r','*',1.25),tQ('eu','+',5)),tO('Hard Landing',tQ('m','*',1.2),tQ('kb','+',30),tQ('eu','+',5))],
  [tO('Long Whirl',tR('buff','+',2),tR('cd','*',1.1)),tO('Fast Whirl',tR('cd','*',.88),tR('m','*',.9))],
  [tO('Light Boots',tS('mv','+',10),tS('hp','+',-10)),tO('Wind Guard',tS('df','+',4),tS('mv','+',-8))],
  [tO('Cyclone',tR('r','*',1.2),tR('m','*',1.2),tR('cd','*',1.15)),tO('Slipstream',tR('bf','+',.1),tR('buff','+',1),tR('eu','+',5))]]
};
// ---- Build profundo: Nucleos pasivos (nivel 3) + Mutaciones de habilidad (Q nivel 12, R nivel 20). Cambian COMO se juega la skill, no solo los numeros. ----
// Campos nuevos que entienden las mutaciones: lch (cura % vida max por enemigo golpeado), eur (EU por enemigo), cdq (segundos de CD que se devuelven a la OTRA skill por enemigo),
// shd (escudo por enemigo). Todos cuentan hasta 5 enemigos golpeados en el instante del cast. Tambien: vt (tiempo de ventilado), fz (tiempo de congelado), fu (mecha), sm (poder del estallido de torreta).
const CORE_LV=3,MUT_LV=[12,20],mO=(n,d,...fx)=>({n,d,fx});
const CORES=[['kin','Kinetic Core','+20% damage while moving, -15% while standing still.'],
 ['exe','Predator Core','+30% damage to enemies under 35% HP, -10% to the rest.'],
 ['sip','Siphon Core','Each kill restores 6 EU and 1.5% max HP. Max EU -20.'],
 ['cap','Capacitor Core','Skills cost 30% less EU, but cooldowns are 15% longer.'],
 ['lst','Last Stand Core','Under 40% HP: +25% damage and +20% speed. Max HP -10%.'],
 ['res','Resonance Core','Each skill cast gives +12% damage for 6s (stacks to 3). Weapon fire rate -10%.']];
const MUT={
 vanguard:[
  [mO('Vacuum Slam','Pulls enemies in instead of knocking them back.',tQ('kb','*',0),tQ('pull','+',1),tQ('m','*',.9)),
   mO('Cauterize','Each enemy hit heals you 2.5% max HP (up to 5).',tQ('lch','+',.025),tQ('cd','*',1.15))],
  [mO('Hair Trigger','The boiler vents after 2s instead of 5s, with a smaller shield.',tR('vt','*',.4),tR('sh','*',.7)),
   mO('Concussive Hull','The first blast also stuns, but the shield is weaker.',tR('stun','+',.7),tR('sh','*',.75))]],
 technomancer:[
  [mO('Capacitor Dump','Each link you hit refunds 6 EU (up to 5).',tQ('eur','+',6),tQ('cd','*',1.1)),
   mO('Wide Arc','The lightning jumps to 3 more enemies but hits softer.',tQ('chain','+',3),tQ('m','*',.7))],
  [mO('Static Field','The pulses slow everything they touch, but hit softer.',tR('slow','+',2),tR('m','*',.85)),
   mO('Feedback Loop','Each enemy hit by the first pulse refunds 0.7s of Chain Voltage cooldown (up to 5).',tR('cdq','+',.7),tR('cd','*',1.1))]],
 machinist:[
  [mO('Cryo Bomb','Turrets live half as long but shatter for double damage, and recharge faster.',tQ('sm','+',1),tQ('tl','*',.55),tQ('cd','*',.8)),
   mO('Sentry Network','Up to 4 turrets at once, each one weaker.',tQ('maxT','+',2),tQ('m','*',.65),tQ('cd','*',1.1))],
  [mO('Flash Freeze','Enemies freeze after 0.6s instead of 1.5s, in a smaller field.',tR('fz','+',-.9),tR('r','*',.75)),
   mO('Permafrost','A bigger, longer-lasting field with a long cooldown.',tR('zl','*',1.6),tR('r','*',1.2),tR('cd','*',1.25))]],
 medic:[
  [mO('Nano Shield','The pulse also shields allies (and you) for 30, but heals less.',tQ('sh','+',30),tQ('heal','*',.7)),
   mO('Corrosive Pulse','The pulse also damages enemies in range, but heals less.',tQ('m','+',1.5),tQ('heal','*',.75))],
  [mO('Adrenaline Surge','Much stronger buff, but it lasts less.',tR('bf','+',.25),tR('buff','*',.65)),
   mO('Emergency Protocol','The surge also heals allies in range for 25% max HP.',tR('heal','+',.25),tR('cd','*',1.1))]],
 pyromancer:[
  [mO('Smoldering Smoke','Burning enemies are also slowed (feeds Thermal Shock), but the burst is weaker.',tQ('slow','+',1.5),tQ('m','*',.85)),
   mO('Fuel Drain','Each enemy ignited refunds 4 EU (up to 5).',tQ('eur','+',4),tQ('cd','*',1.1))],
  [mO('Chain Combustion','Runaway lasts 4s longer, in a smaller area.',tR('pyt','+',4),tR('r','*',.85)),
   mO('Heat Exchange','Each enemy hit by the first wave heals you 2% max HP and refunds 3 EU.',tR('lch','+',.02),tR('eur','+',3),tR('cd','*',1.1))]],
 striker:[
  [mO('Short Hop','A short, fast blink that recharges quickly.',tQ('blink','*',.6),tQ('cd','*',.65),tQ('m','*',.9)),
   mO('Bloodrush','Each enemy slashed heals you 3% max HP (up to 5), but costs more EU.',tQ('lch','+',.03),tQ('eu','+',10))],
  [mO('Overdrive','Stronger boost, but it fades faster.',tR('bf','+',.3),tR('buff','*',.7)),
   mO('Killing Spree','Longer, weaker boost. Each enemy hit refunds 4 EU.',tR('buff','+',3),tR('bf','+',-.4),tR('eur','+',4))]],
 juggernaut:[
  [mO('Dense Core','A smaller singularity that hits much harder.',tQ('r','*',.75),tQ('m','*',1.7),tQ('cd','*',1.1)),
   mO('Magnetic Shield','Each enemy caught grants you a 12 shield (up to 5).',tQ('shd','+',12),tQ('cd','*',1.1))],
  [mO('Fault Line','A much wider quake that hits softer.',tR('r','*',1.4),tR('m','*',.8)),
   mO('Tremor Shield','Each enemy hit by the first wave grants a 10 shield, and the slow is longer.',tR('shd','+',10),tR('slow','+',1.5),tR('cd','*',1.1))]],
 marksman:[
  [mO('Suppressor','Each enemy hit refunds 4 EU. Fires faster but weaker.',tQ('eur','+',4),tQ('cd','*',.85),tQ('m','*',.85)),
   mO('Shock Slug','The shot stuns instead of knocking back.',tQ('stun','+',.6),tQ('kb','*',0),tQ('m','*',.85))],
  [mO('Quick Draw','Locks on much faster but hits softer.',tR('charge','+',-.45),tR('m','*',.7),tR('cd','*',.8)),
   mO('Siege Lance','Longer lock-on and range for a massive hit.',tR('charge','+',.6),tR('m','*',1.5),tR('line','+',300),tR('cd','*',1.1))]],
 sapper:[
  [mO('Short Fuse','Detonates after 0.35s but hits softer.',tQ('fu','+',-.65),tQ('m','*',.85),tQ('cd','*',.8)),
   mO('Cluster Mine','A wider charge that also slows.',tQ('r','*',1.35),tQ('m','*',.8),tQ('slow','+',1.5))],
  [mO('Napalm Carpet','Blasts set enemies on fire, but one blast fewer.',tR('burn','+',4),tR('n5','+',-1),tR('m','*',1.1)),
   mO('Wide Front','Only 3 blasts, but each one is much bigger and harder.',tR('r','*',1.4),tR('n5','+',-2),tR('m','*',1.4))]],
 warden:[
  [mO('Magnet Pulse','Pulls enemies in instead of pushing them away.',tQ('kb','*',0),tQ('pull','+',1),tQ('sh','*',1.3)),
   mO('Shockwave','Hits harder and stuns, but shields less.',tQ('m','*',1.8),tQ('stun','+',.5),tQ('sh','*',.6))],
  [mO('Rally','Also heals allies in range for 20% max HP, with a smaller shield.',tR('heal','+',.2),tR('sh','*',.75)),
   mO('Thorns Aura','The fortress also deals heavy damage to enemies in range.',tR('m','*',4),tR('cd','*',1.1))]],
 toxicologist:[
  [mO('Point Blank','The cloud is centered on you and much wider.',tQ('dist','*',0),tQ('r','*',1.4),tQ('cd','*',.85)),
   mO('Toxic Siphon','Each enemy in the cloud heals you 2% max HP and refunds 3 EU (up to 5).',tQ('lch','+',.02),tQ('eur','+',3),tQ('m','*',.9))],
  [mO('Lingering Fallout','The radiation field lasts much longer but the blast is weaker.',tR('zt','*',1.6),tR('m','*',.7)),
   mO('Critical Mass','A big, heavy blast in a smaller field that fades fast.',tR('m','*',1.7),tR('r','*',.8),tR('zt','*',.6))]],
 dancer:[
  [mO('Rhythm','Each enemy hit refunds 0.8s of Whirlwind cooldown (up to 5).',tQ('cdq','+',.8),tQ('cd','*',1.1)),
   mO('Tornado Landing','The landing pulls enemies in and is wider.',tQ('pull','+',1),tQ('kb','*',0),tQ('r','*',1.2),tQ('eu','+',5))],
  [mO('Eye of the Storm','Grants you a 70 shield, but the whirl is shorter.',tR('sh','+',70),tR('buff','*',.8)),
   mO('Razor Wind','Faster and harder, but shorter.',tR('bf','+',.2),tR('m','*',1.25),tR('buff','+',-1),tR('cd','*',1.1))]]
};
for(const k in TREE){CL[k].tree=TREE[k];CL[k].mut=MUT[k]} // viajan al cliente dentro de CL (mensaje 'hi')
const TA=[['Boiler Plate',6,25,0],['Hazmat Containment Suit',5,20,8],['Exo Frame',3,10,14],['Insulated Rubber Coat',8,15,-4]]; // def,hp,spd%
const TM=[['Vacuum Tube Capacitor',6,2,2,0],['Diode Array',3,4,0,0],['Resistor Network',0,0,3,4]]; // dmg%,crit%,EU/s,def
const PB={w:50,a:45,m:56},TP={w:TW,a:TA,m:TM},GEAR={MAT,CORES,CORE_LV,MUT_LV};
const near=(a,b,r)=>Math.hypot(a.x-b.x,a.y-b.y)<r;
// Comida (drop al matar). f: 0=Small 30%, 1=Medium 67%, 2=Buffet 100%, 3=Cosmic Meatballs 100% + energia llena (de la vida maxima)
const FOOD=[['Small',.30,'#86efac'],['Medium',.67,'#4ade80'],['Buffet',1,'#facc15'],['Cosmic Meatballs',1,'#c084fc',1]],FOOD_P=.05,FOOD_LOW=.094;
const foodRoll=g=>{const r=Math.random(),w=g?[.3,.75,.97]:[.5828,.8791,.968];return r<w[0]?0:r<w[1]?1:r<w[2]?2:3}; // normal 58.3/29.6/8.9/3.2 (la Meatball sigue en 0.16% absoluto: 5% x 3.2%), elite/jefe 30/45/22/3
// Ranura de inventario: drop raro (0.5% normales, 1% elite/jefe). Cada jugador empieza con CAP0 ranuras y puede llegar a CAPMAX.
const CAP0=16,CAPMAX=64,SLOT_P=.005,SLOT_PE=.01;
// Cosmic Meatballs: se pueden comer con la vida llena; dan velocidad (x2 = +100%) y dano (x1.5 = +50%) durante COSMIC_T segundos (p.cb = segundos restantes)
const COSMIC_T=30,COSMIC_SPD=2,COSMIC_DMG=1.5;
let iid=0;const mk=(k,n,t,oc=0)=>({i:++iid,k,n,t,oc});
const tr=ti=>Math.min(14,ti+(Math.random()<.15?1:0)); // 85% fase actual, 15% siguiente
const roll=ti=>{const r=Math.random(),k=r<.4?'w':r<.75?'a':'m';return mk(k,ri(0,TP[k].length-1),tr(ti))};
const stock=L=>[...'wwaamm'].map(k=>mk(k,ri(0,TP[k].length-1),tr(L.ti),Math.random()<.2?1:0));
const sc_=it=>it.k==='w'?(1+it.t*.45)*(1+it.oc*.07):(1+it.t*.9)*(1+it.oc*.06);
const WSP=['wrench','disc','buzzsaw','coil','rail','spread','hammer'],wsp=it=>'wpn_'+WSP[it.n]+'_'+it.t;
// sprites de armaduras y modulos (mismo orden que TA / TM). Boiler Plate va pintada por tier; el resto es un solo sprite
const ASP=['arm_boiler','arm_hazmat','arm_exo','arm_rubber'],MSP=['mod_tube','mod_diode','mod_resistor'],isp=it=>it.k==='w'?wsp(it):it.k==='a'?(it.n===0?ASP[0]+'_'+it.t:ASP[it.n]):MSP[it.n];
const nm=it=>`${MAT[it.t]} ${TP[it.k][it.n][0]}${it.oc?' +'+it.oc:''}`;
const price=it=>Math.round(PB[it.k]*(1+it.t*1.2)*(1+it.oc*.3)),ocCost=it=>Math.round(26*(1+it.oc)*(1+it.t*.6));
function ser(it){if(!it)return null;const T=TP[it.k][it.n],s=sc_(it),r=Math.round;let ln,nx,sx;
 if(it.k==='w'){ln=`DMG ${r(16*T[2]*s)} | CRIT +${r(T[4]+it.oc*.8)}% | ${T[5]}`;nx='+7% DMG / +0.8% CRIT';sx={dmg:r(16*T[2]*s),dps:r(16*T[2]*s/T[3]),crit:r(T[4]+it.oc*.8)}}
 else if(it.k==='a'){ln=`DEF ${r(T[1]*s)} | HP +${r(T[2]*s)} | SPD ${T[3]>=0?'+':''}${T[3]}`;nx='+6% DEF / HP';sx={df:r(T[1]*s),hp:r(T[2]*s),sp:T[3]}}
 else{ln=`DMG +${r(T[1]*s)}% | CRIT +${r(T[2]*s)}% | EU/s +${r(T[3]*s)}${T[4]?' | DEF +'+r(T[4]*s):''}`;nx='+6% to all stats';sx={dm:r(T[1]*s),cr:r(T[2]*s),eu:r(T[3]*s),df:r(T[4]*s)}}
 return{i:it.i,k:it.k,t:it.t,oc:it.oc,nm:nm(it),ln,nx,sx,sp:isp(it),ic:it.k==='w'?T[6]:it.k==='a'?'🦺':'🔌',pr:price(it),sv:Math.floor(price(it)*.5),oc$:ocCost(it)}}
const dmgOf=p=>CL[p.cls].dmg*(p.eqw?sc_(p.eqw):1)*(1+(p.lvl-1)*(CL[p.cls].dg||.06))*(p.S?p.S.dm:1)*(p.ov>0?p.of:1)*(p.cb>0?COSMIC_DMG:1)*(p.mf?(p.mf.glass?1.5:1)*(p.mf.bers?1+(1-Math.max(0,p.hp)/(p.mhp||1))*.8:1):1)*(p.core?coreDm(p):1);
// Nucleos pasivos que tocan el dano (los de EU, vida, velocidad y cooldown estan en refresh / tick / cast / kill / hitE)
function coreDm(p){if(p.core==='kin')return p.mvg?1.2:.85;if(p.core==='lst')return p.hp<p.mhp*.4?1.25:1;if(p.core==='res')return p.rsT>0?1+.12*p.rs:1;return 1}
function refresh(p){const o=p.mhp||0,N=p.nr,w=p.eqw,a=p.eqa,m=p.eqm,S={df:N.plt*3,hp:N.vit*18,sp:1,eu:0,dm:1+N.ovc*.06,cr:(CL[p.cls].crit||0)*100+N.vlt*2.5,meu:100+N.vlt*10,cdr:N.vlt*.035,mv:N.plt*6,rg:N.vit*.45};
 if(a){const T=TA[a.n],s=sc_(a);S.df+=T[1]*s;S.hp+=T[2]*s;S.sp+=T[3]/100}
 if(m){const T=TM[m.n],s=sc_(m);S.dm+=T[1]*s/100;S.cr+=T[2]*s;S.eu+=T[3]*s;S.df+=T[4]*s}
 if(w)S.cr+=TW[w.n][4]+w.oc*.8;
 (p.pk||[]).forEach((c,i)=>{const o=CL[p.cls].tree[i]&&CL[p.cls].tree[i][c];if(o)for(const f of o.fx)if(f[0]==='s')S[f[1]]+=f[3]});
 (p.mu||[]).forEach((c,i)=>{const o=CL[p.cls].mut&&CL[p.cls].mut[i]&&CL[p.cls].mut[i][c];if(o)for(const f of o.fx)if(f[0]==='s')S[f[1]]+=f[3]});
 if(p.core==='sip')S.meu-=20;
 p.S=S;p.mhp=Math.round((CL[p.cls].hp+S.hp)*(1+(p.lvl-1)*(CL[p.cls].hg||.08))*(p.core==='lst'?.9:1));p.hp=Math.min(p.mhp,(p.hp||0)+p.mhp-o);S.dmg=Math.round(dmgOf(p)*TW[w.n][2]*(CL[p.cls].wm||1))}
const sync=p=>send(p,{t:'me',cap:p.cap,inv:p.inv.map(ser),eq:{w:ser(p.eqw),a:ser(p.eqa),m:ser(p.eqm)},shop:p.shop.map(ser),st:{dmg:p.S.dmg,df:Math.round(p.S.df),cr:Math.round(p.S.cr),hp:p.mhp,eu:p.S.meu,spd:Math.round((CL[p.cls].spd+p.S.mv)*p.S.sp)},nr:p.nr,pk:p.pk||[],core:p.core||null,mu:p.mu||[null,null],rc:respecCost(p),qa:aOf(p,'q'),ra:aOf(p,'r')});
function startRun(L){
 L.floor=1;L.state='active';L.t=0;L.hk=[];L.bossK=0;
 L.mods=(L.mods||[]).filter(i=>okM(L,MID.get(i)));L.mf={};for(const i of L.mods)L.mf[i]=1;L.mrw=Math.max(.5,Math.min(4,L.mods.reduce((a,i)=>a*MID.get(i)[3],1)));L.mst=3;
 for(const p of L.players.values()){Object.assign(p,{lvl:1,xp:0,scrap:0,kills:0,dd:0,tk:0,mhp:0,hp:0,eu:100,alive:true,cd:0,qcd:0,rcd:0,fr:0,pyT:0,sh:0,shT:0,ov:0,of:1,cb:0,pts:2,sp:0,nr:{vit:0,ovc:0,vlt:0,plt:0},pk:[],mu:[null,null],core:null,rs:0,rsT:0,hc:0,ql:1,rl:1,inv:[],cap:L.mf.cramp?8:CAP0,mf:L.mf,eqw:mk('w',START[p.cls]??0,0),eqa:mk('a',0,0),eqm:null,shop:[],in:{}});refresh(p)}

 if(L.mode==='waves')startWaves(L);else genFloor(L);
 if(L.mods.length)bc(L,{t:'toast',text:'MODIFIERS: '+L.mods.map(i=>MID.get(i)[1]).join(', ')});
}
const solid=(L,tx,ty)=>tx<0||ty<0||tx>=L.W||ty>=L.H||L.g[ty*L.W+tx]>=1; // 1=pared, 2=estacion (Forge/Vendor) -> ambas son solidas
const blk=(L,x,y,r)=>{for(let tx=Math.floor((x-r)/TS);tx<=Math.floor((x+r)/TS);tx++)for(let ty=Math.floor((y-r)/TS);ty<=Math.floor((y+r)/TS);ty++)if(solid(L,tx,ty))return true;return false};
const mv=(L,o,dx,dy,r)=>{if(o.ty){const m=TS+(o.r||8);o.x=Math.max(m,Math.min(L.W*TS-m,o.x+dx));o.y=Math.max(m,Math.min(L.H*TS-m,o.y+dy));return}/* enemigos: atraviesan los bloques de adentro pero NO el muro exterior */if(!blk(L,o.x+dx,o.y,r))o.x+=dx;if(!blk(L,o.x,o.y+dy,r))o.y+=dy};
const TRV=150; // las trampas solo se ven a esta distancia
const inSafe=(L,x,y,m=0)=>L.mode==='waves'?Math.hypot(x-L.W*TS/2,y-L.H*TS/2)<230+m:Math.hypot(x-L.forge.x,y-L.forge.y)<220+m; // zona segura: aro del centro (waves) / area de la Forge (torre)
const free=(L,minX)=>{for(let i=0;i<200;i++){const x=ri(minX,L.W-2)*TS+TS/2,y=ri(1,L.H-2)*TS+TS/2;if(!blk(L,x,y,18))return{x,y}}return{x:(L.W-6)*TS,y:L.H/2*TS}};
// c=Piston block (stomp), s=Dynamo Hatch (ranged), x=Battery Buffer (explodes), b=Piston Array (boss, earthquakes)
// ---- Balance de jefes. En waves el multiplicador de vida/dano SUBE con el tier (los jugadores escalan mas rapido que los enemigos y llegaban a one-shotear todo) ----
// ---- Ranking global (lo calcula y guarda el server en leaderboard.json, el cliente no puede falsificarlo) ----
const LB_FILE=path.join(__dirname,'leaderboard.json'),LB_MAX=25;
let LB={};try{LB=JSON.parse(fs.readFileSync(LB_FILE,'utf8'))}catch(e){LB={}}
let lbT=0;
const lbSave=()=>{if(lbT)return;lbT=setTimeout(()=>{lbT=0;const tmp=LB_FILE+'.tmp';fs.writeFile(tmp,JSON.stringify(LB),err=>{if(err)return console.error('leaderboard',err);fs.rename(tmp,LB_FILE,e=>{if(e)console.error('leaderboard',e)})})},500)};
function lbAdd(L,ps){ // tablas: 't' = Torre, 'w0'..'w6' = Waves por dificultad. Orden: mas wave/piso, y a igual wave, menos tiempo
 const w=L.mode==='waves',fl=w?L.wv.n:L.floor;if(fl<(w?5:3))return;
 const k=w?'w'+dfI(L):'t',b=LB[k]||(LB[k]=[]);
 b.push({n:ps.map(p=>p.name),c:ps.map(p=>p.cls),fl,tm:Math.round(L.t/30),k:ps.reduce((a,p)=>a+(p.kills|0),0),m:L.mods||[],d:Date.now()});
 b.sort((x,y)=>y.fl-x.fl||x.tm-y.tm);b.length=Math.min(b.length,LB_MAX);lbSave()}
// ---- Modificadores de run: los elige el host en el lobby (hasta MAXM) ----
// [id, nombre, descripcion, multiplicador de recompensa (scrap/xp), grupo, solo waves]
const MODS=[
 ['fast','Overclocked Mobs','Enemies move 30% faster.',1.15,'foe',0],
 ['giants','Heavy Metal','Enemies are bigger and tougher (+40% HP) but 15% slower.',1.1,'foe',0],
 ['swarm','Swarm Protocol','Waves: 50% more enemies, each with 40% less HP.',1.1,'foe',1],
 ['elite','Elite Rush','Waves: 10% of all spawns are elites.',1.4,'foe',1],
 ['escort','Bodyguards','Waves: the boss or mini-boss arrives with elite escorts.',1.3,'foe',1],
 ['volatile','Volatile Cores','Enemies explode when they die, hurting nearby players.',1.2,'foe',0],
 ['regen','Self-Repair','Enemies regenerate 2% of their HP per second.',1.15,'foe',0],
 ['bullet','Bullet Hell','Enemy projectiles fly 35% faster.',1.15,'foe',0],
 ['escal','Escalation','Enemy damage grows 8% per minute (up to +150%).',1.2,'foe',0],
 ['glass','Glass Cannon','You deal 50% more damage but take 80% more.',1.2,'you',0],
 ['noreg','No Repairs','No natural HP regeneration. Food still heals.',1.25,'you',0],
 ['famine','Famine','Enemies never drop food.',1.3,'you',0],
 ['brown','Brownout','EU regenerates 50% slower.',1.1,'you',0],
 ['over','Overheat','Skill cooldowns recover 30% slower.',1.15,'you',0],
 ['heavy','Heavy Frame','You move 15% slower.',1.1,'you',0],
 ['cramp','Tight Storage','Start with 8 inventory slots instead of 16.',1.05,'you',0],
 ['feast','Feast','Food drops 3x more often.',.9,'help',0],
 ['charge','Overcharge','EU regenerates twice as fast.',.9,'help',0],
 ['tough','Tough Skin','You take 25% less damage.',.8,'help',0],
 ['vamp','Vampiric Circuits','Heal 4% of the damage you deal.',.85,'help',0],
 ['chaos','Chaos Rolls','Every enemy spawns with random HP, speed and damage.',1.1,'wild',0],
 ['turbo','Turbo Mode','Everything is 25% faster: you, enemies, attacks and cooldowns.',1,'wild',0],
 ['loot','Loot Goblin','Gear drops 2.5x more often, but enemies have 30% more HP.',1,'wild',0],
 ['bounty','Bounty Hunter','Enemies have 25% more HP, but scrap and XP are boosted a lot.',1.6,'wild',0],
 ['bers','Berserker','Deal up to +80% damage as your HP drops.',.95,'wild',0],
 ['storm','Electric Storm','Lightning strikes near you. Dodge the warning rings.',1.2,'wild',0],
 ['rush','Short Breaks','Waves: only 8s between waves instead of 20.',1.15,'wild',1]];
const MID=new Map(MODS.map(m=>[m[0],m])),MAXM=5,okM=(L,m)=>!!m&&(!m[5]||L.mode==='waves');
function toggleMod(L,p,id){const m=MID.get(id);if(!m||!okM(L,m))return;const a=L.mods||(L.mods=[]),i=a.indexOf(id);
 if(i>=0)a.splice(i,1);else if(a.length<MAXM)a.push(id);else send(p,{t:'toast',text:'Maximum '+MAXM+' modifiers.'});pushLobby(L)}
function rollMods(L,n){n=Math.max(1,Math.min(MAXM,n|0));L.mods=MODS.filter(m=>okM(L,m)).map(m=>m[0]).sort(()=>Math.random()-.5).slice(0,n);pushLobby(L)}
function stormTick(L){ // Electric Storm: rayos con aviso cerca de cada jugador
 if(!L.mf||!L.mf.storm||L.state!=='active')return;
 L.mst=(L.mst||3)-DT;if(L.mst>0)return;L.mst=Math.max(1.4,4-L.ti*.2);
 const d=16*(1+L.ti*.55)*(1+L.lp*2);
 for(const p of L.players.values())if(p.alive){
  const x=Math.max(40,Math.min(L.W*TS-40,p.x+rnd(-220,220))),y=Math.max(40,Math.min(L.H*TS-40,p.y+rnd(-220,220)));
  L.fx.push(['w',Math.round(x),Math.round(y),70,.9]);
  later(L,.9,()=>{L.fx.push(['r',Math.round(x),Math.round(y),70,'#fde047']);for(const q of L.players.values())if(q.alive&&Math.hypot(q.x-x,q.y-y)<70)hurtP(L,q,d)})}}
const DIFFS=[['Rookie',.7,.6,.8,.8],['Normal',1,1,1,1],['Veteran',1.3,1.2,1.15,1.2],['Expert',1.7,1.45,1.3,1.45],['Elite',2.2,1.8,1.5,1.8],['Nightmare',3,2.3,1.75,2.3],['Apocalypse',4,3,2,3]]; // modo waves: [nombre, vida enemigos, dano enemigos, cantidad de enemigos, recompensa scrap/xp]
const dfI=L=>L.dif==null?1:L.dif|0,dfO=L=>{const d=DIFFS[L.mode==='waves'?dfI(L):1];return{hp:d[1],dm:d[2],cn:d[3]*(L.mf&&L.mf.swarm&&L.mode==='waves'?1.5:1),rw:d[4]*(L.mrw||1)}}; // fuera de waves siempre Normal (x1)
const BOSS_HP=1.6,BOSS_HP_T=.55;      // waves: vida del jefe x(1.6 + tier*.55)  -> x1.6 en ULV ... x9.3 en el tier 14
const BOSS_DMG=1.3,BOSS_DMG_T=.09;    // waves: dano del jefe x(1.3 + tier*.09)  -> x1.3 ... x2.56
const BOSS_HP_TW=1.4,BOSS_DMG_TW=1.2; // modo Torre: buff fijo y mas suave
const MINI_HP=1.6;                    // mini-jefe (waves no multiplo de 5): +60% de vida
const BOSS_HIT_CAP=.12,MINI_HIT_CAP=.3; // un solo golpe no puede sacar mas de este % de la vida maxima del jefe / mini-jefe / elite
const NEWEN={k:{hp:55,dmg:14,spd:80,r:13},h:{hp:32,dmg:0,spd:68,r:12},v:{hp:75,dmg:0,spd:55,r:15},n:{hp:14,dmg:0,spd:58,r:11},t:{hp:38,dmg:10,spd:68,r:13},g:{hp:42,dmg:6,spd:64,r:13}}; // k=Rammer (carga), h=Mender (cura), v=Summoner (invoca)
const mkEn0=(L,ty,pos)=>{const DF=dfO(L),N=NEWEN[ty],W_=L.mode==='waves',B=ty==='b',M=ty==='m',sc=(1+L.ti*.55)*(1+L.lp*2)*(W_?1+((L.wv.n-1)%3)*.18:1),co=W_&&(B||M)?1+.6*(L.players.size-1):1,bh=B?(W_?BOSS_HP+L.ti*BOSS_HP_T:BOSS_HP_TW):M?MINI_HP:1,bd=B?(W_?BOSS_DMG+L.ti*BOSS_DMG_T:BOSS_DMG_TW):1,hp=Math.round((N?N.hp:B?700:M?260:ty==='s'?24:ty==='x'?20:40)*sc*co*bh*DF.hp);return{id:++L.eid,ty,x:pos.x,y:pos.y,hp,mhp:hp,dmg:(N?N.dmg:B?16:M?14:ty==='s'?8:ty==='x'?30:10)*sc*.9*bd*DF.dm,spd:N?N.spd+L.ti*1.5:B?70:M?85:ty==='s'?75:ty==='x'?120:90+L.ti*2,r:N?N.r:B?30:M?20:13,cd:rnd(0,1.5),cc:0,sk:rnd(1,3),wu:0,qt:4,sl:0,bu:0,tt:0}};
const mkEn=(L,ty,pos)=>{const e=mkEn0(L,ty,pos),f=L.mf; // aplica los modificadores de run a cada enemigo nuevo
 if(ty==='c'){e.ro=Math.random()<.4?'f':'c';e.fs=Math.random()<.5?1:-1} // Piston: 'c' persigue directo, 'f' flanquea (va por el costado/espalda y recien ahi ataca)
 else if(ty==='s'){const r=Math.random();e.ro=r<.35?'n':r<.7?'k':'s';e.fs=Math.random()<.5?1:-1} // Dynamo Hatch: 'n' francotirador (lejos), 'k' escaramuzador (orbita), 's' clasico
 if(f){const bo=ty==='b',mi=ty==='m';let h=1,d=1,s=1,r=1;
  if(f.fast)s*=1.3;
  if(f.giants){h*=1.4;s*=.85;if(!bo)r*=1.35}
  if(f.swarm&&!bo&&!mi)h*=.6;
  if(f.bounty)h*=1.25;
  if(f.loot)h*=1.3;
  if(f.chaos){if(!bo)h*=rnd(.7,1.6);s*=rnd(.8,1.3);d*=rnd(.8,1.3)}
  if(f.escal)d*=1+Math.min(1.5,L.t/1800*.08);
  if(f.turbo)s*=1.25;
  e.hp=e.mhp=Math.max(1,Math.round(e.mhp*h));e.dmg*=d;e.spd*=s;e.r=Math.round(e.r*r)}
 return e};
// ---- Jefes: p=Piston Array, f=Electric Blast Furnace, u=Large Turbine. Para agregar uno nuevo: sumarlo a BK/BN, crear su Tick y su rama en tick() ----
const BK=['p','f','u','a','r'],BN={p:'Piston Array',f:'Electric Blast Furnace',u:'Large Turbine',a:'Assembly Line',r:'Fusion Reactor'};
const mkBoss=(L,pos,bk)=>{const e=mkEn(L,'b',pos);e.bk=bk;
 if(bk==='f'){e.r=34;e.hp=e.mhp=Math.round(e.mhp*1.15);e.spd=44;e.ph=0;e.ig=2.5;e.vt=7}
 else if(bk==='u'){e.r=32;e.hp=e.mhp=Math.round(e.mhp*.95);e.spd=0;e.hx=pos.x;e.hy=pos.y;e.rpm=1;e.dir=1;e.rt=11;e.ex=0;e.xb=0;e.ry={a:rnd(0,6.28),n:2,st:2,ft:2,fr:0,h:new Map(),len:560}}
 else if(bk==='a'){e.r=36;e.hp=e.mhp=Math.round(e.mhp*1.05);e.spd=0;e.hx=pos.x;e.hy=pos.y;e.as={st:0,t:3,T:3,i:0,q:0}}
 else if(bk==='r'){e.r=34;e.hp=e.mhp=Math.round(e.mhp*1.1);e.spd=0;e.hx=pos.x;e.hy=pos.y;e.fu={a:rnd(0,6.28),n:4,R:105,st:0,t:5,h:new Map(),zr:520,zc:0,zt:.5,dir:1,ph:0,tm:0}}
 return e};
const mkElite=(L,ty,pos)=>{const m=mkEn(L,ty,pos),co=L.mode==='waves'?1+.6*(L.players.size-1):1;m.el=1;m.hp=m.mhp=Math.round(m.mhp*6*co);m.dmg*=1.4;m.r=Math.round(m.r*1.45);m.spd*=.95;return m};
function genFloor(L){
 L.mode='tower';L.W=W;L.H=H;L.ti=(L.floor-1)%15;L.lp=Math.floor((L.floor-1)/15);
 const g=new Uint8Array(W*H);
 for(let x=0;x<W;x++)for(let y=0;y<H;y++)g[y*W+x]=(x<1||y<1||x>=W-1||y>=H-1)?1:0;
 for(let i=0;i<18;i++){const w=ri(2,5),h=ri(2,5),x=ri(8,W-w-8),y=ri(2,H-h-2);for(let a=0;a<w;a++)for(let b=0;b<h;b++)g[(y+b)*W+x+a]=1}
 for(let x=1;x<W-1;x++)for(let y=H/2-1;y<=H/2+1;y++)g[y*W+x]=0; // pasillo central: boss libre y camino garantizado forge->portal
 // Forge y Vendor ocupan una baldosa solida cada uno (centrada en la baldosa, no en el borde) y estan separados 120px
 g[14*W+3]=2;g[17*W+3]=2;
 L.g=g;L.pr=[];L.fx=[];L.tu=[];L.qk=[];L.zn=[];L.ev=[];L.dr=[];L.hk=[];L.ss=[];L.hz=[];L.trp=[];L.forge={x:3*TS+TS/2,y:14*TS+TS/2};L.vend={x:3*TS+TS/2,y:17*TS+TS/2};L.portal={x:(W-4)*TS,y:H/2*TS,on:false};
 L.en=[];const n=Math.min(40,8+L.floor*2);
 for(let i=0;i<n;i++){const r=Math.random(),ty_=r<.22?'s':r<.34?'x':r<.42?'k':r<.48?'h':r<.53?'v':r<.57?'n':r<.62?'t':r<.66?'g':'c';L.en.push((Math.random()<.08?mkElite:mkEn)(L,ty_,free(L,12)))}
 L.en.push(mkBoss(L,{x:(W-10)*TS,y:H/2*TS},BK[(L.floor-1)%BK.length]));
 let i=0;for(const p of L.players.values()){p.x=L.forge.x+80;p.y=H/2*TS+(i++-1.5)*34;if(!p.alive){p.alive=true;p.hp=p.mhp*.5}p.in={};p.shop=stock(L);sync(p)}
 bc(L,L.fm={t:'floor',mode:'tower',grid:Array.from(g).join(''),W:L.W,H:L.H,TS,fl:L.floor,ti:L.ti,lp:L.lp,forge:L.forge,vend:L.vend,portal:L.portal});
}

// ---- Enemigos nuevos: Rammer (k) carga en linea recta, Mender (h) cura aliados, Summoner (v) invoca ----
function sepE(L,e){for(const o of L.en){if(o===e||o.dead||o.ty==='b')continue;const dx=e.x-o.x,dy=e.y-o.y,d=Math.hypot(dx,dy),m=(e.r+o.r)*1.1;if(d>0&&d<m){const k=(m-d)/m*70*DT/d;mv(L,e,dx*k,dy*k,e.r*.8)}}} // separacion: los perseguidores no se amontonan en un solo punto
function rammerTick(L,e,t,bd,a,alive){
 if(!e.cs){e.fa=a;if(e.sk<=0&&bd>110&&bd<430){e.cs=1;e.ct=.7;e.ca=a;L.fx.push(['r',Math.round(e.x),Math.round(e.y),30,'#06b6d4']);return true}return false}
 e.ct-=DT;
 if(e.cs===1){if(e.ct<=0){e.cs=2;e.ct=.45;e.chit=new Set()}return true}
 const sx=Math.cos(e.ca)*520*DT,sy=Math.sin(e.ca)*520*DT,x0=e.x,y0=e.y;mv(L,e,sx,sy,e.r*.8);
 for(const p of alive)if(p.alive&&!e.chit.has(p.id)&&near(p,e,e.r+16)){e.chit.add(p.id);hurtP(L,p,e.dmg*1.6)}
 if(e.ct<=0||Math.hypot(e.x-x0,e.y-y0)<Math.hypot(sx,sy)*.3){e.cs=0;e.sk=e.el?rnd(1.5,2.2):rnd(2.5,3.5);e.st=.6;L.fx.push(['r',Math.round(e.x),Math.round(e.y),26,'#94a3b8'])}
 return true}
// ---- Enemigos nuevos: n=Laser Engraver (francotirador), t=Forming Press (trampas de oso), g=Energy Siphon (drena EU) ----
function hurtPct(L,p,pct){if(!p.alive||p.dc)return;let d=p.mhp*pct;p.tk=(p.tk||0)+d;if(p.sh>0){const a=Math.min(p.sh,d);p.sh-=a;d-=a}p.hp-=d;if(p.hp<=0){p.hp=0;p.alive=false}} // % de vida maxima: ignora armadura (el escudo si lo absorbe)
function clearLine(L,e,t){const dx=t.x-e.x,dy=t.y-e.y,d=Math.hypot(dx,dy)||1;for(let k=16;k<d;k+=14)if(blk(L,e.x+dx*k/d,e.y+dy*k/d,2))return false;return true}
function sniperTick(L,e,t,bd,a,sp,alive){
 if(!e.sn){ // se mantiene lejos; si tiene linea de vision empieza a apuntar
  e.fa=a;e.cs=0;
  const s=bd>470?1:bd<340?-1:0;if(s)mv(L,e,Math.cos(a)*sp*s,Math.sin(a)*sp*s,e.r*.8);
  if(e.sk<=0&&bd<560&&bd>150&&clearLine(L,e,t)){e.sn={t:0,T:e.el?1.4:1.8,a:a,len:760,tid:t.id};e.cs=1}
  return}
 const S=e.sn,tg=L.players.get(S.tid);
 if(!tg||!tg.alive||tg.dc){e.sn=null;e.cs=0;e.sk=1.5;return}
 S.t+=DT;
 if(S.t<S.T*.62){const w=Math.atan2(tg.y-e.y,tg.x-e.x),df=Math.atan2(Math.sin(w-S.a),Math.cos(w-S.a));S.a+=Math.max(-2.4*DT,Math.min(2.4*DT,df))} // sigue al objetivo; al fijarse (cs=2) hay que salirse de la linea
 else e.cs=2;
 e.fa=S.a;
 let len=760;for(let d=16;d<=760;d+=12){if(blk(L,e.x+Math.cos(S.a)*d,e.y+Math.sin(S.a)*d,2)){len=d;break}}S.len=len;
 if(S.t>=S.T){
  const x0=e.x,y0=e.y,ca=Math.cos(S.a),sa=Math.sin(S.a);
  L.fx.push(['c',Math.round(x0),Math.round(y0),Math.round(x0+ca*len),Math.round(y0+sa*len)],['q']);
  for(const p of alive)if(p.alive&&!p.dc){const dx=p.x-x0,dy=p.y-y0,pr=dx*ca+dy*sa,pd=Math.abs(-dx*sa+dy*ca);
   if(pr>0&&pr<=len&&pd<16){hurtPct(L,p,.5);fxT(L,p.x,p.y-24,'SNIPED! -50%','#ef4444')}}
  e.sn=null;e.cs=0;e.sk=e.el?4.5:6.5;e.st=.5}}
function trapperTick(L,e,t,bd,a,sp,alive){
 e.fa=a;
 // patrulla: va de punto en punto por todo el mapa y va dejando trampas ocultas en el camino
 e.wt=(e.wt||0)-DT;
 if(!e.wp||e.wt<=0||Math.hypot(e.wp.x-e.x,e.wp.y-e.y)<40){let q=null;for(let i=0;i<12;i++){q=free(L,2);if(!inSafe(L,q.x,q.y,60))break}e.wp=q;e.wt=rnd(6,10)}
 let ma=Math.atan2(e.wp.y-e.y,e.wp.x-e.x),sp2=sp;
 if(bd<170){ma=a+Math.PI;sp2=sp*1.25} // si un jugador se le acerca, se aleja
 mv(L,e,Math.cos(ma)*sp2,Math.sin(ma)*sp2,e.r*.8);
 if(e.cd>0)return;
 const trp=L.trp=L.trp||[],mine=trp.filter(q=>q.own===e.id);
 if(inSafe(L,e.x,e.y,60)||blk(L,e.x,e.y,14)||trp.some(q=>Math.hypot(q.x-e.x,q.y-e.y)<70)){e.cd=.4;return}
 if(trp.length>=40){e.cd=1;return}
 if(mine.length>=(e.el?12:8))mine[0].life=0; // si ya puso todas, recicla la mas vieja
 e.cd=e.el?1.4:2.2;
 trp.push({x:e.x+rnd(-8,8),y:e.y+rnd(-8,8),r:24,arm:1,life:70,own:e.id,d:e.dmg*.5})} // sin efecto visual: la trampa es invisible hasta que te acercas
function trapTick(L){
 const trp=L.trp;if(!trp||!trp.length)return;
 for(const q of trp){q.life-=DT;if(q.arm>0){q.arm-=DT;continue}
  for(const p of L.players.values()){if(!p.alive||p.dc)continue;
   if(Math.hypot(p.x-q.x,p.y-q.y)<q.r+10){q.life=0;p.rt=1.5;p.slw=4;p.x=q.x;p.y=q.y;hurtP(L,p,q.d); // atrapado: no puede moverse 1.5s (puede disparar) y despues va lento 4s
    L.fx.push(['r',Math.round(q.x),Math.round(q.y),40,'#f59e0b'],['q']);fxT(L,p.x,p.y-24,'SNARED!','#f59e0b');break}}}
 L.trp=trp.filter(q=>q.life>0)}
function siphonTick(L,e,t,bd,a,sp,alive){
 e.fa=a;
 const s=bd>300?1:bd<200?-1:0;let dx=Math.cos(a)*s,dy=Math.sin(a)*s;
 e.sw=(e.sw||rnd(1,3))-DT;if(e.sw<=0){e.sw=rnd(1.5,3.2);e.fs=-(e.fs||1)}
 dx+=Math.cos(a+Math.PI/2)*(e.fs||1)*.6;dy+=Math.sin(a+Math.PI/2)*(e.fs||1)*.6;
 mv(L,e,dx*sp,dy*sp,e.r*.8);
 if(bd<360&&t.alive){e.lk=t.id;t.eu=Math.max(0,t.eu-(e.el?42:30)*DT); // canaliza: drena EU mientras este a menos de 360px
  if(t.eu<=0&&e.cd<=0){e.cd=.8;hurtP(L,t,e.dmg*.6);L.fx.push(['r',Math.round(t.x),Math.round(t.y),22,'#facc15'])}} // sin EU recibe descargas
 else e.lk=0}
// ---- Panel de admin (tecla F2 en el cliente): solo para conexiones desde esta misma PC (localhost). Para permitir a todos: ADMIN_ALL=1 node server.js ----
const isAdm=sk=>process.env.ADMIN_ALL==='1'||/^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(sk.remoteAddress||'');
function admin(L,p,m){
 if(!p.adm||L.state!=='active'||!p.alive)return;
 const T=x=>send(p,{t:'toast',text:'ADMIN: '+x});
 if(m.a==='clear'){const n=L.en.length;L.en=[];L.trp=[];return T(n+' enemies removed')}
 if(m.a!=='spawn')return;
 const ty=String(m.ty);if(!['c','m','s','x','k','h','v','n','t','g','b'].includes(ty))return;
 const bk=BK.includes(m.bk)?m.bk:'p',el=(m.el&&ty!=='m'&&ty!=='b')?1:0,n=Math.max(1,Math.min(10,(m.n|0)||1));
 if(L.en.length+n>120)return T('too many enemies');
 for(let i=0;i<n;i++){
  const a=(p.in&&Number.isFinite(p.in.a)?p.in.a:0)+(n>1?(i-(n-1)/2)*.4:0);
  let pos=null;for(let d=ty==='b'?340:240;d>=0&&!pos;d-=60){const x=Math.max(24,Math.min(L.W*TS-24,p.x+Math.cos(a)*d)),y=Math.max(24,Math.min(L.H*TS-24,p.y+Math.sin(a)*d));if(!blk(L,x,y,16))pos={x,y}}
  if(!pos)pos={x:p.x,y:p.y};
  if(ty==='b'&&L.mode==='waves'&&(bk==='u'||bk==='a'||bk==='r'))pos={x:ANW*TS/2,y:AN*TS/2}; // estos jefes usan el centro de la arena en waves (igual que spawnE)
  const e=el?mkElite(L,ty,pos):ty==='b'?mkBoss(L,pos,bk):mkEn(L,ty,pos);L.en.push(e);
  L.fx.push(['r',Math.round(pos.x),Math.round(pos.y),ty==='b'||el?70:34,'#a78bfa'])}
 T(n+'x '+(ty==='b'?BN[bk]:ty)+(el?' (elite)':'')+' spawned')}
function supportTick(L,e,t,bd,a,sp,alive){
 e.fa=a;
 const s=bd>330?1:bd<210?-1:0;if(s)mv(L,e,Math.cos(a)*sp*s,Math.sin(a)*sp*s,e.r*.8);
 if(e.ty==='h'){
  if(e.cd<=0){const hurt=L.en.filter(o=>o!==e&&!o.dead&&o.ty!=='b'&&o.ty!=='m'&&o.ty!=='h'&&o.hp<o.mhp&&Math.hypot(o.x-e.x,o.y-e.y)<(e.el?300:230));
   if(hurt.length){e.cd=3;for(const o of hurt)o.hp=Math.min(o.mhp,o.hp+Math.max(10,o.mhp*(e.el?.4:.25)));L.fx.push(['r',Math.round(e.x),Math.round(e.y),e.el?300:230,'#22c55e'])}else e.cd=.5}}
 else{
  if(e.cd<=0){const mine=L.en.reduce((n,o)=>n+(o.mi===e.id&&!o.dead?1:0),0);
   if(mine<(e.el?10:6)&&L.en.length<80){e.cd=e.el?6:7;const n=e.el?4:2;for(let i=0;i<n;i++){let pos={x:e.x+rnd(-30,30),y:e.y+rnd(-30,30)};if(blk(L,pos.x,pos.y,14))pos={x:e.x,y:e.y};
     const m=mkEn(L,'c',pos);m.hp=m.mhp=Math.max(10,Math.round(m.mhp*.5));m.mi=e.id;L.en.push(m);L.fx.push(['r',Math.round(pos.x),Math.round(pos.y),34,'#a78bfa']);
     if(L.mode==='waves')L.wv.tot++}}
   else e.cd=1}}
}

// ---- Hazards de jefes (L.hz): 'w' aviso de impacto, 'f' charco de fuego, 'g' anillo con huecos ----
function hzTick(L){
 if(!L.hz||!L.hz.length)return;
 const alive=[...L.players.values()].filter(p=>p.alive);
 for(const h of L.hz.slice()){
  if(h.k==='w'){h.t-=DT;if(h.t<=0){h.dn=1;h.f()}}
  else if(h.k==='f'){h.life-=DT;h.tk-=DT;if(h.tk<=0){h.tk=.5;for(const p of alive)if(p.alive&&Math.hypot(p.x-h.x,p.y-h.y)<h.r+8)hurtP(L,p,h.d)}if(h.life<=0)h.dn=1}
  else if(h.k==='g'){h.r+=h.v*DT;const seg=2*Math.PI/h.n;
   for(const p of alive)if(p.alive&&!h.hit.has(p.id)){const dx=p.x-h.x,dy=p.y-h.y;
    if(Math.abs(Math.hypot(dx,dy)-h.r)<20){let an=(Math.atan2(dy,dx)-h.g0)%seg;if(an<0)an+=seg;if(Math.min(an,seg-an)>h.hw){h.hit.add(p.id);hurtP(L,p,h.d);if(h.stn)stunP(L,p,h.stn)}}}
   if(h.r>h.max)h.dn=1}}
 L.hz=L.hz.filter(h=>!h.dn)}
// ---- Electric Blast Furnace: 3 fases segun la bobina (Cupronickel > Kanthal > Nichrome) ----
function ingot(L,e,x,y,ph){const r=46+ph*6,d=e.dmg;L.fx.push(['r',Math.round(e.x),Math.round(e.y),34,'#f97316']);
 L.hz.push({k:'w',x,y,r,t:.95,max:.95,f:()=>{
  L.fx.push(['r',Math.round(x),Math.round(y),r,'#fb923c']);
  for(const p of L.players.values())if(p.alive&&Math.hypot(p.x-x,p.y-y)<r+10)hurtP(L,p,d*1.2);
  const fires=L.hz.filter(h=>h.k==='f');if(fires.length>=26)L.hz.splice(L.hz.indexOf(fires[0]),1);
  const life=[6,8,10][ph];L.hz.push({k:'f',x,y,r:r-4,life,max:life,tk:.1,d:d*.3})}})}
function furnaceTick(L,e,t,bd,a,sp,alive){
 const ph=e.hp>e.mhp*.66?0:e.hp>e.mhp*.33?1:2;
 if(ph!==e.ph){e.ph=ph;e.spd=44+ph*14;e.ig=Math.min(e.ig,1.2);e.vt=Math.min(e.vt,3);
  const nm=ph===1?'KANTHAL COIL':'NICHROME COIL';fxT(L,e.x,e.y-e.r-30,nm,ph===1?'#fde047':'#bae6fd');
  bc(L,{t:'toast',text:`${nm} online: hotter and faster!`});L.fx.push(['r',Math.round(e.x),Math.round(e.y),160,'#f97316'],['q'])}
 const s=bd>260?1:bd<170?-1:0;if(s)mv(L,e,Math.cos(a)*sp*s,Math.sin(a)*sp*s,e.r*.8);
 if(bd<e.r+18&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}
 e.ig-=DT;
 if(e.ig<=0){e.ig=[3.4,2.7,2.1][ph];
  for(let i=0;i<=ph;i++)later(L,i*.3,()=>{if(e.dead||L.state!=='active')return;
   const al=[...L.players.values()].filter(q=>q.alive);if(!al.length)return;
   const q=i===0&&al.includes(t)?t:al[Math.floor(Math.random()*al.length)],sc=i?70:25;
   ingot(L,e,q.x+rnd(-sc,sc),q.y+rnd(-sc,sc),ph)})}
 e.vt-=DT;
 if(e.vt<=0){e.vt=[9,7.5,6][ph];fxT(L,e.x,e.y-e.r-30,'VENTING!','#fb923c');L.fx.push(['w',Math.round(e.x),Math.round(e.y),100,.9]);
  later(L,.9,()=>{if(e.dead||L.state!=='active')return;
   L.hz.push({k:'g',x:e.x,y:e.y,r:e.r,v:[190,230,270][ph],max:640,n:ph===2?4:3,hw:ph===2?.34:.45,g0:rnd(0,6.28),hit:new Set(),d:e.dmg*1.3});L.fx.push(['q'])})}}
// ---- Large Turbine: rayos rotativos con aviso. El RPM sube y el soporte queda expuesto; pegarle ahi frena el rotor ----
// ---- Piston Array: pistones con aviso (slam), barrera de pistones en linea, embestida hidraulica, terremoto y descarga de balas. Tras la barrera o la embestida queda "atascado" (x1.5 de dano) ----
function pistonSlam(L,e,x,y,ph){const r=70;L.hz.push({k:'w',x,y,r,t:.95,max:.95,f:()=>{
 L.fx.push(['r',Math.round(x),Math.round(y),r,'#a16207'],['q']);
 for(const p of L.players.values())if(p.alive&&!p.dc&&Math.hypot(p.x-x,p.y-y)<r+10)hurtP(L,p,e.dmg*1.5);
 if(ph>=1){const f=L.hz.filter(h=>h.k==='f');if(f.length>=26)L.hz.splice(L.hz.indexOf(f[0]),1);L.hz.push({k:'f',x,y,r:r-12,life:4,max:4,tk:.1,d:e.dmg*.25})}}})} // crater de fluido hidraulico caliente
function pistonBarrage(L,e,a){const ca=Math.cos(a),sa=Math.sin(a),n=6;
 for(let i=0;i<n;i++){const x=e.x+ca*(110+i*80),y=e.y+sa*(110+i*80);
  later(L,i*.18,()=>{if(e.dead||L.state!=='active')return;
   L.hz.push({k:'w',x,y,r:56,t:.8,max:.8,f:()=>{L.fx.push(['r',Math.round(x),Math.round(y),56,'#a16207']);for(const p of L.players.values())if(p.alive&&!p.dc&&Math.hypot(p.x-x,p.y-y)<66)hurtP(L,p,e.dmg*1.2);if(i===n-1)L.fx.push(['q'])}})})}}
function pistonCharge(L,e,a){const P=e.ps,ca=Math.cos(a),sa=Math.sin(a);fxT(L,e.x,e.y-e.r-30,'HYDRAULIC RAM','#fbbf24');
 for(const t of[0,.3,.6])later(L,t,()=>{if(!e.dead&&L.state==='active')L.fx.push(['c',Math.round(e.x),Math.round(e.y),Math.round(e.x+ca*330),Math.round(e.y+sa*330)],['w',Math.round(e.x),Math.round(e.y),46,.3])});
 later(L,.9,()=>{if(!e.dead&&L.state==='active')P.dash={t:.5,a,h:new Set()}})}
function pistonTick(L,e,t,bd,a,sp,alive){
 const P=e.ps||(e.ps={t:2.5,i:0,busy:0,ph:0}),ph=e.hp>e.mhp*.66?0:e.hp>e.mhp*.33?1:2;e.ph=ph;e.fa=a;
 if(e.ex>0)e.ex-=DT;
 if(ph!==P.ph){P.ph=ph;P.t=Math.min(P.t,1.2);const nm=ph===1?'PRESSURE RISING':'OVERPRESSURE';fxT(L,e.x,e.y-e.r-30,nm,'#fb923c');bc(L,{t:'toast',text:nm+': the pistons move faster!'});L.fx.push(['r',Math.round(e.x),Math.round(e.y),160,'#f97316'],['q'])}
 if(P.dash){const D=P.dash;D.t-=DT;mv(L,e,Math.cos(D.a)*640*DT,Math.sin(D.a)*640*DT,e.r*.8);
  for(const p of alive)if(p.alive&&!p.dc&&!D.h.has(p.id)&&near(p,e,e.r+18)){D.h.add(p.id);hurtP(L,p,e.dmg*1.6)}
  if(D.t<=0){P.dash=null;e.ex=2.5;fxT(L,e.x,e.y-e.r-30,'RAM STUCK: HIT IT!','#4ade80');L.fx.push(['r',Math.round(e.x),Math.round(e.y),90,'#a16207'],['q'])}
  return}
 P.busy-=DT;P.t-=DT;
 if(P.busy<=0){const s=bd>220?1:bd<100?-1:0;if(s)mv(L,e,Math.cos(a)*sp*s,Math.sin(a)*sp*s,e.r*.8)} // media distancia, no se pega a la cara
 if(P.t<=0){
  const ROT=[['slam','volley','barrage','quake'],['slam','barrage','quake','charge','volley'],['barrage','slam','charge','quake','slam']][ph],k=ROT[P.i++%ROT.length],al=alive.filter(q=>q.alive&&!q.dc);let b=.6;
  if(k==='slam'){const n=Math.min(1+ph+(al.length>2?1:0),5);fxT(L,e.x,e.y-e.r-30,'PISTON SLAM','#fbbf24');
   for(let i=0;i<n;i++){const q=al[i%al.length]||t;later(L,i*.3,()=>{if(!e.dead&&L.state==='active')pistonSlam(L,e,q.x+rnd(-20,20),q.y+rnd(-20,20),ph)})}b=.95+.3*(n-1)+.2}
  else if(k==='barrage'){fxT(L,e.x,e.y-e.r-30,'PISTON BARRAGE','#fbbf24');pistonBarrage(L,e,a);b=.8+5*.18+.3;
   later(L,b-.2,()=>{if(!e.dead&&L.state==='active'){e.ex=3;fxT(L,e.x,e.y-e.r-30,'PISTONS STUCK: HIT IT!','#4ade80')}})}
  else if(k==='charge'){pistonCharge(L,e,a);b=1.6}
  else if(k==='quake'){fxT(L,e.x,e.y-e.r-30,'EARTHQUAKE','#f59e0b');L.qk.push({x:e.x,y:e.y,r:0,v:260,max:560,d:e.dmg*1.3,g:rnd(-Math.PI,Math.PI),h:new Set()});L.fx.push(['q']);
   if(ph===2)later(L,.7,()=>{if(!e.dead&&L.state==='active')L.qk.push({x:e.x,y:e.y,r:0,v:260,max:560,d:e.dmg*1.3,g:rnd(-Math.PI,Math.PI),h:new Set()})})}
  else{const o=rnd(0,6);for(let i=0;i<12;i++)eshot(L,e,o+i*Math.PI/6,e.dmg*.6,230);for(const s_ of[-.2,0,.2])eshot(L,e,a+s_,e.dmg,330);
   if(ph>=1)later(L,.45,()=>{if(!e.dead&&L.state==='active')for(let i=0;i<12;i++)eshot(L,e,o+Math.PI/12+i*Math.PI/6,e.dmg*.6,230)});b=.5}
  P.busy=b;P.t=b+[2.6,2.1,1.6][ph]}
 if(bd<e.r+16&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}}
function turbDmg(L,e,d){
 if(e.ex>0){e.xb+=d;
  if(e.rpm>1&&e.xb>=e.mhp*.07){e.rpm--;e.ex=0;e.xb=0;e.rt=11;e.ry.st=2;e.ry.ft=2.5;fxT(L,e.x,e.y-e.r-30,'ROTOR BRAKED!','#4ade80');L.fx.push(['q'])}
  return d}
 return d*.35} // blindado fuera de la ventana del soporte
// ---- Large Turbine: descargas electricas. Un jugador aturdido no puede moverse, disparar ni lanzar skills; despues tiene inmunidad corta para que no lo encadenen ----
function stunP(L,p,s){if(!p.alive||p.dc||p.stn>0||p.stnI>0)return false;p.stn=s;p.stnI=s+2.5;fxT(L,p.x,p.y-24,'STUNNED!','#fde047');L.fx.push(['r',Math.round(p.x),Math.round(p.y),34,'#fde047']);return true}
function strike(L,e,x,y,r,st){L.hz.push({k:'w',x,y,r,t:.95,max:.95,f:()=>{L.fx.push(['r',Math.round(x),Math.round(y),r,'#fde047'],['q']);for(const p of L.players.values())if(p.alive&&!p.dc&&Math.hypot(p.x-x,p.y-y)<r+10){hurtP(L,p,e.dmg*.7);stunP(L,p,st)}}})}
function capsOverload(L,e){const mine=L.en.reduce((n,o)=>n+(o.mi===e.id&&!o.dead?1:0),0),n=Math.min(3,1+(e.rpm>>1),6-mine);if(n<=0)return;fxT(L,e.x,e.y-e.r-62,'CAPACITORS OVERLOADING','#facc15');
 for(let i=0;i<n;i++){const pos=openSpot(L,e.x+rnd(-110,110),e.y+rnd(80,150)),m=mkEn(L,'x',pos);m.mi=e.id;L.en.push(m);L.fx.push(['r',Math.round(pos.x),Math.round(pos.y),34,'#facc15']);if(L.mode==='waves')L.wv.tot++}}
function turbineTick(L,e,t,bd,a,alive){
 e.x=e.hx;e.y=e.hy;const R=e.ry;
 e.rt-=DT;
 if(e.rt<=0){e.rt=11;if(e.rpm<4)e.rpm++;e.dir*=-1;e.ex=5;e.xb=0;fxT(L,e.x,e.y-e.r-30,'RPM UP!','#fbbf24');fxT(L,e.x,e.y-e.r-46,'SUPPORT EXPOSED','#fde047');L.fx.push(['q']);capsOverload(L,e)}
 if(e.ex>0)e.ex-=DT;
 R.n=e.rpm>=3?3:2;R.a+=(.45+.25*(e.rpm-1))*e.dir*DT;R.ft-=DT;
 for(const[k,v]of R.h)if(v-DT<=0)R.h.delete(k);else R.h.set(k,v-DT);
 if(R.ft<=0){
  if(R.st===0){R.st=1;R.ft=5}
  else if(R.st===1){R.st=2;R.ft=2.2;const tg=Math.atan2(t.y-e.y,t.x-e.x);for(const s_ of[-.25,0,.25])eshot(L,e,tg+s_,e.dmg*.8,300)}
  else{R.st=0;R.ft=1.4}}
 R.fr=R.st===0?1-R.ft/1.4:R.st===1?R.ft/5:0;
 if(e.sd==null){e.sd=5;e.gs=10}
 e.sd-=DT;e.gs-=DT;
 if(e.sd<=0){e.sd=Math.max(3.2,6.2-.7*e.rpm);const al=alive.filter(q=>q.alive&&!q.dc); // STATIC DISCHARGE: marca a jugadores al azar; el rayo cae en 0.95s, hace dano y aturde
  if(al.length){fxT(L,e.x,e.y-e.r-30,'STATIC DISCHARGE','#fde047');for(let i=0;i<Math.min(al.length,1+(e.rpm>>1));i++){const q=al[(Math.random()*al.length)|0];strike(L,e,q.x,q.y,62,1+.15*e.rpm)}}}
 if(e.gs<=0){e.gs=Math.max(7,11-e.rpm);fxT(L,e.x,e.y-e.r-30,'GRID SURGE','#38bdf8');L.fx.push(['w',Math.round(e.x),Math.round(e.y),110,.9]); // GRID SURGE: anillo con huecos que aturde a quien lo toque
  later(L,.9,()=>{if(e.dead||L.state!=='active')return;L.hz.push({k:'g',x:e.x,y:e.y,r:e.r,v:230,max:620,n:3,hw:.42,g0:rnd(0,6.28),hit:new Set(),d:e.dmg*.6,stn:1});L.fx.push(['q'])})}
 if(R.st===1)for(const p of alive)if(p.alive&&!R.h.has(p.id)){const dx=p.x-e.x,dy=p.y-e.y;
  for(let i=0;i<R.n;i++){const an=R.a+i*Math.PI*2/R.n,ca=Math.cos(an),sa=Math.sin(an),tp=dx*ca+dy*sa;
   if(tp>20&&tp<R.len&&Math.abs(-dx*sa+dy*ca)<20){hurtP(L,p,e.dmg*.8*(1+.12*(e.rpm-1)));R.h.set(p.id,.6);break}}}
 if(bd<e.r+16&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}}

// ---- Assembly Line: fabrica elites en orden (Rammer > Mender > Summoner). Solo recibe dano completo mientras ensambla ----
const ASM_R=['k','h','v'],ASM_N={k:'RAMMER',h:'MENDER',v:'SUMMONER'},ASM_C={k:'#22d3ee',h:'#4ade80',v:'#a78bfa'};
const asmDmg=(L,e,d)=>e.as.st===1?d:d*.08; // blindado fuera del ensamblaje
function assemblyTick(L,e,t,bd,a,alive){
 e.x=e.hx;e.y=e.hy;const A=e.as,ph=e.hp<e.mhp*.5?1:0;A.t-=DT;
 if(A.st===0){
  if(e.cd<=0){e.cd=ph?1.2:1.7;for(const s_ of[-.22,0,.22])eshot(L,e,a+s_,e.dmg*.8,300)}
  if(A.t<=0){const mine=L.en.reduce((n,o)=>n+(o.mi===e.id&&!o.dead?1:0),0);
   if(mine>=3){A.t=.5;if(!A.q){A.q=1;fxT(L,e.x,e.y-e.r-30,'OUTPUT FULL: kill the elites','#94a3b8')}}
   else{A.q=0;A.st=1;A.T=A.t=ph?3.6:4.6;const ty=ASM_R[A.i%3];
    fxT(L,e.x,e.y-e.r-30,'ASSEMBLING '+ASM_N[ty],ASM_C[ty]);fxT(L,e.x,e.y-e.r-46,'ARMOR OPEN','#fde047');L.fx.push(['r',Math.round(e.x),Math.round(e.y),90,ASM_C[ty]],['q'])}}}
 else if(A.t<=0){
  const ty=ASM_R[A.i%3];A.i++;A.st=0;A.T=A.t=ph?2.4:3.4;
  const pos=openSpot(L,e.x,e.y+e.r+40),m=mkElite(L,ty,pos);m.mi=e.id;m.xr=1;L.en.push(m);
  fxT(L,e.x,e.y-e.r-30,'ELITE '+ASM_N[ty]+' READY','#e2e8f0');fxT(L,e.x,e.y-e.r-46,'ARMOR CLOSED','#94a3b8');
  L.fx.push(['r',Math.round(pos.x),Math.round(pos.y),60,ASM_C[ty]])}
 if(bd<e.r+16&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}}
// ---- Fusion Reactor: orbes orbitando que se lanzan; bajo el 50% falla la contencion y la zona segura se cierra ----
function fusionTick(L,e,t,bd,a,alive){
 e.x=e.hx;e.y=e.hy;const F=e.fu;F.tm+=DT;
 if(!F.zc&&e.hp<e.mhp*.5){F.zc=1;F.zs=0;F.zt=2.5;F.ph=1;F.n=6;fxT(L,e.x,e.y-e.r-30,'CONTAINMENT FAILURE','#f472b6');bc(L,{t:'toast',text:'CONTAINMENT FAILURE: stay close to the reactor or take radiation!'});L.fx.push(['r',Math.round(e.x),Math.round(e.y),180,'#f472b6'],['q'])}
 const ph=F.ph,n=F.n;F.t-=DT;
 for(const[k,v]of F.h)if(v-DT<=0)F.h.delete(k);else F.h.set(k,v-DT);
 if(F.st<2){
  F.a+=(1.4+.5*ph+(F.st===1?2.2:0))*F.dir*DT;F.R=105+48*Math.sin(F.tm*1.3);
  if(F.st===0)for(const p of alive)if(p.alive&&!F.h.has(p.id))for(let i=0;i<n;i++){const an=F.a+i*2*Math.PI/n;
   if(Math.hypot(p.x-(e.x+Math.cos(an)*F.R),p.y-(e.y+Math.sin(an)*F.R))<26){hurtP(L,p,e.dmg*.9);F.h.set(p.id,.7);break}}
  if(F.t<=0){
   if(F.st===0){F.st=1;F.t=.9;fxT(L,e.x,e.y-e.r-30,'PLASMA RELEASE','#f0abfc')}
   else{const al=alive.filter(q=>q.alive);
    for(let i=0;i<n;i++){const an=F.a+i*2*Math.PI/n,ox=e.x+Math.cos(an)*F.R,oy=e.y+Math.sin(an)*F.R,q=ph&&al.length?al[Math.floor(Math.random()*al.length)]:null,ag=q?Math.atan2(q.y-oy,q.x-ox):an;
     L.pr.push({x:ox,y:oy,vx:Math.cos(ag)*270,vy:Math.sin(ag)*270,d:e.dmg*.8,life:2.6,r:7,col:'#f0abfc',pl:0})}
    F.st=2;F.t=2.2;L.fx.push(['q'])}}}
 else if(F.t<=0){F.st=0;F.t=ph?5:6;F.dir*=-1}
 if(e.cd<=0){e.cd=ph?1.5:2.4;for(let k=-ph;k<=ph;k++)eshot(L,e,a+k*.2,e.dmg*.9,320)}
 if(F.zc){F.zr=Math.max(200,F.zr-16*DT);F.zs+=DT;F.zt-=DT;if(F.zt<=0){F.zt=.5;F.zk=(F.zk||0)+1;const pc=.05+Math.min(.03,F.zs*.001);for(const p of alive)if(p.alive&&!p.dc&&Math.hypot(p.x-e.x,p.y-e.y)>F.zr){hurtPct(L,p,pc);if(F.zk%2===0)fxT(L,p.x,p.y-24,'RADIATION -'+Math.round(pc*200)+'%/s','#f472b6')}}}
 if(bd<e.r+16&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}}
// Combos entre clases: quemado + ralentizado = THERMAL SHOCK (+30%); aturdido = EXPOSED (+15% de todos). Nucleo Predator: +30% a enemigos bajo 35% de vida, -10% al resto.
function synergy(L,e,d,p){let m=1,tag=null;
 if(e.bu>0&&e.sl>0){m*=1.3;tag='THERMAL SHOCK'}
 if(e.st>0){m*=1.15;if(!tag)tag='EXPOSED'}
 if(p&&p.core==='exe')m*=e.hp<e.mhp*.35?1.3:.9;
 if(tag&&!(e.syT>L.t)){e.syT=L.t+45;fxT(L,e.x,e.y-e.r-14,tag,tag==='EXPOSED'?'#fde047':'#fb923c')}
 return d*m}
function hitE(L,e,d,p){if(e.dead)return;d=synergy(L,e,d,p);if(e.bk==='u')d=turbDmg(L,e,d);else if(e.bk==='a')d=asmDmg(L,e,d);else if(e.bk==='p'&&e.ex>0)d*=1.5;if(e.ty==='b')d=Math.min(d,e.mhp*BOSS_HIT_CAP);else if(e.ty==='m'||e.el)d=Math.min(d,e.mhp*MINI_HIT_CAP);if(p){p.hc=(p.hc|0)+1;p.dd=(p.dd||0)+Math.min(d,Math.max(0,e.hp));if(p.mf&&p.mf.vamp&&p.alive)p.hp=Math.min(p.mhp,p.hp+Math.min(d,Math.max(0,e.hp))*.04)}e.hp-=d;L.fx.push(['d',Math.round(e.x),Math.round(e.y-e.r),Math.round(d)]);if(e.hp<=0){e.dead=1;if(e.bu>0&&p&&p.pyT>0){const ex=e.x,ey=e.y;later(L,.05,()=>blast(L,p,{col:'#f97316'},ex,ey,68,dmgOf(p)*1.2,{burn:3}))}kill(L,e,p)}}
function openSpot(L,x,y){if(!blk(L,x,y,10))return{x,y};for(let r=20;r<=140;r+=20)for(let k=0;k<8;k++){const a=k*Math.PI/4,nx=x+Math.cos(a)*r,ny=y+Math.sin(a)*r;if(!blk(L,nx,ny,10))return{x:nx,y:ny}}const al=[...L.players.values()].find(q=>q.alive);return al?{x:al.x,y:al.y}:{x,y}}
function kill(L,e,p){
 if(e.mi){if(p)p.kills++;return}
 if(p&&p.core==='sip'&&p.alive){p.eu=Math.min(p.S.meu,p.eu+6);p.hp=Math.min(p.mhp,p.hp+p.mhp*.015)}
 if(L.mf&&L.mf.volatile&&e.ty!=='b'){L.fx.push(['r',Math.round(e.x),Math.round(e.y),80,'#f97316']);for(const q of L.players.values())if(q.alive&&near(q,e,80))hurtP(L,q,e.dmg*.8)}
 const sp_=openSpot(L,e.x,e.y);if(e.ty==='b')L.hz=[];if(e.bk==='a')for(const o of L.en)if(o.mi===e.id)o.dead=1;
 const B=e.ty==='b',M=e.ty==='m'||!!e.el,sc=Math.ceil((3+L.ti*1.5)*(B?12:M?5:1)*dfO(L).rw);if(p)p.kills++;if(B)L.bossK=(L.bossK|0)+1;
 {const low=[...L.players.values()].some(q=>q.alive&&q.hp<q.mhp*.4),nh=L.mf&&L.mf.famine?0:B?3:M?1:Math.random()<(low?FOOD_LOW:FOOD_P)*(L.mf&&L.mf.feast?3:1)?1:0; // comida: 5% (9.4% si alguien esta bajo 40% de vida), elite/mini-jefe 100%, jefe x3
  for(let n=nh;n--;)(L.hk=L.hk||[]).push({x:sp_.x+rnd(-18,18),y:sp_.y+rnd(-18,18),life:15,f:foodRoll(B||M)})}
 if(Math.random()<(B||M?SLOT_PE:SLOT_P))(L.ss=L.ss||[]).push({x:sp_.x+rnd(-18,18),y:sp_.y+rnd(-18,18),life:60});
 for(let n=B?2:1;n--;)if(B||M||Math.random()<.14*(L.mf&&L.mf.loot?2.5:1))L.dr.push({x:sp_.x+rnd(-14,14),y:sp_.y+rnd(-14,14),it:roll(L.ti),life:90});
 for(const q of L.players.values())if(q.alive){q.scrap+=sc;q.xp+=(B?60:M?25:8)*(1+L.ti*.15)*dfO(L).rw;while(q.xp>=q.lvl*40){q.xp-=q.lvl*40;q.lvl++;q.sp++;refresh(q);q.hp=Math.min(q.mhp,q.hp+q.mhp*.3);send(q,{t:'toast',text:`Level ${q.lvl}: +1 SP`+(q.lvl%PK_LV===0&&q.lvl<=PK_LV*PK_N?' + SKILL CHOICE':'')+(q.lvl===CORE_LV||q.lvl===MUT_LV[0]||q.lvl===MUT_LV[1]?' + BUILD CHOICE':'')+` (press C: Neural Matrix)`});sync(q)}}
 if((B||M)&&L.mode==='waves'){for(const q of L.players.values())if(q.alive)q.pts+=B?2:1;bc(L,{t:'toast',text:B?BN[e.bk||'p']+' down! +2 CIRC':'Elite down! +1 CIRC'})}
 else if(B){for(const q of L.players.values())if(q.alive)q.pts+=2;L.portal.on=true;bc(L,{t:'toast',text:BN[e.bk||'p']+' down. Stargate online: press E at the gate to ascend.'})}
}
function hurtP(L,p,d){if(!p.alive||p.dc)return;d*=1-Math.min(.75,p.S.df/(p.S.df+80));if(L.mf){if(L.mf.glass)d*=1.8;if(L.mf.tough)d*=.75}p.tk=(p.tk||0)+d;if(p.sh>0){const a=Math.min(p.sh,d);p.sh-=a;d-=a}p.hp-=d;if(p.hp<=0){p.hp=0;p.alive=false}}
function fire(L,p,c,a){
 const T=TW[p.eqw.n],K=T[1],rd=Math.round;let d=dmgOf(p)*T[2]*(CL[p.cls].wm||1);p.cd=T[3]*(CL[p.cls].cdm||1)*(p.core==='res'?1.1:1);L.fx.push(['a',p.id]);
 if(Math.random()*100<p.S.cr)d*=2;
 if(K==='arc'||K==='hammer'){const rg=K==='arc'?70:69,an=K==='arc'?1.1:1.4;L.fx.push(['s',rd(p.x),rd(p.y),+a.toFixed(2),rg]);
  for(const e of L.en){const dx=e.x-p.x,dy=e.y-p.y;if(Math.hypot(dx,dy)<rg+e.r){let da=Math.abs(Math.atan2(dy,dx)-a);if(da>Math.PI)da=2*Math.PI-da;if(da<an){hitE(L,e,d,p);if(!e.dead)shove(L,e,p.x,p.y,K==='hammer'?16:9)}}}return}
 if(K==='saw'){L.fx.push(['r',rd(p.x),rd(p.y),62,'#cbd5e1']);for(const e of L.en)if(Math.hypot(e.x-p.x,e.y-p.y)<62+e.r){hitE(L,e,d,p);if(!e.dead)shove(L,e,p.x,p.y,5)}return}
 const n=K==='spread'?5:1,R=K==='rail',D=K==='disc',sp=R?900:D?460:K==='spread'?380:520,sl=CL[p.cls].sl;
 for(let k=0;k<n;k++){const aa=a+(n>1?(k-2)*.16:0)+(Math.random()-.5)*(n>1?.06:.03);
  L.pr.push({x:p.x,y:p.y,vx:Math.cos(aa)*sp,vy:Math.sin(aa)*sp,d,own:p.id,life:D?1.2:n>1?.55:1.1,r:D?9:R?4:5,pierce:R||D?99:0,hit:new Set(),bm:D,col:D?'#fbbf24':R?'#e2e8f0':n>1?'#fb923c':sl?'#7dd3fc':'#38bdf8',pl:1,sl})}
}
function eshot(L,e,a,d,s){if(L.mf&&L.mf.bullet)s*=1.35;L.pr.push({x:e.x,y:e.y,vx:Math.cos(a)*s,vy:Math.sin(a)*s,d,life:2.5,r:6,col:'#ef4444',pl:0})}
// Habilidades data-driven: blink, line, chain, turret, aoe(+slow/burn/pull/taunt), heal, shield, buff
// ---- Poderes con personalidad: stun, empuje, zonas persistentes y eventos programados ----
const fxT=(L,x,y,t,c)=>L.fx.push(['t',Math.round(x),Math.round(y),t,c||'#fff']);
function stunE(e,s){const k=e.ty==='b'?.25:e.ty==='m'?.5:1;e.st=Math.max(e.st||0,s*k);e.wu=0}
function shove(L,e,fx,fy,dist){const dx=e.x-fx,dy=e.y-fy,m=Math.hypot(dx,dy)||1,k=e.ty==='b'?.15:e.ty==='m'?.5:1;mv(L,e,dx/m*dist*k,dy/m*dist*k,e.r*.8)}
const later=(L,t,f)=>{(L.ev=L.ev||[]).push({t,f})};
const live=(L,p)=>L.state==='active'&&L.players.get(p.id)===p;
function blast(L,p,a,cx,cy,R,d,o={}){
 L.fx.push(['r',Math.round(cx),Math.round(cy),Math.round(R),a.col||'#f59e0b']);
 for(const e of L.en){if(e.dead)continue;const dx=cx-e.x,dy=cy-e.y,dist=Math.hypot(dx,dy);if(dist>=R+e.r)continue;
  if(d)hitE(L,e,d,p);if(e.dead)continue;
  if(o.slow)e.sl=Math.max(e.sl||0,o.slow);
  if(o.burn){e.bu=o.burn;e.bd=dmgOf(p)*.3*(o.f||1);e.bo=p}
  if(o.pull&&dist>40){const s=Math.min(dist-30,130)/dist;mv(L,e,dx*s,dy*s,e.r*.8)}
  if(o.taunt){e.tg=p.id;e.tt=3.5}
  if(o.stun)stunE(e,o.stun);
  if(o.kb)shove(L,e,cx,cy,o.kb)}}
function zone(L,p,k,x,y,r,life,col,extra){(L.zn=L.zn||[]).push(Object.assign({k,x,y,r,life,max:life,own:p.id,col,tk:0,st:new Map()},extra))}
function shatter(L,u){const o=L.players.get(u.own);if(o){blast(L,o,{col:'#7dd3fc'},u.x,u.y,96,u.d*1.2*(u.sm||1),{slow:3,stun:.5});fxT(L,u.x,u.y-16,'SHATTER','#bae6fd')}}
function zoneTick(L){
 if(!L.zn||!L.zn.length)return;
 for(const z of L.zn){z.life-=DT;z.tk-=DT;const o=L.players.get(z.own);if(!o){z.life=0;continue}
  const go=z.tk<=0;if(go)z.tk=.5;
  const inZ=L.en.filter(e=>!e.dead&&Math.hypot(e.x-z.x,e.y-z.y)<z.r+e.r);
  if(z.k==='steam'||z.k==='ember'||z.k==='rad'){if(go)for(const e of inZ){hitE(L,e,z.d,o);if(e.dead)continue;if(z.k==='steam'||z.k==='rad')e.sl=Math.max(e.sl||0,z.k==='rad'?.5:.7);else{e.bu=Math.max(e.bu||0,2);e.bd=z.bd;e.bo=o}}}
  else if(z.k==='frost'){for(const e of inZ){e.sl=Math.max(e.sl||0,1.2);const t=(z.st.get(e.id)||0)+DT;z.st.set(e.id,t);if(t>=(z.fz||1.5)&&t<900){z.st.set(e.id,999);stunE(e,1.4);fxT(L,e.x,e.y-e.r-8,'FROZEN','#bae6fd')}}
   if(go)for(const e of inZ)hitE(L,e,z.d,o)}
  else if(z.k==='vortex'){for(const e of inZ){const dx=z.x-e.x,dy=z.y-e.y,dist=Math.hypot(dx,dy);if(dist>25){const k=e.ty==='b'?.25:e.ty==='m'?.6:1,s=Math.min(dist,220*k*DT)/dist;mv(L,e,dx*s,dy*s,e.r*.8)}e.sl=Math.max(e.sl||0,.6)}
   if(go)for(const e of inZ)hitE(L,e,z.d,o);
   if(z.life<=0){blast(L,o,{col:z.col},z.x,z.y,z.r*.8,z.d*8,{stun:.9});fxT(L,z.x,z.y-20,'COLLAPSE','#d6d3d1');L.fx.push(['q'])}}
  else if(z.k==='nano'){if(go)for(const q of L.players.values())if(q.alive&&Math.hypot(q.x-z.x,q.y-z.y)<z.r)q.hp=Math.min(q.mhp,q.hp+q.mhp*z.h)}}
 L.zn=L.zn.filter(z=>z.life>0)}
function evTick(L){
 if(!L.ev||!L.ev.length)return;
 for(const v of L.ev)v.t-=DT;
 const due=L.ev.filter(v=>v.t<=0);L.ev=L.ev.filter(v=>v.t>0);
 for(const v of due){try{v.f()}catch(err){console.error('evento',err)}}}
function lineHit(L,p,a,d,ang){
 const ca=Math.cos(ang),sa=Math.sin(ang),rd=Math.round,hits=[];
 L.fx.push(['c',rd(p.x),rd(p.y),rd(p.x+ca*a.line),rd(p.y+sa*a.line)]);
 for(const e of L.en){if(e.dead)continue;const t=Math.max(0,Math.min(a.line,(e.x-p.x)*ca+(e.y-p.y)*sa));if(Math.hypot(e.x-p.x-ca*t,e.y-p.y-sa*t)<e.r+16)hits.push([t,e])}
 hits.sort((u,v)=>u[0]-v[0]);
 hits.forEach(([t,e],i)=>{hitE(L,e,d*(1+(a.ramp||0)*i),p);if(e.dead)return;if(a.stun)stunE(e,a.stun);if(a.kb)shove(L,e,p.x,p.y,a.kb)});
 if(a.ramp&&hits.length>=3){p.qcd=Math.max(0,p.qcd-2);fxT(L,p.x,p.y-26,'OVERPENETRATION','#e2e8f0')}
 if(a.charge){fxT(L,p.x,p.y-26,'RAIL LANCE','#f8fafc');L.fx.push(['q'])}}
// Envoltorio: cast0 hace la habilidad; aca se aplican los efectos "por enemigo golpeado" de las mutaciones y el Nucleo Resonance
function cast(L,p,k){const c=k+'cd',h0=p.hc|0,was=p[c];cast0(L,p,k);
 if(was>0||!(p[c]>0))return; // no se lanzo (cooldown, EU o aturdido)
 if(p.core==='res'){p.rs=Math.min(3,(p.rsT>0?p.rs:0)+1);p.rsT=6}
 const a=aOf(p,k),n=Math.min(5,(p.hc|0)-h0);if(n<=0)return;
 if(a.lch)p.hp=Math.min(p.mhp,p.hp+p.mhp*a.lch*n);
 if(a.eur)p.eu=Math.min(p.S.meu,p.eu+a.eur*n);
 if(a.cdq){const o=k==='q'?'rcd':'qcd';p[o]=Math.max(0,p[o]-a.cdq*n)}
 if(a.shd){p.sh=(p.sh||0)+a.shd*n;p.shT=Math.max(p.shT||0,5)}}
function cast0(L,p,k){
 const a=aOf(p,k),lv=p[k+'l'],f=1+(lv-1)*.25,c=k+'cd';
 const ec=Math.round(a.eu*(p.core==='cap'?.7:1));if(p.stn>0||p[c]>0||p.eu<ec)return;p.eu-=ec;p[c]=a.cd*(1-p.S.cdr)*(p.core==='cap'?1.15:1);
 const d=dmgOf(p)*(a.m||0)*f,R=(a.r||0)*(1+(lv-1)*.08),ang=p.in.a||0,ca=Math.cos(ang),sa=Math.sin(ang),rd=Math.round,ox=p.x,oy=p.y;
 if(a.blink){let s=a.blink;while(s>0&&blk(L,p.x+ca*s,p.y+sa*s,13))s-=20;if(s>0){p.x+=ca*s;p.y+=sa*s}}
 const cx=p.x,cy=p.y;
 if(R&&!(a.dist>0)&&a.x!=='carpet'){
  if(a.waves){for(const[dl,rs,ds,st,kb]of a.waves){const go=()=>{const x=a.follow&&p.alive?p.x:cx,y=a.follow&&p.alive?p.y:cy;blast(L,p,a,x,y,R*rs,d*ds,{stun:st,kb,burn:a.burn,slow:a.slow,f});if(st>=.9||dl>=.5)L.fx.push(['q'])};
   if(dl)later(L,dl,()=>{if(L.state==='active'&&L.players.has(p.id))go()});else go()}}
  else blast(L,p,a,cx,cy,R,d,{slow:a.slow,burn:a.burn,pull:a.pull,taunt:a.taunt,stun:a.stun,kb:a.kb,f})}
 if(a.line){
  if(a.charge){const lock=ang;p.cd=Math.max(p.cd,a.charge);L.fx.push(['w',rd(p.x),rd(p.y),46,a.charge],['c',rd(p.x),rd(p.y),rd(p.x+Math.cos(lock)*a.line),rd(p.y+Math.sin(lock)*a.line)]);fxT(L,p.x,p.y-26,'LOCKED','#94a3b8');
   for(const t of[.28,.56])later(L,t,()=>{if(live(L,p))L.fx.push(['c',rd(p.x),rd(p.y),rd(p.x+Math.cos(lock)*a.line),rd(p.y+Math.sin(lock)*a.line)])});
   later(L,a.charge,()=>{if(live(L,p)&&p.alive)lineHit(L,p,a,d,lock)})}
  else lineHit(L,p,a,d,ang)}
 if(a.chain){let cur=p,left=a.chain;const hit=new Set();
  while(left--){let t=null,bd=cur===p?280:190;for(const e of L.en)if(!e.dead&&!hit.has(e.id)){const dd=Math.hypot(e.x-cur.x,e.y-cur.y);if(dd<bd){bd=dd;t=e}}
   if(!t)break;hit.add(t.id);L.fx.push(['c',rd(cur.x),rd(cur.y),rd(t.x),rd(t.y)]);hitE(L,t,d,p);if(!t.dead&&a.stun)stunE(t,a.stun);cur=t}
  if(cur!==p){L.fx.push(['r',rd(cur.x),rd(cur.y),38,'#bae6fd']);fxT(L,cur.x,cur.y-24,'ZAP','#bae6fd')}}
 if(a.turret){const mine=L.tu.filter(u=>u.own===p.id);if(mine.length>=(a.maxT||2)){const old=mine[0];L.tu.splice(L.tu.indexOf(old),1);shatter(L,old)}L.tu.push({x:p.x,y:p.y,own:p.id,life:14*(a.tl||1),cd:0,d,sm:a.sm||1})}
 // ---- extras con personalidad por clase ----
 if(a.x==='steam'){zone(L,p,'steam',cx,cy,76,3*(a.zl||1),'#cbd5e1',{d:d*.15});fxT(L,cx,cy-30,'PSSSHT!','#e2e8f0')}
 else if(a.x==='vent'){fxT(L,p.x,p.y-34,'PRESSURE RISING','#f59e0b');
  later(L,a.vt||5,()=>{if(!(live(L,p)&&p.alive))return;const bonus=p.sh*1.2;p.sh*=.5;blast(L,p,{col:'#f59e0b'},p.x,p.y,R*.85,dmgOf(p)*2.5*f+bonus,{stun:1.1,kb:150});fxT(L,p.x,p.y-34,'OVERPRESSURE!','#fbbf24');L.fx.push(['q'])})}
 else if(a.x==='frost'){zone(L,p,'frost',cx,cy,R,5*(a.zl||1),'#7dd3fc',{d:d*.15,fz:a.fz||1.5});fxT(L,cx,cy-30,'ABSOLUTE ZERO','#bae6fd')}
 else if(a.x==='nanite'){zone(L,p,'nano',cx,cy,R,4*(a.zl||1),'#4ade80',{h:.04*f*(a.heal/.28)});fxT(L,cx,cy-30,'NANITES','#86efac')}
 else if(a.x==='defib'){for(const q of L.players.values())if(!q.alive&&near(q,p,R+1)){q.alive=true;q.hp=q.mhp*.4;q.eu=q.S.meu*.5;sync(q);fxT(L,q.x,q.y-24,'CLEAR!','#facc15');L.fx.push(['r',rd(q.x),rd(q.y),60,'#facc15']);break}}
 else if(a.x==='ember'){zone(L,p,'ember',cx,cy,88,4*(a.zl||1),'#f97316',{d:d*.1,bd:dmgOf(p)*.3*f});fxT(L,cx,cy-30,'EMBERS','#fdba74')}
 else if(a.x==='charge'||a.x==='rad'){let sd_=a.dist||0;while(sd_>0&&blk(L,p.x+ca*sd_,p.y+sa*sd_,10))sd_-=20;const X=p.x+ca*sd_,Y=p.y+sa*sd_;
  if(a.x==='charge'){L.fx.push(['w',rd(X),rd(Y),rd(R),a.fu||1]);fxT(L,X,Y-20,'ARMED','#fdba74');
   later(L,a.fu||1,()=>{if(L.state==='active'&&L.players.has(p.id)){blast(L,p,a,X,Y,R,d,{stun:a.stun,kb:a.kb,slow:a.slow,f});L.fx.push(['q'])}})}
  else{if(a.dist>0)blast(L,p,a,X,Y,R,d,{slow:a.slow,f});zone(L,p,'rad',X,Y,R,(a.zt||5)*(a.zl||1),a.col,{d:d*.25});fxT(L,X,Y-30,a.n.toUpperCase(),'#d9f99d')}}
 else if(a.x==='carpet'){const nb=a.n5||5;fxT(L,p.x,p.y-30,'CARPET BOMB','#fde68a');
  for(let i=0;i<nb;i++){const X=ox+ca*(90+i*80),Y=oy+sa*(90+i*80);
   later(L,.12*i,()=>{if(!(L.state==='active'&&L.players.has(p.id)))return;if(blk(L,X,Y,8))return;blast(L,p,a,X,Y,R,d,{stun:a.stun,kb:a.kb,burn:a.burn,slow:a.slow,f});if(i===nb-1)L.fx.push(['q'])})}}
 else if(a.x==='runaway'){p.pyT=6+(a.pyt||0);fxT(L,p.x,p.y-34,'RUNAWAY!','#fca5a5')}
 else if(a.x==='echo'){L.fx.push(['r',rd(ox),rd(oy),28,'#c084fc']);fxT(L,ox,oy-22,'ECHO','#d8b4fe');
  later(L,.6,()=>{if(L.state==='active'&&L.players.has(p.id)){blast(L,p,{col:'#c084fc'},ox,oy,76,d*.7,{stun:.5});L.fx.push(['q'])}})}
 else if(a.x==='frenzy'){p.fr=a.buff;fxT(L,p.x,p.y-34,'FRENZY','#f0abfc')}
 else if(a.x==='vortex'){zone(L,p,'vortex',cx,cy,R*.85,3*(a.zl||1),a.col,{d:d*.25});fxT(L,cx,cy-30,'SINGULARITY','#d6d3d1')}
 if(a.heal||a.sh||a.buff)for(const q of L.players.values())if(q.alive&&(a.me?q===p:near(q,p,R+1))){
  if(a.heal)q.hp=Math.min(q.mhp,q.hp+q.mhp*a.heal*f);
  if(a.sh){q.sh=a.sh*f;q.shT=6}
  if(a.buff){q.ov=a.buff;q.of=a.bf||1.25}}
}
// Habilidad Q/R del jugador con las mejoras del arbol aplicadas (copia: nunca toca CL)
function aOf(p,k){const b=CL[p.cls][k];let a=null;
 const opts=[]; // primero las mejoras del arbol y despues las mutaciones
 (p.pk||[]).forEach((c,i)=>{const o=CL[p.cls].tree[i]&&CL[p.cls].tree[i][c];if(o)opts.push(o)});
 (p.mu||[]).forEach((c,i)=>{const o=CL[p.cls].mut&&CL[p.cls].mut[i]&&CL[p.cls].mut[i][c];if(o)opts.push(o)});
 for(const o of opts)for(const f of o.fx)if(f[0]===k){a=a||Object.assign({},b);const cur=a[f[1]]??((f[1]==='zl'||f[1]==='tl')?1:0);a[f[1]]=f[2]==='+'?cur+f[3]:cur*f[3]}
 if(a){a.eu=Math.round(a.eu);a.cd=Math.round(a.cd*10)/10}
 return a||b}
// elegir la opcion c (0 o 1) del siguiente escalon: 1 escalon cada PK_LV niveles, maximo PK_N
function pickSkill(p,c){c=c|0;if(c!==0&&c!==1)return;const n=(p.pk||[]).length;if(n>=PK_N||p.lvl<(n+1)*PK_LV)return;p.pk.push(c);refresh(p);sync(p)}
// Nucleo (nivel 3, 1 de 6) y mutaciones (Q nivel 12, R nivel 20, 1 de 2). Cada una se elige una sola vez hasta hacer respec.
function pickCore(p,id){if(p.core||p.lvl<CORE_LV||!CORES.some(c=>c[0]===id))return;p.core=id;refresh(p);sync(p)}
function pickMut(p,i,c){c=c|0;if(c!==0&&c!==1)return;if(!p.mu)p.mu=[null,null];if(p.mu[i]!=null||p.lvl<MUT_LV[i])return;p.mu[i]=c;refresh(p);sync(p)}
const picksOf=p=>(p.pk||[]).length+(p.mu||[]).filter(x=>x!=null).length+(p.core?1:0);
// Respec: borra las elecciones del arbol. Cuesta scrap (RESPEC_COST por eleccion hecha) y solo se puede en la Forge, el Vendor o entre waves
const RESPEC_COST=400,respecCost=p=>RESPEC_COST*picksOf(p);
function respec(L,p){const n=picksOf(p),T=x=>send(p,{t:'toast',text:x});if(!n)return;
 if(!(near(p,L.forge,110)||near(p,L.vend,110)||(L.mode==='waves'&&L.wv&&L.wv.st==='break')))return T('Respec at the Forge, the Vendor or during a wave break.');
 const c=respecCost(p);if(p.scrap<c)return T(`Need ${c} scrap.`);
 p.scrap-=c;p.pk=[];p.mu=[null,null];p.core=null;p.rs=0;p.rsT=0;refresh(p);sync(p);T('Skill, mutation and core choices reset. Pick again.')}
function use(L,p){const g=L.portal;if(g.on&&near(p,g,80)){L.floor++;genFloor(L)}}
function spend(p,v){if(p.sp>0&&p.nr[v]!==undefined&&p.nr[v]<10){p.nr[v]++;p.sp--;refresh(p);sync(p)}}
const SL={w:'eqw',a:'eqa',m:'eqm'};
function eqp(L,p,id){const i=p.inv.findIndex(x=>x.i===id);if(i<0)return;const it=p.inv[i],s=SL[it.k];p.inv.splice(i,1);if(p[s])p.inv.push(p[s]);p[s]=it;refresh(p);sync(p)}
function oc(L,p,v){const it=p[SL[v]],T=x=>send(p,{t:'toast',text:x});if(!it)return;if(it.oc>=15)return T('Max overclock.');
 const cost=Math.round(ocCost(it)*(near(p,L.forge,110)?.75:1));if(p.scrap<cost||p.pts<1)return T(`Need ${cost} scrap and 1 CIRC.`);
 p.scrap-=cost;p.pts--;it.oc++;refresh(p);sync(p);L.fx.push(['r',Math.round(p.x),Math.round(p.y),70,TIERS[it.t][1]])}
// Quick Overclock (Shift+click en OVERCLOCK): sube de a un nivel el item equipado mas barato hasta quedarte sin scrap/CIRC o llegar a +15 en todo,
// y gasta todos los SP sin usar en la Matrix repartiendolos parejo (OVC > VIT > VLT > PLT, maximo rango 10).
function quickOc(L,p){const T=x=>send(p,{t:'toast',text:x}),nf=near(p,L.forge,110)?.75:1;let n=0,sc=0,ci=0;
 for(;;){let best=null,bc=1e9;for(const v of['w','a','m']){const it=p[SL[v]];if(!it||it.oc>=15)continue;const c=Math.round(ocCost(it)*nf);if(c<bc){bc=c;best=it}}
  if(!best||p.scrap<bc||p.pts<1)break;p.scrap-=bc;p.pts--;best.oc++;n++;sc+=bc;ci++}
 let r=0;const ord=['ovc','vit','vlt','plt'];
 for(;p.sp>0;){let did=0;for(const k of ord)if(p.sp>0&&p.nr[k]<10){p.nr[k]++;p.sp--;r++;did=1}if(!did)break}
 if(!n&&!r)return T('Quick Overclock: nothing to upgrade (need scrap + CIRC, or free SP).');
 refresh(p);sync(p);L.fx.push(['r',Math.round(p.x),Math.round(p.y),90,'#f59e0b']);
 T(`Quick Overclock: +${n} overclock level${n===1?'':'s'} (${sc} scrap, ${ci} CIRC), +${r} Matrix rank${r===1?'':'s'}.`)}
function spendAll(p,v){if(p.nr[v]===undefined||p.sp<1)return;while(p.sp>0&&p.nr[v]<10){p.nr[v]++;p.sp--}refresh(p);sync(p)} // Shift+click en UPGRADE de la Matrix: todos los SP en ese nodo
function sell(p,id){const i=p.inv.findIndex(x=>x.i===id);if(i<0)return;p.scrap+=Math.floor(price(p.inv[i])*.5);p.inv.splice(i,1);sync(p)}
// Sell ALL: vende todo el almacen (p.inv); lo equipado (eqw/eqa/eqm) no se toca. Mismo valor que sell() por item.
function sellAll(p){if(!p.inv.length)return;let g=0;for(const it of p.inv)g+=Math.floor(price(it)*.5);const n=p.inv.length;p.scrap+=g;p.inv=[];send(p,{t:'toast',text:`Sold ${n} item${n>1?'s':''}: +${g} scrap`});sync(p)}
function buy(L,p,i){if(!near(p,L.vend,110)||!Number.isInteger(i)||!p.shop[i])return;const it=p.shop[i],T=x=>send(p,{t:'toast',text:x});
 if(p.inv.length>=p.cap)return T('Storage full.');if(p.scrap<price(it))return T(`Need ${price(it)} scrap.`);
 p.scrap-=price(it);p.inv.push(it);p.shop[i]=null;sync(p)}
function reroll(L,p){if(!near(p,L.vend,110)||p.scrap<25)return;p.scrap-=25;p.shop=stock(L);sync(p)}

// ---- Modo WAVES INFINITAS: arena cuadrada ----
// 31x31 baldosas (1240px). Simetrica: obstaculos a los 4 lados + 4 diagonales, Vendor y Forge SOLIDOS al centro
// (a 160px entre si), 4 puertas de spawn en las esquinas (los puntos amarillos del mapa).
const AN=31,OX=5,ANW=AN+OX*2,SPAWN=[[4,4],[26,4],[4,26],[26,26]].map(([a,b])=>({x:(a+OX)*TS+TS/2,y:b*TS+TS/2}));
const tierOf=n=>Math.min(14,Math.floor((n-1)/3));
function startWaves(L){
 L.mode='waves';L.W=ANW;L.H=AN;L.floor=1;L.eid=0;
 const g=new Uint8Array(ANW*AN),set=(x,y,v=1)=>{g[y*ANW+x+OX]=v};
 for(let i=0;i<ANW;i++){g[i]=1;g[(AN-1)*ANW+i]=1}for(let i=0;i<AN;i++){g[i*ANW]=1;g[i*ANW+ANW-1]=1}
 for(const x of[14,15,16]){set(x,7);set(x,23)}          // obstaculos arriba / abajo
 for(const y of[14,15,16]){set(7,y);set(23,y)}          // obstaculos izquierda / derecha
 for(const[x,y]of[[6,6],[7,6],[23,6],[24,6],[6,24],[7,24],[23,24],[24,24]])set(x,y) // diagonales
 set(13,15,2);set(17,15,2);                              // Vendor | Forge (baldosas solidas)
 const C=ANW*TS/2,CY=AN*TS/2;
 L.g=g;L.pr=[];L.fx=[];L.tu=[];L.qk=[];L.zn=[];L.ev=[];L.dr=[];L.hk=[];L.ss=[];L.hz=[];L.trp=[];L.en=[];
 L.vend={x:(13+OX)*TS+TS/2,y:15*TS+TS/2};L.forge={x:(17+OX)*TS+TS/2,y:15*TS+TS/2};L.portal={x:-9999,y:-9999,on:false};
 L.wv={n:0,st:'break',t:6,tot:0,q:0,k:0,bs:0,cap:0,sp:0,int:1,boss:'m'};
 L.ti=tierOf(1);L.lp=0;
 let i=0;for(const p of L.players.values()){p.x=C+(i++-(L.players.size-1)/2)*40;p.y=CY-120;p.alive=true;p.hp=p.mhp;p.eu=p.S.meu;p.skip=0;p.in={};p.shop=stock(L);sync(p)}
 bc(L,L.fm={t:'floor',mode:'waves',waves:1,grid:Array.from(g).join(''),W:ANW,H:AN,TS,fl:1,ti:L.ti,lp:0,forge:L.forge,vend:L.vend,portal:L.portal,sp:[],ring:230});
 bc(L,{t:'toast',text:`INFINITE WAVES [${DIFFS[dfI(L)][0].toUpperCase()}]: survive. First wave in 6s.`});
}
function startWave(L){
 const w=L.wv,np=L.players.size;w.n++;L.floor=w.n;L.ti=tierOf(w.n);L.lp=Math.floor((w.n-1)/45);
 w.st='fight';w.tot=Math.round(Math.min(160,Math.round((10+w.n*4)*(1+.35*(np-1))))*dfO(L).cn);w.q=w.tot;w.k=0;w.bs=0;w.sp=.5;
 w.cap=Math.round(Math.min(48,8+w.n*2+np*2)*Math.min(1.5,dfO(L).cn));w.int=Math.max(.35,1.2-w.n*.04)/dfO(L).cn;w.boss=w.n%5===0?'b':'m';if(w.boss==='b'){const o=BK.filter(k=>k!==L.lastBk);w.bk=L.lastBk=o[Math.floor(Math.random()*o.length)]}else w.bk=BK[0]; // jefe aleatorio, nunca repite el anterior
 for(const p of L.players.values())p.skip=0;
 bc(L,{t:'wave',n:w.n,ti:L.ti,lp:L.lp,boss:w.boss,tot:w.tot});
}
function spawnE(L,ty,el,xr,bk){
 const al=[...L.players.values()].filter(p=>p.alive),dmin=q=>al.length?Math.min(...al.map(p=>Math.hypot(p.x-q.x,p.y-q.y))):1e9;
 let pos=null,best=null,bs=-1; // punto al azar de todo el mapa: nunca en una pared, lejos de la zona segura y (si se puede) a >380px de los jugadores
 for(let i=0;i<60&&!pos;i++){const q={x:ri(1,L.W-2)*TS+TS/2,y:ri(1,L.H-2)*TS+TS/2};if(blk(L,q.x,q.y,16)||inSafe(L,q.x,q.y,140))continue;const d=dmin(q);if(d>380)pos=q;else if(d>bs){bs=d;best=q}}
 if(!pos)pos=best||free(L,1);
 if(ty==='b'&&(bk==='u'||bk==='a'||bk==='r'))pos={x:ANW*TS/2,y:AN*TS/2};const nm_=el?mkElite(L,ty,pos):ty==='b'?mkBoss(L,pos,bk||'p'):mkEn(L,ty,pos);if(xr)nm_.xr=1;L.en.push(nm_);L.fx.push(['r',Math.round(pos.x),Math.round(pos.y),ty==='b'||el?70:34,ty==='b'||ty==='m'||el?'#ef4444':'#fbbf24']);
}
function waveTick(L){
 const w=L.wv;
 if(w.st==='break'){w.t-=DT;if(w.t<=0)startWave(L);return}
 const reg=L.en.reduce((a,e)=>a+(e.ty!=='b'&&e.ty!=='m'&&!e.xr?1:0),0);
 w.k=w.tot-w.q-reg;w.sp-=DT; // bajas = total - pendientes - vivos (cuenta tambien las explosiones de Battery Buffer)
 if(w.q>0&&reg<w.cap&&w.sp<=0){
  const n=Math.min(w.q,1+(w.n>6)+(w.n>14)+(w.n>25)),ps=Math.min(.35,.18+w.n*.01),px=w.n<3?0:Math.min(.18,.06+w.n*.006);
  for(let i=0;i<n;i++){const r=Math.random(),pk=Math.min(.16,.07+w.n*.01),ph=w.n>=2?Math.min(.09,.04+w.n*.006):0,pv=w.n>=3?Math.min(.08,.03+w.n*.005):0,pn=w.n>=4?Math.min(.06,.02+w.n*.004):0,pt=w.n>=3?Math.min(.07,.03+w.n*.005):0,pg=w.n>=5?Math.min(.06,.02+w.n*.004):0;let q=px;const el=Math.random()<((w.n>=3?Math.min(.08,.02+w.n*.004):0)+(L.mf&&L.mf.elite?.1:0));spawnE(L,r<px?'x':r<(q+=ps)?'s':r<(q+=pk)?'k':r<(q+=ph)?'h':r<(q+=pv)?'v':r<(q+=pn)?'n':r<(q+=pt)?'t':r<(q+=pg)?'g':'c',el)}
  w.q-=n;w.sp=w.int}
 if(!w.bs&&w.k>=Math.ceil(w.tot*.8)){ // al 80% de bajas aparece el (mini) jefe
  w.bs=1;const EL_=['m','k','h','v','s','x','n','t','g'],ELN={m:'Piston',k:'Rammer',h:'Mender',v:'Summoner',s:'Dynamo Hatch',x:'Battery Buffer',n:'Emitter',t:'Field Generator',g:'Energy Cluster'},vt=w.boss==='b'?'b':EL_[Math.floor(Math.random()*EL_.length)];
  if(vt==='b'||vt==='m')spawnE(L,vt,0,0,w.bk);else spawnE(L,vt,1,1);
  if(L.mf&&L.mf.escort)for(let k=0;k<(vt==='b'?2:1);k++)spawnE(L,EL_[Math.floor(Math.random()*EL_.length)],1,1);
  bc(L,{t:'toast',text:vt==='b'?`WARNING: ${BN[w.bk].toUpperCase()} (BOSS) incoming!`:`WARNING: Elite ${ELN[vt]} (mini-boss) incoming!`});L.fx.push(['q'])}
 else if(w.bs&&!w.q&&!L.en.length)endWave(L);
}
function endWave(L){
 const w=L.wv,bonus=Math.ceil((10+L.ti*3)*(1+w.n*.15)*dfO(L).rw),C=ANW*TS/2,CY=AN*TS/2;let i=0;
 w.st='break';w.t=L.mf&&L.mf.rush?8:20;L.pr=[];L.qk=[];L.hz=[];
 L.ti=tierOf(w.n+1);L.lp=Math.floor(w.n/45); // el siguiente tier ya aplica al Vendor
 for(const p of L.players.values()){
  if(!p.alive){p.alive=true;p.hp=p.mhp*.5;p.x=C+(i-(L.players.size-1)/2)*40;p.y=CY-120}else p.hp=Math.min(p.mhp,p.hp+p.mhp*.35);
  i++;p.eu=p.S.meu;p.scrap+=bonus;p.skip=0;p.shop=stock(L);sync(p)}
 bc(L,{t:'toast',text:`Wave ${w.n} cleared! +${bonus} scrap, vendor restocked, team revived.`});
 bc(L,{t:'wave',n:w.n+1,ti:L.ti,lp:L.lp,brk:1});
}
function skipW(L,p){
 if(L.mode!=='waves'||L.wv.st!=='break')return;p.skip=1;
 const al=[...L.players.values()].filter(q=>q.alive);if(al.every(q=>q.skip))L.wv.t=Math.min(L.wv.t,1.2);
}
function tick(L){
 L.t++;const ps=[...L.players.values()];
 for(const p of ps){if(!p.alive)continue;const i=p.in,c=CL[p.cls];
  const mx=(i.r?1:0)-(i.l?1:0),my=(i.d?1:0)-(i.u?1:0),m=Math.hypot(mx,my);
  p.mvg=m>0;if(p.rsT>0)p.rsT-=DT;if(p.rt>0)p.rt-=DT;if(p.slw>0)p.slw-=DT;if(p.stn>0)p.stn-=DT;if(p.stnI>0)p.stnI-=DT;if(m&&!(p.rt>0)&&!(p.stn>0)){const s=(p.slw>0?.5:1)*(c.spd+p.S.mv)*p.S.sp*(p.ov>0?1.25:1)*(p.cb>0?COSMIC_SPD:1)*(p.core==='lst'&&p.hp<p.mhp*.4?1.2:1)*(L.mf?(L.mf.heavy?.85:1)*(L.mf.turbo?1.25:1):1)*DT/m;mv(L,p,mx*s,my*s,13)}
  const CD=L.mf?(L.mf.over?.7:1)*(L.mf.turbo?1.25:1):1;p.cd-=DT*(L.mf&&L.mf.turbo?1.25:1);p.qcd-=DT*CD;p.rcd-=DT*CD;p.ov-=DT;if(p.cb>0)p.cb-=DT;if(p.fr>0){p.fr-=DT;p.qcd-=DT}if(p.pyT>0)p.pyT-=DT;p.eu=Math.min(p.S.meu,p.eu+(8+p.S.eu)*DT*(L.mf?(L.mf.brown?.5:1)*(L.mf.charge?2:1):1));if(p.sh>0){p.shT-=DT;if(p.shT<=0)p.sh=0}
  p.hp=Math.min(p.mhp,p.hp+(.4+p.S.df*.02+p.S.rg)*DT*(L.mf&&L.mf.noreg?0:1));
  if(i.f&&p.cd<=0&&!(p.stn>0))fire(L,p,c,i.a||0)}
 const alive=ps.filter(p=>p.alive);
 for(const d of L.dr){d.life-=DT;for(const p of alive)if(p.alive&&near(p,d,30)){if(p.inv.length<p.cap){p.inv.push(d.it);d.life=0;send(p,{t:'toast',text:'Loot: '+nm(d.it)});sync(p);break}else if(!(p.fT>L.t)){p.fT=L.t+90;send(p,{t:'toast',text:'Storage full: sell or equip something (I) to pick this up.'});fxT(L,p.x,p.y-26,'STORAGE FULL','#f87171')}}}
 L.dr=L.dr.filter(d=>d.life>0);
 if(L.hk&&L.hk.length){for(const k of L.hk){k.life-=DT;for(const p of alive)if(p.alive&&(p.hp<p.mhp||FOOD[k.f|0][3])&&near(p,k,30)){const F=FOOD[k.f|0];p.hp=Math.min(p.mhp,p.hp+p.mhp*F[1]);if(F[3]){p.eu=p.S.meu;p.cb=COSMIC_T;send(p,{t:'toast',text:'Cosmic buff: +100% speed, +50% damage ('+COSMIC_T+'s)'})}k.life=0;fxT(L,p.x,p.y-26,F[0]+' +'+Math.round(F[1]*100)+'%'+(F[3]?' +EU':''),F[2]);L.fx.push(['r',Math.round(p.x),Math.round(p.y),40,F[2]]);break}}L.hk=L.hk.filter(k=>k.life>0)}
 if(L.ss&&L.ss.length){for(const k of L.ss){k.life-=DT;for(const p of alive)if(p.alive&&p.cap<CAPMAX&&near(p,k,30)){p.cap++;k.life=0;send(p,{t:'toast',text:`Storage +1 slot (${p.cap})`});L.fx.push(['r',Math.round(p.x),Math.round(p.y),40,'#38bdf8']);sync(p);break}}L.ss=L.ss.filter(k=>k.life>0)}
 for(const u of L.tu){u.life-=DT;u.cd-=DT;if(u.cd>0)continue;let t=null,bd=380;
  for(const e of L.en)if(!e.dead){const d=Math.hypot(e.x-u.x,e.y-u.y);if(d<bd){bd=d;t=e}}
  if(t){u.cd=.7;const a=Math.atan2(t.y-u.y,t.x-u.x);L.pr.push({x:u.x,y:u.y,vx:Math.cos(a)*500,vy:Math.sin(a)*500,d:u.d,own:u.own,life:.9,r:5,pierce:0,hit:new Set(),col:'#7dd3fc',pl:1,sl:2})}}
 for(const u of L.tu)if(u.life<=0)shatter(L,u);L.tu=L.tu.filter(u=>u.life>0);
 for(const q of L.qk){q.r+=q.v*DT;for(const p of alive)if(p.alive&&!q.h.has(p.id)){const dx=p.x-q.x,dy=p.y-q.y;
  if(Math.abs(Math.hypot(dx,dy)-q.r)<22){let da=Math.abs(Math.atan2(dy,dx)-q.g);if(da>Math.PI)da=2*Math.PI-da;if(da>.55){q.h.add(p.id);hurtP(L,p,q.d)}}}}
 L.qk=L.qk.filter(q=>q.r<q.max);
 for(const b of L.pr){if(b.bm){b.t=(b.t||0)+DT;const o=L.players.get(b.own);if(o&&b.t>.45){if(!b.rt){b.rt=1;b.hit.clear()}const a=Math.atan2(o.y-b.y,o.x-b.x);b.vx=Math.cos(a)*620;b.vy=Math.sin(a)*620;b.life=2;if(near(o,b,24))b.life=0}else if(!o)b.life=0}b.x+=b.vx*DT;b.y+=b.vy*DT;b.life-=DT;if(blk(L,b.x,b.y,1)){b.life=0;continue}
  if(b.pl){for(const e of L.en)if(!e.dead&&!b.hit.has(e.id)&&Math.hypot(e.x-b.x,e.y-b.y)<e.r+b.r){b.hit.add(e.id);if(b.sl)e.sl=b.sl;hitE(L,e,b.d,L.players.get(b.own));if(b.pierce--<=0){b.life=0;break}}}
  else for(const p of alive)if(p.alive&&Math.hypot(p.x-b.x,p.y-b.y)<14+b.r){hurtP(L,p,b.d);b.life=0;break}}
 L.pr=L.pr.filter(b=>b.life>0);
 for(const e of L.en){if(e.dead)continue;if(L.mf&&L.mf.regen&&e.hp<e.mhp)e.hp=Math.min(e.mhp,e.hp+e.mhp*.02*DT);
  if(e.bu>0){e.bu-=DT;e.bt=(e.bt||0)+DT;if(e.bt>=.5){e.bt=0;hitE(L,e,e.bd*.5,e.bo);if(e.dead)continue}}
  let t=null,bd=1e9;const tg=e.tt>0&&L.players.get(e.tg);
  if(tg&&tg.alive){t=tg;bd=Math.hypot(tg.x-e.x,tg.y-e.y)}
  else for(const p of alive)if(p.alive){const d=Math.hypot(p.x-e.x,p.y-e.y);if(d<bd){bd=d;t=p}}
  if(!t)break;e.cd-=DT;e.cc-=DT;e.sk-=DT;e.sl-=DT;e.tt-=DT;if((e.st||0)>0){e.st-=DT;continue}if(bd>720&&L.mode!=='waves'&&e.ty!=='t')continue; // en la arena siempre persiguen
  const a=Math.atan2(t.y-e.y,t.x-e.x),sp=e.spd*DT*(e.sl>0?.4:1);
  if(e.ty==='h'||e.ty==='v'){supportTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='n'){sniperTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='t'){trapperTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='g'){siphonTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='k'&&rammerTick(L,e,t,bd,a,alive))continue;
  if(e.ty==='b'&&e.bk==='f'){furnaceTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='b'&&e.bk==='u'){turbineTick(L,e,t,bd,a,alive);continue}
  if(e.ty==='b'&&e.bk==='a'){assemblyTick(L,e,t,bd,a,alive);continue}
  if(e.ty==='b'&&e.bk==='r'){fusionTick(L,e,t,bd,a,alive);continue}
  if(e.ty==='b'&&(e.bk==='p'||!e.bk)){pistonTick(L,e,t,bd,a,sp,alive);continue}
  if(e.ty==='s'){const sn=e.ro==='n',lo=sn?320:150,hi=sn?420:240,s=bd>hi?1:bd<lo?-1:0;
   let dx=Math.cos(a)*s,dy=Math.sin(a)*s;
   if(s===0||e.ro==='k'){e.sw=(e.sw||rnd(1,3))-DT;if(e.sw<=0){e.sw=rnd(1.5,3.5);e.fs=-(e.fs||1)} // orbita al jugador y cambia de lado cada tanto
    dx+=Math.cos(a+Math.PI/2)*(e.fs||1)*.8;dy+=Math.sin(a+Math.PI/2)*(e.fs||1)*.8}
   mv(L,e,dx*sp,dy*sp,e.r*.8);
   if(e.cd<=0&&bd<(sn?540:460)){e.cd=sn?(e.el?1.7:2.3):(e.el?1.3:1.7);const ps_=sn?330:260;eshot(L,e,a,e.dmg*(sn?1.3:1),ps_);if(e.el){eshot(L,e,a-.2,e.dmg,ps_);eshot(L,e,a+.2,e.dmg,ps_)}}}
  else if(e.wu>0){e.wu-=DT;if(e.wu<=0){for(const p of alive)if(p.alive&&near(p,e,103))hurtP(L,p,e.dmg*1.8);L.fx.push(['r',Math.round(e.x),Math.round(e.y),90,'#a16207'],['q'])}}
  else{
   if(e.ty==='x'&&bd<e.r+24){for(const p of alive)if(p.alive&&near(p,e,e.el?165:110))hurtP(L,p,e.dmg);L.fx.push(['r',Math.round(e.x),Math.round(e.y),e.el?165:110,'#facc15'],['q']);e.dead=1;continue}
   if((e.ty==='c'||e.ty==='m')&&e.sk<=0&&bd<95){e.wu=.6;e.sk=3.2;L.fx.push(['w',Math.round(e.x),Math.round(e.y),90,.6]);continue}
   if(bd>e.r+10){let ma=a,sp2=sp;
    if(e.ro==='f'&&!e.fc){e.fT=(e.fT||0)+DT;const ang=(t.in&&Number.isFinite(t.in.a)?t.in.a:0)+Math.PI+(e.fs||1)*1.1,ax=t.x+Math.cos(ang)*190,ay=t.y+Math.sin(ang)*190; // punto de flanqueo: detras-costado del jugador segun hacia donde apunta
     if(e.fT>5||Math.hypot(ax-e.x,ay-e.y)<70)e.fc=1; // ya en posicion (o se canso de rodear): ataca
     else{ma=bd<150?a+(e.fs||1)*1.75:Math.atan2(ay-e.y,ax-e.x);sp2=sp*1.1}} // si esta muy cerca del jugador lo rodea en vez de atravesarlo
    mv(L,e,Math.cos(ma)*sp2,Math.sin(ma)*sp2,e.r*.8);if(e.ty==='c')sepE(L,e)}
   if(e.ty!=='x'&&bd<e.r+16&&e.cc<=0){hurtP(L,t,e.dmg*.6);e.cc=.7}
   if(e.ty==='m'&&e.cd<=0){e.cd=2.6;const o=rnd(0,6);for(let k=0;k<10;k++)eshot(L,e,o+k*Math.PI/5,e.dmg*.5,210)}
   if(e.ty==='b'){e.qt-=DT;
    if(e.cd<=0){e.cd=2;const o=rnd(0,6);for(let k=0;k<12;k++)eshot(L,e,o+k*Math.PI/6,e.dmg*.6,230);for(const s of[-.2,0,.2])eshot(L,e,a+s,e.dmg,330)}
    if(e.qt<=0){e.qt=6;L.qk.push({x:e.x,y:e.y,r:0,v:260,max:560,d:e.dmg*1.3,g:rnd(-Math.PI,Math.PI),h:new Set()});L.fx.push(['q'])}}}}
 L.en=L.en.filter(e=>!e.dead);
 zoneTick(L);hzTick(L);evTick(L);stormTick(L);trapTick(L);
 if(L.mode==='waves')waveTick(L);
 if(L.t%2===0){
  bc(L,{t:'s',pt:L.portal.on?1:0,fx:L.fx,wv:L.mode==='waves'?[L.wv.n,L.wv.st==='break'?1:0,L.wv.k,L.wv.tot,Math.ceil(Math.max(0,L.wv.t)),L.wv.bs,Math.ceil(L.wv.tot*.8)]:0,
   p:ps.map(p=>[p.id,p.name,p.cls,Math.round(p.x),Math.round(p.y),+(p.in.a||0).toFixed(2),Math.round(p.hp),p.mhp,Math.round(p.eu),p.eqw.t,p.lvl,p.alive?1:0,Math.round(p.sh),p.scrap,Math.max(0,+p.qcd.toFixed(1)),Math.max(0,+p.rcd.toFixed(1)),p.eqw.t,p.eqa?p.eqa.t:0,p.S.dmg,Math.round(p.S.df),p.pts,p.ql,p.rl,Math.round(p.S.cr),p.S.meu,Math.round(p.xp),p.sp,p.eqw.n,p.skin|0,p.body|0,p.kills|0,Math.round(p.dd||0),Math.max(0,+(p.cb||0).toFixed(1)),p.dc?1:0]),
   e:L.en.map(e=>[e.id,e.ty,Math.round(e.x),Math.round(e.y),Math.round(e.hp),e.mhp,e.sl>0?1:0,e.bu>0?1:0,e.wu>0?1:0,e.r,e.st>0?1:0,e.cs|0,+(e.fa||0).toFixed(2),e.el?1:0,e.bk||0,e.ty==='b'?(e.bk==='u'?e.rpm:e.ph|0):0,e.ex>0?1:0]),
   b:L.pr.map(b=>[Math.round(b.x),Math.round(b.y),Math.round(b.vx),Math.round(b.vy),b.r,b.col]),
   bh:(L.hz||[]).map(h=>h.k==='w'?['w',Math.round(h.x),Math.round(h.y),h.r,+(1-h.t/h.max).toFixed(2)]:h.k==='f'?['f',Math.round(h.x),Math.round(h.y),h.r,+(h.life/h.max).toFixed(2)]:['g',Math.round(h.x),Math.round(h.y),Math.round(h.r),+h.g0.toFixed(2),h.n,h.hw]),
   sn:L.en.filter(e=>e.sn&&!e.dead).map(e=>[Math.round(e.x),Math.round(e.y),+e.sn.a.toFixed(3),e.cs|0,+(e.sn.t/e.sn.T).toFixed(2),Math.round(e.sn.len)]),
   sg:L.en.filter(e=>e.lk&&!e.dead).map(e=>{const p=L.players.get(e.lk);return p?[Math.round(e.x),Math.round(e.y),Math.round(p.x),Math.round(p.y)]:null}).filter(Boolean),
   ry:L.en.filter(e=>e.ry&&!e.dead).map(e=>[Math.round(e.x),Math.round(e.y),+e.ry.a.toFixed(3),e.ry.n,e.ry.st,e.ry.len,+e.ry.fr.toFixed(2)]),
   as:L.en.filter(e=>e.as&&!e.dead).map(e=>[Math.round(e.x),Math.round(e.y),e.as.st,+(e.as.st===1?1-e.as.t/e.as.T:0).toFixed(2),e.as.i%3,e.as.q|0,e.r]),
   fu:L.en.filter(e=>e.fu&&!e.dead).map(e=>[Math.round(e.x),Math.round(e.y),+e.fu.a.toFixed(3),e.fu.st===2?0:e.fu.n,Math.round(e.fu.R),e.fu.st,Math.round(e.fu.zr),e.fu.zc]),
   k:L.qk.map(q=>[Math.round(q.x),Math.round(q.y),Math.round(q.r),+q.g.toFixed(2)]),
   u:L.tu.map(u=>[Math.round(u.x),Math.round(u.y)]),z:(L.zn||[]).map(z=>[z.k,Math.round(z.x),Math.round(z.y),Math.round(z.r),+(z.life/z.max).toFixed(2),z.col]),l:L.dr.map(d=>[Math.round(d.x),Math.round(d.y),d.it.t,d.it.k,isp(d.it)]),h:(L.hk||[]).map(k=>[Math.round(k.x),Math.round(k.y),Math.round(k.life),k.f|0]),ss:(L.ss||[]).map(k=>[Math.round(k.x),Math.round(k.y),Math.round(k.life)])});
  const TR=L.trp||[];for(const p of ps){if(!p.sock)continue;const v=p.alive?TR.filter(q=>Math.hypot(q.x-p.x,q.y-p.y)<TRV).map(q=>[Math.round(q.x),Math.round(q.y),q.arm>0?0:1,Math.round(q.life),+(1-Math.hypot(q.x-p.x,q.y-p.y)/TRV).toFixed(2)]):[];if(v.length||p.tpn)send(p,{t:'tp',tp:v});p.tpn=v.length} // trampas ocultas: cada jugador solo recibe las que tiene cerca
  L.fx=[]}
 const conn=ps.filter(p=>!p.dc);if(conn.length&&!conn.some(p=>p.alive)){L.state='over';try{lbAdd(L,ps)}catch(e){console.error(e)}
  bc(L,{t:'over',mode:L.mode,df:L.mode==='waves'?dfI(L):null,bk:L.bossK|0,mods:L.mods||[],mw:+(L.mrw||1).toFixed(2),fl:L.mode==='waves'?L.wv.n:L.floor,ti:L.ti,tm:Math.round(L.t/30),st:ps.map(p=>({id:p.id,name:p.name,kills:p.kills,lvl:p.lvl,tier:p.eqw.t,dmg:Math.round(p.dd||0),tk:Math.round(p.tk||0)}))});
  setTimeout(()=>{if(!lobbies.has(L.id))return;L.state='lobby';for(const p of [...L.players.values()])if(p.dc)dropP(L,p);for(const p of L.players.values())p.ready=false;pushLobby(L)},7000)}
}
setInterval(()=>{for(const L of lobbies.values())if(L.state==='active')try{tick(L)}catch(e){console.error(e)}},1000/30);
setInterval(()=>{const n=Date.now();for(const L of lobbies.values())for(const p of L.players.values()){if(!p.sock)continue;if(n-(p.last||n)>30000){try{p.sock.destroy()}catch(e){}continue}try{p.sock.write(Buffer.from([0x89,0]))}catch(e){}}},10000);
process.on('uncaughtException',e=>console.error(e));
srv.on('error',e=>{if(e.code==='EADDRINUSE'){console.error(`El puerto ${PORT} ya esta en uso (¿hay otro servidor abierto?). Cerralo o usa otro puerto: set PORT=3001 && node server.js`);process.exit(2)}console.error(e);process.exit(1)});
srv.listen(PORT,()=>{console.log(`Ampere Ascent listo: http://localhost:${PORT}`);
 const ips=[];for(const l of Object.values(os.networkInterfaces()))for(const a of l||[])if(a.family==='IPv4'&&!a.internal)ips.push(a.address);
 if(ips.length){console.log('Para jugar con amigos en la misma red (WiFi/LAN), pasales:');for(const ip of ips)console.log(`   http://${ip}:${PORT}`);console.log('(Si Windows pregunta por el Firewall, permiti el acceso a Node.js en redes privadas.)')}});
