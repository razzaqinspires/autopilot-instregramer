export function canRunCommand({policy,context,runtimeConfig}) {
 const access=policy?.access||'owner';
 const scope=Array.isArray(policy?.scope)?policy.scope:['private'];
 if(!scope.includes(context.isGroup?'group':'private'))return {allowed:false,reason:'scope'};
 if(context.isBot)return {allowed:true,reason:'bot'};
 if(access==='owner')return {allowed:context.isOwner,reason:'owner'};
 if(access==='public')return {allowed:context.isOwner||runtimeConfig.accessMode==='public',reason:'public-mode'};
 if(access==='group')return {allowed:context.isGroup&&(context.isOwner||runtimeConfig.accessMode==='public'),reason:'group-mode'};
 return {allowed:false,reason:'unknown-policy'};
}
