import assert from 'node:assert/strict';
import {test} from 'node:test';
import {
  resolveReplyOwner,scopeConversation,topicState,recipientViolation,
  pairedReplyViolation,TurnCoordinator,turnKey,quietWindow,stopIntent
} from './conversation-engine.js';
import {routeReplyContext,conversation,activeExchange,activeReferent,continuityViolation,
  conversationViolation,socialOpeningViolation,supportSnapshot,supportFallback,
  seriousDistress,authoredRecall,recycled} from './dialogue.js';

const now=Date.parse('2026-12-25T15:00:00+08:00');
const partner='100000000000000003', member='100000000000000001', third='100000000000000004', botId='100000000000000002';
const h=(id,authorId,text,replyTo=null,t=now-1000,extra={})=>({id,authorId,author:authorId===partner?'Partner':authorId===member?'Member B':'Member C',text,replyTo,timestamp:t,bot:false,...extra});
const b=(id,text,replyTo=null,t=now-1000,extra={})=>({id,authorId:botId,author:'Shiro',text,replyTo,timestamp:t,bot:true,...extra});
const ctx=(current,previous=[],referenced=null,extra={})=>({current,previous,referenced,now,isPartner:current.authorId===partner,...extra});
const ready=c=>routeReplyContext(c);
const payload=c=>JSON.parse(conversation('Character prompt.',c)[1].content);
const foreign=h('10',member,'FOREIGN_CONTEXT: my work assignment is at the airport');
const foreignBot=b('11','FOREIGN_BOT: Your airport shift starts at 6.','10');
const pay=h('12',partner,'They are giving me a pay cut because of a billing error.',null,now-2*60000);
const payBot=b('13','That sounds unfair.','12',now-2*60000+1000);
const greeting=h('14',partner,'Hey Shiro',null,now);

test('A01 ordinary partner greeting excludes other member personal facts',()=>{
  const p=payload(ctx(greeting,[foreign,foreignBot]));
  assert.doesNotMatch(JSON.stringify(p),/FOREIGN_CONTEXT|airport/);
});
test('A02 ordinary partner greeting excludes other member bot outputs',()=>{
  assert.doesNotMatch(JSON.stringify(payload(ctx(greeting,[foreign,foreignBot]))),/FOREIGN_BOT/);
});
test('A03 foreign human reply target is a separate quote, never a personal root',()=>{
  const p=payload(ctx(h('15',partner,'What do you think about that?','10',now),[foreign],foreign));
  assert.equal(p.quoted_human_message.author.role,'other_member');
  assert.equal(p.explicit_reply_target,null);
  assert.ok(!p.linked_exchange.some(r=>r.author.role==='other_member'));
  assert.equal(p.current_message.reply_to,undefined);
});
test('A04 personal recall cannot import third-party history',()=>{
  const p=payload(ctx(h('15',partner,'Backread my messages about my pay cut',null,now),[pay,payBot,foreign,foreignBot]));
  assert.ok(p.authored_recall.some(r=>r.text.includes('pay cut')));
  assert.doesNotMatch(JSON.stringify(p),/FOREIGN_CONTEXT|FOREIGN_BOT/);
});
test('A05 unrelated movie question forgets active financial distress without erasing history',()=>{
  const c=ctx(h('15',partner,'What is your favorite movie?',null,now),[pay,payBot]);
  assert.equal(supportSnapshot(c).active,false);
  assert.equal(topicState(ready(c)).reset,true);
  assert.equal(ready(c).previous.length,2);
  assert.doesNotMatch(JSON.stringify(payload(c)),/pay cut/);
});
test('A06 affectionate greeting does not carry distress or disable the trouble guard',()=>{
  const c=ready(ctx(h('15',partner,'MY LOVE',null,now),[pay,payBot],payBot));
  const support=supportSnapshot(c);
  assert.equal(support.active,false);
  assert.equal(socialOpeningViolation("You're not in trouble, are you?",{...c,support}),'invented-social-trouble');
});
test('A07 personal recall about color does not force a prior pay issue',()=>{
  const c=ctx(h('16',partner,'Backread my messages about my favorite color',null,now),[pay,h('15',partner,'My favorite color is turquoise.')]);
  const s=supportSnapshot(c);
  assert.equal(s.needsContext,false);
  assert.equal(s.active,false);
  assert.ok(authoredRecall(c).some(r=>/turquoise/.test(r.text)));
});
test('A08 third-party pay cut is not asserted as the speaker losing money',()=>{
  const c=ctx(h('16',partner,'My colleague got a pay cut today.',null,now));
  assert.equal(supportSnapshot(c).payLoss,false);
  assert.doesNotMatch(supportFallback(c),/You're facing a pay cut/);
});
test('A09 gift premise tracks same-author standalone conversation',()=>{
  const a=h('15',partner,"You're my gift.",null,now-3000),f=b('16',"I'll be your gift.",'15',now-2000);
  const c=ctx(h('17',partner,'Yes, I want to unwrap you',null,now),[a,f]);
  assert.equal(activeReferent(c)?.noun,'gift');
  assert.equal(continuityViolation('Open your gift already.',c),'switched-referent');
});
test('A10 invented third person in unthreaded exchange is rejected',()=>{
  const c=ctx(h('17',partner,'You would look cute with a bow',null,now));
  assert.equal(continuityViolation("She's still asleep anyway.",c),'unintroduced-third-person');
});
test('A11 scheduled ping has explicit recipient and bot-to-bot response ownership',()=>{
  const ping=b('20','Good morning.',null,now-60000,{recipientId:partner,recipientName:'Partner'});
  const part=b('21','How are you?','20',now-59000);
  assert.equal(resolveReplyOwner(part,new Map([[ping.id,ping],[part.id,part]])).authorId,partner);
  const c=ready(ctx(h('22',partner,'I got home.','21',now),[ping,part],part));
  assert.equal(c.foreignReply,false);
  assert.equal(payload(c).explicit_reply_target.original_recipient.role,'recipient');
  const other=ready(ctx(h('23',member,'Hi!','21',now),[ping,part],part));
  assert.equal(other.referenceOmitted,true);
});
test('A12 special-mode request retains foreign-quote isolation',()=>{
  const c=ready(ctx(h('22',partner,'Send me a reaction','11',now),[foreign,foreignBot],foreignBot,{forceKind:'emote'}));
  assert.equal(c.referenced,null);
  assert.equal(c.quotedBotReference.owner.authorId,member);
  assert.equal(c.previous.length,0);
});
test('A13 mixed greeting and neutral check-in does not import foreign quote',()=>{
  const c=ready(ctx(h('22',partner,'Merry Christmas, how are you?','11',now),[foreign,foreignBot],foreignBot));
  assert.equal(c.socialOpening,'christmas');
  assert.equal(c.quotedBotReference,null);
});
test('A14 unsupported hospital schedule callback is rejected',()=>{
  const c=ready(ctx(h('22',member,'Hello!',null,now)));
  assert.equal(recipientViolation('Your hospital schedule has been rough.',c),'unsupported-personal-callback');
});
test('A15 a wrong ordinary member’s vocative is rejected',()=>{
  const c=ready(ctx(h('22',member,'Hello!',null,now)));
  assert.equal(recipientViolation('Hey, Member C. How have you been?',c,{[member]:'Member B',[third]:'Member C'}),'wrong-member-vocative');
});
test('A16 valid sympathy to nonpartner based on their own words is allowed',()=>{
  const c=ready(ctx(h('22',member,'My shift was rough.',null,now)));
  assert.equal(recipientViolation('Sorry your shift was so rough.',c),'');
});
test('A17 factual recap from a member is not flagged as copying a prior bot answer',()=>{
  const a=h('20',partner,'The insurance company rejected the claim because the billing was wrong.');
  assert.equal(recycled("The insurance company rejected the claim because the billing was wrong. I'm sorry.",ready(ctx(h('22',partner,'Backread my messages about the insurance claim',null,now),[a]))),false);
});
test('A18 greeting cannot invent a day off tomorrow',()=>{
  const c=ready(ctx(greeting));
  assert.notEqual(conversationViolation('Enjoy your day off tomorrow.',c),'');
});
test('A19 cheerful laughter is not distress',()=>assert.equal(seriousDistress("I'm crying laughing!"),false));
test('A20 an optional follow-up cannot relocate a gift identified as the bot',()=>{
  const c=ready(ctx(h('22',partner,"You're my gift.",null,now)));
  assert.equal(pairedReplyViolation("I'm your gift.", "It's on the table waiting for you.",c),'followup-switched-referent');
  assert.notEqual(conversationViolation("It's on the table waiting for you.",c,{primary:"I'm your gift."}),'');
});
test('a group discussion explicitly naming someone preserves only separate group evidence',()=>{
  const c=ctx(h('30',partner,'What did Member B say about the airport?',null,now),[foreign,foreignBot,pay]);
  const p=payload(c);
  assert.ok(p.group_discussion.some(r=>r.text.includes('FOREIGN_CONTEXT')));
  assert.ok(!p.linked_exchange.some(r=>r.text.includes('FOREIGN_CONTEXT')));
  assert.ok(!p.recent_author_messages.some(r=>r.text.includes('FOREIGN_CONTEXT')));
});
test('a foreign quote is not serialized twice through a prior own reply',()=>{
  const own=h('30',partner,'That is interesting.','11',now-2000);
  const p=payload(ctx(h('31',partner,'Tell me more about that.',null,now),[foreign,foreignBot,own]));
  assert.doesNotMatch(JSON.stringify(p),/FOREIGN_BOT/);
});
test('self-authored later subject changes do not delete stored history',()=>{
  const c=ready(ctx(h('31',partner,'Anyway, I am sketching a dragon now.',null,now),[pay,payBot]));
  assert.equal(c.previous.length,2);
  assert.equal(activeExchange(c).length,0);
  assert.equal(supportSnapshot(c).active,false);
});
test('multiple consecutive author messages including another member interleaving remain coherent',()=>{
  const a=h('40',partner,'My pay is getting cut.',null,now-7000);
  const x=h('41',member,'I am shopping.',null,now-6000);
  const z=h('42',partner,'Because of a billing error from the hospital.',null,now-4000);
  const c=ctx(h('43',partner,'They are blaming me. Comfort me.',null,now),[a,x,z]);
  const p=payload(c);
  assert.ok(p.recent_author_messages.some(r=>r.text.includes('billing error')));
  assert.ok(p.recent_author_messages.some(r=>r.text.includes('pay is getting cut')));
  assert.doesNotMatch(JSON.stringify(p),/shopping/);
  assert.equal(supportSnapshot(c).active,true);
});
test('long user messages retain their tail, not 1200-character clipping',()=>{
  const text='x'.repeat(2400)+' crucial detail at the very end';
  const p=payload(ctx(h('40',partner,text,null,now)));
  assert.equal(p.current_message.text,text);
});
test('unknown bot owner never becomes partner through a mention in its wording',()=>{
  const u=b('40','Hey, Partner. Your shift was long.',null,now-2000,{mentionedIds:[partner]});
  const c=ready(ctx(h('41',partner,'What did you mean?','40',now),[u],u));
  assert.equal(c.foreignReply,true);
  assert.equal(c.quotedBotReference.owner,null);
});
test('dated schedule is grounded in correct relative day',()=>{
  const t=now-86400000;
  const old=h('40',partner,'I have a day off tomorrow.',null,t);
  const c=ready(ctx(h('41',partner,'Can you remember my day off?',null,now),[old]));
  assert.notEqual(recipientViolation('Enjoy your day off tomorrow.',c),'');
});
test('same-day grounded work schedule is allowed',()=>{
  const c=ready(ctx(h('41',partner,'I have a day off tomorrow.',null,now)));
  assert.equal(recipientViolation('Enjoy your day off tomorrow.',c),'');
});
test('generic backread can use the recent authored explanation',()=>{
  const c=ctx(h('41',partner,'Backread my messages',null,now),[pay,payBot]);
  assert.ok(authoredRecall(c).some(r=>r.text.includes('pay cut')));
});
test('only owned bot output can provide previous bot continuity',()=>{
  const c=ready(ctx(h('41',member,'How are you?',null,now),[pay,foreign,foreignBot,payBot]));
  assert.equal(c.previous.some(r=>r.id===payBot.id),false);
  assert.equal(c.previous.some(r=>r.id===foreignBot.id),true);
});
test('latest ticket supersedes old work and cannot be overwritten by delayed older event',()=>{
  const turns=new TurnCoordinator(),key=turnKey('channel',partner);
  const first=turns.begin(key,'100',now),second=turns.begin(key,'101',now+10);
  assert.equal(first.signal.aborted,true);
  assert.equal(turns.current(first),false);
  assert.equal(turns.current(second),true);
  assert.equal(turns.begin(key,'99',now),null);
  turns.finish(first);assert.equal(turns.current(second),true);
});
test('cancelled direct turn cannot emit voice or text',()=>{
  const turns=new TurnCoordinator(),key=turnKey('channel',partner);
  const t=turns.begin(key,'100',now);
  turns.stop(key,'101');
  assert.equal(t.signal.aborted,true);
  assert.equal(turns.current(t),false);
  assert.equal(turns.begin(key,'100',now),null);
  assert.ok(turns.begin(key,'102',now+100));
});
test('separate members and channels do not cancel one another’s work',()=>{
  const turns=new TurnCoordinator();
  const a=turns.begin(turnKey('channel',partner),'100',now);
  const b=turns.begin(turnKey('channel',member),'101',now);
  const c=turns.begin(turnKey('other-channel',partner),'102',now);
  turns.stop(a.key,'103');
  assert.equal(turns.current(a),false);
  assert.equal(turns.current(b),true);
  assert.equal(turns.current(c),true);
});
test('quiet window exits immediately if the turn is superseded',async()=>{
  const turns=new TurnCoordinator(),key=turnKey('channel',partner);
  const first=turns.begin(key,'100',now),waiting=quietWindow(first,500);
  turns.begin(key,'101',now+1);
  assert.equal(await waiting,false);
});
test('quiet window allows latest message through',async()=>{
  const turns=new TurnCoordinator(),t=turns.begin('key','100',now);
  assert.equal(await quietWindow(t,5),true);
});
test('explicit stop phrases recognized without treating normal questions as stop',()=>{
  assert.equal(stopIntent('pls stop'),true);
  assert.equal(stopIntent("Don't reply to me."),true);
  assert.equal(stopIntent('How are you?'),false);
});
