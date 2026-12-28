// Integration tests boot the actual Discord handler in a temporary sandbox with
// synthetic identities, stub Discord and fetch. No live provider calls or posts.
import assert from 'node:assert/strict';
import {test,before,after} from 'node:test';
import {mkdtemp,readFile,writeFile,copyFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';

const partner='100000000000000003',other='100000000000000001',bot='100000000000000002';
const channelId='100000000000000005',guildId='100000000000000006';
let sandbox,handler,provider,tts,seq=100000000000000100n;
const sent=[],requests=[],messages=new Map();
const originalFetch=globalThis.fetch,originalRandom=Math.random;
const envKeys=['DISCORD_BOT_TOKEN','NVIDIA_API_KEY','ALLOWED_CHANNEL_IDS','ALLOWED_GUILD_IDS','DAILY_INITIATIVE_CHANNEL_ID','NOTION_SECRET_MY','NOTION_BOT_DATABASE_ID','PRIVATE_LORE_CHANNEL_IDS','ELEVENLABS_ENABLED','ELEVENLABS_API_KEY','ELEVENLABS_VOICE_ID','ELEVENLABS_MODEL_ID','SECRET_TEST_PHRASE','CHAT_MODEL','NVIDIA_BASE_URL','AI_REQUEST_TIMEOUT_MS','AI_TOTAL_TIMEOUT_MS','NIM_REQUESTS_PER_MINUTE','DAILY_REQUEST_LIMIT'];
const originalEnv=Object.fromEntries(envKeys.map(k=>[k,process.env[k]]));
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const guild={id:guildId,emojis:{cache:new Map(),fetch:async()=>new Map()},members:{me:null}};
const channel={id:channelId,sendTyping:async()=>{},messages:{fetch:async({limit=100,before}={})=>new Map([...messages].filter(([id])=>!before||BigInt(id)<BigInt(before)).sort((a,b)=>BigInt(a[0])>BigInt(b[0])?-1:1).slice(0,limit))}};
const fakeAuthor=id=>({id,username:id===partner?'Partner':id===bot?'Shiro':'Member',bot:id===bot});
function message(authorId,content='',reference=null){
  const id=String(seq++),author=fakeAuthor(authorId);
  const m={id,author,content,createdTimestamp:Math.max(Date.now(),Date.parse('2026-12-25T07:00:00Z'))+Number(seq%1000n),channelId,guildId,guild,channel,
    reference:reference?{messageId:reference.id,channelId}:null,webhookId:null,system:false,member:{displayName:author.username},attachments:new Map(),stickers:new Map(),
    mentions:{users:new Map([...content.matchAll(/<@!?(\d+)>/g)].map(x=>[x[1],fakeAuthor(x[1])]))},
    inGuild:()=>true,react:async()=>{},fetchReference:async()=>reference,
    reply:async options=>{const reply=message(bot,options.content||'',m);if(options.files?.length)reply.attachments=new Map([['1',{name:options.files[0].name||'audio.mp3',contentType:'audio/mpeg'}]]);sent.push({target:m.id,authorId,content:options.content||'',files:options.files||[],message:reply});return reply;}
  };
  messages.set(id,m);return m;
}
function completion(text){return new Response(JSON.stringify({choices:[{message:{content:text},finish_reason:'stop'}],usage:{completion_tokens:20}}),{headers:{'content-type':'application/json'}});}
function interrupted(signal,started){
  started?.();
  return new Promise((resolve,reject)=>{
    if(signal.aborted){reject(signal.reason);return;}
    signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
  });
}
function reset(){sent.length=0;requests.length=0;messages.clear();Math.random=()=>.99;provider=async()=>completion('Good to hear from you.');tts=async()=>new Response(new Uint8Array([1,2,3]),{headers:{'content-type':'audio/mpeg'}});}
before(async()=>{
  sandbox=await mkdtemp(join(tmpdir(),'shiro-v58-mock-'));
  await writeFile(join(sandbox,'package.json'),'{"type":"module"}');
  await writeFile(join(sandbox,'personality.txt'),'Core Identity\n- Third Division vice-captain\n');
  for(const file of ['dialogue.js','conversation-engine.js'])await copyFile(new URL('./'+file,import.meta.url),join(sandbox,file));
  const source=(await readFile(new URL('./index.js',import.meta.url),'utf8'))
    .replace("from 'discord.js';","from './discord-mock.js';")
    .replace(/const verifiedPartnerId='\d+';/,"const verifiedPartnerId='"+partner+"';");
  await writeFile(join(sandbox,'index.js'),source);
  await writeFile(join(sandbox,'discord-mock.js'),`export const GatewayIntentBits={Guilds:1,GuildMessages:2,MessageContent:4};export const Events={ClientReady:'ready',MessageCreate:'message'};export class Client{constructor(){this.user={id:'${bot}',tag:'Mock#0000'};}on(event,fn){if(event==='message')globalThis.__SHIRO_TEST_HANDLER__=fn;}once(){}isReady(){return false;}login(){}};`);
  Object.assign(process.env,{DISCORD_BOT_TOKEN:'mock-discord',NVIDIA_API_KEY:'mock-nim',ALLOWED_CHANNEL_IDS:channelId,ALLOWED_GUILD_IDS:guildId,DAILY_INITIATIVE_CHANNEL_ID:channelId,NOTION_SECRET_MY:'',NOTION_BOT_DATABASE_ID:'',PRIVATE_LORE_CHANNEL_IDS:'',ELEVENLABS_ENABLED:'true',ELEVENLABS_API_KEY:'mock-tts',ELEVENLABS_VOICE_ID:'mock-voice',ELEVENLABS_MODEL_ID:'eleven_v4',SECRET_TEST_PHRASE:'',CHAT_MODEL:'',NVIDIA_BASE_URL:'https://mock.invalid/v1',AI_REQUEST_TIMEOUT_MS:'10000',AI_TOTAL_TIMEOUT_MS:'30000',NIM_REQUESTS_PER_MINUTE:'40',DAILY_REQUEST_LIMIT:'1000'});
  reset();
  globalThis.fetch=async(url,options)=>{
    if(String(url).includes('elevenlabs'))return tts(options);
    assert.match(String(url),/^https:\/\/mock\.invalid\//);
    const body=JSON.parse(options.body),p=JSON.parse(body.messages.at(-1).content);
    requests.push({p,body,signal:options.signal});
    return provider(p,options);
  };
  await import(pathToFileURL(join(sandbox,'index.js')).href);
  handler=globalThis.__SHIRO_TEST_HANDLER__;
  assert.equal(typeof handler,'function');
});
after(async()=>{
  globalThis.fetch=originalFetch;Math.random=originalRandom;delete globalThis.__SHIRO_TEST_HANDLER__;
  for(const [k,v] of Object.entries(originalEnv))if(v===undefined)delete process.env[k];else process.env[k]=v;
  if(sandbox)await rm(sandbox,{recursive:true,force:true});
});

test('actual event handler supersedes pending text when same author adds a separate message',async()=>{
  reset();let release;const started=new Promise(resolve=>{release=resolve;});
  const first=message(partner,'Shiro, they are giving me a pay cut.');
  provider=async(p,o)=>p.current_message.text.includes('giving me a pay cut')?interrupted(o.signal,release):completion("A billing mistake shouldn't cost you your pay. I'm sorry.");
  const old=handler(first);await started;
  const interleaved=message(other,'My unrelated airport shift starts at noon.');
  const newer=message(partner,'The bill was faulty and they are blaming me for the insurance error.');
  // Native group chat interleaves, but the same-speaker continuation outranks it.
  await Promise.all([old,handler(interleaved),handler(newer)]);
  assert.equal(requests[0].signal.aborted,true);
  assert.equal(sent.some(s=>s.target===first.id),false);
  assert.ok(sent.some(s=>s.target===newer.id));
  const latest=requests.at(-1).p;
  assert.ok(latest.recent_author_messages.some(r=>r.text.includes('pay cut')));
  assert.doesNotMatch(JSON.stringify(latest),/airport shift/);
});

test('actual direct stop aborts generation, with no unsolicited old reply',async()=>{
  reset();let release;const started=new Promise(resolve=>{release=resolve;});
  provider=async(p,o)=>interrupted(o.signal,release);
  const first=message(partner,'Shiro, tell me something interesting.');
  const old=handler(first);await started;
  const stop=message(partner,'Shiro, please stop.');
  await Promise.all([old,handler(stop)]);
  assert.equal(requests[0].signal.aborted,true);
  assert.deepEqual(sent.map(s=>s.target),[stop.id]);
  assert.equal(sent[0].content,"Alright, I'll stop.");
});

test('different member direct turns stay independent while waiting for the shared model',async()=>{
  reset();let begin,finish;const started=new Promise(resolve=>{begin=resolve;});
  provider=async(p,o)=>{
    if(p.current_message.text.includes('first question')){begin();return new Promise(resolve=>{finish=()=>resolve(completion('That is a good question.'));});}
    return completion('Good to hear from you today.');
  };
  const first=message(partner,'Shiro, first question?'),a=handler(first);await started;
  const second=message(other,'Shiro, how are you?'),b=handler(second);
  await wait(50);assert.equal(requests[0].signal.aborted,false);finish();
  await Promise.all([a,b]);
  assert.ok(sent.some(s=>s.target===first.id));assert.ok(sent.some(s=>s.target===second.id));
});

test('cross-recipient greeting rejects stale trouble callback in the actual send path',async()=>{
  reset();
  const prior=message(partner,'My private topic is a long layover.');
  const answer=message(bot,"You're not in trouble, are you?",prior);
  const greeter=message(other,'Merry Christmas Shiro',answer);
  provider=async()=>completion(requests.length===1?"Merry Christmas. You're not in trouble.":"Merry Christmas! How's your day going?");
  await handler(greeter);
  assert.ok(requests.length>=2);
  assert.doesNotMatch(JSON.stringify(requests[0].p),/long layover|in trouble/);
  assert.equal(sent.at(-1).target,greeter.id);
  assert.doesNotMatch(sent.at(-1).content,/in trouble/);
});

test('direct stop during voice synthesis aborts it and prevents text fallback',async()=>{
  reset();let begin;const started=new Promise(resolve=>{begin=resolve;});
  await handler(message(partner,'enter developer mode'));
  sent.length=0;
  provider=async()=>completion('[[VOICE]]\nHello_there\nHey. Good to hear from you.');
  tts=async o=>interrupted(o.signal,begin);
  const voice=message(partner,'Shiro, send me a voice recording.');
  const old=handler(voice);await started;
  const stop=message(partner,'Shiro, stop.');
  await Promise.all([old,handler(stop)]);
  assert.deepEqual(sent.map(s=>s.target),[stop.id]);
  assert.equal(sent[0].files.length,0);
  await handler(message(partner,'end developer mode'));
});

test('actual handler rejects contradictory optional follow-up before scheduling',async()=>{
  reset();Math.random=()=>0;
  provider=async()=>completion("I'm your gift.\n[[FOLLOWUP]]\nIt's on the table waiting for you.");
  const m=message(partner,"Shiro, you're my gift?");
  await handler(m);
  assert.ok(sent.some(s=>s.target===m.id&&s.content.includes("I'm your gift")));
  await wait(4200);
  assert.doesNotMatch(sent.map(s=>s.content).join(' '),/on the table|\[\[FOLLOWUP\]\]/);
});

test('burst during the initial debounce uses one request and the latest author message',async()=>{
  reset();
  provider=async()=>completion('That sounds like a serious issue at work.');
  const first=message(partner,"Shiro, here's the work problem.");
  const old=handler(first);
  await wait(30);
  const second=message(partner,'A long insurance claim caused the billing error.');
  await Promise.all([old,handler(second)]);
  assert.equal(requests.length,1);
  assert.equal(sent.length,1);
  assert.equal(sent[0].target,second.id);
  assert.ok(requests[0].p.recent_author_messages.some(r=>r.text.includes('work problem')));
});

test('the actual recorder recognizes an explicitly addressed daily ping and its owner',async()=>{
  reset();
  const initial=message(bot,'<@'+partner+'> Good morning.');
  const follow=message(bot,'How are you?',initial);
  const current=message(partner,'I just got home.',follow);
  provider=async()=>completion('Good, hope you can unwind a little.');
  await handler(current);
  assert.equal(requests[0].p.explicit_reply_target.original_recipient.role,'recipient');
  assert.equal(requests[0].p.quoted_bot_message,undefined);
  assert.equal(sent.at(-1).target,current.id);
});

test('nonpartner cannot get voice or romantic action via an output marker',async()=>{
  reset();
  tts=async()=>{throw Error('nonpartner TTS must never run');};
  provider=async()=>completion(requests.length===1?'[[ACTION:KISS]]':'I only send those to my partner.');
  const current=message(other,'Shiro, send me a voice recording and a kiss.');
  await handler(current);
  assert.ok(requests.length>=2);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,0);
  assert.doesNotMatch(sent.at(-1).content,/-kiss|\[\[ACTION/);
});

// V58.1: exercise actual selection, validation, synthesis and delivery as a unit.
const script=(line)=>'[[VOICE]]\nFor_you\n'+line;
test('V58.1 natural affectionate shared phrasing survives the voice-only repetition gate',async()=>{
  reset();Math.random=()=>.20;
  const old=message(partner,'Shiro, how are you?');
  message(bot,'It is always good to hear from you, you know.',old);
  provider=async()=>completion(script('It is always good to hear from you, you know. Missed you too.'));
  const current=message(partner,'Shiro, I miss you.');
  await handler(current);
  assert.equal(requests.length,1);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 explicit VM abbreviation works without developer mode or a lucky random roll',async()=>{
  reset();
  provider=async()=>completion(script('Heh. Here ya go, shrimp.'));
  const current=message(partner,'VM please');
  await handler(current);
  assert.equal(requests.length,1);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 another recording can be explicitly requested in reply to a real recording',async()=>{
  reset();
  provider=async()=>completion(script('Here is a little something for you.'));
  const first=message(partner,'Shiro, send me a VM.');
  await handler(first);
  const recording=sent.at(-1).message;
  assert.equal(sent.at(-1).files.length,1);
  provider=async()=>completion(script('Heh, one more then. Take care of yourself.'));
  const next=message(partner,'Again please',recording);
  await handler(next);
  assert.equal(sent.at(-1).target,next.id);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 brief distress can receive a grounded comforting voice',async()=>{
  reset();Math.random=()=>.20;
  provider=async()=>completion(script("I'm sorry you're overwhelmed. Take a breath. We can talk through it when you're ready."));
  const current=message(partner,"Shiro, I'm overwhelmed. Comfort me please.");
  await handler(current);
  assert.match(requests[0].body.messages[0].content,/SERIOUS CONVERSATION OVERRIDE/);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 detailed financial distress still gets contextual text',async()=>{
  reset();Math.random=()=>0;
  const first=message(partner,'They are giving me a pay cut because of a billing mistake.');
  const prior=message(bot,'That sounds unfair.',first);
  provider=async()=>completion("A billing mistake shouldn't cost you your pay. I'm sorry.");
  const current=message(partner,'Shiro, comfort me about the pay cut.',prior);
  await handler(current);
  assert.doesNotMatch(requests[0].body.messages[0].content,/FINAL OUTPUT FORMAT OVERRIDE/);
  assert.equal(sent.at(-1).files.length,0);
  assert.match(sent.at(-1).content,/pay/);
});
test('V58.1 explicit request is still subject to recipient validation; corrected model is used',async()=>{
  reset();
  provider=async()=>completion(script(requests.length===1?'Hey, Max. I love you.':'Heh, missed ya too, shrimp.'));
  const current=message(partner,'Shiro, send me a VM.');
  await handler(current);
  assert.equal(requests.length,2);
  assert.match(requests[1].body.messages[0].content,/previous audio script was unusable/);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 a voice cannot import another member’s schedule',async()=>{
  reset();
  const foreign=message(other,'My day off is tomorrow. I work at the airport.');
  message(bot,'Enjoy your day off tomorrow.',foreign);
  provider=async()=>completion(script(requests.length===1?'Enjoy your day off tomorrow.':'Heh, good to hear from ya.'));
  const current=message(partner,'Shiro, send me a voice message.');
  await handler(current);
  assert.doesNotMatch(JSON.stringify(requests[0].p),/airport/);
  assert.equal(requests.length,2);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,1);
});
test('V58.1 other member asking for VM cannot synthesize or receive audio',async()=>{
  reset();
  let ttsCalls=0;tts=async()=>{ttsCalls++;throw Error('unexpected');};
  provider=async()=>completion(requests.length===1?script('I missed you.'): 'I only send those to my partner.');
  const current=message(other,'Shiro, send me a VM.');
  await handler(current);
  assert.equal(ttsCalls,0);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,0);
});
test('V58.1 a voice-only boundary stays text even on an affectionate turn',async()=>{
  reset();Math.random=()=>0;
  provider=async()=>completion('Missed ya too. Text is fine.');
  const current=message(partner,'Shiro, I miss you, but no VMs please.');
  await handler(current);
  assert.doesNotMatch(requests[0].body.messages[0].content,/FINAL OUTPUT FORMAT OVERRIDE/);
  assert.equal(sent.at(-1).files.length,0);
});
test('V58.1 failed synthesis delivers validated words, without claiming a recording was sent',async()=>{
  reset();
  provider=async()=>completion(script('Hey, take care of yourself today.'));
  tts=async()=>new Response('Unavailable',{status:503});
  const current=message(partner,'Shiro, VM please.');
  await handler(current);
  assert.equal(sent.at(-1).files.length,0);
  assert.equal(sent.at(-1).content,'Recording didn’t go through. Hey, take care of yourself today.');
});

test('V58.1 spontaneous voice does not immediately repeat after a recording',async()=>{
  reset();Math.random=()=>0;
  provider=async()=>completion(script('Heh. Good to hear from you, shrimp.'));
  const first=message(partner,'Shiro, I miss you.');
  await handler(first);
  assert.equal(sent.at(-1).files.length,1);
  provider=async()=>completion('Love ya too.');
  const current=message(partner,'Shiro, love you.');
  await handler(current);
  assert.equal(sent.at(-1).target,current.id);
  assert.equal(sent.at(-1).files.length,0);
  assert.doesNotMatch(requests.at(-1).body.messages[0].content,/FINAL OUTPUT FORMAT OVERRIDE/);
});
