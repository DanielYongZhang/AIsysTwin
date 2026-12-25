// Runs one user request against Copilot. Tools are declared here and executed by the viewer.
import {instructions,readOnly,tools} from './tools.mjs';

export function catalog(rows) {
  const models = new Map();
  for (const row of rows) {
    if (row?.provider?.kind !== 'copilot' || row.utility || row.policy?.state === 'disabled' ||
        typeof row.id !== 'string' || !row.id.trim() || row.id.length > 200) continue;
    const name = typeof row.name === 'string' && row.name.trim() ? row.name.slice(0,120) : row.id;
    const item = {id:row.id,name:row.id === 'auto' ? '自动选择' : name};
    if (row.capabilities?.supports?.vision === true) item.vision = true;
    models.set(row.id,item);
  }
  return [...models.values()];
}

export class PlanError extends Error {}
const jpeg = data => typeof data === 'string' && data.length <= 2500000 && data.length%4 === 0 && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(data);

export async function runAgent(client,models,{model,text,mode='auto',images=[],allowImages=true},{call,emit,signal}) {
  const info = models.find(m => m.id === model);
  if (!info) throw new PlanError('模型不可用，请重新选择。');
  if (typeof text !== 'string' || !text.trim() || text.length > 400000) throw new PlanError('需求为空或资料过长，请减少附件或开始新对话。');
  if (!Array.isArray(images) || images.length > 6 || !images.every(jpeg)) throw new PlanError('图片格式不正确。');
  if (images.length && !info.vision) throw new PlanError('当前模型不能看图，请切换标有“视觉”的模型。');
  if (!['auto','ask'].includes(mode)) throw new PlanError('未知工作模式。');
  const usable = tools.filter(t => (mode === 'auto' || t.read) && (!t.vision || (info.vision && allowImages)));
  const definitions = usable.map(({name,description,parameters}) => ({
    name,description,parameters,skipPermission:true,defer:'never',
    handler:async args => {
      const reply = await call(name,args ?? {});
      if (reply.error) return {textResultForLlm:`失败：${reply.error}`,resultType:'failure',error:reply.error};
      const result = {textResultForLlm:JSON.stringify(reply.result ?? {ok:true}),resultType:'success'};
      if (jpeg(reply.image) && info.vision && allowImages)
        result.binaryResultsForLlm = [{type:'image',data:reply.image,mimeType:'image/jpeg'}];
      return result;
    }
  }));
  const session = await client.createSession({
    model, enableConfigDiscovery:false, tools:{availableTools:['custom:*'],definitions},
    events:{streaming:true}, instructions:{skipCustomInstructions:true}, state:{infiniteSessions:{enabled:false}},
    systemMessage:{mode:'replace',content:instructions+(mode === 'ask' ? readOnly : '')}
  });
  const off = session.on(event => {
    if (event.agentId) return;
    if (event.type === 'assistant.message_delta') emit({type:'delta',text:event.data.deltaContent});
    if (event.type === 'assistant.message') emit({type:'message',text:event.data.content || ''});
  });
  const abort = () => { session.abort().catch(()=>{}); };
  signal?.addEventListener('abort',abort,{once:true});
  try {
    const {modelId} = await session.rpc.model.getCurrent();
    if (model !== 'auto' && modelId !== model) throw new PlanError('指定模型未生效，需求未发送。');
    if (signal?.aborted) return {text:'',stopped:true};
    const message = {prompt:text.trim()};
    if (images.length) message.attachments = images.map((data,i)=>({type:'blob',mimeType:'image/jpeg',data,displayName:`image-${i+1}.jpg`}));
    const reply = await session.sendAndWait(message,25*60000);
    return {text:reply?.data?.content?.trim() || '',stopped:!!signal?.aborted};
  } finally {
    off?.();
    signal?.removeEventListener('abort',abort);
    await session.disconnect().catch(()=>{});
  }
}
