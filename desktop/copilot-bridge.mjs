import {createRequire} from 'node:module';
import {createInterface} from 'node:readline';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {catalog,PlanError,runAgent} from './copilot-plan.mjs';

// The bundled runtime folder is passed by the app, never by the WebView.
const runtime = process.argv[2];
const cli = join(runtime,'copilot','copilot');
const env = {PATH:`${dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`};
for (const k of ['HOME','TMPDIR','USER','LOGNAME','LANG']) {
  if (process.env[k]) env[k] = process.env[k];
}
const emit = event => process.stdout.write(JSON.stringify(event)+'\n');

function explain(error) {
  if (error instanceof PlanError) return error.message;
  const text = String(error?.message || error);
  if (/quota|credits|429|rate.limit|insufficient/i.test(text)) return 'Copilot 额度不足或请求受限。';
  if (/unauthenticated|not authenticated|401|sign in|login required/i.test(text)) return '请重新登录 GitHub。';
  if (/403|forbidden|denied|policy|not allowed/i.test(text)) return '账号或组织策略不允许，请确认模型权限。';
  if (/timeout|timed out/i.test(text)) return 'Copilot 响应超时。';
  if (/ENOENT|cannot find module/i.test(text)) return 'Copilot 组件不完整，请重新安装。';
  return 'Copilot 请求失败，请检查网络及登录状态。';
}

const waiting = new Map(), controller = new AbortController();
let sequence = 0;
function call(name,args) {
  if (controller.signal.aborted) return Promise.resolve({error:'用户已停止'});
  const callId = String(++sequence);
  return new Promise(resolve=>{
    // Connecting data and publishing wait for the user, so allow ten minutes.
    const timer = setTimeout(()=>{waiting.delete(callId);resolve({error:'操作超时'});},600000);
    waiting.set(callId,value=>{clearTimeout(timer);waiting.delete(callId);resolve(value);});
    emit({type:'tool',callId,name,args});
  });
}

async function request(msg) {
  if (!['ai:catalog','ai:login','ai:run'].includes(msg.action)) throw new PlanError('未知请求。');
  const {CopilotClient,RuntimeConnection} = createRequire(join(runtime,'package.json'))('@microsoft/copilot-sdk');
  const dir = await mkdtemp(join(tmpdir(),'aisystwin-copilot-'));
  let client, timer;
  try {
    if (msg.action === 'ai:login') {
      // The CLI owns the full browser flow. Never parse or forward login output.
      try {
        const login = spawn(cli,['login','--web-flow'],{cwd:dir,env,stdio:'ignore',timeout:180000});
        const [code] = await once(login,'close');
        if (code !== 0) throw Error();
      } catch {
        throw new PlanError('登录未完成，请在浏览器授权后重试，或使用官方 Copilot CLI 登录。');
      }
    }
    client = new CopilotClient({
      mode:'coding-agent', github:{useLoggedInUser:true},
      runtime:RuntimeConnection.forSpawnedStdio({path:cli,workingDirectory:dir,env}),
      observability:{logLevel:'none'}
    });
    const start = (async()=>{
      await client.start();
      const {isAuthenticated} = await client.getAuthStatus();
      return isAuthenticated ? {signedIn:true,models:catalog(await client.listModels())} : {signedIn:false,models:[]};
    })();
    const info = await Promise.race([start,new Promise((_,reject)=>{timer = setTimeout(()=>reject(Error('timeout')),45000);})]);
    clearTimeout(timer);
    if (msg.action !== 'ai:run') return emit({type:'catalog',...info});
    if (!info.signedIn) throw new PlanError('请先登录 GitHub Copilot。');
    emit({type:'done',...await runAgent(client,info.models,msg,{call,emit,signal:controller.signal})});
  } finally {
    clearTimeout(timer);
    await client?.stop().catch(()=>{});
    await rm(dir,{recursive:true,force:true});
  }
}

let started = false;
const input = createInterface({input:process.stdin,crlfDelay:Infinity});
input.on('line',line=>{
  let msg;
  try { msg = JSON.parse(line); } catch { return; }
  if (!started) {
    started = true;
    request(msg).catch(error=>emit(controller.signal.aborted ? {type:'done',text:'',stopped:true} : {type:'error',text:explain(error)}))
      .finally(()=>{input.close();process.stdin.destroy();});
  } else if (msg.type === 'tool-result') waiting.get(msg.callId)?.(msg);
  else if (msg.type === 'stop') {
    controller.abort();
    for (const finish of [...waiting.values()]) finish({error:'用户已停止'});
  }
});
// The app is gone: stop instead of continuing to spend quota.
input.on('close',()=>{ if (started) controller.abort(); });
