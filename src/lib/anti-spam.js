export function createAntiSpam(options={}) {
  const windowMs=options.windowMs??10000, max=options.max??6, cooldownMs=options.cooldownMs??30000;
  const buckets=new Map();
  return function check(key, now=Date.now()) {
    const id=String(key||'unknown');
    let item=buckets.get(id);
    if(!item || now-item.startedAt>=windowMs){item={startedAt:now,count:0,blockedUntil:0,notified:false};}
    if(item.blockedUntil>now){const notify=!item.notified;item.notified=true;buckets.set(id,item);return {allowed:false,notify,retryAfterMs:item.blockedUntil-now};}
    item.count++;
    if(item.count>max){item.blockedUntil=now+cooldownMs;item.notified=true;buckets.set(id,item);return {allowed:false,notify:true,retryAfterMs:cooldownMs};}
    buckets.set(id,item);
    if(buckets.size>5000){for(const [k,v] of buckets) if(now-v.startedAt>windowMs+cooldownMs)buckets.delete(k);}
    return {allowed:true,notify:false,retryAfterMs:0};
  };
}
