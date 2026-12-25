// Bounded arithmetic grammar. No eval, host objects, assignments or functions.
export function formula(text,values){
  if(typeof text!=='string' || !text.trim() || text.length>160)throw Error('请输入 1–160 字符的表达式');
  const tokens=text.match(/\d+(?:\.\d+)?|[a-z]+|[^\s]/g);
  let at=0;
  function operand(){
    const t=tokens[at++];
    if(t==='-')return -operand();
    if(t==='('){
      const n=expression(0);
      if(tokens[at++]!==')')throw Error('缺少右括号');
      return n;
    }
    if(/^\d/.test(t))return Number(t);
    if(['x','kwh','tonnes'].includes(t) && Number.isFinite(values[t]))return values[t];
    throw Error('未知变量或缺少输入值');
  }
  function expression(min){
    let n=operand();
    for(;;){
      const op=tokens[at],prec=op==='+'||op==='-'?1:op==='*'||op==='/'?2:0;
      if(prec<=min)return n;
      at++;
      const rhs=expression(prec);
      n=op==='+'?n+rhs:op==='-'?n-rhs:op==='*'?n*rhs:n/rhs;
      if(!Number.isFinite(n))throw Error('除零或数值超出范围');
    }
  }
  const result=expression(0);
  if(at!==tokens.length || !Number.isFinite(result))throw Error('表达式不正确');
  return result;
}
