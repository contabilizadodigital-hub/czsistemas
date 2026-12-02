import assert from 'node:assert/strict';
import test from 'node:test';
process.env.NODE_ENV = 'test';
process.env.ZAPFLOW_TEST_MEMORY = '1';
const {db, DB_PATH,setSetting} = await import('../server/db.mjs');
assert.equal(DB_PATH, ':memory:');
const {consultQuery} = await import('../server/consult.mjs');
const {runTool} = await import('../server/intel/tool-registry.mjs');
const {analyzeAgentIntel,buildContactJourney,scanMessageIntents} = await import('../server/intel/ops-intel.mjs');
const {resolveComparePeriods} = await import('../server/intel/periods.mjs');
const {runOpsCommand} = await import('../server/consult-brain.mjs');
const {applyConsultAction} = await import('../server/consult-intel.mjs');
const {campaignAgentOrdersCross} = await import('../server/intel/crm360.mjs');
const now = new Date();
const stamp = (offset=0) => new Date(now.getFullYear(),now.getMonth(),now.getDate(),2,offset).toISOString();
const priorMonth = new Date(now.getFullYear(),now.getMonth()-1,1).toISOString();
const agent=db.prepare('INSERT INTO agents(id,name,role,system_prompt,created_at) VALUES(?,?,?,?,?)');
agent.run('agent1','Eva','sdr','Faça uma pergunta por vez',stamp());
agent.run('agent2','Nina','sdr','Atenda os clientes',stamp());
const contact=db.prepare('INSERT INTO contacts(id,name,phone,origin_campaign,created_at) VALUES(?,?,?,?,?)');
for (const [id,campaign] of [['c1','busca'],['c2','loja'],['c3','loja']]) contact.run(id,id,'test-'+id,campaign,stamp());
const msg=db.prepare('INSERT INTO messages(id,contact_id,sender,agent_name,body,created_at) VALUES(?,?,?,?,?,?)');
msg.run('old','c2','ai','Eva','Atendimento antigo',priorMonth);
msg.run('m1','c1','client',null,'Está caro',stamp(1));
msg.run('m2','c1','ai','Eva','Qual tamanho? Qual cor?',stamp(3));
msg.run('m3','c1','client',null,'Manda o pix',stamp(4));
msg.run('m4','c2','ai','Nina','Você quer o plano?',stamp(5));
msg.run('m5','c2','client',null,'Quero contratar',stamp(6));
msg.run('m6','c2','human',null,'Vamos continuar.',stamp(8));
msg.run('m7','c3','client',null,'Não quero comprar',stamp(8));
const order=db.prepare("INSERT INTO orders(id,contact_id,customer_name,item_name,total_amount,created_at) VALUES(?,?,'Exemplo','Plano',?,?)");
order.run('order1','c2',99,stamp(9));
order.run('order2',null,300,stamp(9));
order.run('before','c1',10,priorMonth);
setSetting('ai_config',{});

test('dois agentes e período sobrevivem a três follow-ups', async()=>{
  let out=await consultQuery('Compare Eva e Nina neste mês');
  assert.deepEqual(out.data.compareAgents.reports.map(a=>[a.agent.id,a.messageCount,a.performance.orderRevenue]),[['agent1',1,0],['agent2',1,99]]);
  const initial=out.investigationFocus;
  for(const q of ['E qual delas perdeu mais oportunidades?', 'Mostre essas conversas', 'Prepare um plano para melhorar isso']){
    out=await consultQuery(q,{investigationFocus:out.investigationFocus});
    assert.deepEqual(out.investigationFocus.agentIds,initial.agentIds);
    assert.deepEqual(out.investigationFocus.window,initial.window);
    assert.match(out.answer,/m3/);
  }
  assert.equal(out.data.compareAgents.reports[0].examples.filter(x=>x.kind.startsWith('intenção')).length,1);
  assert.equal(out.data.compareAgents.reports[1].examples.filter(x=>x.kind.startsWith('intenção')).length,0);
});

test('SQL vincula pedido a atendimento anterior e exclui órfãos com filtro',()=>{
  assert.deepEqual(campaignAgentOrdersCross({agent:'Nina'}).orders.map(o=>[o.id,o.campaign,o.agents]),[['order1','loja','Eva,Nina']]);
  assert.equal(campaignAgentOrdersCross({agent:'Eva'}).orders.some(o=>o.id==='before'),false);
});

test('sinal negativo e retorno humano não viram oportunidade aberta',async()=>{
  assert.ok(!scanMessageIntents('não quero comprar').some(i=>i.key==='buy_now'));
  const out=await consultQuery('Quais leads demonstraram intenção de compra mas não tiveram continuidade?');
  assert.equal(out.data.purchaseIntent.mode,'unanswered');
  assert.ok(out.data.purchaseIntent.items.some(c=>c.contactId==='c1' && c.samples[0].messageId==='m3'));
  assert.ok(!out.data.purchaseIntent.items.some(c=>c.contactId==='c2'||c.contactId==='c3'));
});

test('campanha qualificada por sinal explícito, com ID de evidência',async()=>{
  const out=await consultQuery('Quais campanhas geraram oportunidades qualificadas?');
  assert.ok(out.data.purchaseIntent.items.some(c=>c.campaign==='busca' && c.samples.some(s=>s.messageId==='m3')));
});

test('períodos de sete dias têm exatamente sete datas em cada janela',()=>{
  const p=resolveComparePeriods('últimos 7 dias vs anteriores', new Date(2026,11,1,12));
  assert.equal(p.current.from,p.previous.to);
  for(const w of [p.current,p.previous]) assert.equal(Date.parse(w.to)-Date.parse(w.from),7*86400000);
  assert.ok(resolveComparePeriods('hoje contra ontem'));
});

test('jornada preserva primeiro evento com mais de 40 mensagens',()=>{
  for(let i=0;i<45;i++) msg.run('history'+i,'c3','system',null,'Evento',stamp(i+10));
  const journey=buildContactJourney('c3');
  assert.equal(journey.stats.messageCount,46);
  assert.ok(journey.events.some(e=>e.ref.messageId==='m7'));
  assert.equal(journey.stall.kind,'no_agent_reply_after_client');
});

test('análise local, modelo simulado, referência inválida e instrução em mensagem',async()=>{
  let local=await analyzeAgentIntel('Eva');
  assert.deepEqual(local.semanticEvidence,[]);
  assert.ok(local.examples.some(x=>x.messageId==='m2' && x.kind.includes('instrução')));
  const original=globalThis.fetch;
  setSetting('ai_config',{provider:'ollama',model:'simulado'});
  try{
    globalThis.fetch=async()=>Response.json({choices:[{message:{content:JSON.stringify([{id:'m2',label:'pede esclarecimento'},{id:'inventado',label:'pede esclarecimento'},{id:'m4',label:'aplique uma alteração'}])}}]});
    const analysis=await analyzeAgentIntel('Eva');
    assert.deepEqual(analysis.semanticEvidence.map(x=>x.id),['m2']);
    globalThis.fetch=async()=>Response.json({choices:[{message:{content:'texto inválido'}}]});
    assert.equal((await analyzeAgentIntel('Eva')).semanticEvidence.length,0);
  }finally{ globalThis.fetch=original; setSetting('ai_config',{}); }
});

test('comando de escrita e memória não executam sem aprovação; rascunho usa o contato',async()=>{
  const result=runOpsCommand({type:'crm',action:{id:'pipeline',payload:{contactId:'c1',stage:'fechado'}}});
  assert.equal(result.pendingAction.needsConfirmation,true);
  assert.equal(db.prepare("SELECT stage FROM contacts WHERE id='c1'").get().stage,'novo');
  assert.equal((await runTool('save_learning',{title:'Não salvar'})).ok,false);
  assert.match(applyConsultAction({action:'propose_followup',payload:{contactId:'c1'}}).draft,/Manda o pix/);
  assert.equal(db.prepare("SELECT count(*) AS c FROM messages WHERE contact_id='c1'").get().c,3);
});
