#!/usr/bin/env node
// AIsysTwin published site. No dependencies; Node.js 20 or newer.
// node server.mjs [--open] | node server.mjs --user NAME   (reads the password from stdin)
import {createServer} from 'node:http';
import {createReadStream} from 'node:fs';
import {readFile,stat,writeFile} from 'node:fs/promises';
import {createHmac,pbkdf2 as derive,randomBytes,timingSafeEqual} from 'node:crypto';
import {spawn} from 'node:child_process';
import {dirname,extname,join,normalize,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';

const here=dirname(fileURLToPath(import.meta.url)),root=join(here,'public'),file=join(here,'config.json');
const config=JSON.parse(await readFile(file,'utf8')),pbkdf2=promisify(derive);
const hash=(password,salt)=>pbkdf2(password,salt,210000,32,'sha256');

const at=process.argv.indexOf('--user');
if(at>0){
  const name=process.argv[at+1];
  if(!/^[\w.@-]{1,40}$/.test(name??''))throw Error('用户名只能包含字母、数字和 . _ @ -');
  process.stdout.write(`${name} 的新密码（至少 10 位）：`);
  let text='';for await(const chunk of process.stdin){text+=chunk;if(text.includes('\n'))break;}
  const password=text.split(/\r?\n/)[0];
  if(password.length<10)throw Error('密码至少 10 位');
  const salt=randomBytes(16).toString('hex');
  config.users[name]={salt,pbkdf2:(await hash(password,salt)).toString('hex')};
  await writeFile(file,JSON.stringify(config,null,2),{mode:0o600});
  console.log('已更新，重启网站后生效');process.exit(0);
}

const key=randomBytes(32),lifetime=12*3600,failures=new Map();
const sign=text=>createHmac('sha256',key).update(text).digest('base64url');
const issue=user=>{const body=Buffer.from(JSON.stringify({user,until:Date.now()+lifetime*1000})).toString('base64url');return `${body}.${sign(body)}`;};
function session(req){
  const token=/(?:^|;\s*)twin=([\w.-]+)/.exec(req.headers.cookie??'')?.[1];
  if(!token)return null;
  const [body,mark]=token.split('.'),want=Buffer.from(sign(body)),got=Buffer.from(mark??'');
  if(want.length!==got.length||!timingSafeEqual(want,got))return null;
  const data=JSON.parse(Buffer.from(body,'base64url'));
  return data.until>Date.now()&&Object.hasOwn(config.users,data.user)?data.user:null;
}
async function check(user,password){
  const row=Object.hasOwn(config.users,user)?config.users[user]:{salt:'0'.repeat(32),pbkdf2:'0'.repeat(64)};
  const got=await hash(password,row.salt),want=Buffer.from(row.pbkdf2,'hex');
  return got.length===want.length&&timingSafeEqual(got,want)&&Object.hasOwn(config.users,user);
}
const escape=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const loginPage=error=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${escape(config.title)}</title>
<style>body{margin:0;height:100vh;display:grid;place-items:center;background:#101820;color:#e3edf3;font:15px system-ui}form{display:grid;gap:12px;width:280px}h1{font-size:19px;margin:0 0 6px}
input,button{font:inherit;padding:10px 12px;border-radius:8px;border:1px solid #3a4854;background:#1b2630;color:inherit}button{background:#69dfca;color:#0b2520;font-weight:600;border:0}p{color:#ffb49b;margin:0}</style>
<form method="post" action="login"><h1>${escape(config.title)}</h1><input name="user" placeholder="账号" autocomplete="username" required><input name="password" type="password" placeholder="密码" autocomplete="current-password" required><button>登录</button>${error?`<p>${escape(error)}</p>`:''}</form></html>`;

// One upstream connection, shared by all browsers. The gateway address never leaves the server.
const clients=new Set(),latest=new Map();
function parse(body){
  const json=JSON.parse(body),wrap=Array.isArray(json)?json:json?.data??json?.items??json?.values??json,now=Date.now();
  const rows=Array.isArray(wrap)?wrap:wrap&&typeof wrap==='object'&&!('value' in wrap)?Object.entries(wrap).map(([id,v])=>v&&typeof v==='object'?{id,...v}:{id,value:v}):[wrap];
  return rows.slice(0,20000).flatMap(r=>{
    const id=r?.id??r?.tag??r?.asset??r?.name,given=r?.timestamp??r?.time??r?.ts;
    if(id==null||typeof r.value!=='number'||!Number.isFinite(r.value))return [];
    const time=given==null?now:typeof given==='number'?(given<1e11?given*1000:given):Date.parse(String(given).trim().replace(' ','T').replace(/(\.\d{3})\d+/,'$1'));
    return Number.isFinite(time)&&time<=now+60000?[{key:String(id),value:r.value,time:Math.min(time,now)}]:[];
  });
}
function share(rows){
  if(!rows.length)return;
  for(const r of rows)latest.set(r.key,r);
  const text=`data: ${JSON.stringify(rows)}\n\n`;
  for(const res of clients)res.write(text);
}
let warned='';
const warn=text=>{if(text!==warned){warned=text;console.error('实时数据：'+text);}};
function live(){
  const feed=config.feed;
  if(feed?.kind==='http'){
    const loop=async()=>{
      try{const r=await fetch(feed.url,{signal:AbortSignal.timeout(15000),redirect:'error'});if(!r.ok)throw Error('接口返回 '+r.status);share(parse(await r.text()));warned='';}
      catch(e){warn(e.message);}
      setTimeout(loop,Math.max(1,feed.seconds||2)*1000);
    };
    loop();
  }else if(feed?.kind==='websocket'){
    if(typeof WebSocket==='undefined')return warn('WebSocket 数据需要 Node.js 22 或更新版本');
    let wait=1000;
    const open=()=>{
      const socket=new WebSocket(feed.url);
      socket.onmessage=async e=>{try{share(parse(typeof e.data==='string'?e.data:await e.data.text()));wait=1000;warned='';}catch(x){warn(x.message);}};
      socket.onerror=()=>warn('连接失败');
      socket.onclose=()=>{setTimeout(open,wait);wait=Math.min(wait*2,30000);};
    };
    open();
  }
}

const types={'.html':'text/html; charset=utf-8','.json':'application/json; charset=utf-8','.bin':'application/octet-stream'};
const headers={'X-Content-Type-Options':'nosniff','X-Frame-Options':'SAMEORIGIN','Referrer-Policy':'no-referrer'};
const secure=req=>req.headers['x-forwarded-proto']==='https';
const server=createServer(async(req,res)=>{
  const reply=(code,body,extra={})=>{res.writeHead(code,{...headers,'Content-Type':'text/html; charset=utf-8','Cache-Control':'no-store',...extra});res.end(body);};
  try{
    const path=decodeURIComponent(new URL(req.url,'http://x').pathname);
    if(path==='/login'&&req.method==='POST'){
      const who=req.socket.remoteAddress,past=(failures.get(who)??[]).filter(t=>Date.now()-t<600000);
      if(past.length>=8)return reply(429,loginPage('尝试次数过多，请 10 分钟后再试'));
      let body='';for await(const c of req){body+=c;if(body.length>4096)return reply(413,'');}
      const form=new URLSearchParams(body);
      if(await check(form.get('user')??'',form.get('password')??'')){
        failures.delete(who);
        return reply(303,'',{Location:'./','Set-Cookie':`twin=${issue(form.get('user'))}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${lifetime}${secure(req)?'; Secure':''}`});
      }
      failures.set(who,[...past,Date.now()]);
      return reply(401,loginPage('账号或密码不正确'));
    }
    if(req.method!=='GET'&&req.method!=='HEAD')return reply(405,'');
    if(!session(req))return path==='/'?reply(200,loginPage()):reply(401,'请先登录');
    if(path==='/live'){
      res.writeHead(200,{...headers,'Content-Type':'text/event-stream','Cache-Control':'no-store','X-Accel-Buffering':'no'});
      res.write(`data: ${JSON.stringify([...latest.values()])}\n\n`);
      clients.add(res);const beat=setInterval(()=>res.write(': \n\n'),20000);
      req.on('close',()=>{clearInterval(beat);clients.delete(res);});
      return;
    }
    const target=normalize(join(root,path==='/'?'index.html':path));
    if(!target.startsWith(root+sep))return reply(403,'');
    const info=await stat(target).catch(()=>null);
    if(!info?.isFile())return reply(404,'没有此文件');
    const tag=`"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
    if(req.headers['if-none-match']===tag){res.writeHead(304,headers);return res.end();}
    res.writeHead(200,{...headers,'Content-Type':types[extname(target)]??'application/octet-stream','Content-Length':info.size,ETag:tag,'Cache-Control':'private, no-cache'});
    if(req.method==='HEAD')return res.end();
    createReadStream(target).on('error',()=>res.destroy()).pipe(res);
  }catch(e){if(!res.headersSent)reply(e instanceof URIError?400:500,'');else res.destroy();}
});
server.on('error',e=>{console.error(e.code==='EADDRINUSE'?`端口 ${config.port} 已被占用，请修改 config.json 里的 port`:e.message);process.exit(1);});
const port=Number(process.env.PORT)||config.port,host=process.env.HOST||config.host;
server.listen(port,host,()=>{
  const url=`http://${host==='0.0.0.0'?'localhost':host}:${port}/`;
  console.log(`${config.title}\n已启动：${url}\n关闭此窗口即停止网站`);live();
  if(process.argv.includes('--open'))spawn(process.platform==='darwin'?'open':'xdg-open',[url],{stdio:'ignore'}).on('error',()=>{});
});
