import assert from 'node:assert/strict';
import {test} from 'node:test';
import {routeReplyContext, socialOpening, socialOpeningViolation, socialOpeningFallback, activeExchange, conversation, activeReferent, continuityViolation, supportSnapshot, supportViolation, supportFallback, replyOwner, voiceRecycled, recycled} from './dialogue.js';

const now=Date.parse('2026-12-25T15:00:00+08:00');
const yna='100000000000000003', other='100000000000000001', shiro='100000000000000002';
const human=(id,authorId,text,replyTo=null,time=now)=>({id,authorId,author:authorId===yna?'Partner':'Other member',text,replyTo,timestamp:time,bot:false});
const bot=(id,text,replyTo=null,time=now)=>({id,authorId:shiro,author:'Shiro',text,replyTo,timestamp:time,bot:true});
const opening=human('1',yna,'MY LOVE',null,now-3000);
const warning=bot('2',"Celebrating Christmas early? You're not in trouble, are you?",'1',now-2000);
const third=human('3',other,'Merry Christmas Hoshina','2');
const routed=(current,ref,rows=[opening,warning],extra={})=>routeReplyContext({current,referenced:ref,previous:rows,now,isPartner:current.authorId===yna,...extra});
const payload=c=>JSON.parse(conversation('You are Shiro.',c)[1].content);

test('Christmas greeting clicked another member’s answer: foreign text completely absent',()=>{
  const c=routed(third,warning), p=payload(c);
  assert.equal(c.foreignReply,true);
  assert.equal(c.referenceOmitted,true);
  assert.equal(c.referenced,null);
  assert.equal(c.current.authorId,other);
  assert.equal(p.current_message.text,'Merry Christmas Hoshina');
  assert.equal(p.intended_recipient.role,'recipient');
  assert.equal(p.explicit_reply_target,null);
  assert.equal(p.quoted_bot_message,undefined);
  assert.equal(p.current_message.reply_to,undefined);
  assert.deepEqual(p.linked_exchange,[]);
  assert.deepEqual(p.background_history,[]);
  assert.doesNotMatch(JSON.stringify(p),/MY LOVE|in trouble|hitting early/);
});
test('foreign quote can be discussed without treating original recipient as the speaker',()=>{
  const c=routed(human('3',other,'Why were you asking her that?','2'),warning),p=payload(c);
  assert.equal(c.referenced,null);
  assert.equal(p.current_message.reply_to,undefined);
  assert.equal(p.explicit_reply_target,null);
  assert.equal(p.quoted_bot_message.original_recipient.role,'other_member');
  assert.equal(p.quoted_bot_message.original_recipient.name,'Partner');
  assert.match(p.quoted_bot_message.text,/in trouble/);
  assert.ok(!p.linked_exchange.some(r=>r.text?.includes('in trouble')));
  assert.match(conversation('You are Shiro.',c)[0].content,/CROSS-RECIPIENT REPLY/);
});
test('unknown owner fails closed on a greeting',()=>{
  const c=routed(third,warning,[]);
  assert.equal(c.referenceOmitted,true);
  assert.equal(c.quotedBotReference,null);
});
test('foreign quote with unknown owner remains explicitly unknown if discussed',()=>{
  const c=routed(human('3',other,'What does that mean?','2'),warning,[]);
  assert.equal(payload(c).quoted_bot_message.original_recipient,null);
});
test('bot-to-bot continuation resolves to the original human, not the clicker',()=>{
  const follow=bot('4','You okay though?','2');
  const rows=[opening,warning,follow];
  assert.equal(replyOwner(follow,new Map(rows.map(r=>[r.id,r]))).authorId,yna);
  assert.equal(routed(human('5',other,'Merry Christmas!','4'),follow,rows).referenceOmitted,true);
  assert.equal(routed(human('5',yna,"I'm okay.",'4'),follow,rows).referenced.id,'4');
});
test('partner replying to another member’s quote does not inherit their situation',()=>{
  const h=human('a',other,'I am going to work'),b=bot('b','Good luck on your shift','a');
  const c=routed(human('c',yna,'Hi Shiro','b'),b,[h,b]);
  assert.equal(c.referenceOmitted,true);
  assert.equal(c.current.authorId,yna);
  assert.doesNotMatch(JSON.stringify(payload(c)),/your shift/);
});
test('actual same-recipient reply keeps its historical continuity',()=>{
  const c=routed(human('3',yna,'I’m alright, I just missed you.','2'),warning);
  assert.equal(c.referenced.id,'2');
  assert.ok(activeExchange(c).some(r=>r.id==='1'));
  assert.ok(activeExchange(c).some(r=>r.id==='2'));
  assert.equal(payload(c).explicit_reply_target.original_recipient.role,'recipient');
});
test('proxy display name does not establish partner ownership',()=>{
  const h={...opening,proxy:true},c=routed(third,warning,[h,warning]);
  assert.equal(c.referenceOmitted,true);
});
for(const [message,expected] of [
  ['Merry Christmas Hoshina','christmas'],['Hoshina, Merry Christmas!','christmas'],['merry xmas Shiro 🎄','christmas'],
  ['Happy New Year!','new-year'],['Good morning Shiro','greeting'],['MY LOVE','affection'],
  ['Merry Christmas! Why did you tell her that?',''],['MY LOVE I need to tell you something',''],
  ['I love you but I’m not okay',''],['Merry Christmas, I have a pay cut','']
]) test('opening classification: '+message,()=>assert.equal(socialOpening(message),expected));
test('unfounded-trouble reply is rejected for the member greeting',()=>{
  const c=routed(third,warning);
  assert.equal(socialOpeningViolation("Happy holidays! You’re not in trouble, just a little early.",c),'invented-social-trouble');
  assert.equal(socialOpeningViolation("Merry Christmas! How's your day going?",c),'');
});
test('unfounded-trouble reply is rejected for partner’s affectionate greeting',()=>{
  const c=routed(opening,null,[]);
  assert.equal(socialOpeningViolation(warning.text,c),'invented-social-trouble');
  assert.equal(socialOpeningViolation("Hey, good to hear from you.",c),'');
  assert.equal(socialOpeningViolation("Welcome back. Everything alright?",c),'');
});
test('Christmas Day is not early; actual early wishes before the date remain valid',()=>{
  const c=routed(third,warning);
  assert.equal(socialOpeningViolation("Christmas spirit hitting early, huh?",c),'christmas-is-today');
  assert.equal(socialOpeningViolation("Merry Christmas! What did you do for Christmas?",c),'');
  assert.equal(socialOpeningViolation("Merry Christmas! I woke up early.",c),'');
  const before={...c,current:{...c.current,timestamp:Date.parse('2026-12-23T15:00:00+08:00')}};
  assert.equal(socialOpeningViolation("A little early, but Merry Christmas!",before),'');
});
test('narrow fallback stays friendly, not romantic, for a different member',()=>{
  const c=routed(third,warning);
  assert.equal(socialOpeningFallback(c),'Merry Christmas to you, too.');
  assert.match(socialOpeningFallback(routed(human('5',yna,'MY LOVE'),null)),/I'm here/);
});
test('a genuine distress message does not get reclassified as an opening',()=>{
  const h=human('a',yna,'They are imposing a pay cut because of an insurance billing mistake.');
  const b=bot('b','What happened?','a');
  const c=routed(human('c',yna,'I already explained. Can you backread my messages?','b'),b,[h,b]);
  const support=supportSnapshot(c);
  assert.equal(support.payLoss,true);
  assert.equal(support.recall,true);
  assert.equal(support.repair,true);
  assert.notEqual(supportViolation("Not my fault you bought something expensive.",{...c,support}),'');
  assert.match(supportFallback({...c,support}),/pay cut/);
});
test('gift referent remains the bot in a verified same-recipient chain',()=>{
  const h=human('a',yna,"You are my present?");
  const b=bot('b',"I’m the present, then.",'a');
  const c=routed(human('c',yna,'Yes, you really are.','b'),b,[h,b]);
  assert.equal(activeReferent(c)?.noun,'present');
  assert.equal(continuityViolation('Open your present already.',c),'switched-referent');
});

test('voice overlap with old dialogue is allowed without weakening text anti-repetition',()=>{
  const current={text:'I missed you.'};
  const previous=[{bot:true,text:'It is always good to hear from you, you know.'}];
  const reply='It is always good to hear from you, you know. Missed you too.';
  assert.equal(recycled(reply,{current,previous}),true);
  assert.equal(voiceRecycled(reply,{current,previous}),false);
});
test('voice repetition still rejects copying the current member',()=>{
  assert.equal(voiceRecycled('I wanted to hear your voice.',{current:{text:'I wanted to hear your voice.'},previous:[]}),true);
});
test('voice repetition rejects an immediately repeated entire long recording unless requested again',()=>{
  const line='Heh, you have been working hard lately. Take it easy when you get home.';
  const previous=[{bot:true,voiceName:'generated',voiceTranscript:line}];
  assert.equal(voiceRecycled(line,{current:{text:'Love you.'},previous}),true);
  assert.equal(voiceRecycled(line,{current:{text:'Play that again, please.'},previous}),false);
});
