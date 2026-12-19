export function createCommandCooldown() {
  const active=new Map();
  return function check({sender,command,cooldownMs=0,now=Date.now()}) {
    const key=String(sender||'unknown')+':'+String(command);
    const until=active.get(key)||0;
    if(until>now) return {allowed:false,notify:false,retryAfterMs:until-now};
    if(cooldownMs>0) active.set(key,now+cooldownMs);
    if(active.size>10000){for(const [k,v] of active)if(v<=now)active.delete(k);}
    return {allowed:true,notify:false,retryAfterMs:0};
  };
}
