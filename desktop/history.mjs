// One undo / redo history for the assistant and manual edits: model, devices, texts and pages together.
export function createHistory({capture,apply,changed=()=>{},limit=60}){
  const past=[],future=[];let serial=0;
  const api={
    record(label='修改'){const token=++serial;past.push({token,label,state:capture()});if(past.length>limit)past.shift();future.length=0;changed();return token;},
    // The operation that asked for this record failed: forget it.
    discard(token){if(past.at(-1)?.token===token)past.pop();changed();},
    undo(token){
      if(token!==undefined){if(!past.some(p=>p.token===token))throw Error('这一步已撤销或已超出可撤销范围');if(past.at(-1).token!==token)throw Error('请先撤销它之后的修改');}
      const p=past.pop();if(!p)throw Error('没有可撤销的修改');
      future.push({...p,state:capture()});apply(p.state);changed();return p.label;
    },
    redo(){const p=future.pop();if(!p)throw Error('没有可重做的修改');past.push({...p,state:capture()});apply(p.state);changed();return p.label;},
    reset(){past.length=future.length=0;changed();},
    get canUndo(){return past.length>0;},get canRedo(){return future.length>0;},get next(){return past.at(-1)?.label;}
  };
  return api;
}
