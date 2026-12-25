// Shared, deterministic routing and turn-state layer for all conversational modes.
// No provider calls, secrets, private lore or Discord dependencies here.
const normalize=value=>String(value||'').replace(/[’‘]/g,"'").normalize('NFKC');
const plain=value=>normalize(value).replace(/<a?:\w+:\d+>|<@!?\d+>|https?:\/\/\S+|:[A-Za-z0-9_]{2,}:|\[Image attachment[^\]]*\]/g,' ').trim();
const lexical=value=>plain(value).toLowerCase().match(/[\p{L}\p{N}]+/gu)||[];
const stopWords=new Set('about actually after again alright always answer are because been before being both but can could did does doing down earlier even every first for from get got had has have here hey him his how just know last like look make many may me mine more most much myself never now off one only other our out over please really remember said say see she should since some something still tell than that the their them then there these they thing things think this those through time today too very want was were what when where which while who why will with would yeah yes you your yours shiro shina hoshina soshiro'.split(' '));
const stem=w=>w.length>5?w.replace(/(?:ing|ed|es|s)$/,''):w;
export const topicTerms=value=>new Set(lexical(value).filter(w=>w.length>=3&&!stopWords.has(w)).map(stem));
const groups=Object.freeze({
  money:/\b(?:pay\s*cut|salary|wages|billing|insurance|deduct\w*|pesos?|dollars?|money|paid|payment|budget|claim|bill)\b/i,
  work:/\b(?:work(?:ing|ed)?|shift|shifts|duty|office|hospital|patients?|coworkers?|colleagues?|boss|seminar|meeting|schedule|overtime|day off|off duty)\b/i,
  health:/\b(?:sick|fever|headache|migraine|hurt|pain|injur\w*|asthma|medicine|exhausted|tired|sleep|slept|rest|unwell)\b/i,
  travel:/\b(?:commute|driv\w*|rid(?:e|ing)|traffic|travel|trip|airport|road|got home|heading home)\b/i,
  gift:/\b(?:gift|present|surprise|wrap\w*|unwrap\w*|ribbon|bow|package)\b/i,
  art:/\b(?:art|artwork|draw\w*|paint\w*|illustrat\w*|commission|animation|sketch|design)\b/i,
  food:/\b(?:food|eat|ate|eating|meal|lunch|dinner|breakfast|cook\w*|noodles|ramen|snack|coffee|tea)\b/i,
  media:/\b(?:movie|film|anime|manga|series|show|music|song|game|book|favorite color|favourite colour)\b/i,
  audio:/\b(?:voice|recording|voicemail|audio|mp3)\b/i,
  affection:/\b(?:love you|love ya|miss you|miss ya|my love|darling|sweetheart|kiss|hug|cuddle)\b/i
});
export const topicKinds=value=>new Set(Object.entries(groups).filter(([,r])=>r.test(plain(value))).map(([k])=>k));
const intersect=(a,b)=>[...a].some(x=>b.has(x));
export function topicRelated(a,b){
  if(!a||!b)return false;
  return intersect(topicTerms(a),topicTerms(b))||intersect(topicKinds(a),topicKinds(b));
}
const continuation=value=>{
  const line=plain(value);
  return !line||/^(?:(?:oh|ah|hmm+|um|uh|wait|well|yeah|yes|yep|no|nope|nah|okay|ok|mhm+|right|i see|true|exactly|thanks?|thank you|pls|please|why|how so|what happened|what do you mean|really|same|lol|lmao|hehe|haha)[,!?.~\s]*)+$/i.test(line)
    ||/^(?:and|but|because|so|also|then|yes|yeah|no|wait|actually|that's|that is|this is|it is|it's|they(?:'re| are)|i (?:already|just|literally) (?:told|said|explained)|what (?:about|do you mean)|why (?:did|would) you (?:say|do|tell))\b/i.test(line)
    ||/\b(?:that thing|that one|this one|the same|as i said|what i said|earlier|again|that|those|it|them|there)\b/i.test(line)&&topicTerms(line).size<=4;
};
const topicLine=value=>plain(value).replace(/^(?:soshiro(?: hoshina)?|shiro+|shina+|hoshina)[,!: \t]+/i,'');
const resetMarker=value=>/^(?:(?:okay|ok|well|so)[,\s]+)?(?:anyway|anyways|new topic|on another note|moving on|unrelated question|by the way|btw)\b/i.test(topicLine(value));
export function newTopic(newer,older){
  if(resetMarker(newer))return true;
  if(!older||!newer||topicRelated(newer,older)||continuation(newer))return false;
  const a=topicKinds(newer),b=topicKinds(older);
  if(a.size&&b.size&&!intersect(a,b))return true;
  const line=topicLine(newer);
  return /^(?:what|which|who|where|when|why|how|do|does|is|are|can|could|would|have)\b/i.test(line)&&/\?\s*$/.test(line)&&topicTerms(line).size>0;
}
const same=(row,current)=>Boolean(row&&current?.authorId&&row.authorId===current.authorId&&Boolean(row.proxy)===Boolean(current.proxy));
function explicitOwner(row,byId){
  if(!row?.bot||!row.recipientId||row.replyTo)return null;
  return [...byId.values()].find(r=>!r.bot&&!r.proxy&&r.authorId===row.recipientId)
    ||{id:null,authorId:row.recipientId,author:row.recipientName||'member',bot:false,proxy:false,explicitRecipient:true};
}
// Resolve the real reply chain, including bot-to-bot parts and explicitly
// addressed scheduled messages. Unknown ownership is never guessed from text.
export function resolveReplyOwner(row,byId){
  if(!row?.bot)return null;
  let target=row,seen=new Set();
  for(let n=0;n<32&&target?.bot;n++){
    if(target.id&&seen.has(target.id))return null;
    if(target.id)seen.add(target.id);
    if(!target.replyTo)return explicitOwner(target,byId)||annotatedOwner(target,byId);
    const next=byId.get(target.replyTo);
    if(!next)return annotatedOwner(target,byId);
    target=next;
  }
  return target&&!target.bot?target:null;
}
function annotatedOwner(row,byId){
  if(!row?.ownerId)return null;
  const known=row.ownerRootId?byId.get(row.ownerRootId):null;
  if(known&&!known.bot&&known.authorId===row.ownerId)return known;
  return {id:row.ownerRootId||null,authorId:row.ownerId,author:row.ownerName||'member',bot:false,proxy:Boolean(row.ownerProxy)};
}
const byTime=(a,b)=>(a.timestamp||0)-(b.timestamp||0)||String(a.id||'').localeCompare(String(b.id||''));
function annotate(row,byId){
  if(!row?.bot)return row;
  const owner=resolveReplyOwner(row,byId);
  return owner?{...row,ownerId:owner.authorId,ownerName:owner.author,ownerProxy:Boolean(owner.proxy),ownerRootId:owner.id||null}:row;
}
const belongs=(row,current,byId)=>!row?.bot?same(row,current):same(resolveReplyOwner(row,byId),current);
const groupIntent=(current,rows)=>{
  const raw=plain(current?.text),mentions=new Set(current?.mentionedIds||[]);
  const named=rows.filter(r=>!r.bot&&!same(r,current)&&r.author&&r.author!=='member').some(r=>{
    const label=String(r.author).trim();
    if(label.length<2||label.length>45)return false;
    const escaped=label.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
    return mentions.has(r.authorId)||new RegExp('(?:^|[^\\p{L}\\p{N}])'+escaped+'(?=$|[^\\p{L}\\p{N}])','iu').test(raw);
  });
  return named||/\b(?:everyone|other members|the group|in the thread|in this chat|who said|what did (?:they|he|she|everyone)|what were (?:they|you all))\b/i.test(raw);
};
export function scopeConversation(context,opening='',cutoff=0){
  if(context.enginePrepared)return context;
  const current=context.current||{},ref=context.referenced;
  const source=(context.previous||[]).filter(r=>r?.id&&!r.system&&r.id!==current.id&&Number(r.timestamp)>=cutoff).slice(-100);
  const map=new Map([...source,...(ref?.id?[ref]:[])].map(r=>[r.id,r]));
  const rows=source.map(r=>annotate(r,map)).sort(byTime);
  const personal=rows.filter(r=>belongs(r,current,map));
  const owner=ref?.bot?resolveReplyOwner(ref,map):null;
  const foreign=Boolean(ref&&(ref.bot?!same(owner,current):!same(ref,current)));
  const independent=foreign&&Boolean(opening)&&!current.imageInfo?.present;
  const quote=foreign&&!independent&&ref?{row:annotate(ref,map),owner:owner||null}:null;
  const wantGroup=!opening&&!context.initiative&&!context.forceKind&&!context.secretWaiting&&(context.ambient||groupIntent(current,rows));
  const group=wantGroup?rows.filter(r=>!belongs(r,current,map)&&r.id!==ref?.id)
    .filter(r=>!r.bot||Boolean(r.ownerId))
    .filter(r=>context.ambient||topicRelated(r.text,current.text)||(current.mentionedIds||[]).includes(r.authorId)||(!r.bot&&groupIntent(current,[r])))
    .slice(-6):[];
  // Keep the full scan only for deterministic media cooldowns; never serialize it.
  // The language model sees personal history, explicit quote and bounded group topics.
  return {...context,enginePrepared:true,socialOpening:opening,previous:personal,
    mediaHistory:rows.filter(r=>r.bot),groupDiscussion:group,
    referenced:foreign||opening?null:(ref?annotate(ref,map):null),foreignReply:foreign,
    referenceOmitted:independent,
    quotedBotReference:quote?.row.bot?quote:null,quotedHumanReference:quote&&!quote.row.bot?quote:null,
    current:foreign||opening?{...current,replyTo:null}:current};
}
export function topicState(context){
  const current=context.current||{},ref=context.referenced;
  const recent=(context.previous||[]).filter(r=>!r.system&&r.id!==current.id&&r.timestamp<=current.timestamp).sort(byTime);
  const humans=recent.filter(r=>!r.bot&&same(r,current));
  const last=humans.at(-1);
  const timely=last&&current.timestamp-last.timestamp<=10*60000;
  const opening=context.socialOpening||'';
  const burst=(context.burstIds||[]).length>0;
  const independentQuestion=/\?\s*$/.test(topicLine(current.text))&&/^(?:what|which|who|where|when|why|how|do|does|is|are|can|could|would|have)\b/i.test(topicLine(current.text))&&!topicRelated(current.text,last?.text);
  const reset=Boolean(opening||context.foreignReply||resetMarker(current.text)||(!ref&&timely&&newTopic(current.text,last.text)&&(!burst||independentQuestion)));
  const anchor=reset||(!continuation(current.text)&&topicTerms(current.text).size)?current.text:last?.text||ref?.text||current.text;
  return {reset,reason:opening?'social-opening':context.foreignReply?'quoted-discussion':resetMarker(current.text)?'explicit-topic-change':reset?'new-topic':'continuing',terms:[...topicTerms(anchor)].slice(0,12),kinds:[...topicKinds(anchor)]};
}
export function selectActiveExchange(context,cutoff=0){
  if(context.initiative||context.ambient)return [];
  const current=context.current||{},ref=context.referenced,at=current.timestamp||context.now||Date.now();
  const rows=(context.previous||[]).filter(r=>r.id!==current.id&&!r.system&&r.timestamp>=cutoff&&r.timestamp<=at).slice(-100).sort(byTime);
  const byId=new Map([...rows,...(ref?[ref]:[])].map(r=>[r.id,r]));
  const own=r=>belongs(r,current,byId);
  const state=topicState(context);
  if(state.reset)return [];
  const linked=new Map();
  const add=r=>{if(r?.id&&own(r)&&(r.text||r.voiceName))linked.set(r.id,r);};
  const roots=new Set();
  const burstIds=new Set(context.burstIds||[]);
  // A deliberately clicked personal quote remains available even when older.
  if(ref&&own(ref)){
    let row=ref;const seen=new Set();
    for(let n=0;row&&n<18&&own(row)&&!seen.has(row.id);n++){
      seen.add(row.id);add(row);
      if(!row.bot)roots.add(row.id);
      else{const root=resolveReplyOwner(row,byId);if(root?.id)roots.add(root.id);}
      row=row.replyTo?byId.get(row.replyTo):null;
    }
  }
  const recent=rows.filter(r=>own(r)&&at-r.timestamp<=10*60000);
  // Unthreaded chat is a real conversation, but stop at topic boundaries.
  // Same-author message bursts can span unrelated interleaved group messages.
  let newer=current.text, newerAt=at;
  for(let n=recent.length-1;n>=0;n--){
    const row=recent[n];
    if(ref&&at-ref.timestamp>10*60000)break;
    if(!row.bot){
      if(newTopic(newer,row.text)&&!roots.has(row.id)&&!burstIds.has(row.id))break;
      if(newerAt-row.timestamp>3*60000&&!topicRelated(newer,row.text)&&!roots.has(row.id)&&!burstIds.has(row.id))break;
      add(row);roots.add(row.id);
      if(!continuation(row.text)&&topicTerms(row.text).size){newer=row.text;newerAt=row.timestamp;}
    }else if(roots.has(resolveReplyOwner(row,byId)?.id)||!newTopic(newer,row.text))add(row);
  }
  for(const row of recent)if(!row.bot&&burstIds.has(row.id)){add(row);roots.add(row.id);}
  for(const row of rows)if(row.bot&&roots.has(resolveReplyOwner(row,byId)?.id))add(row);
  const result=[...linked.values()].sort(byTime).slice(-24);
  if(ref?.id&&linked.has(ref.id)&&!result.some(r=>r.id===ref.id))result.unshift(ref);
  return result;
}
export function personalEvidence(context){
  const current=context.current||{};
  const focus=context.continuityFocus||selectActiveExchange(context);
  return [...focus.filter(r=>!r.bot&&same(r,current)).map(r=>r.text),...(context.support?.recall?(context.support.evidence||[]).filter(r=>!r.bot&&same(r,current)).map(r=>r.text):[]),current.text].filter(Boolean).join('\n');
}
const regexEscape=value=>String(value).replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
function vocative(value,label){
  const s=regexEscape(label);
  return new RegExp('(?:^|[.!?]\\s*|,\\s*|\\b(?:hey|hi|hello|listen|love ya|love you|miss you)[,\\s]+)'+s+'(?=[,!.?~:]|$|\\s+(?:you|ya|are|how|what|why|listen|tell|please|come)\\b)','i').test(plain(value));
}
const dateKey=(t,h)=>new Date(t+h*3600000).toISOString().slice(0,10);
function relativeDate(text,at,h){
  const offset=/\btomorrow\b/i.test(text)?1:/\byesterday\b/i.test(text)?-1:/\b(?:today|tonight|this morning|this afternoon|this evening)\b/i.test(text)?0:null;
  return offset===null?null:dateKey(at+offset*86400000,h);
}
export function recipientViolation(value,context,knownNames={}){
  const text=plain(value),current=context.current||{};
  if(!text)return '';
  const aliases=['Hinami','Hina','Yna','Ynyaa','Sugawara','shrimp','little shrimp','sweetheart','my love','darling'];
  if(!context.isPartner&&(aliases.some(name=>vocative(text,name))||/(?:^|[.!?]\s*|,\s*|\b(?:hey|hi|hello|listen)[,\s]+)(?:hina+|hinami+|ynaa*|ynyaa+|my darling|my sweetheart)(?=[,!.?~:]|$|\s+(?:you|ya|are|how|what|why|listen|tell|please|come)\b)/i.test(text)))return 'wrong-partner-vocative';
  for(const [id,name] of Object.entries(knownNames))if(id!==current.authorId&&name&&vocative(text,name))return 'wrong-member-vocative';
  if(!context.isPartner&&/\b(?:you(?:'re| are)|your name is|you must be)\s+(?:(?:my|the)\s+)?(?:hinami|hina|ynaa*|ynyaa+|girlfriend|wife|partner|sweetheart|darling)\b/i.test(text))return 'wrong-partner-identity';
  if(context.initiative||context.forceKind||context.secretWaiting)return '';
  const evidence=personalEvidence(context);
  // Only hard-block recognizable assertions of personal facts, not questions,
  // generic concern or ordinary imagination. Their authorship must be grounded.
  const sentences=[...new Intl.Segmenter('en',{granularity:'sentence'}).segment(text)].map(s=>s.segment.trim());
  const claim=/\b(?:(?:you|ya)(?:'ve| have| had| were| are|'re| said| told| mentioned| worked| slept| got| sounded| seemed| looked)\b[^.!?]{0,100}|(?:your|yer)\s+[^.!?]{0,75}|(?:enjoy|finish|survive)\s+your\s+[^.!?]{0,75})\b(?:shifts?|day off|work schedule|hospital schedule|hospital duty|seminar|billing|pay cut|salary cut|sick|exhausted|wiped out|slept|overworked|working all night|long commute|accident|in trouble)\b/i;
  for(const sentence of sentences){
    if(!claim.test(sentence)||/\?\s*$/.test(sentence)||/\b(?:if|hope|wish|maybe|might|suppose|imagine)\b/i.test(sentence))continue;
    const kinds=topicKinds(sentence),eKinds=topicKinds(evidence);
    if(!topicRelated(sentence,evidence)||kinds.size&&!intersect(kinds,eKinds))return 'unsupported-personal-callback';
    const detailChecks=[[/\bseminar\b/i,/\b(?:seminar|workshop|training|meeting)\b/i],[/\bday off\b/i,/\b(?:day off|off duty|rest day|not working|no shift|off tomorrow|off today)\b/i],[/\b(?:shift|shifts|hospital duty)\b/i,/\b(?:shift|shifts|duty|work(?:ing)? (?:today|tonight|tomorrow|last night)|on call)\b/i],[/\b(?:hospital schedule|hospital duty)\b/i,/\b(?:hospital|ER|emergency department|clinic)\b/i],[/\bpay cut|salary cut\b/i,/\b(?:pay cut|salary cut|deduct\w*|dock\w*|cut (?:my|the) pay|pay (?:is|was) being cut)\b/i]];
    if(detailChecks.some(([claimed,source])=>claimed.test(sentence)&&!source.test(evidence)))return 'unsupported-personal-detail';
    if(/\b(?:day off|shifts?|work schedule|hospital duty|seminar)\b/i.test(sentence)&&/\b(?:today|tomorrow|yesterday|tonight|this morning|this afternoon|this evening)\b/i.test(sentence)){
      const h=context.isPartner?8:9,at=current.timestamp||context.now||Date.now(),date=relativeDate(sentence,at,h);
      const rows=[...(context.continuityFocus||selectActiveExchange(context)).filter(r=>!r.bot&&same(r,current)),...(context.support?.recall?(context.support.evidence||[]).filter(r=>!r.bot&&same(r,current)):[]),current];
      if(date&&!rows.some(r=>r.timestamp&&/\b(?:day off|shifts?|work schedule|hospital duty|seminar)\b/i.test(r.text||'')&&relativeDate(r.text,r.timestamp,h)===date))return 'unsupported-dated-schedule';
    }
  }
  return '';
}
export function pairedReplyViolation(primary,followup,context){
  const a=plain(primary),b=plain(followup);
  if(!a||!b)return '';
  const giftSelf=/\b(?:i(?:'m| am| was)|i(?:'ll| will| can| would) be)\s+(?:your|the|a|an|our)\s+(gift|present|surprise|package|prize)\b/i.test(a);
  if(giftSelf&&/\b(?:it(?:'s| is| was)|(?:the|your) (?:gift|present|surprise|package|prize) (?:is|was))\s+(?:on|in|at|under|behind|beside|by|inside|outside)\b/i.test(b)&&!/\b(?:another|separate|second|actual|real|different)\s+(?:gift|present|package|prize|surprise)|\b(?:bought|ordered|delivered)\s+(?:a|the|my|your)\s+(?:gift|present|package)\b/i.test(personalEvidence(context)))return 'followup-switched-referent';
  const negative=a.match(/\b(?:i (?:can't|cannot|won't|will not|didn't|did not|haven't|have not)|i never)\s+(send|come|visit|record|go|do)\b/i);
  const positive=b.match(/\b(?:i(?:'ll| will| did| have)|i'm going to)\s+(send|come|visit|record|go|do)\b/i);
  if(negative&&positive&&negative[1].toLowerCase()===positive[1].toLowerCase())return 'followup-contradiction';
  return '';
}
export function stopIntent(value){
  const line=plain(value);
  return /^(?:(?:please|pls|plz)\s+)?stop(?:\s+(?:it|please|pls|plz))?[.!?\s]*$/i.test(line)
    ||/^(?:(?:please|pls|plz|can you|could you)\s+)?(?:leave me alone|give me (?:some )?space|(?:don't|do not|stop)\s+(?:reply(?:ing)?|respond(?:ing)?|message|messaging|ping(?:ing)?|contact(?:ing)?|talk(?:ing)? to)(?:\s+me)?\b|i (?:need|want) (?:some )?space)\b/i.test(line);
}
function compareId(a,b){
  if(/^\d+$/.test(String(a))&&/^\d+$/.test(String(b)))return BigInt(a)<BigInt(b)?-1:BigInt(a)>BigInt(b)?1:0;
  return String(a).localeCompare(String(b));
}
// One active response per authenticated channel/speaker. The newest eligible
// message supersedes the old one; the old provider request may be aborted.
export class TurnCoordinator{
  constructor({ttl=120000,maxEntries=1000}={}){this.entries=new Map();this.ttl=ttl;this.maxEntries=maxEntries;}
  active(key,now=Date.now()){
    const entry=this.entries.get(key),ticket=entry?.ticket;
    return ticket&&!ticket.signal.aborted&&now-ticket.at<=this.ttl?ticket:null;
  }
  begin(key,id,at=Date.now(),{coalesce=false}={}){
    const entry=this.entries.get(key);
    if(entry&&compareId(id,entry.latest)<=0)return null;
    const burstIds=coalesce&&entry?.ticket?[...(entry.ticket.burstIds||[]),entry.ticket.id].slice(-12):[];
    entry?.ticket?.controller.abort();
    const controller=new AbortController(),ticket={key,id,at,controller,signal:controller.signal,burstIds};
    this.entries.set(key,{latest:id,ticket});
    this.prune();return ticket;
  }
  current(ticket){return Boolean(ticket&&!ticket.signal.aborted&&this.entries.get(ticket.key)?.ticket===ticket);}
  stop(key,id){
    const entry=this.entries.get(key);
    if(entry&&compareId(id,entry.latest)<0)return false;
    entry?.ticket?.controller.abort();
    this.entries.set(key,{latest:id,ticket:null});this.prune();return true;
  }
  finish(ticket){
    if(this.entries.get(ticket?.key)?.ticket===ticket)this.entries.set(ticket.key,{latest:ticket.id,ticket:null});
  }
  prune(){
    if(this.entries.size<=this.maxEntries)return;
    for(const [key,entry] of this.entries){if(!entry.ticket)this.entries.delete(key);if(this.entries.size<=this.maxEntries)break;}
  }
}
export const turnKey=(channelId,authorId)=>String(channelId)+'|'+String(authorId);
export async function quietWindow(ticket,ms=650){
  if(!ticket||ticket.signal.aborted)return false;
  return new Promise(resolve=>{
    const onAbort=()=>{clearTimeout(timer);resolve(false);};
    const timer=setTimeout(()=>{ticket.signal.removeEventListener('abort',onAbort);resolve(!ticket.signal.aborted);},ms);
    ticket.signal.addEventListener('abort',onAbort,{once:true});
  });
}
