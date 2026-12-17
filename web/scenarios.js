// Each run owns its parameters and progress. Never read ordinary-case drafts.
const flowSessions = new Map()
let selectedFlow = 0

function extractValue(data, names) {
  const rows = [data, data?.list, data?.items, data?.records, data?.rows,
    data?.data, data?.data?.list, data?.data?.data, data?.order, data?.order_info]
  for (const row of rows) {
    const item = Array.isArray(row) ? row[0] : row
    for (const name of names) {
      const value = item?.[name]
      if (['string','number'].includes(typeof value) && String(value).trim()) return String(value)
    }
  }
  return ''
}

const flows = [
  {name:'球馆与场地', steps:[658,659,660,661], inputs:{name:'球馆名称（可选）'},
   links:{658:['stadiumId','stadium_id','id','shop_id'],660:['fieldId','field_id','id']}},
  {name:'公开球局', steps:[645,642], fixed:{scope:'public'}, inputs:{matches_name:'球局名称（可选）'},
   links:{645:['id','matches_id','match_id','id']}},
  {name:'公开录像', steps:[714,671], fixed:{scope:'public'}, inputs:{recording_name:'录像名称（可选）'},
   links:{714:['id','recording_id','id']}},
  {name:'产品查询', steps:[752,753], inputs:{keyword:'产品关键词（可选）'},
   links:{752:['productId','mini_product_id','product_id','id']}},
  {name:'用户中心', steps:[632,735,738], inputs:{}},
  {name:'我的预约', steps:[684,688], inputs:{store_id:'场地 ID（可选）'},
   links:{684:['id','reservation_id','id']}},
  {name:'预约下单', steps:[692,690,697], write:690,
   inputs:{store_id:'场地 ID',start_time:'开始时间',end_time:'结束时间',payment_type:'支付方式',voucher_code:'凭证码（凭证支付必填）'},
   links:{690:['orderNo','order_no','orderNo']}},
  {name:'录像下单', steps:[716,715,710], write:715,
   inputs:{recording_name:'录像名称',sport_type:'运动类型',store_id:'场地 ID',start_time:'开始时间',end_time:'结束时间',payment_type:'支付方式',voucher_code:'凭证码（凭证支付必填）'},
   links:{715:['orderNo','order_no','orderNo']}}
]
const flowCase = id => find(531316000 + id)
const activeFlow = () => flows[selectedFlow]
const flowKey = () => env() + ':' + selectedFlow

function sessionFor(flow) {
  if (!flowSessions.has(flowKey())) {
    const values = flow.write ? {payment_type:'wechat',sport_type:'basketball'} : {}
    flowSessions.set(flowKey(), {values, index:0, results:[], message:'', missing:'', blocked:false})
  }
  return flowSessions.get(flowKey())
}

function flowInput(name, label, value, locked) {
  const choices = {payment_type:['wechat','voucher'],sport_type:['basketball','football','tennis','badminton','volleyball','table_tennis']}[name]
  const attr = 'data-param="'+name+'" '+(locked?'disabled':'')
  const time = name.endsWith('_time')
  const control = choices
    ? '<select '+attr+'>'+choices.map(v=>'<option '+(v===value?'selected':'')+'>'+v+'</option>').join('')+'</select>'
    : '<input '+attr+' type="'+(time?'datetime-local':name==='voucher_code'?'password':'text')+'" autocomplete="off" value="'+esc(value)+'">'
  return '<label>'+esc(label)+' <small>'+name+'</small><br>'+control+'</label>'
}

function renderFlow() {
  const flow = activeFlow(), s = sessionFor(flow)
  const done = s.index === flow.steps.length
  const authenticated = flow.steps.some(id=>flowCase(id).fields.some(f=>isToken(f)&&f.required))
  const action = done?'已完成':s.blocked?'已停止':busy?'执行中…':flow.steps[s.index]===flow.write?'确认并创建订单':s.index||s.missing?'继续执行':'开始执行'
  $('flowMenu').innerHTML = '<p class="bar muted">业务场景</p>'+flows.map((f,i)=>
    '<button class="'+(selectedFlow===i?'active':'')+'" '+(busy?'disabled':'')+'>'+f.name+'<span>'+(f.write?'写入':f.steps.length+' 步')+'</span></button>').join('')
  $('flowMenu').querySelectorAll('button').forEach((b,i)=>b.onclick=()=>{selectedFlow=i;renderFlow()})
  const fields = Object.entries(flow.inputs).map(([k,label])=>flowInput(k,label,s.values[k],busy||s.index>0)).join('')
  $('flowMain').innerHTML = `
    <div class="between"><div><h1>${flow.name}</h1><code>${esc(hosts[env()])}</code></div>
    <span class="badge">${s.index} / ${flow.steps.length} 步通过</span></div>
    <section><h2>场景参数</h2>
    <p class="muted">${authenticated?'使用当前环境的小程序 Token，请先通过右上角登录。':'公开查询，无需登录。'}
    ${flow.write?'先预览费用，确认后创建真实订单。凭证支付可能扣减额度。':flow.links?'列表查询默认使用第一条记录，未取到 ID 时可手动补填。':'依次核对登录身份、用户中心信息和统计数据。'}</p>
    <div id="flowFields">${fields}${s.missing?flowInput(s.missing,'补填下游参数',s.values[s.missing],busy):''}</div>
    <p role="status" class="${done?'green':'red'}">${esc(s.message)}</p>
    <div class="row" style="margin-top:14px"><button id="flowStart" class="primary" ${busy||done||s.blocked?'disabled':''}>${action}</button>
    <button id="flowReset" ${busy?'disabled':''}>重置场景</button></div></section>
    <section><h2>执行步骤</h2>${flow.steps.map((id,i)=>{
      const c=flowCase(id), r=s.results[i]
      const state=r?(r.ok?'通过':'失败'):i===s.index&&busy?'执行中':'待执行'
      return `<div class="step ${i<s.index?'done':i===s.index?'current':''}">
        <div class="between"><b>${i+1}. ${esc(c.name)}</b><span class="${r?r.ok?'green':'red':'muted'}">${state}</span></div>
        <code>${c.method} ${esc(c.path)}</code>
        ${flow.links?.[id]?'<p class="muted">传递 '+flow.links[id][0]+' → '+esc(s.values[flow.links[id][0]]||'等待提取')+'</p>':''}
        ${r?'<details '+(!r.ok||flow.write&&i===0&&s.index===1?'open':'')+'><summary>断言与响应 · '+r.ms+' ms</summary>'+report(r)+'</details>':''}</div>`
    }).join('')}</section>`
  for(const el of $('flowFields').querySelectorAll('[data-param]')) {
    el.oninput=()=>{s.values[el.dataset.param]=el.value}
  }
  $('flowStart').onclick=executeFlow
  $('flowReset').onclick=()=>{
    if(flow.write&&s.results.length>1&&!confirm('重置不会撤销已创建的订单。确认清空进度？'))return
    flowSessions.delete(flowKey())
    renderFlow()
  }
}

function orderError(v) {
  for(const [key,label] of Object.entries(activeFlow().inputs)) {
    if(key==='voucher_code'&&v.payment_type!=='voucher')continue
    if(!v[key]?.trim())return '请填写'+label
  }
  if(!/^[1-9]\d*$/.test(v.store_id))return '场地 ID 必须为正整数'
  if(v.end_time<=v.start_time)return '结束时间必须晚于开始时间'
  return ''
}

async function executeFlow() {
  if(busy)return
  const flow=activeFlow(), s=sessionFor(flow), v=s.values
  if(s.blocked||s.index>=flow.steps.length)return
  const hold=message=>{s.message=message;renderFlow()}
  const token=tokens[env()]||''
  if(flow.steps.some(id=>flowCase(id).fields.some(f=>isToken(f)&&f.required))&&!token)
    return hold('缺少 Token，请先登录后继续。')
  if(s.index&&s.account!==token&&flow.steps.some(id=>flowCase(id).fields.some(isToken)))
    return hold('登录信息已变化，请重置场景后执行。')
  if(flow.write&&orderError(v))return hold(orderError(v))
  if(s.missing&&!v[s.missing]?.trim())return hold('请补填 '+s.missing)
  const writing=flow.steps[s.index]===flow.write
  const target=$('env').selectedOptions[0].text+' · '+flow.name
  if(writing){
    if(!confirm(target+'\n场地 '+v.store_id+' · '+v.start_time+' 至 '+v.end_time+'\n支付方式 '+v.payment_type+'，本操作会创建订单，可能产生费用。确认提交？'))return
  }else if(env()==='prod'&&!confirm(target+'，确认在正式环境执行查询？'))return
  s.account=token
  s.message=''
  busy=true
  $('env').disabled=true
  try {
    while(s.index<flow.steps.length){
      const id=flow.steps[s.index], c=flowCase(id), params={}
      for(const f of c.fields){
        if(isToken(f)||f.name==='voucher_code'&&v.payment_type!=='voucher')continue
        let value=flow.fixed?.[f.name]??v[f.name]
        if(!value)continue
        if(f.name.endsWith('_time'))value=value.replace('T',' ')+(value.length===16?':00':'')
        params[field(f)]=value.trim()
      }
      delete s.results[s.index]
      renderFlow()
      let r
      try { r=await run(c,params) }
      catch(e){
        s.blocked=id===flow.write
        s.message=e.message+(s.blocked?'。提交状态未知，请核对订单，勿重复下单。':'')
        break
      }
      s.results[s.index]=r
      if(!r.ok){
        s.blocked=id===flow.write
        s.message=s.blocked?'订单步骤未通过，请核对订单状态，勿重复提交。':'步骤未通过，请检查响应后重试。'
        break
      }
      s.index++
      s.missing=''
      const link=flow.links?.[id]
      if(link){
        const [key,...names]=link
        v[key]=extractValue(r.body?.data,names)
        if(!v[key]){
          s.missing=key
          s.message='未提取到 '+key+'，补填后从下一步继续。'
          break
        }
      }
      if(flow.write&&flow.steps[s.index]===flow.write){
        s.message='请核对下方价格预览，确认后再提交订单。'
        break
      }
    }
    if(s.index===flow.steps.length)s.message='场景通过，全部步骤执行成功。'
  } finally {
    busy=false
    $('env').disabled=false
    render()
  }
}
