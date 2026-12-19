export function createEnergyEngine(config={}) {
 const enabled=config.enabled===true, mode=config.mode==='dynamic'?'dynamic':'static';
 const balances=new Map(Object.entries(config.users||{}).map(([k,v])=>[k,Number(v)]));
 return Object.freeze({
  enabled,mode,
  balance(user){return balances.get(String(user))??Number(config.defaultBalance??100);},
  quote(command,descriptor={}){
   if(!enabled)return {enabled:false,cost:0};
   const costs=config.commandCosts||{};
   const fixed=Number(costs[command]??0);
   const cost=mode==='static'?fixed:Math.max(fixed,Math.ceil((Number(descriptor.weight)||1)*2));
   return {enabled:true,cost};
  },
  // Intentionally no debit operation until an explicit transactional persistence layer is enabled.
 });
}
