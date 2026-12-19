import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandCooldown } from '../src/lib/command-cooldown.js';
test('cooldown is isolated by sender and command and notifies once',()=>{
 const check=createCommandCooldown();
 assert.equal(check({sender:'a',command:'x',cooldownMs:1000,now:0}).allowed,true);
 const first=check({sender:'a',command:'x',cooldownMs:1000,now:100});
 assert.equal(first.allowed,false);assert.equal(first.notify,true);
 const second=check({sender:'a',command:'x',cooldownMs:1000,now:200});
 assert.equal(second.notify,false);
 assert.equal(check({sender:'b',command:'x',cooldownMs:1000,now:200}).allowed,true);
});
