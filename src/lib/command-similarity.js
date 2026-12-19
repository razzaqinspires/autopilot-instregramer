const normalize = value => String(value || '').toLowerCase().replace(/[^a-z0-9_-]/g, '');
function distance(a, b) {
  const row = Array.from({length:b.length+1},(_,i)=>i);
  for(let i=1;i<=a.length;i++){
    let prev=row[0]; row[0]=i;
    for(let j=1;j<=b.length;j++){
      const old=row[j];
      row[j]=Math.min(row[j]+1,row[j-1]+1,prev+(a[i-1]===b[j-1]?0:1));
      prev=old;
    }
  }
  return row[b.length];
}
export function suggestCommand(input, commands, threshold=0.75) {
  const candidate=normalize(input);
  if(!candidate || candidate.length<2) return null;
  let best=null;
  for(const command of commands){
    const name=normalize(command);
    const score=1-distance(candidate,name)/Math.max(candidate.length,name.length);
    if(!best || score>best.score) best={command,score};
  }
  return best && best.score>=threshold ? {...best,percent:Math.round(best.score*100)} : null;
}
