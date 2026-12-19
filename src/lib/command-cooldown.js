export function createCommandCooldown() {
  const active=new Map();
  return function check({sender,command,cooldownMs=0,now=Date.now()}) {
    const key=String(sender||'unknown')+':'+String(command);
    const item=active.get(key);
    if(item && item.until>now){
      const notify=!item.notified;
      item.notified=true;
      return {allowed:false,notify,retryAfterMs:item.until-now};
    }
    if(cooldownMs>0) active.set(key,{until:now+cooldownMs,notified:false});
    if(active.size>10000){for(const [k,v] of active)if(v.until<=now)active.delete(k);}
    return {allowed:true,notify:false,retryAfterMs:0};
  };
}
